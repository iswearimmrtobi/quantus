//! Circuit solver: modified nodal analysis, with the Known/Unknown logic.
//!
//! An AC circuit is solved once per frequency of its sources (a harmonic), with every other
//! source switched off, and the results are added up (superposition). At 0 Hz the arithmetic is
//! exact; above, admittances iωC, 1/(iωL) and 1/Z make it complex, and the solve rounds to
//! `precision + 8` digits after every step, so those results are converged rather than exact
//! and two runs are compared with a tolerance, as for a power load.
//!
//! Every parameter that is missing becomes an unknown. The network is solved once with test
//! values for all unknowns, then once more per unknown with that one changed. A result is known
//! only if it is exactly the same in all runs; exact arithmetic means no tolerance is involved.
//! With a single source whose value is missing, the network is solved for a source of one unit
//! and the results are reported as ratios.
//!
//! A constant-power load makes the network nonlinear. It is solved by Newton's method around the
//! linear solver: the load is replaced by its tangent at the current voltage (a conductance and a
//! current source), the network is solved exactly, and the load voltage is rounded to working
//! precision before the next tangent, so the iterates stay small rationals. Results are then no
//! longer exact, only converged, and two runs are compared with a tolerance.

use std::collections::{BTreeMap, HashMap};

use crate::error::{QuantusError, Result};
use crate::linear;
use crate::num::{MathFunction, Value, DEFAULT_PRECISION};
use crate::quantity::PhysicalQuantity;
use crate::units::{find, Unit};

use super::text::msg;

use super::circuit::{Circuit, ElementKind, GROUND};
use super::float::{solve_dense, FloatScalar, C64};

