//! Frequency response: the transfer function H(f) from an AC source to a voltage or current of
//! the circuit, on a logarithmic grid of frequencies, with its marks (cutoffs, resonance,
//! quality factor and bandwidth).
//!
//! The curve is solved in floating point ([`C64`](super::float::C64)), hundreds of frequencies
//! at a time. Each mark is found on the float solve too, then solved once more exactly at the
//! frequency found, so that |H| and φ there are reported to `precision` significant digits.

use std::collections::{BTreeMap, HashMap};

use crate::error::{QuantusError, Result};
use crate::num::{Decimal, MathFunction, Value};
use crate::quantity::PhysicalQuantity;
use crate::units::find;

use super::circuit::{Circuit, ElementKind};
use super::reverse::Measure;
use super::float::C64;
use super::solve::{Branch, Model, Slot};
use super::text::msg;

/// A sweep of the frequency response: the AC source `input` drives alone, with 1 V or 1 A at 0°;
/// every other source is switched off. `output` is a node voltage, the voltage of an element or
/// its current, so H is in V/V or A/V.
#[derive(Clone, Debug, PartialEq)]
pub struct Sweep {
    /// The ID of an AC source.
    pub input: String,
    pub output: Measure,
    /// The range in Hz, `0 < from < to`.
    pub from: f64,
    pub to: f64,
    /// Points per decade, 1 to 200.
    pub per_decade: usize,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MarkKind {
    /// |H| is 3.0103 dB (half the power) below its maximum.
    Cutoff,
    /// A local maximum of |H|.
    Resonance,
}

/// A mark on the curve, solved exactly at its frequency.
#[derive(Clone, Debug, PartialEq)]
pub struct Mark {
    pub kind: MarkKind,
    /// In Hz.
    pub frequency: PhysicalQuantity,
    /// |H| in dB.
    pub magnitude: Value,
    /// The phase of H in degrees, on the same branch as the curve.
    pub phase: Value,
}

/// The curve and its marks. `frequency` is in Hz, `magnitude` is 20·log10|H| in dB (at least
/// [`FLOOR`] dB), `phase` is in degrees and unwrapped: it does not jump by 360° between points.
#[derive(Clone, Debug, PartialEq)]
pub struct Response {
    pub frequency: Vec<f64>,
    pub magnitude: Vec<f64>,
    pub phase: Vec<f64>,
    /// In ascending order of frequency.
    pub marks: Vec<Mark>,
    /// Q = f_0/B of a resonance with a cutoff on each side.
    pub quality: Option<Value>,
    /// B = f_hi − f_lo in Hz, the distance of those two cutoffs.
    pub bandwidth: Option<PhysicalQuantity>,
}

/// The magnitude in dB where H is 0 (a notch), so the curve stays finite.
pub const FLOOR: f64 = -400.0;

/// The most points per decade.
const MOST_PER_DECADE: usize = 200;

/// Checks the request against the circuit. Every parameter must be given but the values of the
/// sources, which H does not depend on. Gives the model and the position of the input.
fn validate<'a>(circuit: &'a Circuit, sweep: &Sweep) -> Result<(Model<'a>, usize)> {
    let fail = |text: String| Err(QuantusError::other(text));
    if !(sweep.from.is_finite() && sweep.to.is_finite() && 0.0 < sweep.from && sweep.from < sweep.to) {
        return fail(msg!("core.electro.sweep.range"));
    }
    if !(1..=MOST_PER_DECADE).contains(&sweep.per_decade) {
        return fail(msg!("core.electro.sweep.per_decade"));
    }
    let position = |id: &str| circuit.elements.iter().position(|e| e.id == id);
    let Some(input) = position(&sweep.input) else {
        let id = &sweep.input;
        return fail(msg!("core.electro.reverse.element_does_not_exist"));
    };
    if !matches!(
        circuit.elements[input].kind,
        ElementKind::VoltageSource { ac: Some(_), .. } | ElementKind::CurrentSource { ac: Some(_), .. }
    ) {
        let id = &sweep.input;
        return fail(msg!("core.electro.sweep.input_not_ac"));
    }
    match &sweep.output {
        Measure::NodeVoltage(id) if !circuit.nodes.contains(id) => return fail(msg!("core.electro.reverse.node_does_not_exist")),
        Measure::Voltage(id) | Measure::Current(id) if position(id).is_none() => {
            return fail(msg!("core.electro.reverse.element_does_not_exist"));
        }
        Measure::NodeVoltage(_) | Measure::Voltage(_) | Measure::Current(_) => {}
        Measure::Power(_) | Measure::RelativeDrop { .. } => return fail(msg!("core.electro.sweep.measure")),
    }
    if circuit.elements.iter().any(|e| matches!(e.kind, ElementKind::PowerLoad { .. })) {
        return fail(msg!("core.electro.solve.load_with_ac"));
    }

    let model = Model::new(circuit)?;
    let source = |n: usize| matches!(circuit.elements[n].kind, ElementKind::VoltageSource { .. } | ElementKind::CurrentSource { .. });
    let mut missing: Vec<&str> = Vec::new();
    for slot in model.params.iter().filter(|(slot, value)| value.is_none() && !source(slot.element)).map(|(slot, _)| slot) {
        let id = circuit.elements[slot.element].id.as_str();
        if !missing.contains(&id) {
            missing.push(id);
        }
    }
    if !missing.is_empty() {
        let ids = missing.join(", ");
        return fail(msg!("core.electro.sweep.needs_all_values"));
    }
    Ok((model, input))
}

