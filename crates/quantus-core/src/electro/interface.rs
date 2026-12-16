//! The circuit calculator's JSON shape: a [`CircuitRequest`] in, a [`CircuitResponse`] out.
//! Parameters arrive as the text the user typed and are read by the calculator's own parser,
//! so the editor accepts exactly what the calculator accepts. The conventions are those of
//! `api.rs`: camelCase, absent values as `null`.

use serde::{Deserialize, Serialize};

use crate::error::{QuantusError, Result};
use crate::eval::{angles, LatexCalculator, Variables};
use crate::num::Value;
use crate::quantity::PhysicalQuantity;
use crate::settings::{AngleUnit, Settings};
use crate::units::{find, Atom, Kind, Prefix, Unit};

use super::circuit::{Ac, Circuit, Element, ElementKind};
use super::eseries::{nearest, Series};
use super::materials::Material;
use super::reverse::{solve_for, Measure, Parameter, Reverse, Target};
use super::solve::{has_ac, solve_at, ElementResult, Output, Solution};
use super::sweep::{sweep, MarkKind, Sweep};
use super::text::{msg, Scope};
use super::wire::Wire;

/// A circuit as the editor keeps it. The editor's own data (positions, rotation) may be present
/// in the elements; it is ignored here.
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CircuitRequest {
    /// Every node by ID; must contain 0, the ground.
    pub nodes: Vec<u32>,
    pub elements: Vec<ElementRequest>,
    /// Looks for the one missing parameter that meets a target.
    pub reverse: Option<ReverseRequest>,
    /// Significant digits for this one call; `None` uses the setting.
    pub precision: Option<i64>,
}

