//! Frequency response: the transfer function H(f) from an AC source to a voltage or current of
//! the circuit, on a logarithmic grid of frequencies, with its marks (cutoffs, resonance,
//! quality factor and bandwidth).
//!
//! The curve is solved in floating point ([`C64`](super::float::C64)), hundreds of frequencies
//! at a time. Each mark is found on the float solve too, then solved once more exactly at the
//! frequency found, so that |H| and φ there are reported at the calculator's precision.

use std::collections::{BTreeMap, HashMap};

use crate::error::{QuantusError, Result};
use crate::num::Value;
use crate::quantity::PhysicalQuantity;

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

/// Sweeps the frequency response of `circuit` as `sweep` asks.
pub fn sweep(circuit: &Circuit, sweep: &Sweep) -> Result<Response> {
    let curve = Curve::new(circuit, sweep)?;
    let frequency = grid(sweep.from, sweep.to, sweep.per_decade);
    let mut magnitude = Vec::with_capacity(frequency.len());
    let mut phase: Vec<f64> = Vec::with_capacity(frequency.len());
    for f in &frequency {
        let h = curve.at(*f)?;
        magnitude.push(decibels(h));
        phase.push(unwrapped(h.arg().to_degrees(), phase.last().copied()));
    }
    Ok(Response { frequency, magnitude, phase, marks: Vec::new(), quality: None, bandwidth: None })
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
        let branches = model.lower(&values(&model, input), &HashMap::new(), &Value::one(), Some(input))?;
        Ok(Curve { model, branches, measure })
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