/// Sweeps the frequency response of `circuit` as `sweep` asks; the marks are solved exactly to
/// `precision` significant digits.
pub fn sweep(circuit: &Circuit, sweep: &Sweep, precision: usize) -> Result<Response> {
    let curve = Curve::new(circuit, sweep)?;
    let frequency = grid(sweep.from, sweep.to, sweep.per_decade);
    let mut magnitude = Vec::with_capacity(frequency.len());
    let mut phase: Vec<f64> = Vec::with_capacity(frequency.len());
    for f in &frequency {
        let h = curve.at(*f)?;
        magnitude.push(decibels(h));
        phase.push(unwrapped(h.arg().to_degrees(), phase.last().copied()));
    }

    let log: Vec<f64> = frequency.iter().map(|f| f.log10()).collect();
    let resonances = curve.resonances(&log, &magnitude)?;
    // The refined peaks join the grid, so a narrow peak between two points has its cutoffs.
    let mut samples: Vec<(f64, f64)> = log.iter().copied().zip(magnitude.iter().copied()).collect();
    samples.extend(resonances.iter().copied());
    samples.sort_by(|a, b| a.0.total_cmp(&b.0));
    let peak = samples.iter().map(|s| s.1).fold(f64::NEG_INFINITY, f64::max);
    let cutoffs = curve.cutoffs(&samples, peak - HALF_POWER)?;
    let mut resonances: Vec<f64> = resonances.iter().map(|r| r.0).collect();
    if resonances.is_empty() {
        resonances = curve.phase_zeros(&cutoffs)?;
    }

    let mut found: Vec<(MarkKind, f64)> =
        cutoffs.iter().map(|x| (MarkKind::Cutoff, *x)).chain(resonances.iter().map(|x| (MarkKind::Resonance, *x))).collect();
    found.sort_by(|a, b| a.1.total_cmp(&b.1));
    let marks = found
        .iter()
        .map(|(kind, x)| {
            // On the branch of the curve at the grid point below.
            let below = log.iter().rposition(|l| l <= x).unwrap_or(0);
            let branch = unwrapped(curve.at(10f64.powf(*x))?.arg().to_degrees(), Some(phase[below]));
            let (magnitude, phase) = curve.exact(10f64.powf(*x), branch, precision)?;
            Ok(Mark { kind: *kind, frequency: hertz(10f64.powf(*x))?, magnitude, phase })
        })
        .collect::<Result<Vec<_>>>()?;

    // Q and B of the one resonance with a cutoff on each side.
    let framed: Vec<(f64, f64, f64)> = resonances
        .iter()
        .filter_map(|x| {
            let low = cutoffs.iter().copied().filter(|c| c < x).fold(None, |_, c| Some(c))?;
            let high = cutoffs.iter().copied().find(|c| c > x)?;
            Some((10f64.powf(*x), 10f64.powf(low), 10f64.powf(high)))
        })
        .collect();
    let (quality, bandwidth) = match framed[..] {
        [(f0, low, high)] => (Some(number(f0 / (high - low))?), Some(hertz(high - low)?)),
        _ => (None, None),
    };
    Ok(Response { frequency, magnitude, phase, marks, quality, bandwidth })
}

/// 10·log10(2) dB: half the power.
const HALF_POWER: f64 = 3.010_299_956_639_812;

/// A mark is found to this width in log10 f, about 10⁻¹⁰ of the frequency.
const WIDTH: f64 = 4e-11;

/// A local maximum must stand this far (in dB) above a neighbour, or it is rounding noise on a
/// flat curve.
const PROMINENCE: f64 = 1e-6;