#[derive(Clone, Debug, PartialEq)]
pub enum Output {
    Known(PhysicalQuantity),
    /// The value for a source of one unit (1 V or 1 A), because the source's value is missing:
    /// a voltage across 230 V is 0.147 of it, a current is in S per volt.
    Relative { value: PhysicalQuantity, source: String },
    Unknown(Reason),
    /// Not defined for this circuit: the reactive and apparent power of a DC circuit.
    Absent,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Reason {
    /// The only source has no value; `current` tells whether it is a current source.
    MissingSource { id: String, current: bool },
    /// The element IDs of the missing parameters this result depends on.
    DependsOn(Vec<String>),
    /// The AC sources whose frequency is missing: no harmonic can be split off, so nothing but
    /// the ground is known.
    MissingFrequency(Vec<String>),
}

impl Reason {
    /// The text shown after "Unknown: ".
    pub fn text(&self) -> String {
        match self {
            Reason::MissingSource { current: false, .. } => msg!("core.electro.solve.supply_voltage_missing"),
            Reason::MissingSource { current: true, .. } => msg!("core.electro.solve.supply_current_missing"),
            Reason::DependsOn(ids) => {
                let ids = ids.join(", ");
                msg!("core.electro.solve.depends")
            }
            Reason::MissingFrequency(ids) => {
                let ids = ids.join(", ");
                msg!("core.electro.solve.frequency_missing")
            }
        }
    }
}

/// With one harmonic the voltage is its phasor (RMS); with several it is the RMS total
/// `√Σ|V_k|²`, and `harmonics` holds each one.
#[derive(Clone, Debug, PartialEq)]
pub struct NodeResult {
    pub id: u32,
    pub voltage: Output,
    /// Each frequency (in Hz) with the voltage at it; empty unless there are several.
    pub harmonics: Vec<(PhysicalQuantity, Output)>,
}

/// Voltage and current as defined at [`Element`](super::Element), except that a consumer's run
/// along its real current, so they are not negative however the part is drawn; the power is
/// positive for a consumer and negative for a source that delivers.
///
/// With one harmonic the values are its phasors (RMS, complex above 0 Hz): `power` is P = Re S
/// and `reactive` Q = Im S of S = U·I*, `apparent` is |S| = |U|·|I|. With several, `voltage`
/// and `current` are the RMS totals √Σ|U_k|² and √Σ|I_k|², `power` and `reactive` the sums of
/// P_k and Q_k, `apparent` is U·I, and `harmonics` holds each one. A DC circuit has no reactive
/// and apparent power ([`Output::Absent`]).
///
/// At AC a consumer is turned if its active power is negative, which a passive part never
/// does, so it stays as drawn; a pure C or L (P = 0) too.
#[derive(Clone, Debug, PartialEq)]
pub struct ElementResult {
    pub id: String,
    pub voltage: Output,
    pub current: Output,
    pub power: Output,
    pub reactive: Output,
    pub apparent: Output,
    /// Empty unless there are several harmonics.
    pub harmonics: Vec<HarmonicResult>,
    /// Notes, e.g. "at 20 °C".
    pub notes: Vec<String>,
}

/// An element at one frequency of a circuit with several; `reactive` is absent at 0 Hz.
#[derive(Clone, Debug, PartialEq)]
pub struct HarmonicResult {
    pub frequency: PhysicalQuantity,
    pub voltage: Output,
    pub current: Output,
    pub power: Output,
    pub reactive: Output,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Solution {
    pub nodes: Vec<NodeResult>,
    pub elements: Vec<ElementResult>,
    /// The frequencies of the sources in ascending order, in Hz; `0 Hz` for DC.
    pub frequencies: Vec<PhysicalQuantity>,
}

/// A parameter of an element: `which` 0 is its main value (R, U, I, R_total, P, C, L, Z), 1 the
/// potentiometer position. The frequency of an AC source is not one: without it no harmonic can
/// be split off, so it is held apart ([`Model::missing_frequency`]).
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub(super) struct Slot {
    pub(super) element: usize,
    pub(super) which: u8,
}

/// Newton steps before giving up with "did not converge".
const MAX_ITERATIONS: usize = 100;

/// One two-terminal piece of the lowered network.
pub(super) struct Branch {
    element: usize,
    a: u32,
    b: u32,
    kind: BranchKind,
}

/// The values of a branch at the frequency it is lowered for; `u` and `i` are phasors, complex
/// at a frequency above 0.
pub(super) enum BranchKind {
    Resistor(Value),
    /// C in F; only at a frequency above 0, where it is not open.
    Capacitor(Value),
    /// L in H; only at a frequency above 0, where it is no short.
    Inductor(Value),
    /// Z in Ω, possibly complex; only at a frequency above 0.
    Impedance(Value),
    /// R = 0: a 0 V source.
    Short,
    VoltageSource { u: Value, r: Value },
    CurrentSource { i: Value, g: Value },
}

/// The solution at one frequency: the node voltages, and voltage, current and power `U·I*` per
/// element, in the order of the circuit; phasors above 0 Hz.
pub(super) struct Harmonic {
    /// In Hz.
    frequency: Value,
    pub(super) nodes: Vec<Value>,
    pub(super) elements: Vec<[Value; 3]>,
}

/// The solution at one frequency in floating point ([`Model::solve_float`]): the node voltages
/// in the order of the circuit, and per element its voltage `V(a) − V(b)` and its current from
/// `a` to `b`, as drawn.
#[derive(Clone, Debug, PartialEq)]
pub(super) struct FloatHarmonic {
    pub(super) nodes: Vec<C64>,
    pub(super) elements: Vec<(C64, C64)>,
}

/// The network solved at every frequency of its sources, in the order of [`Model::frequencies`].
struct Run {
    harmonics: Vec<Harmonic>,
}

impl Run {
    /// Every value of every harmonic, so two runs are compared value by value.
    fn flat(&self) -> Vec<&Value> {
        self.harmonics.iter().flat_map(|h| h.nodes.iter().chain(h.elements.iter().flatten())).collect()
    }
}

/// The MNA system of a lowered network, see [`Model::assemble`].
struct System<T> {
    /// `size` rows of `[A | b]`.
    matrix: Vec<Vec<T>>,
    size: usize,
    /// The unknown of each branch's current, for a short or a voltage source.
    current_row: Vec<Option<usize>>,
    /// The admittance of each passive branch.
    admittances: Vec<Option<T>>,
}

/// The arithmetic the stamps need, so [`Model::assemble`] is written once for exact [`Value`]s
/// and for floating point.
trait Stamp: Clone {
    fn zero() -> Self;
    fn one() -> Self;
    fn plus(&self, other: &Self) -> Self;
    fn minus(&self, other: &Self) -> Self;
    fn negated(&self) -> Self;
}

impl Stamp for Value {
    fn zero() -> Self {
        Value::zero()
    }
    fn one() -> Self {
        Value::one()
    }
    fn plus(&self, other: &Self) -> Self {
        self.add(other)
    }
    fn minus(&self, other: &Self) -> Self {
        self.sub(other)
    }
    fn negated(&self) -> Self {
        self.neg()
    }
}

impl<T: FloatScalar> Stamp for T {
    fn zero() -> Self {
        T::ZERO
    }
    fn one() -> Self {
        T::ONE
    }
    fn plus(&self, other: &Self) -> Self {
        *self + *other
    }
    fn minus(&self, other: &Self) -> Self {
        *self - *other
    }
    fn negated(&self) -> Self {
        -*self
    }
}

pub fn solve(circuit: &Circuit) -> Result<Solution> {
    solve_at(circuit, DEFAULT_PRECISION)
}

/// Like [`solve`]; `precision` is the number of significant digits the results of a circuit with
/// a power load or an AC source are converged to (a DC circuit without a load is exact anyway).
pub fn solve_at(circuit: &Circuit, precision: usize) -> Result<Solution> {
    let model = Model::new(circuit)?;
    let nonlinear = circuit.elements.iter().any(|e| matches!(e.kind, ElementKind::PowerLoad { .. }));

    let ac = has_ac(circuit)?;
    if nonlinear && ac {
        // Superposition needs a linear network.
        return Err(QuantusError::other(msg!("core.electro.solve.load_with_ac")));
    }

    if !model.missing_frequency.is_empty() {
        let ids = model.missing_frequency.iter().map(|n| circuit.elements[*n].id.clone()).collect();
        return model.unknown_everywhere(Reason::MissingFrequency(ids), true);
    }

    let unknown: Vec<Slot> = model.params.iter().filter(|(_, v)| v.is_none()).map(|(s, _)| *s).collect();
    let relative = model.relative_source();
    if let (Some(only), true) = (relative, nonlinear) {
        // A power load does not scale with the source, so nothing absolute can be said.
        let element = &circuit.elements[only];
        let current = matches!(element.kind, ElementKind::CurrentSource { .. });
        return model.unknown_everywhere(Reason::MissingSource { id: element.id.clone(), current }, false);
    }
    let varied: Vec<Slot> =
        unknown.iter().copied().filter(|s| Some(s.element) != relative).collect();

    let assignment = |changed: Option<Slot>| -> BTreeMap<Slot, Value> {
        let mut values: BTreeMap<Slot, Value> = model.params.iter().filter_map(|(s, v)| Some((*s, v.clone()?))).collect();
        for (n, slot) in unknown.iter().enumerate() {
            let value = if Some(slot.element) == relative {
                Value::one()
            } else {
                let load = matches!(circuit.elements[slot.element].kind, ElementKind::PowerLoad { .. });
                test_value(slot.which, n, Some(*slot) == changed, load)
            };
            values.insert(*slot, value);
        }
        values
    };

    let baseline = model.run(&assignment(None), precision)?;
    let mut variations = Vec::new();
    for slot in &varied {
        // A test value can make a nonlinear network unsolvable; then the result is not known to
        // be independent of that parameter.
        let run = match model.run(&assignment(Some(*slot)), precision) {
            Ok(run) => Some(run),
            Err(_) if nonlinear => None,
            Err(e) => return Err(e),
        };
        variations.push((*slot, run));
    }

    let base = baseline.flat();
    let flats: Vec<Option<Vec<&Value>>> = variations.iter().map(|(_, run)| run.as_ref().map(Run::flat)).collect();
    let tolerance = convergence_tolerance(precision)?;
    // Above 0 Hz the solve is rounded, so results are converged rather than exact, as with a
    // power load: a value that is 0 in theory carries a residue.
    let same = |a: &Value, b: &Value| -> Result<bool> {
        if !nonlinear && !ac {
            return Ok(a == b);
        }
        let (ma, mb) = (magnitude(a)?, magnitude(b)?);
        let larger = if at_most(&ma, &mb)? { mb } else { ma };
        at_most(&magnitude(&a.sub(b))?, &tolerance.mul(&Value::one().add(&larger)))
    };
    // The element IDs each output depends on.
    let depends = (0..base.len())
        .map(|n| -> Result<Vec<String>> {
            let mut ids: Vec<String> = Vec::new();
            for ((slot, _), flat) in variations.iter().zip(&flats) {
                let differs = match flat {
                    Some(flat) => !same(flat[n], base[n])?,
                    None => true,
                };
                if differs {
                    let id = circuit.elements[slot.element].id.clone();
                    if !ids.contains(&id) {
                        ids.push(id);
                    }
                }
            }
            Ok(ids)
        })
        .collect::<Result<Vec<_>>>()?;

    let hertz = unit("Hz");
    let output = |value: Value, ids: &[String], quantity: Kind| -> Result<Output> {
        if !ids.is_empty() {
            return Ok(Output::Unknown(Reason::DependsOn(ids.to_vec())));
        }
        let base_unit = unit(match quantity {
            Kind::Voltage => "V",
            Kind::Current => "A",
            Kind::Power => "W",
        });
        let Some(source) = relative else {
            return Ok(Output::Known(PhysicalQuantity::new(value, base_unit)));
        };
        if value.is_zero() {
            return Ok(Output::Known(PhysicalQuantity::new(value, base_unit)));
        }
        let current_source = matches!(circuit.elements[source].kind, ElementKind::CurrentSource { .. });
        let id = circuit.elements[source].id.clone();
        let ratio = match (quantity, current_source) {
            (Kind::Power, _) => return Ok(Output::Unknown(Reason::MissingSource { id, current: current_source })),
            (Kind::Voltage, false) | (Kind::Current, true) => PhysicalQuantity::dimensionless(value),
            (Kind::Current, false) => PhysicalQuantity::new(value, unit("S")),
            (Kind::Voltage, true) => PhysicalQuantity::new(value, unit("Ω")),
        };
        Ok(Output::Relative { value: ratio, source: id })
    };
    // The IDs the values at these places of the flat run depend on, together.
    let union = |places: &[usize]| -> Vec<String> {
        let mut ids: Vec<String> = Vec::new();
        for id in places.iter().flat_map(|n| &depends[*n]) {
            if !ids.contains(id) {
                ids.push(id.clone());
            }
        }
        ids
    };
    let part = |v: &Value, real: bool| -> Value {
        if !ac {
            return v.clone();
        }
        let (re, im) = v.re_im().expect("a phasor is a + b·i");
        if real { re } else { im }
    };
    // √Σ|x_k|², the RMS total of the values at these places.
    let total = |places: &[usize]| -> Result<Value> {
        let mut sum = Value::zero();
        for n in places {
            let (re, im) = base[*n].re_im().expect("a phasor is a + b·i");
            sum = sum.add(&re.mul(&re)).add(&im.mul(&im));
        }
        sum.pow(&Value::ratio(1, 2))
    };

    let harmonics = &baseline.harmonics;
    let several = harmonics.len() > 1;
    let frequencies: Vec<PhysicalQuantity> =
        harmonics.iter().map(|h| PhysicalQuantity::new(h.frequency.clone(), hertz.clone())).collect();
    // Where harmonic k starts in the flat run.
    let width = circuit.nodes.len() + 3 * circuit.elements.len();
    let node_at = |k: usize, n: usize| k * width + n;
    let element_at = |k: usize, n: usize, which: usize| k * width + circuit.nodes.len() + 3 * n + which;

    let mut nodes = Vec::new();
    for (n, id) in circuit.nodes.iter().enumerate() {
        let places: Vec<usize> = (0..harmonics.len()).map(|k| node_at(k, n)).collect();
        let (voltage, list) = if several {
            let list = (0..harmonics.len())
                .map(|k| Ok((frequencies[k].clone(), output(base[places[k]].clone(), &depends[places[k]], Kind::Voltage)?)))
                .collect::<Result<Vec<_>>>()?;
            (output(total(&places)?, &union(&places), Kind::Voltage)?, list)
        } else {
            (output(base[places[0]].clone(), &depends[places[0]], Kind::Voltage)?, Vec::new())
        };
        nodes.push(NodeResult { id: *id, voltage, harmonics: list });
    }

    let mut elements = Vec::new();
    for (n, element) in circuit.elements.iter().enumerate() {
        let consumer = !matches!(element.kind, ElementKind::VoltageSource { .. } | ElementKind::CurrentSource { .. });
        let u_at: Vec<usize> = (0..harmonics.len()).map(|k| element_at(k, n, 0)).collect();
        let i_at: Vec<usize> = (0..harmonics.len()).map(|k| element_at(k, n, 1)).collect();
        let s_at: Vec<usize> = (0..harmonics.len()).map(|k| element_at(k, n, 2)).collect();
        let turned = if !ac {
            // A consumer counts from `b` to `a` if its current flows that way (or, with none, its
            // voltage points that way); P = U·I stays as it is.
            let (u, i) = (base[u_at[0]], base[i_at[0]]);
            consumer && if i.is_zero() { u.is_negative()? } else { i.is_negative()? }
        } else {
            let p = s_at.iter().fold(Value::zero(), |sum, n| sum.add(&part(base[*n], true)));
            consumer && p.is_negative()?
        };
        let sign = |v: &Value| if turned { v.neg() } else { v.clone() };

        let result = if !ac {
            ElementResult {
                id: element.id.clone(),
                voltage: output(sign(base[u_at[0]]), &depends[u_at[0]], Kind::Voltage)?,
                current: output(sign(base[i_at[0]]), &depends[i_at[0]], Kind::Current)?,
                power: output(base[s_at[0]].clone(), &depends[s_at[0]], Kind::Power)?,
                reactive: Output::Absent,
                apparent: Output::Absent,
                harmonics: Vec::new(),
                notes: model.notes[n].clone(),
            }
        } else if !several {
            let s = base[s_at[0]];
            let ids = &depends[s_at[0]];
            ElementResult {
                id: element.id.clone(),
                voltage: output(sign(base[u_at[0]]), &depends[u_at[0]], Kind::Voltage)?,
                current: output(sign(base[i_at[0]]), &depends[i_at[0]], Kind::Current)?,
                power: output(part(s, true), ids, Kind::Power)?,
                reactive: output(part(s, false), ids, Kind::Power)?,
                apparent: output(magnitude(s)?, ids, Kind::Power)?,
                harmonics: Vec::new(),
                notes: model.notes[n].clone(),
            }
        } else {
            let sum = |real: bool| s_at.iter().fold(Value::zero(), |sum, n| sum.add(&part(base[*n], real)));
            let (u, i) = (total(&u_at)?, total(&i_at)?);
            let list = (0..harmonics.len())
                .map(|k| {
                    let s = base[s_at[k]];
                    let ids = &depends[s_at[k]];
                    Ok(HarmonicResult {
                        frequency: frequencies[k].clone(),
                        voltage: output(sign(base[u_at[k]]), &depends[u_at[k]], Kind::Voltage)?,
                        current: output(sign(base[i_at[k]]), &depends[i_at[k]], Kind::Current)?,
                        power: output(part(s, true), ids, Kind::Power)?,
                        reactive: if harmonics[k].frequency.is_zero() { Output::Absent } else { output(part(s, false), ids, Kind::Power)? },
                    })
                })
                .collect::<Result<Vec<_>>>()?;
            let both: Vec<usize> = u_at.iter().chain(&i_at).copied().collect();
            ElementResult {
                id: element.id.clone(),
                apparent: output(u.mul(&i), &union(&both), Kind::Power)?,
                voltage: output(u, &union(&u_at), Kind::Voltage)?,
                current: output(i, &union(&i_at), Kind::Current)?,
                power: output(sum(true), &union(&s_at), Kind::Power)?,
                reactive: output(sum(false), &union(&s_at), Kind::Power)?,
                harmonics: list,
                notes: model.notes[n].clone(),
            }
        };
        elements.push(result);
    }
    Ok(Solution { nodes, elements, frequencies })
}

/// See [`Model::feeds`].
enum Feed {
    Sets,
    Adds,
    Nothing,
}

/// What a result measures; reactive and apparent power are in W as well.
#[derive(Clone, Copy)]
enum Kind {
    Voltage,
    Current,
    Power,
}

fn unit(symbol: &str) -> Unit {
    find(symbol).expect("unit is registered")
}

/// Stand-ins for a missing parameter. Positive and different for every unknown, so that no two
/// of them cancel by accident; the `changed` one gets a second value. A power load gets a small
/// one, so that the test network stays solvable.
fn test_value(which: u8, n: usize, changed: bool, load: bool) -> Value {
    let n = n as i64;
    match (which, changed) {
        _ if load && changed => Value::ratio(2 + n, 11),
        _ if load => Value::ratio(1 + n, 7),
        (1, false) => Value::ratio(1, 3),
        (1, true) => Value::ratio(2, 5),
        (_, false) => Value::ratio(1000 + 37 * n, 7),
        (_, true) => Value::ratio(1300 + 53 * n, 11),
    }
}

/// The circuit with its parameters converted to exact values in Ω, V, A, W, F, H, Hz and rad.
pub(super) struct Model<'a> {
    circuit: &'a Circuit,
    /// `None` is a missing parameter.
    pub(super) params: BTreeMap<Slot, Option<Value>>,
    /// Series resistance and parallel conductance of the sources, 0 if none.
    internal: Vec<Value>,
    wire_resistance: Vec<Value>,
    /// The inductance in H and capacitance in F of each wire, 0 if none (and for other elements).
    wire_lc: Vec<(Value, Value)>,
    notes: Vec<Vec<String>>,
    /// The position of each node: those of the circuit, then the internal ones.
    index: HashMap<u32, usize>,
    /// The internal node of each wire with an inductance, between its resistance and its
    /// inductance (π-model); its ID is above every node of the circuit, and no result shows it.
    internal_nodes: Vec<Option<u32>>,
    /// The frequency of each element: 0 for a DC source, `None` for an element that is no source
    /// and for an AC source whose frequency is missing.
    frequency: Vec<Option<Value>>,
    /// The phase of each AC source, 0 for every other element and for a source at 0 Hz, which
    /// is a DC source of its value.
    phase: Vec<Value>,
    /// The AC sources whose frequency is missing.
    missing_frequency: Vec<usize>,
}

impl<'a> Model<'a> {
    pub(super) fn new(circuit: &'a Circuit) -> Result<Self> {
        let mut index = HashMap::new();
        for (n, id) in circuit.nodes.iter().enumerate() {
            if index.insert(*id, n).is_some() {
                return Err(QuantusError::other(msg!("core.electro.solve.node_exists_twice")));
            }
        }
        if !index.contains_key(&GROUND) {
            return Err(QuantusError::other(msg!("core.electro.solve.no_ground")));
        }
        for (n, element) in circuit.elements.iter().enumerate() {
            if circuit.elements[..n].iter().any(|e| e.id == element.id) {
                return Err(QuantusError::other(msg!("core.electro.solve.element_exists_twice", element.id)));
            }
            let wiper = match &element.kind {
                ElementKind::Potentiometer { wiper, .. } => Some(*wiper),
                _ => None,
            };
            for node in [Some(element.a), Some(element.b), wiper].into_iter().flatten() {
                if !index.contains_key(&node) {
                    return Err(QuantusError::other(msg!(
                        "core.electro.solve.element_uses_unknown_node",
                        element.id
                    )));
                }
            }
        }

        let ohm = unit("Ω");
        let siemens = unit("S");
        let volt = unit("V");
        let amp = unit("A");
        let mut params = BTreeMap::new();
        let mut internal = Vec::new();
        let mut wire_resistance = Vec::new();
        let mut wire_lc = Vec::new();
        let mut notes = Vec::new();
        let mut frequency = Vec::new();
        let mut phase = Vec::new();
        let mut missing_frequency = Vec::new();
        for (n, element) in circuit.elements.iter().enumerate() {
            let main = Slot { element: n, which: 0 };
            let mut note = Vec::new();
            let mut inner = Value::zero();
            let mut wire = Value::zero();
            let mut lc = (Value::zero(), Value::zero());
            let (mut f, mut angle) = (None, Value::zero());
            if let ElementKind::VoltageSource { ac, .. } | ElementKind::CurrentSource { ac, .. } = &element.kind {
                f = Some(Value::zero());
                if let Some(ac) = ac {
                    f = nonnegative(&ac.frequency, &unit("Hz"), &element.id)?;
                    match &f {
                        None => missing_frequency.push(n),
                        Some(f) if f.is_zero() => {}
                        Some(_) => {
                            if let Some(p) = &ac.phase {
                                angle = p.to(&unit("rad"))?.value;
                            }
                        }
                    }
                }
            }
            frequency.push(f);
            phase.push(angle);
            match &element.kind {
                ElementKind::Resistor { r } => {
                    params.insert(main, nonnegative(r, &ohm, &element.id)?);
                }
                ElementKind::Wire(w) => {
                    let (r, warnings) = w.resistance()?;
                    wire = r.value;
                    let (per_length, more) = w.inductance_capacitance()?;
                    if let Some((l, c)) = per_length {
                        lc = (l.value, c.value);
                    }
                    note = warnings.iter().chain(&more).map(|w| w.text(&element.id)).collect();
                }
                ElementKind::VoltageSource { u, internal_resistance, .. } => {
                    params.insert(main, u.as_ref().map(|u| u.to(&volt)).transpose()?.map(|u| u.value));
                    inner = nonnegative(internal_resistance, &ohm, &element.id)?.unwrap_or_else(Value::zero);
                }
                ElementKind::CurrentSource { i, internal_conductance, .. } => {
                    params.insert(main, i.as_ref().map(|i| i.to(&amp)).transpose()?.map(|i| i.value));
                    inner = nonnegative(internal_conductance, &siemens, &element.id)?.unwrap_or_else(Value::zero);
                }
                ElementKind::PowerLoad { p } => {
                    params.insert(main, nonnegative(p, &unit("W"), &element.id)?);
                }
                ElementKind::Potentiometer { r_total, position, .. } => {
                    params.insert(main, nonnegative(r_total, &ohm, &element.id)?);
                    if let Some(p) = position {
                        if p.is_negative()? || !p.sub(&Value::one()).is_negative()? && !p.sub(&Value::one()).is_zero() {
                            return Err(QuantusError::other(msg!(
                                "core.electro.solve.wiper_out_of_range",
                                element.id
                            )));
                        }
                    }
                    params.insert(Slot { element: n, which: 1 }, position.clone());
                }
                ElementKind::Capacitor { c } => {
                    params.insert(main, nonnegative(c, &unit("F"), &element.id)?);
                }
                ElementKind::Inductor { l } => {
                    params.insert(main, nonnegative(l, &unit("H"), &element.id)?);
                }
                ElementKind::Impedance { z } => {
                    let z = z.as_ref().map(|z| z.to(&ohm)).transpose()?.map(|z| z.value);
                    if let Some(z) = &z {
                        let negative = || QuantusError::other(msg!("core.electro.solve.impedance_negative_real", element.id));
                        if z.real_part().ok_or_else(negative)?.is_negative()? {
                            return Err(negative());
                        }
                    }
                    params.insert(main, z);
                }
            }
            internal.push(inner);
            wire_resistance.push(wire);
            wire_lc.push(lc);
            notes.push(note);
        }

        // The capacitance of a wire only counts above 0 Hz, and only against ground.
        let ac = !missing_frequency.is_empty() || frequency.iter().flatten().any(|f| !f.is_zero());
        for ((_, c), note) in wire_lc.iter().zip(&mut notes) {
            if ac && !c.is_zero() {
                note.push(msg!("core.electro.wire.capacitance_to_ground"));
            }
        }

        let mut internal_nodes = Vec::new();
        let mut next = circuit.nodes.iter().copied().max().unwrap_or(GROUND);
        for (l, _) in &wire_lc {
            if l.is_zero() {
                internal_nodes.push(None);
                continue;
            }
            next = next.wrapping_add(1);
            while index.contains_key(&next) {
                next = next.wrapping_add(1);
            }
            index.insert(next, index.len());
            internal_nodes.push(Some(next));
        }
        Ok(Model { circuit, params, internal, wire_resistance, wire_lc, notes, index, internal_nodes, frequency, phase, missing_frequency })
    }