/// One element. `kind` is `resistor`, `wire`, `voltageSource`, `currentSource`,
/// `acVoltageSource`, `acCurrentSource`, `potentiometer`, `powerLoad`, `capacitor`, `inductor`
/// or `impedance`; of the parameters only those of that kind are read, and a blank or absent one
/// is missing.
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ElementRequest {
    pub id: String,
    pub kind: String,
    pub a: u32,
    pub b: u32,
    /// The wiper node of a potentiometer.
    pub wiper: Option<u32>,
    /// Resistor: its resistance, or its rating (the voltage and the power on its rating plate),
    /// which gives `R = U_N² / P_N`.
    pub r: Option<String>,
    pub rated_u: Option<String>,
    pub rated_p: Option<String>,
    /// Wire: a material by its identifier or German name.
    pub material: Option<String>,
    pub length: Option<String>,
    pub area: Option<String>,
    pub temp: Option<String>,
    pub r_override: Option<String>,
    pub l_per_m: Option<String>,
    pub c_per_m: Option<String>,
    /// Voltage source.
    pub u: Option<String>,
    pub internal_resistance: Option<String>,
    /// Current source.
    pub i: Option<String>,
    pub internal_conductance: Option<String>,
    /// Potentiometer: the track resistance and the wiper position, 0 to 1.
    pub r_total: Option<String>,
    pub position: Option<String>,
    /// Power load.
    pub p: Option<String>,
    /// Capacitor: its capacitance.
    pub c: Option<String>,
    /// Inductor: its inductance.
    pub l: Option<String>,
    /// Impedance: complex, with `i` or `j` as the imaginary unit, or in polar form `5\angle 30°`.
    pub z: Option<String>,
    /// AC source: its frequency, and its phase (a plain number is in degrees). The amplitude is
    /// `u` or `i`, an RMS value.
    pub f: Option<String>,
    pub phase: Option<String>,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ReverseRequest {
    /// The element whose parameter is missing.
    pub element: String,
    /// `resistance`, `length`, `area`, `voltage`, `current`, `power`, `totalResistance`,
    /// `position`, `capacitance`, `inductance` or `frequency` (of an AC source).
    pub parameter: String,
    pub measure: MeasureRequest,
    /// The target in the unit of the measure, or a plain number or percentage for a relative drop.
    pub value: String,
}

/// `kind` is `nodeVoltage` (with `node`), `voltage`, `current` or `power` (with `element`), or
/// `relativeDrop` (with `elements` and `source`).
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct MeasureRequest {
    pub kind: String,
    pub node: Option<u32>,
    pub element: Option<String>,
    pub elements: Vec<String>,
    pub source: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CircuitResponse {
    pub nodes: Vec<NodeResponse>,
    pub elements: Vec<ElementResponse>,
    /// The parameter found, if one was asked for; the values above are then those with it.
    pub reverse: Option<ReverseResponse>,
    /// The frequencies of the sources in ascending order, `0 Hz` for DC; empty in a DC circuit.
    #[serde(skip_serializing_if = "Vec::is_empty", default)]
    pub frequencies: Vec<ValueResponse>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NodeResponse {
    pub id: u32,
    pub voltage: ValueResponse,
    /// The voltage at each frequency; empty unless there are several, when `voltage` is the RMS
    /// total.
    #[serde(skip_serializing_if = "Vec::is_empty", default)]
    pub harmonics: Vec<NodeHarmonicResponse>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NodeHarmonicResponse {
    pub frequency: ValueResponse,
    pub voltage: ValueResponse,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ElementResponse {
    pub id: String,
    pub voltage: ValueResponse,
    pub current: ValueResponse,
    pub power: ValueResponse,
    /// The resistance of a passive part: the one given (a wire's as worked out from its material),
    /// otherwise U/I. `None` for a source.
    pub resistance: Option<ValueResponse>,
    /// German notes, e.g. "bei 20 °C".
    pub notes: Vec<String>,
    /// The reactive power Q and the apparent power S of an AC circuit; `None` in a DC circuit.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub reactive: Option<ValueResponse>,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub apparent: Option<ValueResponse>,
    /// U/I of a passive part as magnitude and phase, in an AC circuit with one frequency.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub impedance: Option<ValueResponse>,
    /// The values at each frequency; empty unless there are several, when the values above are
    /// the RMS totals and the sums of the powers.
    #[serde(skip_serializing_if = "Vec::is_empty", default)]
    pub harmonics: Vec<HarmonicResponse>,
    /// The standard values nearest to the given R of a resistor, C of a capacitor or L of an
    /// inductor; `None` for every other part, and for a value that is missing or not positive.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub standard: Option<StandardResponse>,
}

/// The nearest standard value in each E series.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StandardResponse {
    pub e12: StandardValueResponse,
    pub e24: StandardValueResponse,
    pub e96: StandardValueResponse,
}

/// A standard value, and how far it is from the given one: standard / given − 1, as a percentage
/// to two significant digits (unit `%`).
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StandardValueResponse {
    pub value: ValueResponse,
    pub deviation: ValueResponse,
}

/// An element at one frequency of a circuit with several. `reactive` is `None` at 0 Hz.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HarmonicResponse {
    pub frequency: ValueResponse,
    pub voltage: ValueResponse,
    pub current: ValueResponse,
    pub power: ValueResponse,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub reactive: Option<ValueResponse>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReverseResponse {
    pub element: String,
    pub parameter: String,
    pub value: ValueResponse,
}

/// A result. `status` is `known`, `relative` (for a source of one unit, because the source has
/// no value) or `unknown`. A known or relative result carries what a calculation response
/// carries; `text` is the German reading of a relative or unknown one, e.g.
/// "Unbekannt: Versorgungsspannung fehlt".
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ValueResponse {
    pub status: String,
    /// LaTeX with the unit: `33{,}75\,\mathrm{V}`; a relative voltage is a percentage.
    pub result: Option<String>,
    /// The number in full precision, unformatted.
    pub value: Option<String>,
    pub unit: Option<String>,
    /// The ID of the source whose value is missing, for a relative result.
    pub source: Option<String>,
    pub text: Option<String>,
    /// The phase of a phasor in an AC circuit, LaTeX in degrees: `-45^{\circ}`; `result` and
    /// `value` are then its magnitude. Left out in a DC circuit, and for a magnitude of 0.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub phase: Option<String>,
    /// The phase in degrees, in full precision, unformatted.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub phase_value: Option<String>,
}

/// A frequency response: `circuit` with the AC source `input` driving alone, from `from` to `to`
/// (frequencies as typed, `10Hz` or `1MHz`; a plain number is in Hz) with `per_decade` points per
/// decade. The circuit's `precision` is that of the marks; its `reverse` is not read.
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SweepRequest {
    pub circuit: CircuitRequest,
    /// The ID of an AC source.
    pub input: String,
    /// A node voltage, or the voltage or current of an element.
    pub output: MeasureRequest,
    pub from: String,
    pub to: String,
    pub per_decade: usize,
}

/// The curve as numbers for plotting, `frequency` in Hz, `magnitude` = 20·log10|H| in dB and
/// `phase` in degrees, unwrapped; and its marks, solved exactly.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SweepResponse {
    pub frequency: Vec<f64>,
    pub magnitude: Vec<f64>,
    pub phase: Vec<f64>,
    /// In ascending order of frequency.
    pub marks: Vec<MarkResponse>,
    /// Q = f_0/B of the one resonance with a cutoff on each side.
    pub quality: Option<ValueResponse>,
    /// B = f_hi − f_lo of that resonance.
    pub bandwidth: Option<ValueResponse>,
}

/// A cutoff or a resonance: its frequency, |H| in dB and φ in degrees.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MarkResponse {
    /// `cutoff` or `resonance`.
    pub kind: String,
    pub frequency: ValueResponse,
    pub magnitude: ValueResponse,
    pub phase: ValueResponse,
}

impl ValueResponse {
    fn absent(status: &str) -> Self {
        ValueResponse { status: status.into(), result: None, value: None, unit: None, source: None, text: None, phase: None, phase_value: None }
    }
}

pub fn solve_circuit(settings: &Settings, request: &CircuitRequest) -> Result<CircuitResponse> {
    let _language = Scope::new(settings.language);
    let (calculator, precision) = calculator_for(settings, request.precision)?;
    let circuit = circuit_of(&calculator, request)?;

    let (solution, reverse) = match &request.reverse {
        None => (solve_at(&circuit, precision)?, None),
        Some(ask) => {
            let parameter = parameter_of(&ask.parameter)?;
            let measure = measure_of(&ask.measure)?;
            // A plain number is in the unit of the measure; for a relative drop it is the fraction.
            let unit = match measure {
                Measure::NodeVoltage(_) | Measure::Voltage(_) => Some("V"),
                Measure::Current(_) => Some("A"),
                Measure::Power(_) => Some("W"),
                Measure::RelativeDrop { .. } => None,
            };
            let value = in_unit(quantity(&calculator, &ask.value, &msg!("core.electro.interface.target_value"))?, unit)?;
            let target = Target { measure, value };
            let Reverse { value, solution } = solve_for(&circuit, &ask.element, parameter, &target, precision)?;
            let found = ReverseResponse {
                element: ask.element.clone(),
                parameter: ask.parameter.clone(),
                value: known(&calculator, &value)?,
            };
            (solution, Some(found))
        }
    };
    respond(&calculator, &circuit, &solution, reverse)
}

/// The settings' calculator at the request's precision, or the setting's.
fn calculator_for(settings: &Settings, precision: Option<i64>) -> Result<(LatexCalculator, usize)> {
    let precision = match precision {
        Some(p) if p < 1 => return Err(QuantusError::other(msg!("core.electro.interface.precision_too_small"))),
        Some(p) => p as usize,
        None => settings.precision,
    };
    Ok((LatexCalculator::new(precision).with_settings(settings.clone()), precision))
}

pub fn sweep_circuit(settings: &Settings, request: &SweepRequest) -> Result<SweepResponse> {
    let _language = Scope::new(settings.language);
    let (calculator, precision) = calculator_for(settings, request.circuit.precision)?;
    let circuit = circuit_of(&calculator, &request.circuit)?;
    let hertz = |text: &str, what: String| -> Result<f64> {
        let q = optional(&calculator, &Some(text.into()), &what, Some("Hz"))?
            .ok_or_else(|| QuantusError::other(msg!("core.electro.interface.sweep_lacks_range")))?;
        let value = q.to(&find("Hz").expect("unit is registered"))?.value;
        let plain = value.decimal(17).map_err(|e| QuantusError::other(format!("{what}: {e}")))?.to_plain_string();
        plain.parse().map_err(|_| QuantusError::other(format!("{what}: {plain}")))
    };
    let ask = Sweep {
        input: request.input.clone(),
        output: measure_of(&request.output)?,
        from: hertz(&request.from, msg!("core.electro.interface.sweep_from"))?,
        to: hertz(&request.to, msg!("core.electro.interface.sweep_to"))?,
        per_decade: request.per_decade,
    };
    let response = sweep(&circuit, &ask, precision)?;

    let frequency = |q: &PhysicalQuantity| known(&calculator, &with_prefix_in(q.clone(), precision, &[Kind::Hertz])?);
    let marks = response
        .marks
        .iter()
        .map(|mark| {
            Ok(MarkResponse {
                kind: match mark.kind {
                    MarkKind::Cutoff => "cutoff",
                    MarkKind::Resonance => "resonance",
                }
                .into(),
                frequency: frequency(&mark.frequency)?,
                magnitude: suffixed(&calculator, &mark.magnitude, "\\,\\mathrm{dB}", "dB")?,
                phase: degrees(&calculator, &mark.phase)?,
            })
        })
        .collect::<Result<Vec<_>>>()?;
    Ok(SweepResponse {
        frequency: response.frequency,
        magnitude: response.magnitude,
        phase: response.phase,
        marks,
        quality: response.quality.map(|q| known(&calculator, &PhysicalQuantity::dimensionless(q))).transpose()?,
        bandwidth: response.bandwidth.as_ref().map(frequency).transpose()?,
    })
}

/// A plain number shown with a unit the registry does not know, like dB: `latex` is appended to
/// the result, and `unit` is the unit field.
fn suffixed(calculator: &LatexCalculator, value: &Value, latex: &str, unit: &str) -> Result<ValueResponse> {
    let response = known(calculator, &PhysicalQuantity::dimensionless(value.clone()))?;
    Ok(ValueResponse { result: response.result.map(|r| format!("{r}{latex}")), unit: Some(unit.into()), ..response })
}

/// A plain number of degrees, with the unit `°`.
fn degrees(calculator: &LatexCalculator, value: &Value) -> Result<ValueResponse> {
    let response = known(calculator, &PhysicalQuantity::dimensionless(value.clone()))?;
    Ok(ValueResponse { result: response.result.as_deref().map(in_degrees_latex), unit: Some("°".into()), ..response })
}

/// `shown` with a degree sign. A number in scientific form is braced first, so its exponent and
/// the sign are not a double superscript.
fn in_degrees_latex(shown: &str) -> String {
    if shown.contains('^') { format!("{{{shown}}}^{{\\circ}}") } else { format!("{shown}^{{\\circ}}") }
}

fn circuit_of(calculator: &LatexCalculator, request: &CircuitRequest) -> Result<Circuit> {
    let elements = request.elements.iter().map(|e| element_of(calculator, e)).collect::<Result<Vec<_>>>()?;
    Ok(Circuit { nodes: request.nodes.clone(), elements })
}

pub(crate) fn element_of(calculator: &LatexCalculator, e: &ElementRequest) -> Result<Element> {
    let get = |text: &Option<String>, what: &str| optional(calculator, text, &format!("{} {what}", e.id), None);
    // A plain number is in the standard unit of the parameter; on a wire it stays as typed.
    let given = |text: &Option<String>, what: &str, unit: &str| optional(calculator, text, &format!("{} {what}", e.id), Some(unit));
    let kind = match e.kind.as_str() {
        "resistor" => ElementKind::Resistor { r: resistance(calculator, e)? },
        "wire" => {
            let wire = Wire {
            material: match e.material.as_deref().map(str::trim).filter(|m| !m.is_empty()) {
                Some(name) => Some(
                    Material::from_name(name)
                        .ok_or_else(|| QuantusError::other(msg!("core.electro.interface.unknown_material", e.id)))?,
                ),
                None => None,
            },
            length: get(&e.length, &msg!("core.electro.interface.length"))?,
            area: get(&e.area, &msg!("core.electro.interface.cross_section"))?,
            temp: get(&e.temp, &msg!("core.electro.interface.temperature"))?,
            r_override: get(&e.r_override, "R")?,
            l_per_m: get(&e.l_per_m, "L'")?,
            c_per_m: get(&e.c_per_m, "C'")?,
            };
            // A parameter in the wrong dimension is reported with the wire it belongs to.
            let checked = wire.resistance().and_then(|_| wire.per_metre());
            checked.map_err(|error| QuantusError::other(format!("{}: {error}", e.id)))?;
            ElementKind::Wire(Box::new(wire))
        }
        "voltageSource" => ElementKind::VoltageSource {
            u: given(&e.u, "U", "V")?,
            internal_resistance: given(&e.internal_resistance, &msg!("core.electro.interface.internal_resistance"), "Ω")?,
            ac: None,
        },
        "currentSource" => ElementKind::CurrentSource {
            i: given(&e.i, "I", "A")?,
            internal_conductance: given(&e.internal_conductance, &msg!("core.electro.interface.internal_conductance"), "S")?,
            ac: None,
        },
        "acVoltageSource" => ElementKind::VoltageSource {
            u: given(&e.u, "U", "V")?,
            internal_resistance: given(&e.internal_resistance, &msg!("core.electro.interface.internal_resistance"), "Ω")?,
            ac: Some(ac_of(calculator, e)?),
        },
        "acCurrentSource" => ElementKind::CurrentSource {
            i: given(&e.i, "I", "A")?,
            internal_conductance: given(&e.internal_conductance, &msg!("core.electro.interface.internal_conductance"), "S")?,
            ac: Some(ac_of(calculator, e)?),
        },
        "capacitor" => ElementKind::Capacitor { c: given(&e.c, &msg!("core.electro.interface.capacitance"), "F")? },
        "inductor" => ElementKind::Inductor { l: given(&e.l, &msg!("core.electro.interface.inductance"), "H")? },
        "impedance" => ElementKind::Impedance {
            z: complex(calculator, &e.z, &format!("{} {}", e.id, msg!("core.electro.interface.impedance")))?,
        },
        "potentiometer" => ElementKind::Potentiometer {
            wiper: e
                .wiper
                .ok_or_else(|| QuantusError::other(msg!("core.electro.interface.wiper_not_connected", e.id)))?,
            r_total: given(&e.r_total, "R", "Ω")?,
            position: get(&e.position, &msg!("core.electro.interface.position"))?.map(|q| q.dimensionless_value()).transpose()?,
        },
        "powerLoad" => ElementKind::PowerLoad { p: given(&e.p, "P", "W")? },
        other => return Err(QuantusError::other(msg!("core.electro.interface.unknown_element_kind", e.id))),
    };
    Ok(Element { id: e.id.clone(), a: e.a, b: e.b, kind })
}

/// An AC source's frequency, and its phase: a plain number is in degrees, `30°` too, and a value
/// in `\mathrm{rad}` stays in radians.
fn ac_of(calculator: &LatexCalculator, e: &ElementRequest) -> Result<Ac> {
    let what = |key: &str| format!("{} {key}", e.id);
    let frequency = optional(calculator, &e.f, &what(&msg!("core.electro.interface.frequency")), Some("Hz"))?;
    let phase = match e.phase.as_deref().map(str::trim).filter(|t| !t.is_empty()) {
        None => None,
        Some(text) => {
            let what = what(&msg!("core.electro.interface.phase"));
            let q = quantity(&in_degrees(calculator), text, &what)?;
            checked(&q, "rad", &what)?;
            let rad = find("rad").expect("unit is registered");
            Some(if q.unit == Unit::ONE { PhysicalQuantity::new(angles::to_radians(&q.dimensionless_value()?)?, rad) } else { q })
        }
    };
    Ok(Ac { frequency, phase })
}

/// A copy of `calculator` that reads a plain angle in degrees.
fn in_degrees(calculator: &LatexCalculator) -> LatexCalculator {
    let settings = Settings { angle_unit: AngleUnit::Degree, ..calculator.settings().clone() };
    LatexCalculator::new(calculator.precision()).with_settings(settings)
}

/// A resistor's resistance: given, or from its rating as `U_N² / P_N`; neither is a missing one.
fn resistance(calculator: &LatexCalculator, e: &ElementRequest) -> Result<Option<PhysicalQuantity>> {
    let r = optional(calculator, &e.r, &format!("{} R", e.id), Some("Ω"))?;
    let u = optional(calculator, &e.rated_u, &format!("{} U_N", e.id), Some("V"))?;
    let p = optional(calculator, &e.rated_p, &format!("{} P_N", e.id), Some("W"))?;
    match (r, u, p) {
        (r, None, None) => Ok(r),
        (None, Some(u), Some(p)) => {
            if p.value.is_zero() {
                return Err(QuantusError::other(msg!("core.electro.interface.rated_power_zero", e.id)));
            }
            Ok(Some(u.mul(&u).div(&p)?))
        }
        (Some(_), _, _) => Err(QuantusError::other(msg!("core.electro.interface.resistance_and_rating", e.id))),
        _ => Err(QuantusError::other(msg!("core.electro.interface.rating_incomplete", e.id))),
    }
}

/// A blank text is a missing parameter. With a `unit`, a plain number is taken in it, and a
/// value in another dimension is an error that names the parameter.
fn optional(calculator: &LatexCalculator, text: &Option<String>, what: &str, unit: Option<&str>) -> Result<Option<PhysicalQuantity>> {
    match text.as_deref().map(str::trim).filter(|t| !t.is_empty()) {
        Some(text) => {
            let q = in_unit(quantity(calculator, text, what)?, unit)?;
            if let Some(symbol) = unit {
                checked(&q, symbol, what)?;
            }
            Ok(Some(q))
        }
        None => Ok(None),
    }
}

/// An error naming `what` if `q` cannot be had in `unit`.
fn checked(q: &PhysicalQuantity, unit: &str, what: &str) -> Result<()> {
    q.to(&find(unit).expect("unit is registered")).map(|_| ()).map_err(|e| QuantusError::other(format!("{what}: {e}")))
}

/// A plain number in `unit`; anything with a unit, or without a `unit` to give, as it is.
fn in_unit(q: PhysicalQuantity, unit: Option<&str>) -> Result<PhysicalQuantity> {
    Ok(match unit {
        Some(symbol) if q.is_dimensionless() => PhysicalQuantity::new(q.dimensionless_value()?, find(symbol).expect("unit is registered")),
        _ => q,
    })
}

/// A complex impedance: `i` or `j` is the imaginary unit, `5\angle 30` is in polar form with the
/// angle in degrees, and a plain number is in Ω. A blank text is a missing one.
fn complex(calculator: &LatexCalculator, text: &Option<String>, what: &str) -> Result<Option<PhysicalQuantity>> {
    let Some(text) = text.as_deref().map(str::trim).filter(|t| !t.is_empty()) else { return Ok(None) };
    let calculator = in_degrees(calculator).with_imaginary_unit();
    let z = in_unit(quantity(&calculator, &j_as_i(text), what)?, Some("Ω"))?;
    checked(&z, "Ω", what)?;
    Ok(Some(z))
}

/// The engineers' `j` as the calculator's `i`: a `j` on its own, not part of a word or a command
/// and not inside `\mathrm{…}`, `\text{…}` or `\operatorname{…}`.
fn j_as_i(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    // The brace depths at which a text group (`\mathrm{`) opened.
    let mut groups: Vec<usize> = Vec::new();
    let mut depth = 0;
    let mut k = 0;
    while k < chars.len() {
        let c = chars[k];
        if c == '\\' {
            let start = k;
            k += 1;
            while k < chars.len() && chars[k].is_ascii_alphabetic() {
                k += 1;
            }
            if k == start + 1 && k < chars.len() {
                k += 1;
            }
            let command: String = chars[start..k].iter().collect();
            if matches!(command.as_str(), "\\mathrm" | "\\text" | "\\operatorname") && chars.get(k) == Some(&'{') {
                groups.push(depth);
            }
            out.push_str(&command);
            continue;
        }
        match c {
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if groups.last() == Some(&depth) {
                    groups.pop();
                }
            }
            'j' if groups.is_empty() => {
                let letter = |at: Option<&char>| at.is_some_and(|c| c.is_alphabetic());
                if !letter(k.checked_sub(1).and_then(|p| chars.get(p))) && !letter(chars.get(k + 1)) {
                    out.push('i');
                    k += 1;
                    continue;
                }
            }
            _ => {}
        }
        out.push(c);
        k += 1;
    }
    out
}

fn quantity(calculator: &LatexCalculator, text: &str, what: &str) -> Result<PhysicalQuantity> {
    calculator
        .evaluate(text, &Variables::new())
        .map(|c| c.quantity)
        .map_err(|e| QuantusError::other(format!("{what}: {e}")))
}

fn parameter_of(name: &str) -> Result<Parameter> {
    Ok(match name {
        "resistance" => Parameter::Resistance,
        "length" => Parameter::Length,
        "area" => Parameter::Area,
        "voltage" => Parameter::Voltage,
        "current" => Parameter::Current,
        "power" => Parameter::Power,
        "totalResistance" => Parameter::TotalResistance,
        "position" => Parameter::Position,
        "capacitance" => Parameter::Capacitance,
        "inductance" => Parameter::Inductance,
        "frequency" => Parameter::Frequency,
        other => return Err(QuantusError::other(msg!("core.electro.interface.unknown_parameter"))),
    })
}

fn measure_of(m: &MeasureRequest) -> Result<Measure> {
    let element = || m.element.clone().ok_or_else(|| QuantusError::other(msg!("core.electro.interface.target_lacks_element")));
    Ok(match m.kind.as_str() {
        "nodeVoltage" => Measure::NodeVoltage(m.node.ok_or_else(|| QuantusError::other(msg!("core.electro.interface.target_lacks_node")))?),
        "voltage" => Measure::Voltage(element()?),
        "current" => Measure::Current(element()?),
        "power" => Measure::Power(element()?),
        "relativeDrop" => Measure::RelativeDrop {
            elements: m.elements.clone(),
            source: m.source.clone().ok_or_else(|| QuantusError::other(msg!("core.electro.interface.target_lacks_source")))?,
        },
        other => return Err(QuantusError::other(msg!("core.electro.interface.unknown_target"))),
    })
}

fn respond(
    calculator: &LatexCalculator,
    circuit: &Circuit,
    solution: &Solution,
    reverse: Option<ReverseResponse>,
) -> Result<CircuitResponse> {
    // An AC circuit's values come from a rounded solve; their roots would be unreadable.
    let ac = has_ac(circuit)?;
    let decimal;
    let calculator = if ac {
        decimal = LatexCalculator::new(calculator.precision())
            .with_settings(Settings { exact_roots: false, ..calculator.settings().clone() });
        &decimal
    } else {
        calculator
    };
    let output = |o: &Output| value_of(calculator, circuit, o, false);
    // Reactive and apparent power exist only in an AC circuit, in var and VA.
    let defined = |o: &Output, kind: Kind| match o {
        Output::Absent => Ok(None),
        Output::Known(q) => known(calculator, &q.to(&Unit::from(Atom::plain(kind)))?).map(Some),
        other => output(other).map(Some),
    };
    // Voltages and currents are phasors in an AC circuit and show their phase; with several
    // frequencies only those of each harmonic are, and the RMS totals have no phase.
    let several = solution.frequencies.len() > 1;
    // The DC part of a mixed circuit is no phasor: −3 V stays −3 V.
    let at = |f: &PhysicalQuantity, o: &Output| value_of(calculator, circuit, o, !f.value.is_zero());
    let total = |o: &Output| value_of(calculator, circuit, o, ac && !several);
    let nodes = solution
        .nodes
        .iter()
        .map(|n| {
            Ok(NodeResponse {
                id: n.id,
                voltage: total(&n.voltage)?,
                harmonics: n
                    .harmonics
                    .iter()
                    .map(|(f, v)| Ok(NodeHarmonicResponse { frequency: known(calculator, f)?, voltage: at(f, v)? }))
                    .collect::<Result<Vec<_>>>()?,
            })
        })
        .collect::<Result<Vec<_>>>()?;
    let elements = solution
        .elements
        .iter()
        .map(|e| {
            Ok(ElementResponse {
                id: e.id.clone(),
                voltage: total(&e.voltage)?,
                current: total(&e.current)?,
                power: output(&e.power)?,
                resistance: resistance_of(calculator, circuit, e)?,
                notes: e.notes.clone(),
                reactive: defined(&e.reactive, Kind::Var)?,
                apparent: defined(&e.apparent, Kind::VoltAmpere)?,
                impedance: if ac && !several { impedance_of(calculator, circuit, e)? } else { None },
                harmonics: e
                    .harmonics
                    .iter()
                    .map(|h| {
                        Ok(HarmonicResponse {
                            frequency: known(calculator, &h.frequency)?,
                            voltage: at(&h.frequency, &h.voltage)?,
                            current: at(&h.frequency, &h.current)?,
                            power: output(&h.power)?,
                            reactive: defined(&h.reactive, Kind::Var)?,
                        })
                    })
                    .collect::<Result<Vec<_>>>()?,
                standard: standard_of(calculator, circuit, &e.id)?,
            })
        })
        .collect::<Result<Vec<_>>>()?;
    let frequencies = if ac { solution.frequencies.iter().map(|f| known(calculator, f)).collect::<Result<Vec<_>>>()? } else { Vec::new() };
    Ok(CircuitResponse { nodes, elements, reverse, frequencies })
}

fn resistance_of(calculator: &LatexCalculator, circuit: &Circuit, result: &ElementResult) -> Result<Option<ValueResponse>> {
    let Some(element) = circuit.elements.iter().find(|e| e.id == result.id) else { return Ok(None) };
    let given = match &element.kind {
        ElementKind::Resistor { r } => r.clone(),
        ElementKind::Wire(wire) => Some(wire.resistance()?.0),
        ElementKind::Potentiometer { r_total, .. } => r_total.clone(),
        ElementKind::PowerLoad { .. } => None,
        ElementKind::VoltageSource { .. } | ElementKind::CurrentSource { .. } => return Ok(None),
        // Their behaviour is the impedance.
        ElementKind::Capacitor { .. } | ElementKind::Inductor { .. } => return Ok(None),
        ElementKind::Impedance { z } => z.as_ref().map(real_part).transpose()?,
    };
    if let Some(r) = given {
        return known(calculator, &r).map(Some);
    }
    // At AC the resistance is the real part of U/I.
    match u_over_i(calculator, circuit, result)? {
        Ok(r) => known(calculator, &real_part(&r)?).map(Some),
        Err(unknown) => Ok(Some(unknown)),
    }
}

/// The standard values nearest to the given R, C or L of the element `id`.
fn standard_of(calculator: &LatexCalculator, circuit: &Circuit, id: &str) -> Result<Option<StandardResponse>> {
    let Some(element) = circuit.elements.iter().find(|e| e.id == id) else { return Ok(None) };
    let (given, kind) = match &element.kind {
        ElementKind::Resistor { r: Some(r) } => (r, Kind::Ohm),
        ElementKind::Capacitor { c: Some(c) } => (c, Kind::Farad),
        ElementKind::Inductor { l: Some(l) } => (l, Kind::Henry),
        _ => return Ok(None),
    };
    let unit = Unit::from(Atom::plain(kind));
    let value = given.to(&unit)?.value;
    let precision = calculator.precision();
    let percent = LatexCalculator::new(2).with_settings(calculator.settings().clone());
    let mut values = Vec::new();
    for series in Series::ALL {
        let Some((standard, deviation)) = nearest(&value, series)? else { return Ok(None) };
        let standard = with_prefix_in(PhysicalQuantity::new(standard, unit.clone()), precision, &[kind])?;
        let deviation = suffixed(&percent, &deviation.mul(&Value::int(100)), "\\,\\%", "%")?;
        values.push(StandardValueResponse { value: known(calculator, &standard)?, deviation });
    }
    let [e12, e24, e96] = values.try_into().expect("three series");
    Ok(Some(StandardResponse { e12, e24, e96 }))
}

/// The real part of a complex quantity, in its unit.
fn real_part(q: &PhysicalQuantity) -> Result<PhysicalQuantity> {
    let re = q.value.real_part().ok_or_else(|| QuantusError::other(msg!("core.eval.calculator.value_not_form_bi")))?;
    Ok(PhysicalQuantity::new(re, q.unit.clone()))
}

/// The impedance U/I of a passive part, as magnitude and phase; `None` for a source or a power load.
fn impedance_of(calculator: &LatexCalculator, circuit: &Circuit, result: &ElementResult) -> Result<Option<ValueResponse>> {
    let Some(element) = circuit.elements.iter().find(|e| e.id == result.id) else { return Ok(None) };
    if matches!(element.kind, ElementKind::VoltageSource { .. } | ElementKind::CurrentSource { .. } | ElementKind::PowerLoad { .. }) {
        return Ok(None);
    }
    match u_over_i(calculator, circuit, result)? {
        Ok(z) => phasor(calculator, &z).map(Some),
        Err(unknown) => Ok(Some(unknown)),
    }
}

/// U/I of an element, or the response that says why it is unknown. Relative values are for a
/// source of one unit, which cancels out of the ratio.
fn u_over_i(calculator: &LatexCalculator, circuit: &Circuit, result: &ElementResult) -> Result<std::result::Result<PhysicalQuantity, ValueResponse>> {
    let ratio = match (&result.voltage, &result.current) {
        (Output::Known(u), Output::Known(i)) | (Output::Relative { value: u, .. }, Output::Relative { value: i, .. }) => {
            (!i.value.is_zero()).then(|| u.div(i)).transpose()?
        }
        (Output::Unknown(reason), _) | (_, Output::Unknown(reason)) => {
            return value_of(calculator, circuit, &Output::Unknown(reason.clone()), false).map(Err);
        }
        _ => None,
    };
    Ok(ratio.ok_or_else(|| ValueResponse { text: Some(msg!("core.electro.interface.unknown_no_current_flows")), ..ValueResponse::absent("unknown") }))
}

pub(crate) fn known(calculator: &LatexCalculator, q: &PhysicalQuantity) -> Result<ValueResponse> {
    let q = with_prefix(q.simplify()?, calculator.precision())?;
    let (value, _, result) = calculator.present(&q)?;
    Ok(ValueResponse {
        status: "known".into(),
        result: Some(result),
        value: Some(value.to_plain_string()),
        unit: Some(crate::units::registry::format(&q.unit)),
        source: None,
        text: None,
        phase: None,
        phase_value: None,
    })
}

/// A phasor `q` as its magnitude, which gets a prefix like a real value, and its phase in
/// degrees: 0° or 180° for a real value, none for 0, whose argument is undefined.
pub(crate) fn phasor(calculator: &LatexCalculator, q: &PhysicalQuantity) -> Result<ValueResponse> {
    let (size, degrees) = polar(q)?;
    let mut response = known(calculator, &size)?;
    with_phase(calculator, &mut response, degrees)?;
    Ok(response)
}

/// The magnitude of a phasor in its unit, and its phase in degrees (`None` for 0).
fn polar(q: &PhysicalQuantity) -> Result<(PhysicalQuantity, Option<Value>)> {
    let q = q.simplify()?;
    let not_phasor = || QuantusError::other(msg!("core.eval.calculator.value_not_form_bi"));
    let (re, im) = q.value.re_im().ok_or_else(not_phasor)?;
    let (size, degrees) = if im.is_zero() {
        match () {
            _ if re.is_zero() => (re, None),
            _ if re.is_negative()? => (re.neg(), Some(Value::int(180))),
            _ => (re, Some(Value::zero())),
        }
    } else {
        let modulus = q.value.modulus().ok_or_else(not_phasor)??;
        let argument = q.value.argument().ok_or_else(not_phasor)??;
        (modulus, Some(angles::to_degrees(&argument)?))
    };
    Ok((PhysicalQuantity::new(size, q.unit), degrees))
}

/// Fills in the phase of `response` from `degrees`, if there is one.
fn with_phase(calculator: &LatexCalculator, response: &mut ValueResponse, degrees: Option<Value>) -> Result<()> {
    if let Some(degrees) = degrees {
        let (value, _, shown) = calculator.present(&PhysicalQuantity::dimensionless(degrees))?;
        response.phase = Some(in_degrees_latex(&shown));
        response.phase_value = Some(value.to_plain_string());
    }
    Ok(())
}

/// The electrical units a result is shown with a prefix in.
const PREFIXED: [Kind; 7] = [Kind::Volt, Kind::Ampere, Kind::Watt, Kind::Var, Kind::VoltAmpere, Kind::Ohm, Kind::Siemens];
/// The prefixes from pico to tera, a power of a thousand apart, by that power: `m` is −1.
const THOUSANDS: [&str; 9] = ["p", "n", "\u{b5}", "m", "", "k", "M", "G", "T"];

/// A result in V, A, W, var, VA, Ω or S gets the metric prefix that puts its number between 1 and 1000:
/// 0,004 A is 4 mA. The size is read from the number as it is rounded, so 0,9999996 mA at six
/// digits becomes 1 mA rather than 1000 µA. Zero, complex values and any other unit stay as they are.
pub(crate) fn with_prefix(q: PhysicalQuantity, precision: usize) -> Result<PhysicalQuantity> {
    with_prefix_in(q, precision, &PREFIXED)
}

/// [`with_prefix`] for a result in one of `kinds`.
fn with_prefix_in(q: PhysicalQuantity, precision: usize, kinds: &[Kind]) -> Result<PhysicalQuantity> {
    let Some(atom) = q.unit.as_atom().filter(|a| a.prefix().is_none() && kinds.contains(&a.kind())) else {
        return Ok(q);
    };
    let Ok(rounded) = q.decimal(precision) else { return Ok(q) };
    if rounded.is_zero() {
        return Ok(q);
    }
    let digits = rounded.unscaled().to_string().trim_start_matches('-').len() as i64;
    let thousands = (digits - 1 - rounded.scale()).div_euclid(3).clamp(-4, 4);
    if thousands == 0 {
        return Ok(q);
    }
    let symbol = THOUSANDS[(thousands + 4) as usize];
    let prefix = Prefix::METRIC.iter().find(|p| p.symbol == symbol).expect("a metric prefix");
    q.to(&Unit::from(Atom::prefixed(atom.kind(), *prefix)))
}

/// The response for `output`; with `phasor`, a known value is shown as magnitude and phase.
fn value_of(calculator: &LatexCalculator, circuit: &Circuit, output: &Output, phasor: bool) -> Result<ValueResponse> {
    match output {
        Output::Known(q) if phasor => self::phasor(calculator, q),
        Output::Known(q) => known(calculator, q),
        // Not shown yet; A6 leaves the fields out.
        Output::Absent => Ok(ValueResponse::absent("absent")),
        Output::Unknown(reason) => {
            Ok(ValueResponse { text: Some(msg!("core.electro.interface.unknown", reason.text())), ..ValueResponse::absent("unknown") })
        }
        Output::Relative { value, source } => {
            let current = circuit
                .elements
                .iter()
                .any(|e| e.id == *source && matches!(e.kind, ElementKind::CurrentSource { .. }));
            // A phasor's ratio is its magnitude, with its phase beside it.
            let (value, degrees) = if phasor { polar(value)? } else { (value.clone(), None) };
            // A ratio of two voltages (or currents) is shown as a percentage.
            let shown = if value.is_dimensionless() {
                PhysicalQuantity::dimensionless(value.value.mul(&Value::int(100)))
            } else {
                value.clone()
            };
            let (number, _, result) = calculator.present(&with_prefix(shown.simplify()?, calculator.precision())?)?;
            let result = if value.is_dimensionless() { format!("{result}\\,\\%") } else { result };
            let plain = |latex: &str| latex.replace("{,}", ",").replace("\\,\\mathrm{", " ").replace("\\,\\%", " %").replace(['{', '}'], "");
            let mut response = ValueResponse {
                result: Some(result.clone()),
                value: Some(number.to_plain_string()),
                unit: Some(crate::units::registry::format(&shown.unit)),
                source: Some(source.clone()),
                ..ValueResponse::absent("relative")
            };
            with_phase(calculator, &mut response, degrees)?;
            let reading = match &response.phase_value {
                Some(_) => {
                    let angle = response.phase.as_deref().unwrap_or_default().replace("^{\\circ}", "°");
                    format!("{} ∠ {}", plain(&result), plain(&angle))
                }
                None => plain(&result),
            };
            Ok(ValueResponse {
                text: Some(if current {
                    msg!("core.electro.interface.relative_current_unknown")
                } else {
                    msg!("core.electro.interface.relative_voltage_unknown")
                }),
                ..response
            })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn z(text: &str) -> Result<PhysicalQuantity> {
        let calculator = LatexCalculator::new(10).with_settings(Settings { mode: crate::settings::Mode::Electronics, ..Settings::default() });
        Ok(complex(&calculator, &Some(text.into()), "Z")?.expect("given"))
    }

    fn parts(q: &PhysicalQuantity) -> (String, String) {
        let ohm = q.to(&find("Ω").unwrap()).unwrap();
        let part = |v: Value| v.decimal(8).unwrap().to_plain_string();
        (part(ohm.value.real_part().unwrap()), part(ohm.value.imaginary_part().unwrap()))
    }

    #[test]
    fn j_becomes_i_only_on_its_own() {
        assert_eq!(j_as_i("3+4j"), "3+4i");
        assert_eq!(j_as_i("3+j4"), "3+i4");
        assert_eq!(j_as_i("j"), "i");
        assert_eq!(j_as_i("2\\cdot j"), "2\\cdot i");
        assert_eq!(j_as_i("\\mathrm{j}"), "\\mathrm{j}");
        assert_eq!(j_as_i("\\text{abc j}"), "\\text{abc j}");
        assert_eq!(j_as_i("\\jmath"), "\\jmath");
        assert_eq!(j_as_i("kj"), "kj");
    }

    #[test]
    fn an_impedance_reads_i_j_and_polar_form() {
        assert_eq!(parts(&z("j").unwrap()), ("0".into(), "1".into()));
        assert_eq!(parts(&z("3+4j").unwrap()), ("3".into(), "4".into()));
        assert_eq!(parts(&z("3+j4").unwrap()), ("3".into(), "4".into()));
        assert_eq!(parts(&z("3+4i").unwrap()), ("3".into(), "4".into()));
        assert_eq!(parts(&z("(3+4j)\\,\\mathrm{k\\Omega}").unwrap()), ("3000".into(), "4000".into()));
        // 5∠30° = 4,3301270… + 2,5i (eight significant digits)
        assert_eq!(parts(&z("5\\angle30°").unwrap()), ("4.330127".into(), "2.5".into()));
        assert_eq!(parts(&z("5\\angle 30").unwrap()), ("4.330127".into(), "2.5".into()));
    }

    #[test]
    fn an_impedance_as_a_plain_number_is_in_ohm() {
        let q = z("50").unwrap();
        assert_eq!(crate::units::registry::format(&q.unit), "Ω");
        assert_eq!(parts(&q), ("50".into(), "0".into()));
    }

    fn element(json: &str) -> Result<Element> {
        let request: ElementRequest = serde_json::from_str(json).unwrap();
        element_of(&LatexCalculator::new(10), &request)
    }

    #[test]
    fn the_new_kinds_are_read() {
        let si = |q: &PhysicalQuantity, unit: &str| q.to(&find(unit).unwrap()).unwrap().value.decimal(10).unwrap().to_plain_string();
        let ElementKind::Capacitor { c: Some(c) } = element(r#"{"id":"C1","kind":"capacitor","c":"10\\mu F"}"#).unwrap().kind else { panic!() };
        assert_eq!(si(&c, "F"), "0.00001");
        let ElementKind::Capacitor { c: Some(c) } = element(r#"{"id":"C1","kind":"capacitor","c":"0.001"}"#).unwrap().kind else { panic!() };
        assert_eq!(si(&c, "F"), "0.001");
        let ElementKind::Inductor { l: Some(l) } = element(r#"{"id":"L1","kind":"inductor","l":"2mH"}"#).unwrap().kind else { panic!() };
        assert_eq!(si(&l, "H"), "0.002");
        let ElementKind::Impedance { z: Some(z) } = element(r#"{"id":"Z1","kind":"impedance","z":"3+4j"}"#).unwrap().kind else { panic!() };
        assert_eq!(parts(&z), ("3".into(), "4".into()));
        assert!(matches!(element(r#"{"id":"C1","kind":"capacitor"}"#).unwrap().kind, ElementKind::Capacitor { c: None }));
    }

    #[test]
    fn an_ac_source_reads_its_frequency_and_its_phase_in_degrees() {
        let ac = |json: &str| match element(json).unwrap().kind {
            ElementKind::VoltageSource { ac: Some(ac), .. } | ElementKind::CurrentSource { ac: Some(ac), .. } => ac,
            other => panic!("{other:?}"),
        };
        let rad = |q: &PhysicalQuantity| q.to(&find("rad").unwrap()).unwrap().value.decimal(8).unwrap().to_plain_string();
        let source = ac(r#"{"id":"V1","kind":"acVoltageSource","u":"230","f":"50Hz","phase":"30"}"#);
        assert_eq!(source.frequency.unwrap().to(&find("Hz").unwrap()).unwrap().value, Value::int(50));
        assert_eq!(rad(&source.phase.unwrap()), "0.52359878");
        assert_eq!(rad(&ac(r#"{"id":"V1","kind":"acVoltageSource","phase":"30°"}"#).phase.unwrap()), "0.52359878");
        assert_eq!(rad(&ac(r#"{"id":"V1","kind":"acVoltageSource","phase":"1\\,\\mathrm{rad}"}"#).phase.unwrap()), "1");
        let plain = ac(r#"{"id":"I1","kind":"acCurrentSource","i":"2","f":"50"}"#);
        assert_eq!(crate::units::registry::format(&plain.frequency.unwrap().unit), "Hz");
        assert!(plain.phase.is_none());
        assert!(ac(r#"{"id":"I1","kind":"acCurrentSource"}"#).frequency.is_none());
    }

    #[test]
    fn a_phasor_shows_its_magnitude_and_its_phase_in_degrees() {
        let calculator = LatexCalculator::new(4);
        let volt = |v: Value| PhysicalQuantity::new(v, find("V").unwrap());
        let shown = |r: &ValueResponse| (r.result.clone().unwrap(), r.phase.clone(), r.phase_value.clone());
        // 1 − i: √2 ∠ −45°
        let r = phasor(&calculator, &volt(Value::one().sub(&Value::I))).unwrap();
        assert_eq!(shown(&r), ("1{,}414\\,\\mathrm{V}".into(), Some("-45^{\\circ}".into()), Some("-45".into())));
        // A real value: 0° or 180°, with the prefix of its magnitude.
        let r = phasor(&calculator, &volt(Value::ratio(-3, 1000))).unwrap();
        assert_eq!(shown(&r), ("3\\,\\mathrm{mV}".into(), Some("180^{\\circ}".into()), Some("180".into())));
        assert_eq!(phasor(&calculator, &volt(Value::int(5))).unwrap().phase.as_deref(), Some("0^{\\circ}"));
        assert_eq!(in_degrees_latex("2{,}02 \\cdot 10^{-6}"), "{2{,}02 \\cdot 10^{-6}}^{\\circ}");
        // 0 has no phase.
        let r = phasor(&calculator, &volt(Value::zero())).unwrap();
        assert_eq!((r.phase, r.phase_value), (None, None));
    }

    #[test]
    fn a_relative_ac_value_is_a_percentage_with_a_phase() {
        let request: CircuitRequest = serde_json::from_str(
            r#"{"precision": 4, "nodes": [0, 1, 2], "elements": [
                {"id": "V1", "kind": "acVoltageSource", "a": 1, "b": 0, "f": "50Hz"},
                {"id": "R1", "kind": "resistor", "a": 1, "b": 2, "r": "1000"},
                {"id": "C1", "kind": "capacitor", "a": 2, "b": 0, "c": "\\frac{1}{100000\\pi}"}]}"#,
        )
        .unwrap();
        let settings = Settings { mode: crate::settings::Mode::Electronics, ..Settings::default() };
        let response = solve_circuit(&settings, &request).unwrap();
        let c1 = response.elements.iter().find(|e| e.id == "C1").unwrap();
        assert_eq!(c1.voltage.status, "relative");
        assert_eq!(c1.voltage.result.as_deref(), Some("70{,}71\\,\\%"));
        assert_eq!(c1.voltage.phase.as_deref(), Some("-45^{\\circ}"));
        assert_eq!(c1.voltage.text.as_deref(), Some("relative, 70,71 % ∠ -45° (voltage unknown)"));
    }

    fn respond_to(json: &str) -> CircuitResponse {
        let request: CircuitRequest = serde_json::from_str(json).unwrap();
        let settings = Settings { mode: crate::settings::Mode::Electronics, ..Settings::default() };
        solve_circuit(&settings, &request).unwrap()
    }

    fn element_response<'a>(response: &'a CircuitResponse, id: &str) -> &'a ElementResponse {
        response.elements.iter().find(|e| e.id == id).unwrap()
    }

    #[test]
    fn an_ac_part_shows_its_impedance_and_its_reactive_and_apparent_power() {
        let response = respond_to(
            r#"{"precision": 4, "nodes": [0, 1, 2], "elements": [
                {"id": "V1", "kind": "acVoltageSource", "a": 1, "b": 0, "u": "10V", "f": "50Hz"},
                {"id": "R1", "kind": "resistor", "a": 1, "b": 2, "r": "1000"},
                {"id": "C1", "kind": "capacitor", "a": 2, "b": 0, "c": "\\frac{1}{100000\\pi}"}]}"#,
        );
        let c1 = element_response(&response, "C1");
        let z = c1.impedance.as_ref().unwrap();
        assert_eq!((z.result.as_deref(), z.phase.as_deref()), (Some("1\\,\\mathrm{k\\Omega }"), Some("-90^{\\circ}")));
        // |U_C| = 10 V/√2, so Q = −|U_C|²/X_C = −50 mvar and S = 50 mVA; P = 0.
        assert_eq!(c1.power.result.as_deref(), Some("0\\,\\mathrm{W}"));
        let reactive = c1.reactive.as_ref().unwrap();
        assert_eq!((reactive.result.as_deref(), reactive.unit.as_deref(), reactive.phase.as_deref()), (Some("-50\\,\\mathrm{mvar}"), Some("mvar"), None));
        assert_eq!(c1.apparent.as_ref().unwrap().result.as_deref(), Some("50\\,\\mathrm{mVA}"));
        assert!(c1.harmonics.is_empty());
        // A source has no impedance.
        assert!(element_response(&response, "V1").impedance.is_none());
    }

    #[test]
    fn an_impedance_has_its_real_part_as_resistance_and_c_and_l_have_none() {
        let response = respond_to(
            r#"{"precision": 4, "nodes": [0, 1, 2, 3], "elements": [
                {"id": "V1", "kind": "acVoltageSource", "a": 1, "b": 0, "u": "10V", "f": "50Hz"},
                {"id": "Z1", "kind": "impedance", "a": 1, "b": 2, "z": "3+4j"},
                {"id": "C1", "kind": "capacitor", "a": 2, "b": 3, "c": "1mF"},
                {"id": "L1", "kind": "inductor", "a": 3, "b": 0, "l": "1mH"},
                {"id": "R1", "kind": "resistor", "a": 1, "b": 0, "r": "5"}]}"#,
        );
        let z1 = element_response(&response, "Z1");
        assert_eq!(z1.resistance.as_ref().unwrap().result.as_deref(), Some("3\\,\\mathrm{\\Omega }"));
        assert!(element_response(&response, "C1").resistance.is_none());
        assert!(element_response(&response, "L1").resistance.is_none());
        assert_eq!(element_response(&response, "R1").resistance.as_ref().unwrap().result.as_deref(), Some("5\\,\\mathrm{\\Omega }"));
    }

    #[test]
    fn several_frequencies_list_each_harmonic_and_have_no_impedance() {
        let response = respond_to(
            r#"{"precision": 4, "nodes": [0, 1, 2], "elements": [
                {"id": "V0", "kind": "voltageSource", "a": 1, "b": 2, "u": "3V"},
                {"id": "V1", "kind": "acVoltageSource", "a": 2, "b": 0, "u": "4V", "f": "50Hz"},
                {"id": "R1", "kind": "resistor", "a": 1, "b": 0, "r": "1"}]}"#,
        );
        let r1 = element_response(&response, "R1");
        assert!(r1.impedance.is_none());
        assert_eq!(r1.voltage.result.as_deref(), Some("5\\,\\mathrm{V}"));
        assert_eq!(r1.voltage.phase, None);
        let frequencies: Vec<_> = r1.harmonics.iter().map(|h| h.frequency.result.clone().unwrap()).collect();
        assert_eq!(frequencies, ["0\\,\\mathrm{Hz}", "50\\,\\mathrm{Hz}"]);
        assert!(r1.harmonics[0].reactive.is_none());
        assert_eq!(r1.harmonics[1].voltage.phase.as_deref(), Some("0^{\\circ}"));
        let listed: Vec<_> = response.frequencies.iter().map(|f| f.result.clone().unwrap()).collect();
        assert_eq!(listed, frequencies);
        let node = response.nodes.iter().find(|n| n.id == 2).unwrap();
        assert_eq!((node.voltage.result.as_deref(), node.voltage.phase.as_deref()), (Some("4\\,\\mathrm{V}"), None));
        assert_eq!(node.harmonics.len(), 2);
        assert_eq!(node.harmonics[1].voltage.phase.as_deref(), Some("0^{\\circ}"));
        // The DC part has no phase.
        assert_eq!(r1.harmonics[0].voltage.phase, None);
    }

    #[test]
    fn a_given_r_c_or_l_has_its_nearest_standard_values() {
        let response = respond_to(
            r#"{"precision": 4, "nodes": [0, 1, 2, 3], "elements": [
                {"id": "V1", "kind": "acVoltageSource", "a": 1, "b": 0, "u": "10V", "f": "50Hz"},
                {"id": "R1", "kind": "resistor", "a": 1, "b": 2, "r": "4.8k\\Omega"},
                {"id": "C1", "kind": "capacitor", "a": 2, "b": 3, "c": "0.1\\mu F"},
                {"id": "L1", "kind": "inductor", "a": 3, "b": 0, "l": "1.05mH"}]}"#,
        );
        let shown = |v: &StandardValueResponse| (v.value.result.clone().unwrap(), v.deviation.result.clone().unwrap());
        let r1 = element_response(&response, "R1").standard.as_ref().unwrap();
        assert_eq!(shown(&r1.e12), ("4{,}7\\,\\mathrm{k\\Omega }".into(), "-2{,}1\\,\\%".into()));
        assert_eq!(shown(&r1.e24), shown(&r1.e12));
        assert_eq!(shown(&r1.e96), ("4{,}75\\,\\mathrm{k\\Omega }".into(), "-1\\,\\%".into()));
        assert_eq!(r1.e96.deviation.unit.as_deref(), Some("%"));
        let c1 = element_response(&response, "C1").standard.as_ref().unwrap();
        assert_eq!(shown(&c1.e12), ("100\\,\\mathrm{nF}".into(), "0\\,\\%".into()));
        let l1 = element_response(&response, "L1").standard.as_ref().unwrap();
        assert_eq!(shown(&l1.e24).0, "1{,}1\\,\\mathrm{mH}");
        assert_eq!(shown(&l1.e96).0, "1{,}05\\,\\mathrm{mH}");
        assert!(element_response(&response, "V1").standard.is_none());
    }

    #[test]
    fn a_computed_value_has_no_standard_value() {
        let response = respond_to(
            r#"{"nodes": [0, 1, 2], "elements": [
                {"id": "V1", "kind": "voltageSource", "a": 1, "b": 0, "u": "10V"},
                {"id": "R1", "kind": "resistor", "a": 1, "b": 2, "r": "1k\\Omega"},
                {"id": "R2", "kind": "resistor", "a": 2, "b": 0},
                {"id": "P1", "kind": "potentiometer", "a": 2, "b": 0, "wiper": 0, "rTotal": "4.8k\\Omega", "position": "0.5"}],
                "reverse": {"element": "R2", "parameter": "resistance", "measure": {"kind": "current", "element": "R1"}, "value": "5mA"}}"#,
        );
        assert!(response.reverse.is_some());
        assert!(element_response(&response, "R1").standard.is_some());
        assert!(element_response(&response, "R2").standard.is_none());
        assert!(element_response(&response, "P1").standard.is_none());
    }

    #[test]
    fn a_dc_circuit_leaves_every_ac_field_out() {
        let response = respond_to(
            r#"{"nodes": [0, 1], "elements": [
                {"id": "V1", "kind": "voltageSource", "a": 1, "b": 0, "u": "10V"},
                {"id": "R1", "kind": "resistor", "a": 1, "b": 0, "r": "5"}]}"#,
        );
        let json = serde_json::to_string(&response).unwrap();
        for field in ["phase", "harmonics", "frequencies", "reactive", "apparent", "impedance"] {
            assert!(!json.contains(field), "{field} in {json}");
        }
    }

    #[test]
    fn a_value_without_a_phase_leaves_the_fields_out() {
        let r = known(&LatexCalculator::new(4), &PhysicalQuantity::new(Value::int(5), find("V").unwrap())).unwrap();
        let json = serde_json::to_string(&r).unwrap();
        assert!(!json.contains("phase"), "{json}");
    }

    #[test]
    fn a_wrong_unit_names_the_field() {
        let error = element(r#"{"id":"C1","kind":"capacitor","c":"\\frac{1}{"}"#).unwrap_err().to_string();
        assert!(error.starts_with("C1 capacitance:") || error.starts_with("C1 Kapazität:"), "{error}");
    }
}