/// An `f64` as an exact value, through its shortest decimal form.
fn number(x: f64) -> Result<Value> {
    let decimal = Decimal::parse(&format!("{x:e}")).ok_or_else(|| QuantusError::other(format!("not a number: {x}")))?;
    Ok(Value::from_decimal(&decimal))
}

fn hertz(f: f64) -> Result<PhysicalQuantity> {
    Ok(PhysicalQuantity::new(number(f)?, find("Hz").expect("unit is registered")))
}

/// `per_decade` points per decade from `from` to `to`, both included; the last step may be shorter.
fn grid(from: f64, to: f64, per_decade: usize) -> Vec<f64> {
    let steps = per_decade as f64 * (to / from).log10();
    // A range of whole decades must not get an extra point from rounding.
    let steps = (steps - 1e-9).ceil().max(1.0) as usize;
    let mut points: Vec<f64> = (0..steps).map(|k| from * 10f64.powf(k as f64 / per_decade as f64)).collect();
    points.push(to);
    points
}

/// 20·log10|h|, at least [`FLOOR`].
fn decibels(h: C64) -> f64 {
    let size = h.abs();
    if size == 0.0 {
        return FLOOR;
    }
    (20.0 * size.log10()).max(FLOOR)
}

/// `degrees` shifted by a multiple of 360° so it lies within 180° of the previous point.
fn unwrapped(degrees: f64, previous: Option<f64>) -> f64 {
    match previous {
        Some(last) => degrees + 360.0 * ((last - degrees) / 360.0).round(),
        None => degrees,
    }
}

/// The lowered network of a sweep, ready to be solved at any frequency above 0.
struct Curve<'a> {
    model: Model<'a>,
    /// The parameters, see [`values`].
    values: BTreeMap<Slot, Value>,
    input: usize,
    branches: Vec<Branch>,
    /// Where the measure is read: a node or an element of the circuit.
    measure: Reading,
}

#[derive(Clone, Copy)]
enum Reading {
    Node(usize),
    Voltage(usize),
    Current(usize),
}

impl<'a> Curve<'a> {
    fn new(circuit: &'a Circuit, sweep: &Sweep) -> Result<Self> {
        let (model, input) = validate(circuit, sweep)?;
        let element = |id: &str| circuit.elements.iter().position(|e| e.id == id).expect("validated");
        let measure = match &sweep.output {
            Measure::NodeVoltage(id) => Reading::Node(circuit.nodes.iter().position(|n| n == id).expect("validated")),
            Measure::Voltage(id) => Reading::Voltage(element(id)),
            Measure::Current(id) => Reading::Current(element(id)),
            Measure::Power(_) | Measure::RelativeDrop { .. } => unreachable!("validated"),
        };
        let values = values(&model, input);
        let branches = model.lower(&values, &HashMap::new(), &Value::one(), Some(input))?;
        Ok(Curve { model, values, input, branches, measure })
    }

    /// H at `f` in Hz. A frequency where the network is singular is moved by 10⁻⁹ of itself; if
    /// it stays singular, the error says why.
    fn at(&self, f: f64) -> Result<C64> {
        for f in [f, f * (1.0 + 1e-9)] {
            if let Some(solution) = self.model.solve_float(&self.branches, f)? {
                return Ok(match self.measure {
                    Reading::Node(n) => solution.nodes[n],
                    Reading::Voltage(n) => solution.elements[n].0,
                    Reading::Current(n) => solution.elements[n].1,
                });
            }
        }
        Err(self.model.diagnose(&self.branches))
    }
}