    /// The distinct frequencies of the sources in ascending order, so DC (0) first if there is a
    /// DC source or an AC source at 0 Hz. A circuit without a source has the DC one.
    fn frequencies(&self) -> Result<Vec<Value>> {
        let mut list: Vec<Value> = Vec::new();
        for f in self.frequency.iter().flatten() {
            if list.iter().any(|g| g.sub(f).is_zero()) {
                continue;
            }
            let mut at = list.len();
            for (k, g) in list.iter().enumerate() {
                if f.sub(g).is_negative()? {
                    at = k;
                    break;
                }
            }
            list.insert(at, f.clone());
        }
        if list.is_empty() {
            list.push(Value::zero());
        }
        Ok(list)
    }

    /// The branches of the network for complete parameters, at the frequency `active`.
    ///
    /// Only the sources of that frequency drive; every other one is switched off, which leaves
    /// its internal resistance or conductance. At 0 Hz a capacitor is open and an inductor a
    /// short. A power load is its tangent from `loads` (current and parallel conductance), an
    /// open circuit if it has none.
    ///
    /// With `only`, that source drives instead, with its value and no phase, and every other
    /// source is switched off: the network for a transfer function. `active` then only tells
    /// whether it is lowered for 0 Hz.
    pub(super) fn lower(&self, values: &BTreeMap<Slot, Value>, loads: &HashMap<usize, (Value, Value)>, active: &Value, only: Option<usize>) -> Result<Vec<Branch>> {
        let resistive = |element: usize, a: u32, b: u32, r: Value| Branch {
            element,
            a,
            b,
            kind: if r.is_zero() { BranchKind::Short } else { BranchKind::Resistor(r) },
        };
        let dc = active.is_zero();
        let mut branches = Vec::new();
        for (n, element) in self.circuit.elements.iter().enumerate() {
            let main = || values[&Slot { element: n, which: 0 }].clone();
            let (a, b) = (element.a, element.b);
            let driving = match only {
                Some(source) => source == n,
                None => self.frequency[n].as_ref().is_some_and(|f| f.sub(active).is_zero()),
            };
            // U·(cos φ + i·sin φ).
            let phasor = |value: Value| -> Result<Value> {
                let phase = &self.phase[n];
                if phase.is_zero() || only.is_some() {
                    return Ok(value);
                }
                let turn = phase.apply(MathFunction::Cos)?.add(&Value::I.mul(&phase.apply(MathFunction::Sin)?));
                Ok(value.mul(&turn))
            };
            match &element.kind {
                ElementKind::Resistor { .. } => branches.push(resistive(n, a, b, main())),
                // π-model: R and L in series from `a` to `b`, half of C from each end to ground; the
                // series branch comes first.
                // At 0 Hz the inductance is a short and the capacitance open.
                ElementKind::Wire(_) => {
                    let r = self.wire_resistance[n].clone();
                    match self.internal_nodes[n] {
                        None => branches.push(resistive(n, a, b, r)),
                        Some(m) => {
                            branches.push(resistive(n, a, m, r));
                            let l = &self.wire_lc[n].0;
                            let kind = if dc { BranchKind::Short } else { BranchKind::Inductor(l.clone()) };
                            branches.push(Branch { element: n, a: m, b, kind });
                        }
                    }
                    let c = &self.wire_lc[n].1;
                    if !dc && !c.is_zero() {
                        let half = c.div(&Value::int(2))?;
                        for end in [a, b].into_iter().filter(|end| *end != GROUND) {
                            branches.push(Branch { element: n, a: end, b: GROUND, kind: BranchKind::Capacitor(half.clone()) });
                        }
                    }
                }
                ElementKind::VoltageSource { .. } if !driving => branches.push(resistive(n, a, b, self.internal[n].clone())),
                ElementKind::VoltageSource { .. } => branches.push(Branch {
                    element: n,
                    a,
                    b,
                    kind: BranchKind::VoltageSource { u: phasor(main())?, r: self.internal[n].clone() },
                }),
                ElementKind::CurrentSource { .. } if !driving => {
                    let g = &self.internal[n];
                    if !g.is_zero() {
                        branches.push(resistive(n, a, b, Value::one().div(g)?));
                    }
                }
                ElementKind::CurrentSource { .. } => branches.push(Branch {
                    element: n,
                    a,
                    b,
                    kind: BranchKind::CurrentSource { i: phasor(main())?, g: self.internal[n].clone() },
                }),
                ElementKind::PowerLoad { .. } => {
                    let (i, g) = loads.get(&n).cloned().unwrap_or_else(|| (Value::zero(), Value::zero()));
                    branches.push(Branch { element: n, a, b, kind: BranchKind::CurrentSource { i, g } });
                }
                ElementKind::Potentiometer { wiper, .. } => {
                    let position = values[&Slot { element: n, which: 1 }].clone();
                    let total = main();
                    branches.push(resistive(n, a, *wiper, total.mul(&position)));
                    branches.push(resistive(n, *wiper, b, total.mul(&Value::one().sub(&position))));
                }
                // Open at 0 Hz, and so is one of 0 F.
                ElementKind::Capacitor { .. } => {
                    let c = main();
                    if !dc && !c.is_zero() {
                        branches.push(Branch { element: n, a, b, kind: BranchKind::Capacitor(c) });
                    }
                }
                ElementKind::Inductor { .. } => {
                    let l = main();
                    let kind = if dc || l.is_zero() { BranchKind::Short } else { BranchKind::Inductor(l) };
                    branches.push(Branch { element: n, a, b, kind });
                }
                ElementKind::Impedance { .. } => {
                    let z = main();
                    if dc {
                        let r = z.real_part().expect("Model::new checked the real part");
                        branches.push(resistive(n, a, b, r));
                    } else {
                        let kind = if z.is_zero() { BranchKind::Short } else { BranchKind::Impedance(z) };
                        branches.push(Branch { element: n, a, b, kind });
                    }
                }
            }
        }
        Ok(branches)
    }

    /// Solves the network at each frequency of its sources, by Newton's method if it has a power
    /// load (which only a DC circuit may have).
    ///
    /// Starting from the network without the loads, each step replaces a load by its tangent at
    /// the voltage `v` of the last step: `I = P/v` is `2P/v − P/v²·V`. For one load the voltage
    /// then falls steadily to the solution if there is one; if it rises or reaches zero there is
    /// none, and the same is taken to hold for several loads.
    fn run(&self, values: &BTreeMap<Slot, Value>, precision: usize) -> Result<Run> {
        let loads: Vec<(usize, Value)> = self
            .circuit
            .elements
            .iter()
            .enumerate()
            .filter(|(_, e)| matches!(e.kind, ElementKind::PowerLoad { .. }))
            .map(|(n, _)| (n, values[&Slot { element: n, which: 0 }].clone()))
            .filter(|(_, p)| !p.is_zero())
            .collect();
        if loads.is_empty() {
            let harmonics = self
                .frequencies()?
                .iter()
                .map(|f| self.run_linear(values, &HashMap::new(), f, None, precision))
                .collect::<Result<Vec<_>>>()?;
            return Ok(Run { harmonics });
        }

        let no_solution = || QuantusError::other(msg!("core.electro.solve.load_too_large"));
        let tolerance = convergence_tolerance(precision)?;
        let two = Value::int(2);
        let mut tangents = HashMap::new();
        let mut previous: Vec<Option<Value>> = vec![None; loads.len()];
        for _ in 0..MAX_ITERATIONS {
            let mut run = match self.run_linear(values, &tangents, &Value::zero(), None, precision) {
                Err(_) if !tangents.is_empty() => return Err(no_solution()),
                run => run?,
            };
            let mut converged = true;
            let mut next = HashMap::new();
            for (k, (n, p)) in loads.iter().enumerate() {
                let v = run.elements[*n][0].clone();
                if v.is_zero() || v.is_negative()? {
                    return Err(no_solution());
                }
                match &previous[k] {
                    Some(last) => {
                        let step = v.sub(last);
                        let allowed = tolerance.mul(&v);
                        if !at_most(&magnitude(&step)?, &allowed)? {
                            converged = false;
                            if !step.is_negative()? {
                                return Err(no_solution());
                            }
                        }
                    }
                    None => converged = false,
                }
                let v = Value::from_decimal(&v.decimal(precision + 8)?);
                next.insert(*n, (two.mul(p).div(&v)?, p.div(&v.mul(&v))?.neg()));
                previous[k] = Some(v);
            }
            if converged {
                for (n, p) in &loads {
                    let v = run.elements[*n][0].clone();
                    run.elements[*n][1] = p.div(&v)?;
                    run.elements[*n][2] = p.clone();
                }
                return Ok(Run { harmonics: vec![run] });
            }
            tangents = next;
        }
        Err(QuantusError::other(msg!("core.electro.solve.did_not_converge")))
    }

