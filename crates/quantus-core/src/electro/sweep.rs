//! Frequency response: the transfer function H(f) from an AC source to a voltage or current of
//! the circuit, on a logarithmic grid of frequencies, with its marks (cutoffs, resonance,
//! quality factor and bandwidth).
//!
//! The curve is solved in floating point ([`C64`](super::float::C64)), hundreds of frequencies
//! at a time. Each mark is found on the float solve too, then solved once more exactly at the
//! frequency found, so that |H| and φ there are reported at the calculator's precision.

use crate::num::Value;
use crate::quantity::PhysicalQuantity;

use super::reverse::Measure;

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
