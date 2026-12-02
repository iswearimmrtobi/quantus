//! The circuit calculator's JSON shape: a [`CircuitRequest`] in, a [`CircuitResponse`] out.
//! Parameters arrive as the text the user typed and are read by the calculator's own parser,
//! so the editor accepts exactly what the calculator accepts. The conventions are those of
//! `api.rs`: camelCase, absent values as `null`.

use serde::{Deserialize, Serialize};

use crate::error::{QuantusError, Result};
use crate::eval::{LatexCalculator, Variables};
use crate::num::Value;
use crate::quantity::PhysicalQuantity;
use crate::settings::Settings;
use crate::units::{find, Atom, Kind, Prefix, Unit};

use super::circuit::{Circuit, Element, ElementKind};
use super::materials::Material;
use super::reverse::{solve_for, Measure, Parameter, Reverse, Target};
use super::solve::{solve_at, ElementResult, Output, Solution};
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
    /// `resistance`, `length`, `area`, `voltage`, `current`, `power`, `totalResistance` or `position`.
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
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NodeResponse {
    pub id: u32,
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
}

impl ValueResponse {
    fn absent(status: &str) -> Self {
        ValueResponse { status: status.into(), result: None, value: None, unit: None, source: None, text: None }
    }
}

pub fn solve_circuit(settings: &Settings, request: &CircuitRequest) -> Result<CircuitResponse> {
    let _language = Scope::new(settings.language);
    let precision = match request.precision {
        Some(p) if p < 1 => return Err(QuantusError::other(msg!("core.electro.interface.precision_too_small"))),
        Some(p) => p as usize,
        None => settings.precision,
    };
    let calculator = LatexCalculator::new(precision).with_settings(settings.clone());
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

/// A blank text is a missing parameter. With a `unit`, a plain number is taken in it.
fn optional(calculator: &LatexCalculator, text: &Option<String>, what: &str, unit: Option<&str>) -> Result<Option<PhysicalQuantity>> {
    match text.as_deref().map(str::trim).filter(|t| !t.is_empty()) {
        Some(text) => in_unit(quantity(calculator, text, what)?, unit).map(Some),
        None => Ok(None),
    }
}

/// A plain number in `unit`; anything with a unit, or without a `unit` to give, as it is.
fn in_unit(q: PhysicalQuantity, unit: Option<&str>) -> Result<PhysicalQuantity> {
    Ok(match unit {
        Some(symbol) if q.is_dimensionless() => PhysicalQuantity::new(q.dimensionless_value()?, find(symbol).expect("unit is registered")),
        _ => q,
    })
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
    let output = |o: &Output| value_of(calculator, circuit, o);
    let nodes = solution
        .nodes
        .iter()
        .map(|n| Ok(NodeResponse { id: n.id, voltage: output(&n.voltage)? }))
        .collect::<Result<Vec<_>>>()?;
    let elements = solution
        .elements
        .iter()
        .map(|e| {
            Ok(ElementResponse {
                id: e.id.clone(),
                voltage: output(&e.voltage)?,
                current: output(&e.current)?,
                power: output(&e.power)?,
                resistance: resistance_of(calculator, circuit, e)?,
                notes: e.notes.clone(),
            })
        })
        .collect::<Result<Vec<_>>>()?;
    Ok(CircuitResponse { nodes, elements, reverse })
}

fn resistance_of(calculator: &LatexCalculator, circuit: &Circuit, result: &ElementResult) -> Result<Option<ValueResponse>> {
    let Some(element) = circuit.elements.iter().find(|e| e.id == result.id) else { return Ok(None) };
    let given = match &element.kind {
        ElementKind::Resistor { r } => r.clone(),
        ElementKind::Wire(wire) => Some(wire.resistance()?.0),
        ElementKind::Potentiometer { r_total, .. } => r_total.clone(),
        ElementKind::PowerLoad { .. } => None,
        ElementKind::VoltageSource { .. } | ElementKind::CurrentSource { .. } => return Ok(None),
        // Their behaviour is an impedance, not a resistance (AC A6).
        ElementKind::Capacitor { .. } | ElementKind::Inductor { .. } | ElementKind::Impedance { .. } => return Ok(None),
    };
    if let Some(r) = given {
        return known(calculator, &r).map(Some);
    }
    // Relative values are for a source of one unit, which cancels out of U/I.
    let ratio = match (&result.voltage, &result.current) {
        (Output::Known(u), Output::Known(i)) | (Output::Relative { value: u, .. }, Output::Relative { value: i, .. }) => {
            (!i.value.is_zero()).then(|| u.div(i)).transpose()?
        }
        (Output::Unknown(reason), _) | (_, Output::Unknown(reason)) => {
            return value_of(calculator, circuit, &Output::Unknown(reason.clone())).map(Some);
        }
        _ => None,
    };
    match ratio {
        Some(r) => known(calculator, &r).map(Some),
        None => Ok(Some(ValueResponse { text: Some(msg!("core.electro.interface.unknown_no_current_flows")), ..ValueResponse::absent("unknown") })),
    }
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
    })
}

/// The electrical units a result is shown with a prefix in.
const PREFIXED: [Kind; 5] = [Kind::Volt, Kind::Ampere, Kind::Watt, Kind::Ohm, Kind::Siemens];
/// The prefixes from pico to tera, a power of a thousand apart, by that power: `m` is −1.
const THOUSANDS: [&str; 9] = ["p", "n", "\u{b5}", "m", "", "k", "M", "G", "T"];

/// A result in V, A, W, Ω or S gets the metric prefix that puts its number between 1 and 1000:
/// 0,004 A is 4 mA. The size is read from the number as it is rounded, so 0,9999996 mA at six
/// digits becomes 1 mA rather than 1000 µA. Zero, complex values and any other unit stay as they are.
pub(crate) fn with_prefix(q: PhysicalQuantity, precision: usize) -> Result<PhysicalQuantity> {
    let Some(atom) = q.unit.as_atom().filter(|a| a.prefix().is_none() && PREFIXED.contains(&a.kind())) else {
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

fn value_of(calculator: &LatexCalculator, circuit: &Circuit, output: &Output) -> Result<ValueResponse> {
    match output {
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
            // A ratio of two voltages (or currents) is shown as a percentage.
            let shown = if value.is_dimensionless() {
                PhysicalQuantity::dimensionless(value.value.mul(&Value::int(100)))
            } else {
                value.clone()
            };
            let (number, _, result) = calculator.present(&with_prefix(shown.simplify()?, calculator.precision())?)?;
            let result = if value.is_dimensionless() { format!("{result}\\,\\%") } else { result };
            let reading = result.replace("{,}", ",").replace("\\,\\mathrm{", " ").replace("\\,\\%", " %").replace('}', "");
            Ok(ValueResponse {
                status: "relative".into(),
                result: Some(result),
                value: Some(number.to_plain_string()),
                unit: Some(crate::units::registry::format(&shown.unit)),
                source: Some(source.clone()),
                text: Some(if current {
                    msg!("core.electro.interface.relative_current_unknown")
                } else {
                    msg!("core.electro.interface.relative_voltage_unknown")
                }),
            })
        }
    }
}