    /// Solves the network at the frequency `f` in Hz. At 0 Hz the solve is exact. Above, every
    /// admittance and source phasor is rounded to `precision + 8` digits and the complex system
    /// is solved with rounding after every step (exact complex elimination grows too fast, see
    /// the spec §6.5): the results are converged, not exact. `only` is that of [`Model::lower`].
    pub(super) fn run_linear(
        &self,
        values: &BTreeMap<Slot, Value>,
        loads: &HashMap<usize, (Value, Value)>,
        f: &Value,
        only: Option<usize>,
        precision: usize,
    ) -> Result<Harmonic> {
        let ac = !f.is_zero();
        let digits = precision + 8;
        let omega = Value::int(2).mul(&Value::Pi).mul(f);
        let round = |v: Value| if ac { rounded(&v, digits) } else { Ok(v) };
        let mut branches = self.lower(values, loads, f, only)?;
        for branch in &mut branches {
            match &mut branch.kind {
                BranchKind::VoltageSource { u, .. } => *u = round(u.clone())?,
                BranchKind::CurrentSource { i, .. } => *i = round(i.clone())?,
                _ => {}
            }
        }
        // The admittance of each passive branch: 1/R, iωC, 1/(iωL) = −i/(ωL), 1/Z = Z̄/|Z|².
        let admittance = |kind: &BranchKind| -> Result<Option<Value>> {
            let y = match kind {
                BranchKind::Resistor(r) => Value::one().div(r)?,
                BranchKind::Capacitor(c) => Value::I.mul(&omega.mul(c)),
                BranchKind::Inductor(l) => Value::I.neg().div(&omega.mul(l))?,
                BranchKind::Impedance(z) => {
                    let (re, im) = z.re_im().expect("an impedance is a + b·i");
                    let norm = re.mul(&re).add(&im.mul(&im));
                    re.div(&norm)?.sub(&im.div(&norm)?.mul(&Value::I))
                }
                _ => return Ok(None),
            };
            round(y).map(Some)
        };
        let System { matrix, size, current_row, admittances } = self.assemble(&branches, admittance, |v: &Value| Ok(v.clone()))?;
        let solution = if ac { linear::solve_square_rounded(matrix, size, digits)? } else { linear::solve_square(matrix, size)? };
        let x = match solution {
            Some(x) => x,
            None => return Err(self.diagnose(&branches)),
        };
        let voltage = |id: u32| self.node_row(id).map_or_else(Value::zero, |r| x[r].clone());

        let mut elements = vec![[Value::zero(), Value::zero(), Value::zero()]; self.circuit.elements.len()];
        let mut seen = vec![false; self.circuit.elements.len()];
        for (n, branch) in branches.iter().enumerate() {
            let v = voltage(branch.a).sub(&voltage(branch.b));
            let i = match (&branch.kind, &admittances[n]) {
                (BranchKind::Resistor(r), _) if !ac => v.div(r)?,
                (_, Some(y)) => y.mul(&v),
                (BranchKind::Short | BranchKind::VoltageSource { .. }, _) => x[current_row[n].unwrap()].clone(),
                (BranchKind::CurrentSource { i, g }, _) => i.add(&g.mul(&v)),
                _ => unreachable!("a passive branch has an admittance"),
            };
            let slot = &mut elements[branch.element];
            match self.feeds(branch, &mut seen) {
                Feed::Sets => slot[1] = i.clone(),
                Feed::Adds => slot[1] = slot[1].add(&i),
                Feed::Nothing => {}
            }
            // S = U·I*, which is U·I at 0 Hz.
            let power = if ac { v.mul(&i.conjugate().expect("a phasor is a + b·i")) } else { v.mul(&i) };
            slot[2] = slot[2].add(&power);
        }
        for (n, element) in self.circuit.elements.iter().enumerate() {
            elements[n][0] = voltage(element.a).sub(&voltage(element.b));
        }
        let mut nodes: Vec<Value> = self.circuit.nodes.iter().map(|id| voltage(*id)).collect();
        if ac {
            settle(&mut nodes, &mut elements, precision)?;
        }
        Ok(Harmonic { frequency: f.clone(), nodes, elements })
    }

    /// How the current of a branch counts towards the current of its element. The first branch
    /// of a potentiometer or a π-wire is the one at `a`; the current into a π-wire at `a` also
    /// feeds its capacitance there.
    fn feeds(&self, branch: &Branch, seen: &mut [bool]) -> Feed {
        let element = &self.circuit.elements[branch.element];
        if !seen[branch.element] {
            seen[branch.element] = true;
            Feed::Sets
        } else if matches!(element.kind, ElementKind::Wire(_)) && matches!(branch.kind, BranchKind::Capacitor(_)) && branch.a == element.a {
            Feed::Adds
        } else {
            Feed::Nothing
        }
    }

    /// The row of a node's voltage in the system: every node but ground, in index order.
    fn node_row(&self, id: u32) -> Option<usize> {
        (id != GROUND).then(|| self.index[&id] - usize::from(self.index[&GROUND] < self.index[&id]))
    }

    /// Builds the MNA system `[A | b]` of the lowered network in the number type `T`: exact
    /// [`Value`] or [`C64`]. `admittance` gives Y of a passive branch at the frequency the
    /// branches were lowered for (`None` for the others), and `number` converts the values of
    /// the sources. Unknowns: the voltage of every node but ground, then one current per short
    /// and voltage source.
    fn assemble<T: Stamp>(
        &self,
        branches: &[Branch],
        admittance: impl Fn(&BranchKind) -> Result<Option<T>>,
        number: impl Fn(&Value) -> Result<T>,
    ) -> Result<System<T>> {
        let admittances = branches.iter().map(|b| admittance(&b.kind)).collect::<Result<Vec<_>>>()?;
        let nodes = self.index.len() - 1;
        let mut current_row = vec![None; branches.len()];
        let mut size = nodes;
        for (n, branch) in branches.iter().enumerate() {
            if matches!(branch.kind, BranchKind::Short | BranchKind::VoltageSource { .. }) {
                current_row[n] = Some(size);
                size += 1;
            }
        }

        let mut matrix = vec![vec![T::zero(); size + 1]; size];
        let add = |matrix: &mut Vec<Vec<T>>, row: Option<usize>, column: Option<usize>, v: &T| {
            if let (Some(r), Some(c)) = (row, column) {
                matrix[r][c] = matrix[r][c].plus(v);
            }
        };
        for (n, branch) in branches.iter().enumerate() {
            let (ra, rb) = (self.node_row(branch.a), self.node_row(branch.b));
            let stamp_admittance = |matrix: &mut Vec<Vec<T>>, y: &T| {
                add(matrix, ra, ra, y);
                add(matrix, rb, rb, y);
                add(matrix, ra, rb, &y.negated());
                add(matrix, rb, ra, &y.negated());
            };
            if let Some(y) = &admittances[n] {
                stamp_admittance(&mut matrix, y);
                continue;
            }
            match &branch.kind {
                BranchKind::Resistor(_) | BranchKind::Capacitor(_) | BranchKind::Inductor(_) | BranchKind::Impedance(_) => {
                    unreachable!("a passive branch has an admittance")
                }
                BranchKind::Short | BranchKind::VoltageSource { .. } => {
                    let c = current_row[n];
                    let (u, r) = match &branch.kind {
                        BranchKind::VoltageSource { u, r } => (number(u)?, number(r)?),
                        _ => (T::zero(), T::zero()),
                    };
                    add(&mut matrix, ra, c, &T::one());
                    add(&mut matrix, rb, c, &T::one().negated());
                    add(&mut matrix, c, ra, &T::one());
                    add(&mut matrix, c, rb, &T::one().negated());
                    add(&mut matrix, c, c, &r.negated());
                    matrix[c.unwrap()][size] = u;
                }
                BranchKind::CurrentSource { i, g } => {
                    let (i, g) = (number(i)?, number(g)?);
                    stamp_admittance(&mut matrix, &g);
                    if let Some(r) = ra {
                        matrix[r][size] = matrix[r][size].minus(&i);
                    }
                    if let Some(r) = rb {
                        matrix[r][size] = matrix[r][size].plus(&i);
                    }
                }
            }
        }
        Ok(System { matrix, size, current_row, admittances })
    }

    /// Solves the lowered network at the frequency `f` in Hz in floating point, for the
    /// frequency response; `None` if the network is singular there.
    pub(super) fn solve_float(&self, branches: &[Branch], f: f64) -> Result<Option<FloatHarmonic>> {
        let omega = C64::from(2.0 * std::f64::consts::PI * f);
        let admittance = |kind: &BranchKind| -> Result<Option<C64>> {
            Ok(Some(match kind {
                BranchKind::Resistor(r) => C64::ONE / C64::from_value(r)?,
                BranchKind::Capacitor(c) => C64::I * omega * C64::from_value(c)?,
                BranchKind::Inductor(l) => C64::ONE / (C64::I * omega * C64::from_value(l)?),
                BranchKind::Impedance(z) => C64::ONE / C64::from_value(z)?,
                _ => return Ok(None),
            }))
        };
        let System { matrix, size, current_row, admittances } = self.assemble(branches, admittance, C64::from_value)?;
        let Some(x) = solve_dense(matrix, size) else {
            return Ok(None);
        };
        let voltage = |id: u32| self.node_row(id).map_or(C64::ZERO, |r| x[r]);
        let mut elements: Vec<(C64, C64)> =
            self.circuit.elements.iter().map(|e| (voltage(e.a) - voltage(e.b), C64::ZERO)).collect();
        let mut seen = vec![false; self.circuit.elements.len()];
        for (n, branch) in branches.iter().enumerate() {
            let v = voltage(branch.a) - voltage(branch.b);
            let i = match (&branch.kind, &admittances[n]) {
                (_, Some(y)) => *y * v,
                (BranchKind::Short | BranchKind::VoltageSource { .. }, _) => x[current_row[n].expect("a row for its current")],
                (BranchKind::CurrentSource { i, g }, _) => C64::from_value(i)? + C64::from_value(g)? * v,
                _ => unreachable!("a passive branch has an admittance"),
            };
            let current = &mut elements[branch.element].1;
            match self.feeds(branch, &mut seen) {
                Feed::Sets => *current = i,
                Feed::Adds => *current = *current + i,
                Feed::Nothing => {}
            }
        }
        let nodes = self.circuit.nodes.iter().map(|id| voltage(*id)).collect();
        Ok(Some(FloatHarmonic { nodes, elements }))
    }

    /// The result when nothing but the reference potential is known, e.g. for a network with a
    /// power load and a missing source. `ac` tells whether reactive and apparent power exist.
    fn unknown_everywhere(&self, reason: Reason, ac: bool) -> Result<Solution> {
        let unknown = || Output::Unknown(reason.clone());
        let absent = || if ac { unknown() } else { Output::Absent };
        let nodes = self
            .circuit
            .nodes
            .iter()
            .map(|id| NodeResult {
                id: *id,
                voltage: if *id == GROUND {
                    Output::Known(PhysicalQuantity::new(Value::zero(), unit("V")))
                } else {
                    unknown()
                },
                harmonics: Vec::new(),
            })
            .collect();
        let elements = (0..self.circuit.elements.len())
            .map(|n| ElementResult {
                id: self.circuit.elements[n].id.clone(),
                voltage: unknown(),
                current: unknown(),
                power: unknown(),
                reactive: absent(),
                apparent: absent(),
                harmonics: Vec::new(),
                notes: self.notes[n].clone(),
            })
            .collect();
        let frequencies = self.frequencies()?.into_iter().map(|f| PhysicalQuantity::new(f, unit("Hz"))).collect();
        Ok(Solution { nodes, elements, frequencies })
    }