impl Curve<'_> {
    /// |H| in dB and the phase of H in degrees at `f` in Hz, solved exactly (stage A's solver)
    /// and rounded to `precision` significant digits. The phase is taken on the branch nearest
    /// to `branch` degrees.
    fn exact(&self, f: f64, branch: f64, precision: usize) -> Result<(Value, Value)> {
        let harmonic = self.model.run_linear(&self.values, &HashMap::new(), &number(f)?, Some(self.input), precision)?;
        let h = match self.measure {
            Reading::Node(n) => &harmonic.nodes[n],
            Reading::Voltage(n) => &harmonic.elements[n][0],
            Reading::Current(n) => &harmonic.elements[n][1],
        };
        let not_complex = || QuantusError::other(format!("not a + b·i: {h}"));
        let rounded = |v: &Value| -> Result<Value> { Ok(Value::from_decimal(&v.decimal(precision)?)) };
        let size = h.modulus().ok_or_else(not_complex)??;
        let magnitude = if size.is_zero() {
            number(FLOOR)?
        } else {
            let decibels = Value::int(20).mul(&size.apply(MathFunction::Log)?);
            if decibels.sub(&number(FLOOR)?).is_negative()? { number(FLOOR)? } else { rounded(&decibels)? }
        };
        let degrees = h.argument().ok_or_else(not_complex)??.mul(&Value::int(180)).div(&Value::Pi)?;
        let approximate: f64 = degrees.decimal(17)?.to_plain_string().parse().map_err(|_| not_complex())?;
        let turns = ((branch - approximate) / 360.0).round() as i64;
        let phase = rounded(&degrees.add(&Value::int(360 * turns)))?;
        Ok((magnitude, phase))
    }

    /// |H| in dB at 10^x Hz.
    fn decibels_at(&self, x: f64) -> Result<f64> {
        Ok(decibels(self.at(10f64.powf(x))?))
    }

    /// Each local maximum of |H| inside the grid (`log` is log10 f), refined by golden-section
    /// search between its neighbours: (log10 f, dB) of the peak.
    fn resonances(&self, log: &[f64], magnitude: &[f64]) -> Result<Vec<(f64, f64)>> {
        let mut found = Vec::new();
        for k in 1..log.len().saturating_sub(1) {
            let (left, middle, right) = (magnitude[k - 1], magnitude[k], magnitude[k + 1]);
            if !(middle > left && middle >= right && middle - left.min(right) > PROMINENCE) {
                continue;
            }
            let ratio = (5f64.sqrt() - 1.0) / 2.0;
            let (mut a, mut b) = (log[k - 1], log[k + 1]);
            let mut c = b - ratio * (b - a);
            let mut d = a + ratio * (b - a);
            let (mut fc, mut fd) = (self.decibels_at(c)?, self.decibels_at(d)?);
            while b - a > WIDTH {
                if fc >= fd {
                    b = d;
                    (d, fd) = (c, fc);
                    c = b - ratio * (b - a);
                    fc = self.decibels_at(c)?;
                } else {
                    a = c;
                    (c, fc) = (d, fd);
                    d = a + ratio * (b - a);
                    fd = self.decibels_at(d)?;
                }
            }
            let x = (a + b) / 2.0;
            found.push((x, self.decibels_at(x)?));
        }
        Ok(found)
    }

    /// Where |H| crosses `level` dB between two neighbouring samples (log10 f, dB), refined by
    /// bisection: log10 f of each crossing.
    fn cutoffs(&self, samples: &[(f64, f64)], level: f64) -> Result<Vec<f64>> {
        let mut found = Vec::new();
        for pair in samples.windows(2) {
            let ((mut low, at_low), (mut high, at_high)) = (pair[0], pair[1]);
            let above = at_low >= level;
            if above == (at_high >= level) {
                continue;
            }
            while high - low > WIDTH {
                let middle = (low + high) / 2.0;
                if (self.decibels_at(middle)? >= level) == above {
                    low = middle;
                } else {
                    high = middle;
                }
            }
            found.push((low + high) / 2.0);
        }
        Ok(found)
    }

    /// Where the phase of H crosses 0° between two neighbouring cutoffs (log10 f of each): the
    /// resonance of a curve without a peak inside the range. Looked for on a grid of 64 steps,
    /// then refined by bisection.
    fn phase_zeros(&self, cutoffs: &[f64]) -> Result<Vec<f64>> {
        // The sign of the phase near 0°, `None` near ±180°.
        let side = |x: f64| -> Result<Option<bool>> {
            let h = self.at(10f64.powf(x))?;
            Ok((h.re > 0.0).then_some(h.im >= 0.0))
        };
        let mut found = Vec::new();
        for pair in cutoffs.windows(2) {
            let step = (pair[1] - pair[0]) / 64.0;
            let mut last = (pair[0], side(pair[0])?);
            for k in 1..=64 {
                let x = pair[0] + step * k as f64;
                let here = side(x)?;
                if let (Some(before), Some(now)) = (last.1, here) {
                    if before != now {
                        let (mut low, mut high) = (last.0, x);
                        while high - low > WIDTH {
                            let middle = (low + high) / 2.0;
                            if side(middle)? == Some(before) {
                                low = middle;
                            } else {
                                high = middle;
                            }
                        }
                        found.push((low + high) / 2.0);
                        break;
                    }
                }
                last = (x, here);
            }
        }
        Ok(found)
    }
}

/// The parameters of the model with the input at 1 (V or A); the value of any other source,
/// which is switched off, does not matter and is 1 if missing.
fn values(model: &Model, input: usize) -> BTreeMap<Slot, Value> {
    model
        .params
        .iter()
        .map(|(slot, value)| {
            let value = if slot.element == input { Value::one() } else { value.clone().unwrap_or_else(Value::one) };
            (*slot, value)
        })
        .collect()
}