    /// The only source of the circuit if its value is missing: the network is then solved for a
    /// source of one unit.
    fn relative_source(&self) -> Option<usize> {
        let mut sources = self
            .circuit
            .elements
            .iter()
            .enumerate()
            .filter(|(_, e)| matches!(e.kind, ElementKind::VoltageSource { .. } | ElementKind::CurrentSource { .. }))
            .map(|(i, _)| i);
        let only = sources.next().filter(|_| sources.next().is_none())?;
        matches!(self.params.get(&Slot { element: only, which: 0 }), Some(None)).then_some(only)
    }

    /// Why the matrix is singular: a node that no voltage-fixing branch reaches from ground
    /// (floating), otherwise a loop of ideal voltage sources (short circuit).
    ///
    /// The branches are those of the frequency that failed: at 0 Hz a capacitor is no branch, so
    /// a node behind it floats; above, a capacitor, an inductor and an impedance connect. A
    /// series LC at resonance across a voltage source is a short circuit.
    pub(super) fn diagnose(&self, branches: &[Branch]) -> QuantusError {
        let mut reached = vec![false; self.index.len()];
        reached[self.index[&GROUND]] = true;
        loop {
            let mut grew = false;
            for branch in branches.iter().filter(|b| !matches!(b.kind, BranchKind::CurrentSource { .. })) {
                let (a, b) = (self.index[&branch.a], self.index[&branch.b]);
                if reached[a] != reached[b] {
                    reached[a] = true;
                    reached[b] = true;
                    grew = true;
                }
            }
            if !grew {
                break;
            }
        }
        // An internal node hangs between two nodes of its wire, so one of those floats as well.
        match reached[..self.circuit.nodes.len()].iter().position(|r| !r) {
            Some(n) => QuantusError::other(msg!("core.electro.solve.node_not_connected", self.circuit.nodes[n])),
            None => QuantusError::other(msg!("core.electro.solve.short_circuit")),
        }
    }
}

/// How many parameters of the circuit are missing, the frequencies of AC sources among them, not
/// counting the value of the only source of a linear circuit: that one is handled as a ratio.
pub(super) fn missing_parameters(circuit: &Circuit) -> Result<usize> {
    let model = Model::new(circuit)?;
    let missing = model.params.values().filter(|v| v.is_none()).count() + model.missing_frequency.len();
    let linear = !model.circuit.elements.iter().any(|e| matches!(e.kind, ElementKind::PowerLoad { .. }));
    Ok(missing - usize::from(linear && model.relative_source().is_some()))
}

/// Sets every real and imaginary part of a rounded harmonic to 0 that is below the tolerance of
/// the largest voltage, current or power of the harmonic: the residue of a value that is 0 or
/// real in theory, such as the active power of a capacitor.
fn settle(nodes: &mut [Value], elements: &mut [[Value; 3]], precision: usize) -> Result<()> {
    let tolerance = convergence_tolerance(precision)?;
    let size = |v: &Value| -> Value {
        let (re, im) = v.re_im().expect("a phasor is a + b·i");
        let abs = |x: Value| if x.is_negative().unwrap_or(false) { x.neg() } else { x };
        abs(re).add(&abs(im))
    };
    let largest = |values: &mut dyn Iterator<Item = &Value>| -> Result<Value> {
        let mut max = Value::zero();
        for v in values {
            let s = size(v);
            if !at_most(&s, &max)? {
                max = s;
            }
        }
        Ok(max)
    };
    let scales = [
        largest(&mut nodes.iter().chain(elements.iter().map(|e| &e[0])))?,
        largest(&mut elements.iter().map(|e| &e[1]))?,
        largest(&mut elements.iter().map(|e| &e[2]))?,
    ];
    let clean = |v: &Value, scale: &Value| -> Result<Value> {
        let (re, im) = v.re_im().expect("a phasor is a + b·i");
        let bound = tolerance.mul(scale);
        let keep = |x: Value| -> Result<Value> { Ok(if at_most(&magnitude(&x)?, &bound)? { Value::zero() } else { x }) };
        Ok(keep(re)?.add(&keep(im)?.mul(&Value::I)))
    };
    for v in nodes.iter_mut() {
        *v = clean(v, &scales[0])?;
    }
    for element in elements.iter_mut() {
        for (which, v) in element.iter_mut().enumerate() {
            *v = clean(v, &scales[which])?;
        }
    }
    Ok(())
}

/// `value`, of the form `a + b·i`, with both parts rounded to `digits` significant digits.
fn rounded(value: &Value, digits: usize) -> Result<Value> {
    let (re, im) = value.re_im().ok_or_else(|| QuantusError::other(format!("not a + b·i: {value}")))?;
    let part = |v: &Value| -> Result<Value> { Ok(Value::from_decimal(&v.decimal(digits)?)) };
    Ok(part(&re)?.add(&part(&im)?.mul(&Value::I)))
}

/// Whether the circuit has an AC source above 0 Hz, or one whose frequency is missing.
pub(super) fn has_ac(circuit: &Circuit) -> Result<bool> {
    let model = Model::new(circuit)?;
    Ok(!model.missing_frequency.is_empty() || model.frequencies()?.iter().any(|f| !f.is_zero()))
}

/// 10^-(precision + 4): how closely Newton's method converges, and results of two runs agree.
fn convergence_tolerance(precision: usize) -> Result<Value> {
    Value::int(10).pow(&Value::int(-(precision as i64 + 4)))
}

/// `|value|`, the modulus of a complex one. Moduli stay square roots, so they are compared with
/// [`at_most`], never with `==`.
pub(super) fn magnitude(value: &Value) -> Result<Value> {
    if value.contains_imaginary() {
        return value.modulus().ok_or_else(|| QuantusError::other(format!("not a + b·i: {value}")))?;
    }
    Ok(if value.is_negative()? { value.neg() } else { value.clone() })
}

/// `a ≤ b` for real values.
fn at_most(a: &Value, b: &Value) -> Result<bool> {
    let difference = a.sub(b);
    Ok(difference.is_zero() || difference.is_negative()?)
}

/// A missing value stays `None`; a given one is converted to `target` and must not be negative.
fn nonnegative(value: &Option<PhysicalQuantity>, target: &Unit, id: &str) -> Result<Option<Value>> {
    let Some(q) = value else { return Ok(None) };
    let q = q.to(target)?;
    if q.value.is_negative()? {
        return Err(QuantusError::other(msg!("core.electro.solve.value_must_not_negative")));
    }
    Ok(Some(q.value))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::electro::{Element, Material, Wire};

    fn q(value: i64, symbol: &str) -> Option<PhysicalQuantity> {
        Some(PhysicalQuantity::new(Value::int(value), unit(symbol)))
    }

    fn element(id: &str, a: u32, b: u32, kind: ElementKind) -> Element {
        Element { id: id.to_string(), a, b, kind }
    }

    fn resistor(id: &str, a: u32, b: u32, ohm: Option<i64>) -> Element {
        element(id, a, b, ElementKind::Resistor { r: ohm.and_then(|r| q(r, "Ω")) })
    }

    fn source(id: &str, a: u32, b: u32, volts: Option<i64>) -> Element {
        element(id, a, b, ElementKind::VoltageSource { u: volts.and_then(|u| q(u, "V")), internal_resistance: None, ac: None })
    }

    fn circuit(nodes: &[u32], elements: Vec<Element>) -> Circuit {
        Circuit { nodes: nodes.to_vec(), elements }
    }

    fn known(output: &Output) -> Value {
        match output {
            Output::Known(q) => q.value.clone(),
            other => panic!("expected a known value, got {other:?}"),
        }
    }

    fn node(solution: &Solution, id: u32) -> &Output {
        &solution.nodes.iter().find(|n| n.id == id).unwrap().voltage
    }

    fn result<'a>(solution: &'a Solution, id: &str) -> &'a ElementResult {
        solution.elements.iter().find(|e| e.id == id).unwrap()
    }

    fn cable(length: i64) -> Wire {
        Wire {
            material: Some(Material::Copper),
            length: q(length, "m"),
            area: Some(PhysicalQuantity::new(Value::int(2), unit("mm").pow(2))),
            ..Wire::default()
        }
    }

    /// 230 V, 100 m of 2 mm² copper out, 10 Ω load, 100 m back.
    fn reference(volts: Option<i64>) -> Circuit {
        circuit(
            &[0, 1, 2, 3],
            vec![
                source("U1", 1, 0, volts),
                element("W1", 1, 2, ElementKind::Wire(Box::new(cable(100)))),
                resistor("R1", 2, 3, Some(10)),
                element("W2", 3, 0, ElementKind::Wire(Box::new(cable(100)))),
            ],
        )
    }

    #[test]
    fn voltage_divider() {
        let c = circuit(&[0, 1, 2], vec![source("U1", 1, 0, Some(12)), resistor("R1", 1, 2, Some(1000)), resistor("R2", 2, 0, Some(2000))]);
        let s = solve(&c).unwrap();
        assert_eq!(known(node(&s, 1)), Value::int(12));
        assert_eq!(known(node(&s, 2)), Value::int(8));
        assert_eq!(known(&result(&s, "R1").current), Value::ratio(4, 1000));
        assert_eq!(known(&result(&s, "R1").power), Value::ratio(16, 1000));
        // The source delivers: negative current and power.
        assert_eq!(known(&result(&s, "U1").current), Value::ratio(-4, 1000));
        assert_eq!(known(&result(&s, "U1").power), Value::ratio(-48, 1000));
    }

    #[test]
    fn a_consumer_drawn_backwards_counts_along_its_current() {
        let c = circuit(&[0, 1, 2], vec![source("U1", 1, 0, Some(12)), resistor("R1", 2, 1, Some(1000)), resistor("R2", 0, 2, Some(2000))]);
        let s = solve(&c).unwrap();
        assert_eq!(known(&result(&s, "R1").voltage), Value::int(4));
        assert_eq!(known(&result(&s, "R1").current), Value::ratio(4, 1000));
        assert_eq!(known(&result(&s, "R2").voltage), Value::int(8));
        assert_eq!(known(&result(&s, "R2").power), Value::ratio(32, 1000));
        // A source stays from `a` to `b`.
        assert_eq!(known(&result(&s, "U1").current), Value::ratio(-4, 1000));
    }

    #[test]
    fn the_reference_cable() {
        let s = solve(&reference(Some(230))).unwrap();
        // 230 · 0.86 / (1.72 + 10)
        let drop = known(&result(&s, "W1").voltage).add(&known(&result(&s, "W2").voltage));
        assert_eq!(drop, Value::ratio(9890, 293));
        assert_eq!(drop.decimal(4).unwrap().to_plain_string(), "33.75");
        assert_eq!(known(&result(&s, "R1").current), Value::ratio(5750, 293));
        assert_eq!(result(&s, "W1").notes, vec!["at 20 °C".to_string()]);
    }

    #[test]
    fn without_a_source_the_drop_is_relative() {
        let s = solve(&reference(None)).unwrap();
        let wires = |id| match &result(&s, id).voltage {
            Output::Relative { value, source } => {
                assert_eq!(source, "U1");
                value.dimensionless_value().unwrap()
            }
            other => panic!("expected a ratio, got {other:?}"),
        };
        let relative = wires("W1").add(&wires("W2"));
        assert_eq!(relative, Value::ratio(43, 293));
        assert_eq!(relative.decimal(3).unwrap().to_plain_string(), "0.147");
        // Currents are in S per volt, power needs the voltage.
        assert!(matches!(&result(&s, "R1").current, Output::Relative { value, .. } if value.unit.to_string() == "S"));
        assert_eq!(result(&s, "R1").power, Output::Unknown(Reason::MissingSource { id: "U1".into(), current: false }));
        assert_eq!(Reason::MissingSource { id: "U1".into(), current: false }.text(), "the supply voltage is missing");
        // The reference potential is known whatever the source.
        assert_eq!(known(node(&s, 0)), Value::zero());
    }

    #[test]
    fn a_missing_resistor_is_named() {
        let c = circuit(&[0, 1, 2], vec![source("U1", 1, 0, Some(12)), resistor("R1", 1, 2, None), resistor("R2", 2, 0, Some(2000))]);
        let s = solve(&c).unwrap();
        assert_eq!(known(node(&s, 1)), Value::int(12));
        assert_eq!(node(&s, 2), &Output::Unknown(Reason::DependsOn(vec!["R1".into()])));
        assert_eq!(Reason::DependsOn(vec!["R1".into(), "R2".into()]).text(), "depends on R1, R2");
    }

    #[test]
    fn what_a_missing_resistor_cannot_change_stays_known() {
        // R2 is in parallel with the ideal source: its value changes nothing about the divider.
        let c = circuit(
            &[0, 1, 2],
            vec![source("U1", 1, 0, Some(12)), resistor("R2", 1, 0, None), resistor("R3", 1, 2, Some(1)), resistor("R4", 2, 0, Some(1))],
        );
        let s = solve(&c).unwrap();
        assert_eq!(known(node(&s, 2)), Value::int(6));
        assert_eq!(known(&result(&s, "R3").current), Value::int(6));
        assert!(matches!(result(&s, "R2").current, Output::Unknown(_)));
    }

    #[test]
    fn a_balanced_bridge_has_no_voltage_across_it() {
        let c = circuit(
            &[0, 1, 2, 3],
            vec![
                source("U1", 1, 0, Some(10)),
                resistor("R1", 1, 2, Some(100)),
                resistor("R2", 2, 0, Some(200)),
                resistor("R3", 1, 3, Some(300)),
                resistor("R4", 3, 0, Some(600)),
                resistor("R5", 2, 3, Some(50)),
            ],
        );
        let s = solve(&c).unwrap();
        assert!(known(&result(&s, "R5").voltage).is_zero());
        assert!(known(&result(&s, "R5").current).is_zero());
    }

    #[test]
    fn kirchhoff_and_the_power_balance_hold_exactly() {
        let c = circuit(
            &[0, 1, 2, 3],
            vec![
                source("U1", 1, 0, Some(10)),
                resistor("R1", 1, 2, Some(100)),
                resistor("R2", 2, 0, Some(230)),
                resistor("R3", 1, 3, Some(310)),
                resistor("R4", 3, 0, Some(670)),
                resistor("R5", 2, 3, Some(50)),
                element("I1", 3, 2, ElementKind::CurrentSource { i: Some(PhysicalQuantity::new(Value::ratio(1, 100), unit("A"))), internal_conductance: None, ac: None }),
            ],
        );
        let s = solve(&c).unwrap();
        for id in [0u32, 1, 2, 3] {
            let mut sum = Value::zero();
            for (e, r) in c.elements.iter().zip(&s.elements) {
                if e.a == id {
                    sum = sum.add(&known(&r.current));
                }
                if e.b == id {
                    sum = sum.sub(&known(&r.current));
                }
            }
            assert!(sum.is_zero(), "currents at node {id} do not cancel");
        }
        let total = s.elements.iter().fold(Value::zero(), |sum, r| sum.add(&known(&r.power)));
        assert!(total.is_zero());
    }

    #[test]
    fn a_current_source_and_internal_resistance() {
        let c = circuit(
            &[0, 1],
            vec![element("I1", 1, 0, ElementKind::CurrentSource { i: q(-2, "A"), internal_conductance: None, ac: None }), resistor("R1", 1, 0, Some(1000))],
        );
        assert_eq!(known(node(&solve(&c).unwrap(), 1)), Value::int(2000));

        // 12 V behind 2 Ω into 4 Ω.
        let c = circuit(
            &[0, 1],
            vec![
                element("U1", 1, 0, ElementKind::VoltageSource { u: q(12, "V"), internal_resistance: q(2, "Ω"), ac: None }),
                resistor("R1", 1, 0, Some(4)),
            ],
        );
        let s = solve(&c).unwrap();
        assert_eq!(known(node(&s, 1)), Value::int(8));
        assert_eq!(known(&result(&s, "U1").current), Value::int(-2));
    }

    #[test]
    fn a_potentiometer_splits_its_track() {
        let pot = |position: Option<Value>| {
            circuit(
                &[0, 1, 2],
                vec![
                    source("U1", 1, 0, Some(12)),
                    element("P1", 1, 0, ElementKind::Potentiometer { wiper: 2, r_total: q(10_000, "Ω"), position }),
                ],
            )
        };
        let s = solve(&pot(Some(Value::ratio(1, 4)))).unwrap();
        assert_eq!(known(node(&s, 2)), Value::int(9));
        assert_eq!(known(&result(&s, "P1").power), Value::ratio(144, 10_000));
        // At the end of the track the wiper is the terminal.
        let s = solve(&pot(Some(Value::zero()))).unwrap();
        assert_eq!(known(node(&s, 2)), Value::int(12));
        assert!(solve(&pot(Some(Value::int(2)))).is_err());
        let s = solve(&pot(None)).unwrap();
        assert_eq!(node(&s, 2), &Output::Unknown(Reason::DependsOn(vec!["P1".into()])));
    }

    #[test]
    fn an_ideal_wire_has_current_and_no_drop() {
        let c = circuit(
            &[0, 1, 2],
            vec![source("U1", 1, 0, Some(5)), element("W1", 1, 2, ElementKind::Wire(Box::default())), resistor("R1", 2, 0, Some(5))],
        );
        let s = solve(&c).unwrap();
        assert!(known(&result(&s, "W1").voltage).is_zero());
        assert_eq!(known(&result(&s, "W1").current), Value::int(1));
        assert!(result(&s, "W1").notes.is_empty());
    }

    #[test]
    fn errors_are_named() {
        let short = circuit(&[0, 1], vec![source("U1", 1, 0, Some(5)), element("W1", 1, 0, ElementKind::Wire(Box::default()))]);
        assert_eq!(solve(&short).unwrap_err().to_string(), "short circuit");

        let floating = circuit(&[0, 1, 2], vec![source("U1", 1, 0, Some(5)), resistor("R1", 1, 0, Some(5))]);
        assert_eq!(solve(&floating).unwrap_err().to_string(), "Node 2 is not connected");

        let wrong = circuit(&[0, 1], vec![element("R1", 1, 0, ElementKind::Resistor { r: q(5, "V") })]);
        assert!(solve(&wrong).is_err());
        let negative = circuit(&[0, 1], vec![resistor("R1", 1, 0, Some(-5))]);
        assert!(solve(&negative).is_err());
        let missing = circuit(&[0], vec![resistor("R1", 1, 0, Some(5))]);
        assert_eq!(solve(&missing).unwrap_err().to_string(), "Element R1 uses the unknown node 1.");
        assert!(solve(&circuit(&[1], vec![])).is_err());
    }

    fn load(id: &str, a: u32, b: u32, watts: Option<i64>) -> Element {
        element(id, a, b, ElementKind::PowerLoad { p: watts.and_then(|p| q(p, "W")) })
    }

    /// A source of `volts` behind a 1 Ω resistor driving a load of `watts`.
    fn loaded(volts: Option<i64>, watts: Option<i64>) -> Circuit {
        circuit(&[0, 1, 2], vec![source("U1", 1, 0, volts), resistor("R1", 1, 2, Some(1)), load("L1", 2, 0, watts)])
    }

    fn close(value: &Value, expected: i64, digits: usize) -> bool {
        let tolerance = Value::int(10).pow(&Value::int(-(digits as i64))).unwrap();
        at_most(&magnitude(&value.sub(&Value::int(expected))).unwrap(), &tolerance).unwrap()
    }

    #[test]
    fn a_power_load_takes_the_upper_root() {
        // V² − 10·V + 9 = 0: 9 V at 1 A, not the root at 1 V and 9 A.
        let s = solve(&loaded(Some(10), Some(9))).unwrap();
        assert!(close(&known(node(&s, 2)), 9, 40));
        assert!(close(&known(&result(&s, "L1").current), 1, 40));
        assert_eq!(known(&result(&s, "L1").power), Value::int(9));
        assert!(close(&known(&result(&s, "R1").voltage), 1, 40));
    }

    #[test]
    fn a_power_load_on_the_reference_cable() {
        let mut c = reference(Some(230));
        c.elements[2] = load("L1", 2, 3, Some(2000));
        let s = solve(&c).unwrap();
        // Voltage times current at the load is 2000 W, and what is left of 230 V drops over the cable.
        let v = known(&result(&s, "L1").voltage);
        let i = known(&result(&s, "L1").current);
        assert_eq!(v.mul(&i), Value::int(2000));
        let cable = known(&result(&s, "W1").voltage).add(&known(&result(&s, "W2").voltage));
        let rest = Value::int(230).sub(&v).sub(&cable);
        assert!(close(&rest, 0, 40));
        assert!(close(&cable.sub(&i.mul(&Value::ratio(43, 25))), 0, 40));
        assert_eq!(v.decimal(6).unwrap().to_plain_string(), "213.919");
        assert_eq!(result(&s, "W1").notes, vec!["at 20 °C".to_string()]);
    }

    #[test]
    fn kirchhoff_and_the_power_balance_hold_with_a_power_load() {
        let s = solve(&loaded(Some(10), Some(9))).unwrap();
        let total = s.elements.iter().fold(Value::zero(), |sum, r| sum.add(&known(&r.power)));
        assert!(close(&total, 0, 40));
        let current = |id| known(&result(&s, id).current);
        assert!(close(&current("U1").add(&current("R1")), 0, 40));
        assert!(close(&current("R1").sub(&current("L1")), 0, 40));
    }

    #[test]
    fn the_precision_sets_how_far_the_load_converges() {
        let s = solve_at(&loaded(Some(10), Some(9)), 5).unwrap();
        assert!(close(&known(node(&s, 2)), 9, 4));
    }

    #[test]
    fn a_load_that_is_too_large_has_no_solution() {
        // The most this source and resistor can deliver is 25 W.
        for watts in [26, 30, 1000] {
            assert_eq!(solve(&loaded(Some(10), Some(watts))).unwrap_err().to_string(), "no solution: the load is too large");
        }
        assert!(solve(&loaded(Some(10), Some(24))).is_ok());
        // The load is pushed backwards by a reversed source.
        assert_eq!(solve(&loaded(Some(-10), Some(9))).unwrap_err().to_string(), "no solution: the load is too large");
    }

    #[test]
    fn a_load_at_the_limit_does_not_converge() {
        // At exactly 25 W the root is a double one and Newton's method only halves the error.
        assert_eq!(solve(&loaded(Some(10), Some(25))).unwrap_err().to_string(), "did not converge");
    }

    #[test]
    fn a_load_without_power_is_an_open_circuit() {
        let s = solve(&loaded(Some(10), Some(0))).unwrap();
        assert_eq!(known(node(&s, 2)), Value::int(10));
        assert!(known(&result(&s, "L1").current).is_zero());
    }

    #[test]
    fn a_power_load_does_not_scale_with_a_missing_source() {
        let s = solve(&loaded(None, Some(9))).unwrap();
        assert_eq!(known(node(&s, 0)), Value::zero());
        let missing = Output::Unknown(Reason::MissingSource { id: "U1".into(), current: false });
        assert_eq!(node(&s, 2), &missing);
        assert_eq!(result(&s, "R1").current, missing);
    }

    #[test]
    fn a_missing_value_next_to_a_power_load_is_named() {
        // The load's power is unknown; the source is not.
        let s = solve(&loaded(Some(10), None)).unwrap();
        assert_eq!(known(node(&s, 1)), Value::int(10));
        assert_eq!(node(&s, 2), &Output::Unknown(Reason::DependsOn(vec!["L1".into()])));

        // A resistor that the load current does not pass changes nothing about the load.
        let mut c = loaded(Some(10), Some(9));
        c.elements.push(resistor("R2", 1, 0, None));
        let s = solve(&c).unwrap();
        assert!(close(&known(node(&s, 2)), 9, 40));
        assert!(matches!(result(&s, "R2").current, Output::Unknown(_)));
    }

    fn ac_source(id: &str, a: u32, b: u32, volts: i64, hertz: Option<i64>) -> Element {
        let ac = crate::electro::Ac { frequency: hertz.and_then(|f| q(f, "Hz")), phase: None };
        element(id, a, b, ElementKind::VoltageSource { u: q(volts, "V"), internal_resistance: None, ac: Some(ac) })
    }

    fn ohms(re: i64, im: i64) -> Option<PhysicalQuantity> {
        Some(PhysicalQuantity::new(Value::int(re).add(&Value::int(im).mul(&Value::I)), unit("Ω")))
    }

    #[test]
    fn the_frequencies_are_distinct_and_ascending() {
        let c = circuit(
            &[0, 1, 2, 3],
            vec![
                ac_source("V1", 1, 0, 1, Some(1000)),
                ac_source("V2", 2, 1, 1, Some(50)),
                source("V3", 3, 2, Some(1)),
                ac_source("V4", 3, 0, 1, Some(50)),
                ac_source("V5", 3, 0, 1, Some(0)),
                ac_source("V6", 3, 0, 1, None),
            ],
        );
        let model = Model::new(&c).unwrap();
        assert_eq!(model.frequencies().unwrap(), vec![Value::zero(), Value::int(50), Value::int(1000)]);
        assert_eq!(model.missing_frequency, vec![5]);
        assert_eq!(Model::new(&circuit(&[0], vec![])).unwrap().frequencies().unwrap(), vec![Value::zero()]);
    }

    #[test]
    fn the_phase_is_kept_in_radians_and_dropped_at_0_hz() {
        let phased = |hertz| {
            let ac = crate::electro::Ac { frequency: q(hertz, "Hz"), phase: q(2, "rad") };
            circuit(&[0, 1], vec![element("V1", 1, 0, ElementKind::VoltageSource { u: q(1, "V"), internal_resistance: None, ac: Some(ac) })])
        };
        assert_eq!(Model::new(&phased(50)).unwrap().phase, vec![Value::int(2)]);
        assert_eq!(Model::new(&phased(0)).unwrap().phase, vec![Value::zero()]);
    }

    #[test]
    fn an_impedance_with_negative_resistance_is_refused() {
        let c = |z| circuit(&[0, 1], vec![ac_source("V1", 1, 0, 1, Some(50)), element("Z1", 1, 0, ElementKind::Impedance { z })]);
        assert_eq!(
            solve(&c(ohms(-3, 4))).unwrap_err().to_string(),
            "The real part of the impedance of Z1 must not be negative."
        );
        assert!(Model::new(&c(ohms(0, -4))).is_ok());
        let farads = circuit(&[0, 1], vec![element("C1", 1, 0, ElementKind::Capacitor { c: q(-1, "F") })]);
        assert!(Model::new(&farads).is_err());
    }

    /// The values of a model whose parameters are all given.
    fn given(model: &Model) -> BTreeMap<Slot, Value> {
        model.params.iter().map(|(s, v)| (*s, v.clone().expect("every parameter given"))).collect()
    }

    /// |a − b| below 10^−digits.
    fn near(a: &Value, b: &Value, digits: i64) -> bool {
        let d = a.sub(b);
        let (re, im) = d.re_im().unwrap();
        let size = re.mul(&re).add(&im.mul(&im));
        at_most(&size, &Value::int(10).pow(&Value::int(-2 * digits)).unwrap()).unwrap()
    }

    /// 1 V at 50 Hz into 1 kΩ and C = 1/(2π·50·1000) F to ground: the corner of the low-pass.
    fn rc_lowpass() -> Circuit {
        let c = Value::one().div(&Value::int(100_000).mul(&Value::Pi)).unwrap();
        circuit(
            &[0, 1, 2],
            vec![
                ac_source("V1", 1, 0, 1, Some(50)),
                resistor("R1", 1, 2, Some(1000)),
                element("C1", 2, 0, ElementKind::Capacitor { c: Some(PhysicalQuantity::new(c, unit("F"))) }),
            ],
        )
    }

    #[test]
    fn one_harmonic_is_solved_with_admittances() {
        let c = rc_lowpass();
        let model = Model::new(&c).unwrap();
        let run = model.run_linear(&given(&model), &HashMap::new(), &Value::int(50), None, 50).unwrap();
        // U_C = 1/(1 + i) = (1 − i)/2, I = U_C·iωC = (1 + i)/2000.
        assert!(near(&run.nodes[2], &Value::ratio(1, 2).sub(&Value::ratio(1, 2).mul(&Value::I)), 50));
        assert!(near(&run.elements[2][1], &Value::ratio(1, 2000).add(&Value::ratio(1, 2000).mul(&Value::I)), 50));
        // S_C = U·I* = −i/2000: reactive only. The source delivers S = −(1 − i)/2000.
        assert!(near(&run.elements[2][2], &Value::ratio(-1, 2000).mul(&Value::I), 50));
        assert!(near(&run.elements[0][2], &Value::ratio(-1, 2000).add(&Value::ratio(1, 2000).mul(&Value::I)), 50));
        // At 0 Hz the capacitor is open, and the 50 Hz source is switched off.
        let run = model.run_linear(&given(&model), &HashMap::new(), &Value::zero(), None, 50).unwrap();
        assert!(run.nodes.iter().all(Value::is_zero));
    }

    #[test]
    fn the_float_solve_agrees_with_the_exact_one() {
        let c = rc_lowpass();
        let model = Model::new(&c).unwrap();
        let exact = model.run_linear(&given(&model), &HashMap::new(), &Value::int(50), None, 30).unwrap();
        let branches = model.lower(&given(&model), &HashMap::new(), &Value::int(50), None).unwrap();
        let float = model.solve_float(&branches, 50.0).unwrap().expect("the low-pass is regular");
        assert_eq!(float.nodes.len(), exact.nodes.len());
        for (got, want) in float.nodes.iter().zip(&exact.nodes) {
            let want = C64::from_value(want).unwrap();
            assert!((*got - want).abs() <= 1e-12, "{got:?} against {want:?}");
        }
        // Voltage and current of every element, the source's from its row in the system.
        for ((u, i), want) in float.elements.iter().zip(&exact.elements) {
            for (got, want) in [(u, &want[0]), (i, &want[1])] {
                let want = C64::from_value(want).unwrap();
                assert!((*got - want).abs() <= 1e-12, "{got:?} against {want:?}");
            }
        }
        // U_C = (1 − i)/2 at the corner, and the source drives −(1 + i)/2000 from a to b.
        assert!((float.nodes[2] - C64::new(0.5, -0.5)).abs() <= 1e-12);
        assert!((float.elements[0].1 - C64::new(-0.0005, -0.0005)).abs() <= 1e-15);
    }

    #[test]
    fn the_float_solve_finds_a_singular_network() {
        // L = 1 H and C = 1 F in series across a source at their resonance, ω = 1.
        let f = Value::one().div(&Value::int(2).mul(&Value::Pi)).unwrap();
        let ac = crate::electro::Ac { frequency: Some(PhysicalQuantity::new(f.clone(), unit("Hz"))), phase: None };
        let c = circuit(
            &[0, 1, 2],
            vec![
                element("V1", 1, 0, ElementKind::VoltageSource { u: q(1, "V"), internal_resistance: None, ac: Some(ac) }),
                element("L1", 1, 2, ElementKind::Inductor { l: q(1, "H") }),
                element("C1", 2, 0, ElementKind::Capacitor { c: q(1, "F") }),
            ],
        );
        let model = Model::new(&c).unwrap();
        let branches = model.lower(&given(&model), &HashMap::new(), &f, None).unwrap();
        assert_eq!(model.solve_float(&branches, 1.0 / (2.0 * std::f64::consts::PI)).unwrap(), None);
        // Away from the resonance it is regular: U_C = 1/(1 − ω²LC) = −1/3 at ω = 2.
        let voltages = model.solve_float(&branches, 1.0 / std::f64::consts::PI).unwrap().unwrap().nodes;
        assert!((voltages[2] - C64::from(-1.0 / 3.0)).abs() <= 1e-12);
    }

    #[test]
    fn a_node_behind_a_capacitor_floats_at_dc_only() {
        // A DC and a 50 Hz source in series, then a capacitor to node 3 and a resistor to ground.
        let c = circuit(
            &[0, 1, 2, 3, 4],
            vec![
                source("V1", 1, 0, Some(1)),
                ac_source("V2", 2, 1, 1, Some(50)),
                element("C1", 2, 3, ElementKind::Capacitor { c: q(1, "F") }),
                element("C2", 3, 4, ElementKind::Capacitor { c: q(1, "F") }),
                resistor("R1", 4, 0, Some(1)),
            ],
        );
        let model = Model::new(&c).unwrap();
        let error = |f: i64| model.run_linear(&given(&model), &HashMap::new(), &Value::int(f), None, 20).err().map(|e| e.to_string());
        assert_eq!(error(0), Some("Node 3 is not connected".to_string()));
        assert_eq!(error(50), None);
    }

    #[test]
    fn a_series_lc_at_resonance_shorts_the_source() {
        // ω = 1/√(LC) at f = 1/(2π) Hz for L = 1 H and C = 1 F.
        let f = Value::one().div(&Value::int(2).mul(&Value::Pi)).unwrap();
        let ac = crate::electro::Ac { frequency: Some(PhysicalQuantity::new(f.clone(), unit("Hz"))), phase: None };
        let c = circuit(
            &[0, 1, 2],
            vec![
                element("V1", 1, 0, ElementKind::VoltageSource { u: q(1, "V"), internal_resistance: None, ac: Some(ac) }),
                element("L1", 1, 2, ElementKind::Inductor { l: q(1, "H") }),
                element("C1", 2, 0, ElementKind::Capacitor { c: q(1, "F") }),
            ],
        );
        let model = Model::new(&c).unwrap();
        let error = model.run_linear(&given(&model), &HashMap::new(), &f, None, 20).err().map(|e| e.to_string());
        assert_eq!(error, Some("short circuit".to_string()));
    }

    #[test]
    fn the_magnitude_of_a_phasor_is_its_modulus() {
        let z = Value::int(3).add(&Value::int(-4).mul(&Value::I));
        assert_eq!(magnitude(&z).unwrap(), Value::int(5));
        let root = magnitude(&Value::one().add(&Value::I)).unwrap();
        assert!(at_most(&root, &Value::ratio(1415, 1000)).unwrap() && !at_most(&root, &Value::ratio(1414, 1000)).unwrap());
        assert_eq!(magnitude(&Value::int(-2)).unwrap(), Value::int(2));
    }

    fn phasor(output: &Output) -> Value {
        match output {
            Output::Known(q) => q.value.clone(),
            Output::Relative { value, .. } => value.value.clone(),
            other => panic!("expected a value, got {other:?}"),
        }
    }

    fn capacitor(id: &str, a: u32, b: u32, farads: Option<i64>) -> Element {
        element(id, a, b, ElementKind::Capacitor { c: farads.and_then(|c| q(c, "F")) })
    }

    #[test]
    fn a_capacitor_is_open_at_dc() {
        let c = circuit(&[0, 1, 2], vec![source("V1", 1, 0, Some(12)), resistor("R1", 1, 2, Some(1000)), capacitor("C1", 2, 0, Some(1))]);
        let s = solve(&c).unwrap();
        assert_eq!(known(node(&s, 2)), Value::int(12));
        assert!(known(&result(&s, "C1").current).is_zero());
        // A DC circuit has no reactive and apparent power, and no list of harmonics.
        assert_eq!(result(&s, "C1").reactive, Output::Absent);
        assert_eq!(result(&s, "C1").apparent, Output::Absent);
        assert!(result(&s, "C1").harmonics.is_empty());
        assert_eq!(s.frequencies, vec![PhysicalQuantity::new(Value::zero(), unit("Hz"))]);
    }

    #[test]
    fn an_inductor_is_a_short_at_dc() {
        let c = circuit(
            &[0, 1, 2],
            vec![source("V1", 1, 0, Some(10)), resistor("R1", 1, 2, Some(5)), element("L1", 2, 0, ElementKind::Inductor { l: q(1, "H") })],
        );
        let s = solve(&c).unwrap();
        assert_eq!(known(&result(&s, "L1").current), Value::int(2));
        assert!(known(&result(&s, "L1").voltage).is_zero());
        // An impedance is its real part.
        let c = circuit(&[0, 1], vec![source("V1", 1, 0, Some(10)), element("Z1", 1, 0, ElementKind::Impedance { z: ohms(5, 7) })]);
        assert_eq!(known(&result(&solve(&c).unwrap(), "Z1").current), Value::int(2));
    }

    #[test]
    fn an_rc_lowpass_at_its_corner_has_half_the_power() {
        let s = solve(&rc_lowpass()).unwrap();
        let u = phasor(&result(&s, "C1").voltage);
        // |U_C|² = U²/2, and U_C lags by 45°.
        let (re, im) = u.re_im().unwrap();
        assert!(near(&re.mul(&re).add(&im.mul(&im)), &Value::ratio(1, 2), 50));
        let angle = u.argument().unwrap().unwrap();
        let quarter = Value::Pi.div(&Value::int(4)).unwrap();
        assert!(near(&angle.add(&quarter).decimal(60).map(|d| Value::from_decimal(&d)).unwrap(), &Value::zero(), 50));
        // The resistor takes U²/(2R) of active power; the capacitor none, only reactive.
        assert!(near(&known(&result(&s, "R1").power), &Value::ratio(1, 2000), 50));
        assert!(known(&result(&s, "C1").power).is_zero());
        assert!(near(&known(&result(&s, "C1").reactive), &Value::ratio(-1, 2000), 50));
        let apparent = known(&result(&s, "C1").apparent);
        assert!(near(&apparent.mul(&apparent), &Value::ratio(1, 2000 * 2000), 60));
        assert_eq!(s.frequencies, vec![PhysicalQuantity::new(Value::int(50), unit("Hz"))]);
    }

    #[test]
    fn kirchhoff_and_the_complex_power_balance_hold_per_harmonic() {
        let c = circuit(
            &[0, 1, 2, 3, 4],
            vec![
                source("V1", 1, 0, Some(10)),
                ac_source("V2", 2, 1, 5, Some(50)),
                resistor("R1", 2, 3, Some(100)),
                capacitor("C1", 3, 0, Some(1)),
                element("L1", 3, 4, ElementKind::Inductor { l: q(1, "H") }),
                resistor("R2", 4, 0, Some(330)),
                element("Z1", 2, 4, ElementKind::Impedance { z: ohms(47, -20) }),
            ],
        );
        let s = solve(&c).unwrap();
        assert_eq!(s.frequencies.len(), 2);
        // The sum of S = P + iQ over all elements is 0 in each harmonic, up to the rounding.
        for k in 0..2 {
            let mut total = Value::zero();
            for r in &s.elements {
                let h = &r.harmonics[k];
                total = total.add(&known(&h.power));
                if let Output::Known(q) = &h.reactive {
                    total = total.add(&q.value.mul(&Value::I));
                }
            }
            assert!(near(&total, &Value::zero(), 45), "harmonic {k}: {total}");
        }
        // Kirchhoff at one harmonic, without the DC source: nothing is turned at AC, so the
        // currents are the phasors as drawn.
        let mut single = c.clone();
        single.elements[0] = resistor("R0", 1, 0, Some(0));
        let s = solve(&single).unwrap();
        for id in [1u32, 2, 3, 4] {
            let mut sum = Value::zero();
            for (e, r) in single.elements.iter().zip(&s.elements) {
                if e.a == id {
                    sum = sum.add(&phasor(&r.current));
                }
                if e.b == id {
                    sum = sum.sub(&phasor(&r.current));
                }
            }
            assert!(near(&sum, &Value::zero(), 45), "currents at node {id} do not cancel: {sum}");
        }
    }

    #[test]
    fn a_dc_bias_and_a_signal_add_up() {
        // 3 V DC and 4 V at 50 Hz in series over R1; R2 behind a coupling capacitor sees only
        // the signal.
        let c = circuit(
            &[0, 1, 2, 3],
            vec![
                source("V1", 1, 0, Some(3)),
                ac_source("V2", 2, 1, 4, Some(50)),
                resistor("R1", 2, 0, Some(1)),
                capacitor("C1", 2, 3, Some(1)),
                resistor("R2", 3, 0, Some(1000)),
            ],
        );
        let s = solve(&c).unwrap();
        let r1 = result(&s, "R1");
        assert_eq!(known(&r1.voltage), Value::int(5));
        let hz = |f| PhysicalQuantity::new(Value::int(f), unit("Hz"));
        assert_eq!(r1.harmonics.iter().map(|h| h.frequency.clone()).collect::<Vec<_>>(), vec![hz(0), hz(50)]);
        assert_eq!(known(&r1.harmonics[0].voltage), Value::int(3));
        assert!(near(&known(&r1.harmonics[1].voltage), &Value::int(4), 50));
        assert_eq!(r1.harmonics[0].reactive, Output::Absent);
        // P = 9 W + 16 W, and S = U·I.
        assert!(near(&known(&r1.power), &Value::int(25), 50));
        assert!(near(&known(&r1.apparent), &Value::int(25), 50));
        // No DC through the capacitor: R2's total is its 50 Hz part.
        let r2 = result(&s, "R2");
        assert!(known(&r2.harmonics[0].voltage).is_zero());
        let signal = phasor(&r2.harmonics[1].voltage);
        let (re, im) = signal.re_im().unwrap();
        let total = known(&r2.voltage);
        assert!(near(&total.mul(&total), &re.mul(&re).add(&im.mul(&im)), 45));
        // The node voltages add up the same way.
        let n2 = &s.nodes.iter().find(|n| n.id == 2).unwrap();
        assert_eq!(known(&n2.voltage), Value::int(5));
        assert_eq!(n2.harmonics.len(), 2);
    }

    #[test]
    fn an_ac_source_without_a_frequency_leaves_everything_unknown() {
        let c = circuit(&[0, 1, 2], vec![ac_source("V1", 1, 0, 1, None), resistor("R1", 1, 2, Some(1)), capacitor("C1", 2, 0, Some(1))]);
        let s = solve(&c).unwrap();
        let missing = Output::Unknown(Reason::MissingFrequency(vec!["V1".into()]));
        assert_eq!(known(node(&s, 0)), Value::zero());
        assert_eq!(node(&s, 2), &missing);
        assert_eq!(result(&s, "R1").current, missing);
        assert_eq!(result(&s, "C1").reactive, missing);
        assert_eq!(Reason::MissingFrequency(vec!["V1".into()]).text(), "the frequency of V1 is missing");
    }

    #[test]
    fn a_power_load_next_to_an_ac_source_is_refused() {
        let c = circuit(&[0, 1, 2], vec![ac_source("V1", 1, 0, 10, Some(50)), resistor("R1", 1, 2, Some(1)), load("L1", 2, 0, Some(9))]);
        assert_eq!(solve(&c).unwrap_err().to_string(), "A constant-power load cannot be combined with an AC source.");
    }

    #[test]
    fn a_missing_capacitance_is_named() {
        let mut c = rc_lowpass();
        c.elements[2] = capacitor("C1", 2, 0, None);
        let s = solve(&c).unwrap();
        assert!(near(&known(node(&s, 1)), &Value::one(), 50));
        let depends = Output::Unknown(Reason::DependsOn(vec!["C1".into()]));
        assert_eq!(node(&s, 2), &depends);
        assert_eq!(result(&s, "R1").current, depends);
        assert_eq!(result(&s, "C1").reactive, depends);
    }

    /// A wire of 1 m with R = `ohms` and the given L' in H/m and C' in F/m.
    fn pi_wire(id: &str, a: u32, b: u32, ohms: i64, l: Value, c: Value) -> Element {
        let per_metre = |symbol: &str| unit(symbol).divide(&unit("m"));
        let wire = Wire {
            length: q(1, "m"),
            r_override: q(ohms, "Ω"),
            l_per_m: Some(PhysicalQuantity::new(l, per_metre("H"))),
            c_per_m: Some(PhysicalQuantity::new(c, per_metre("F"))),
            ..Wire::default()
        };
        element(id, a, b, ElementKind::Wire(Box::new(wire)))
    }

    /// |x|².
    fn squared(x: &Value) -> Value {
        let (re, im) = x.re_im().unwrap();
        re.mul(&re).add(&im.mul(&im))
    }

    #[test]
    fn a_cable_with_inductance_drops_more_at_50_hz() {
        // 10 V over a cable of 1 Ω and ωL = 4 Ω and a 2 Ω load: |Z| = √((1 + 2)² + 4²) = 5 Ω.
        let l = Value::int(4).div(&Value::int(100).mul(&Value::Pi)).unwrap();
        let cable = |source: Element| {
            circuit(&[0, 1, 2], vec![source, pi_wire("W1", 1, 2, 1, l.clone(), Value::zero()), resistor("R1", 2, 0, Some(2))])
        };
        let s = solve(&cable(ac_source("V1", 1, 0, 10, Some(50)))).unwrap();
        let wire = result(&s, "W1");
        // |I| = 2 A, |U_W| = 2·√(1² + 4²).
        assert!(near(&squared(&known(&wire.current)), &Value::int(4), 45));
        assert!(near(&squared(&known(&wire.voltage)), &Value::int(68), 45));
        assert!(near(&known(&wire.power), &Value::int(4), 45));
        assert!(near(&known(&wire.reactive), &Value::int(16), 45));
        assert!(near(&squared(&known(node(&s, 2))), &Value::int(16), 45));
        // The internal node stays inside.
        assert_eq!(s.nodes.len(), 3);
        // At DC only the resistance drops: 10 V · 1/3.
        let s = solve(&cable(source("V1", 1, 0, Some(10)))).unwrap();
        assert_eq!(known(&result(&s, "W1").voltage), Value::ratio(10, 3));
    }

    #[test]
    fn a_cable_capacitance_draws_current_without_a_load() {
        // 10 V at 50 Hz into an open cable of 1 Ω with ωC/2 = 1 S: the C/2 at the source takes
        // 10·i A, the far one 10/(1 − i) = 5 + 5i A through the resistance.
        let c = Value::int(2).div(&Value::int(100).mul(&Value::Pi)).unwrap();
        let open = circuit(&[0, 1, 2], vec![ac_source("V1", 1, 0, 10, Some(50)), pi_wire("W1", 1, 2, 1, Value::zero(), c)]);
        let s = solve(&open).unwrap();
        // |5 + 15i|² = 250, at the source and into the cable.
        assert!(near(&squared(&known(&result(&s, "V1").current)), &Value::int(250), 45));
        let wire = result(&s, "W1");
        assert!(near(&squared(&known(&wire.current)), &Value::int(250), 45));
        // P = |5 + 5i|²·1 Ω = 50 W; Q = −(|10i|² + |5 + 5i|²) = −150 var.
        assert!(near(&known(&wire.power), &Value::int(50), 45));
        assert!(near(&known(&wire.reactive), &Value::int(-150), 45));
        assert_eq!(wire.notes, vec!["C' is taken against ground".to_string()]);
    }

    #[test]
    fn a_pi_wire_is_plain_at_dc() {
        let plain = solve(&reference(Some(230))).unwrap();
        let mut c = reference(Some(230));
        for e in &mut c.elements {
            if let ElementKind::Wire(w) = &mut e.kind {
                let per_metre = |symbol: &str| unit(symbol).divide(&unit("m"));
                w.l_per_m = Some(PhysicalQuantity::new(Value::ratio(1, 1_000_000), per_metre("H")));
                w.c_per_m = Some(PhysicalQuantity::new(Value::ratio(1, 10_000_000_000), per_metre("F")));
            }
        }
        assert_eq!(solve(&c).unwrap(), plain);
    }

    #[test]
    fn an_ac_source_without_a_value_gives_complex_ratios() {
        let mut c = rc_lowpass();
        let ElementKind::VoltageSource { u, .. } = &mut c.elements[0].kind else { unreachable!() };
        *u = None;
        let s = solve(&c).unwrap();
        let half = Value::ratio(1, 2);
        assert!(near(&phasor(node(&s, 2)), &half.sub(&half.mul(&Value::I)), 50));
        assert!(matches!(&result(&s, "C1").reactive, Output::Unknown(Reason::MissingSource { .. })));
    }
}
