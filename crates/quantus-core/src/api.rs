//! The shape of what crosses to the UI, as serde structs. Field names and nullability equal the
//! Kotlin `CalculationResponse` / `VariableResponse` / `ErrorResponse` (camelCase, absent values
//! as `null`), so the React side keeps its types. The functions at the bottom are what a
//! transport (the Tauri commands) calls; they hold no state of their own.

use serde::{Deserialize, Serialize};

use crate::electro::interface;
use crate::forms::ResultForm;
use crate::eval::{Calculation, Step};
use crate::session::{SessionStore, Variable};
use crate::settings::Settings;
use crate::error::Span;
use crate::QuantusError;
use crate::text::msg;

/// An `evaluate` call: the input as the user typed it.
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CalculationRequest {
    pub latex: String,
    pub session_id: Option<String>,
    /// Significant digits for this one call; `None` uses the default.
    pub precision: Option<i64>,
    /// Milliseconds since 1970 (UTC), for the history; the shell sends it when it knows the time.
    pub at: Option<i64>,
}

/// One evaluated input, ready for display: the steps of F6, the result in LaTeX and as a plain
/// number, plus what the input did to the session.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CalculationResponse {
    /// The input re-rendered canonically (`/` as `\frac{}{}`).
    pub input: String,
    /// The finished line: `F = 20\,\mathrm{N}`.
    pub latex: String,
    /// Just the result, without the label: `20\,\mathrm{N}`.
    pub result: String,
    pub steps: Vec<StepResponse>,
    /// The whole calculation as a copyable `align*` block (F7).
    pub align_block: String,
    /// The numeric value in full precision, unformatted.
    pub value: String,
    /// The imaginary part of a complex result; `value` is then the real part.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub imaginary: Option<String>,
    pub unit: String,
    /// The unit in LaTeX, `\mathrm{N}`, empty for a plain number: what follows the number in
    /// another form of the result (ENG).
    pub unit_latex: String,
    /// The informational name of the quantity (F11), e.g. "force".
    pub quantity_name: Option<String>,
    /// The dimension as Indriya wrote it, e.g. `[M]·[L]/[T]²`.
    pub dimension: String,
    /// Set when the input defined a variable (`r_1 = 0{,}5m`).
    pub variable: Option<VariableResponse>,
    /// Domain restrictions for algebraic expressions, e.g. `["x \\neq -3, 2, 4"]`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub domain_restrictions: Option<Vec<String>>,
    /// Set when the result is shown as typed because its variables have no value.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub warning: Option<String>,
    /// The result written other ways than `result` (°′″, …), for a form switch.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub forms: Vec<ResultForm>,
    /// The bits of a Basis-N result, for a bit view.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bits: Option<crate::basen::BitView>,
}

impl CalculationResponse {
    pub fn of(calculation: &Calculation, variable: Option<&Variable>) -> Self {
        CalculationResponse {
            input: calculation.input.clone(),
            latex: calculation.latex.clone(),
            result: calculation.result.clone(),
            steps: calculation.steps.iter().map(StepResponse::of).collect(),
            align_block: calculation.align_block(),
            value: calculation.value.to_plain_string(),
            imaginary: calculation.imaginary.as_ref().map(|im| im.to_plain_string()),
            unit: calculation.unit.clone(),
            unit_latex: if calculation.quantity.unit.is_one() {
                String::new()
            } else {
                crate::units::latex::format(&calculation.quantity.unit)
            },
            quantity_name: calculation.quantity_name.clone(),
            dimension: calculation.quantity.dimension().to_string(),
            variable: variable.map(VariableResponse::of),
            domain_restrictions: calculation.domain_restrictions.clone(),
            warning: calculation.warning.clone(),
            forms: calculation.forms.clone(),
            bits: calculation.bits.clone(),
        }
    }
}

/// `kind` is `symbolic`, `substituted`, `result`, `algebraic`, or `note`.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StepResponse {
    pub kind: String,
    pub latex: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rule: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub explanation: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub before: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub after: Option<String>,
}

impl StepResponse {
    pub fn of(step: &Step) -> Self {
        StepResponse {
            kind: step.kind.name().to_string(),
            latex: step.latex.clone(),
            rule: step.rule.clone(),
            explanation: step.explanation.clone(),
            before: step.before.clone(),
            after: step.after.clone(),
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub struct VariableResponse {
    /// `r_1`: the key the session uses.
    pub key: String,
    /// `r_{1}`: the name in LaTeX.
    pub symbol: String,
    /// `0{,}5\,\mathrm{m}`: value and unit in LaTeX.
    pub latex: String,
    pub value: String,
    pub unit: String,
}

impl VariableResponse {
    pub fn of(variable: &Variable) -> Self {
        VariableResponse {
            key: variable.key.clone(),
            symbol: variable.symbol.clone(),
            latex: variable.latex.clone(),
            value: variable.value.to_plain_string(),
            unit: variable.unit.clone(),
        }
    }
}

/// Everything that went wrong is reported like this.
///
/// `span` is the stretch of the input the error is about (0-based characters), for marking it;
/// `position` is its start, kept for readers that only show a number. `reason` is the message
/// without the position a parse error adds to `error`, for a reader that marks the span.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub struct ApiError {
    pub error: String,
    pub position: Option<usize>,
    #[serde(default)]
    pub span: Option<Span>,
    #[serde(default)]
    pub reason: String,
}

impl ApiError {
    /// An error about no particular part of the input.
    pub fn new(message: impl Into<String>) -> Self {
        let error = message.into();
        ApiError { reason: error.clone(), error, position: None, span: None }
    }
}

impl From<QuantusError> for ApiError {
    fn from(error: QuantusError) -> Self {
        ApiError { error: error.to_string(), position: error.position(), span: error.span(), reason: error.reason() }
    }
}

impl std::fmt::Display for ApiError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.error)
    }
}

impl std::error::Error for ApiError {}

pub fn evaluate(store: &mut SessionStore, request: &CalculationRequest) -> Result<CalculationResponse, ApiError> {
    let _language = crate::text::Scope::new(store.settings.language);
    let settings = store.settings.clone();
    let session = store.session(request.session_id.as_deref());
    let (calculation, variable) = session.evaluate_with(&request.latex, request.precision, &settings)?;
    let response = CalculationResponse::of(&calculation, variable.as_ref());
    session.record(&request.latex, response.clone(), request.at);
    Ok(response)
}

pub fn define_variable(store: &mut SessionStore, request: &CalculationRequest) -> Result<VariableResponse, ApiError> {
    let _language = crate::text::Scope::new(store.settings.language);
    let settings = store.settings.clone();
    let session = store.session(request.session_id.as_deref());
    Ok(VariableResponse::of(&session.define_from_with(&request.latex, request.precision, &settings)?))
}

/// A letter of an input and its LaTeX: `{ key: "m_1", symbol: "m_{1}" }`.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FreeVariable {
    pub key: String,
    pub symbol: String,
}

/// The letters of the input that have no value yet: what CALC asks for, in order.
pub fn free_variables(store: &mut SessionStore, request: &CalculationRequest) -> Result<Vec<FreeVariable>, ApiError> {
    let _language = crate::text::Scope::new(store.settings.language);
    let settings = store.settings.clone();
    let session = store.session(request.session_id.as_deref());
    let keys = session.free_variables(&request.latex, &settings)?;
    Ok(keys.into_iter().map(|key| FreeVariable { symbol: crate::session::symbol_of(&key), key }).collect())
}

/// A value given to a letter: `{ key: "x", latex: "3" }`.
#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct Assignment {
    pub key: String,
    pub latex: String,
}

/// CALC: the values first become session variables, then the input is evaluated with them, so
/// the steps show them substituted.
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CalcRequest {
    pub latex: String,
    pub values: Vec<Assignment>,
    pub session_id: Option<String>,
    pub precision: Option<i64>,
}

pub fn calc(store: &mut SessionStore, request: &CalcRequest) -> Result<CalculationResponse, ApiError> {
    let _language = crate::text::Scope::new(store.settings.language);
    let settings = store.settings.clone();
    let session = store.session(request.session_id.as_deref());
    for value in &request.values {
        session.assign(&value.key, &value.latex, request.precision, &settings)?;
    }
    let (calculation, variable) = session.evaluate_with(&request.latex, request.precision, &settings)?;
    Ok(CalculationResponse::of(&calculation, variable.as_ref()))
}

/// SOLVE: the input solved for `variable`, the other letters from `values` and the session.
/// `start` begins Newton's method where no exact method applies.
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SolveRequest {
    pub latex: String,
    pub variable: String,
    pub values: Vec<Assignment>,
    pub start: Option<String>,
    pub session_id: Option<String>,
    pub precision: Option<i64>,
}

pub fn solve_for(store: &mut SessionStore, request: &SolveRequest) -> Result<CalculationResponse, ApiError> {
    let _language = crate::text::Scope::new(store.settings.language);
    let settings = store.settings.clone();
    let session = store.session(request.session_id.as_deref());
    for value in &request.values {
        session.assign(&value.key, &value.latex, request.precision, &settings)?;
    }
    let calculation = session.solve_for(&request.latex, &request.variable, request.start.as_deref(), request.precision, &settings)?;
    Ok(CalculationResponse::of(&calculation, None))
}

/// An equation to solve for a letter, or a term to write otherwise; no session is used.
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SuggestRequest {
    pub latex: String,
    /// The letter to solve for, by default the first one.
    pub variable: Option<String>,
}

/// The lines that solve an equation with several letters for one of them.
pub fn rearrange(settings: &Settings, request: &SuggestRequest) -> Result<Vec<StepResponse>, ApiError> {
    let _language = crate::text::Scope::new(settings.language);
    let steps = crate::rearrange::rearrange(&request.latex, request.variable.as_deref(), settings)?;
    Ok(steps.iter().map(StepResponse::of).collect())
}

/// Other forms of a term: a common factor taken out, a logarithm split.
pub fn other_forms(settings: &Settings, request: &SuggestRequest) -> Result<Vec<StepResponse>, ApiError> {
    let _language = crate::text::Scope::new(settings.language);
    let steps = crate::algebra::forms::other_forms(&request.latex)?;
    Ok(steps.iter().map(StepResponse::of).collect())
}

pub use crate::electro::interface::{CircuitRequest, CircuitResponse, MarkResponse, SweepRequest, SweepResponse};

/// Solves a circuit. It touches no session, so it needs the settings only, not the store.
pub fn solve_circuit(settings: &Settings, request: &CircuitRequest) -> Result<CircuitResponse, ApiError> {
    Ok(interface::solve_circuit(settings, request)?)
}

/// The frequency response of a circuit (Bode plot). Stateless, like `solve_circuit`.
pub fn sweep_circuit(settings: &Settings, request: &SweepRequest) -> Result<SweepResponse, ApiError> {
    Ok(interface::sweep_circuit(settings, request)?)
}

pub use crate::analysis::interface::{
    AnalysisRequest, AnalysisResponse, AreaRequest, AreaResponse, AsymptoteResponse, IntersectionRequest, IntersectionResponse,
    LineResponse, PlotResponse,
    PointResponse, RegionResponse, SampleRequest, SampleResponse, SectionResponse, SplineRequest, SplineResponse,
    TableRequest, TableResponse, TableRowResponse, TangentRequest, TangentResponse,
};

/// The curve sketch of a function (analysis mode). Stateless, like `solve_circuit`.
pub fn analyze(settings: &Settings, request: &AnalysisRequest) -> Result<AnalysisResponse, ApiError> {
    Ok(crate::analysis::interface::analyze(settings, request)?)
}

/// Curve segments for a panned or zoomed graph.
pub fn sample_function(settings: &Settings, request: &SampleRequest) -> Result<SampleResponse, ApiError> {
    Ok(crate::analysis::interface::sample_function(settings, request)?)
}

/// Tangent and normal at a point.
pub fn tangent(settings: &Settings, request: &TangentRequest) -> Result<TangentResponse, ApiError> {
    Ok(crate::analysis::interface::tangent(settings, request)?)
}

/// The area between the graph and the x-axis.
pub fn area(settings: &Settings, request: &AreaRequest) -> Result<AreaResponse, ApiError> {
    Ok(crate::analysis::interface::area(settings, request)?)
}

/// Where two functions meet.
pub fn intersections(settings: &Settings, request: &IntersectionRequest) -> Result<IntersectionResponse, ApiError> {
    Ok(crate::analysis::interface::intersections(settings, request)?)
}

/// The spline or polynomial through given points, as a function to sketch.
pub fn spline(settings: &Settings, request: &SplineRequest) -> Result<SplineResponse, ApiError> {
    Ok(crate::analysis::interface::spline(settings, request)?)
}

/// A table of values.
pub fn value_table(settings: &Settings, request: &TableRequest) -> Result<TableResponse, ApiError> {
    Ok(crate::analysis::interface::value_table(settings, request)?)
}

pub use crate::eval::linear_system::{LinearSystemRequest, LinearSystemResponse};

/// A system of linear equations, typed or as a matrix (linear systems mode). It uses no session
/// variables, so like `analyze` it needs the settings only.
pub fn linear_system(settings: &Settings, request: &LinearSystemRequest) -> Result<LinearSystemResponse, ApiError> {
    Ok(crate::eval::linear_system::linear_system(settings, request)?)
}

pub use crate::kirchhoff::interface::{KirchhoffElement, KirchhoffRequest, KirchhoffResponse};

/// A resistor network worked out by the junction and loop rules (Kirchhoff mode). Stateless,
/// like `solve_circuit`.
pub fn kirchhoff(settings: &Settings, request: &KirchhoffRequest) -> Result<KirchhoffResponse, ApiError> {
    Ok(crate::kirchhoff::interface::kirchhoff(settings, request)?)
}

pub use crate::kirchhoff::compare::{CompareRequest, CompareResponse, Difference};

/// Whether a drawing is the circuit a reference describes, however it is laid out: the pairing of
/// its parts with the reference's, or the first difference.
pub fn compare_circuits(settings: &Settings, request: &CompareRequest) -> Result<CompareResponse, ApiError> {
    Ok(crate::kirchhoff::compare::compare_circuits(settings, request)?)
}

pub use crate::geometry::interface::{
    Entry, Form, GeometryRequest, GeometryResponse, Measure, ObjectResponse, Scene, SceneObject, Shape, Task, TaskResponse, ViewObject,
    ViewRequest, ViewResponse,
};

/// A scene of points, vectors, lines, planes, spheres and circles and a task on it (Geometry
/// mode). Stateless: the shell keeps the scene.
pub fn geometry(settings: &Settings, request: &GeometryRequest) -> Result<GeometryResponse, ApiError> {
    Ok(crate::geometry::interface::geometry(settings, request)?)
}

/// The scene projected for the 3D view: the primitives a shell draws, far to near.
pub fn geometry_view(settings: &Settings, request: &ViewRequest) -> Result<ViewResponse, ApiError> {
    Ok(crate::geometry::interface::geometry_view(settings, request)?)
}

pub use crate::logic::interface::{
    CircuitResponse as LogicCircuitResponse, ErrorResponse as LogicErrorResponse, KmapResponse, LogicRequest, LogicResponse,
    LogicScene, LogicTask, Operand as LogicOperand, OutputResponse as LogicOutputResponse, SceneOutput as LogicOutput,
    Source as LogicSource, TaskResponse as LogicTaskResponse,
};

/// A scene of logic functions, each from a truth table, an expression, a minterm list or the
/// drawn circuit, and a task on it (Logic mode). Stateless: the shell keeps the scene.
pub fn logic(settings: &Settings, request: &LogicRequest) -> Result<LogicResponse, ApiError> {
    Ok(crate::logic::interface::logic(settings, request)?)
}

/// A number of a first course in digital technology written, read or converted in any base and
/// word width, with the working (`basen::course`). Stateless.
pub fn base_n_task(settings: &Settings, request: &crate::basen::course::NumberRequest) -> Result<crate::basen::course::NumberResponse, ApiError> {
    Ok(crate::basen::course::answer(settings, request)?)
}

/// An ENG or ←ENG step on a result: its `value` (and `imaginary`) from the
/// [`CalculationResponse`], `steps` presses of ENG (negative for ←ENG; 0 is the first press).
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct EngineeringRequest {
    pub value: String,
    pub imaginary: Option<String>,
    /// `unitLatex` of the response, appended after the number.
    pub unit_latex: String,
    pub steps: i32,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EngineeringResponse {
    pub latex: String,
}

/// A result in engineering notation: the exponent a multiple of three, moved by three per step,
/// or a decimal prefix with the setting on.
pub fn engineering(settings: &Settings, request: &EngineeringRequest) -> Result<EngineeringResponse, ApiError> {
    use crate::latex::numbers;
    use crate::num::Decimal;
    let parse = |text: &str| {
        Decimal::parse(text).ok_or_else(|| ApiError::new(msg!("core.api.not_number")))
    };
    let prefixes = settings.decimal_prefixes && request.unit_latex.is_empty();
    let real = parse(&request.value)?;
    let number = match &request.imaginary {
        None => numbers::engineering(&real, request.steps, prefixes),
        Some(imaginary) => {
            let imaginary = parse(imaginary)?;
            let (sign, magnitude) = if imaginary.is_negative() { ("-", Decimal::new(-imaginary.unscaled().clone(), imaginary.scale())) } else { ("+", imaginary) };
            let im = numbers::engineering(&magnitude, request.steps, false);
            if real.is_zero() {
                format!("{}({im})i", if sign == "-" { "-" } else { "" })
            } else {
                format!("{} {sign} ({im})i", numbers::engineering(&real, request.steps, false))
            }
        }
    };
    let latex = match (request.unit_latex.as_str(), &request.imaginary) {
        ("", _) => number,
        (unit, None) => format!("{number}\\,{unit}"),
        (unit, Some(_)) => format!("\\left({number}\\right)\\,{unit}"),
    };
    Ok(EngineeringResponse { latex })
}

pub use crate::stochastics::statistics::{StatisticsRequest, StatisticsResponse};
pub use crate::stochastics::StatisticValue;

/// The statistics of a data list (Statistik). Stateless: the shell keeps the lists.
pub fn statistics(settings: &Settings, request: &StatisticsRequest) -> Result<StatisticsResponse, ApiError> {
    let _language = crate::text::Scope::new(settings.language);
    Ok(crate::stochastics::statistics::statistics(settings, request)?)
}

pub use crate::stochastics::distributions::{Distribution, DistributionRequest, DistributionResponse, DistributionResult};

/// A probability of the normal, binomial or Poisson distribution (Verteilungen). Stateless.
pub fn distribution(settings: &Settings, request: &DistributionRequest) -> Result<DistributionResponse, ApiError> {
    let _language = crate::text::Scope::new(settings.language);
    Ok(crate::stochastics::distributions::distribution(settings, request)?)
}

pub use crate::constants::{ConstantCategory, ConstantInfo};

/// The physical constants by category, for a CONST menu or a picker, named in `language`.
pub fn constants(language: crate::settings::Language) -> Vec<ConstantCategory> {
    crate::constants::catalogue(language)
}

pub use crate::units::catalogue::{UnitCategory, UnitInfo};

/// The units a conversion `▶` can aim at, by the Casio's categories, named in `language`.
pub fn conversion_units(language: crate::settings::Language) -> Vec<UnitCategory> {
    crate::units::catalogue::catalogue(language)
}

pub use crate::units::suggest::{UnitSuggestion, UnitSuggestions};

/// The input of a Physik calculation up to the cursor, for the units a soft key bar offers.
#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct UnitSuggestionRequest {
    /// The LaTeX before the cursor.
    pub before: String,
    /// The labels of the units used last, newest first.
    pub recent: Vec<String>,
    /// A shown result: its ▶unit targets are offered instead.
    pub result: Option<String>,
}

/// The units that fit the input at the cursor, best first (firmware/docs/unit-keys.md §2).
pub fn unit_suggestions(request: &UnitSuggestionRequest) -> UnitSuggestions {
    crate::units::suggest::suggest(&request.before, &request.recent, request.result.as_deref())
}

pub use crate::library_search::{HitKind, LibraryEntry, LibraryHit};

/// A quick search over the constants and conversion units.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LibrarySearchRequest {
    pub query: String,
    /// At most this many hits; 8 when left out.
    #[serde(default)]
    pub limit: Option<usize>,
}

/// The constants and units that fit a query, best first, named in `language`.
pub fn search_library(language: crate::settings::Language, request: &LibrarySearchRequest) -> Vec<LibraryHit> {
    crate::library_search::search(&request.query, language, request.limit.unwrap_or(8))
}

/// Everything the library search finds, with the names and symbols it is found by, named in
/// `language`; the handheld ranks it together with its menu entries.
pub fn library_index(language: crate::settings::Language) -> Vec<LibraryEntry> {
    crate::library_search::index(language)
}

pub use crate::session::{HistoryEntry, ModeInputs, SessionFile};

/// A session as a menu lists it.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfo {
    pub id: String,
    pub name: String,
    pub created: Option<i64>,
    pub last_used: Option<i64>,
    /// How many calculations its history holds.
    pub entries: usize,
}

impl SessionInfo {
    fn of(session: &crate::session::Session) -> Self {
        SessionInfo {
            id: session.id.clone(),
            name: session.name.clone(),
            created: session.created,
            last_used: session.last_used,
            entries: session.history().len(),
        }
    }
}

/// A new session: `name`, or one after the time `now` (UTC milliseconds) in the shell's time zone.
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct NewSessionRequest {
    pub name: Option<String>,
    pub now: Option<i64>,
    pub utc_offset_minutes: i32,
}

pub fn new_session(store: &mut SessionStore, request: &NewSessionRequest) -> SessionInfo {
    SessionInfo::of(store.create(request.name.as_deref(), request.now, request.utc_offset_minutes))
}

pub fn list_sessions(store: &SessionStore) -> Vec<SessionInfo> {
    store.sessions().into_iter().map(SessionInfo::of).collect()
}

fn existing<'a>(store: &'a mut SessionStore, id: &str) -> Result<&'a mut crate::session::Session, ApiError> {
    store.get_mut(id).ok_or_else(|| crate::session::unknown_session(id).into())
}

pub fn rename_session(store: &mut SessionStore, id: &str, name: &str) -> Result<SessionInfo, ApiError> {
    let _language = crate::text::Scope::new(store.settings.language);
    let session = existing(store, id)?;
    if name.trim().is_empty() {
        return Err(QuantusError::other(msg!("core.api.session_needs_name")).into());
    }
    session.name = name.trim().to_string();
    Ok(SessionInfo::of(session))
}

pub fn duplicate_session(store: &mut SessionStore, id: &str, now: Option<i64>) -> Result<SessionInfo, ApiError> {
    let _language = crate::text::Scope::new(store.settings.language);
    Ok(SessionInfo::of(store.duplicate(id, now)?))
}

pub fn delete_session(store: &mut SessionStore, id: &str) -> bool {
    store.delete(id)
}

/// The session as JSON, for the shell to save.
pub fn export_session(store: &mut SessionStore, id: Option<&str>) -> String {
    store.session(id).to_json()
}

/// A saved session read back; it keeps its id unless that is taken.
pub fn import_session(store: &mut SessionStore, json: &str) -> Result<SessionInfo, ApiError> {
    let _language = crate::text::Scope::new(store.settings.language);
    Ok(SessionInfo::of(store.import(json)?))
}

pub fn history(store: &mut SessionStore, id: Option<&str>) -> Vec<HistoryEntry> {
    store.session(id).history().to_vec()
}

/// The session written up as given, wanted and solution, see [`crate::writeup`].
pub fn writeup(store: &mut SessionStore, id: Option<&str>) -> crate::writeup::Writeup {
    let settings = store.settings.clone();
    crate::writeup::build(store.session(id), &settings)
}

pub fn clear_history(store: &mut SessionStore, id: Option<&str>) {
    store.session(id).clear_history();
}

pub fn get_mode_inputs(store: &mut SessionStore, id: Option<&str>) -> ModeInputs {
    store.session(id).mode_inputs.clone()
}

pub fn set_mode_inputs(store: &mut SessionStore, id: Option<&str>, inputs: ModeInputs) {
    store.session(id).mode_inputs = inputs;
}

/// The remote engine: a request as JSON answered as JSON, see [`crate::remote`].
pub use crate::remote::dispatch;

pub fn get_settings(store: &SessionStore) -> Settings {
    store.settings.clone()
}

/// Replaces the settings for all following calls, after checking them.
pub fn set_settings(store: &mut SessionStore, settings: Settings) -> Result<Settings, ApiError> {
    let _language = crate::text::Scope::new(settings.language);
    settings.validate()?;
    store.settings = settings;
    Ok(store.settings.clone())
}

pub fn list_variables(store: &mut SessionStore, session_id: Option<&str>) -> Vec<VariableResponse> {
    store.session(session_id).variables().iter().map(VariableResponse::of).collect()
}

pub fn delete_variable(store: &mut SessionStore, key: &str, session_id: Option<&str>) {
    store.session(session_id).remove(key);
}

pub use crate::equation_check::{EquationCheckRequest, EquationCheckResponse, Verdict as EquationVerdict};

/// Whether a typed equation is one of the equations that hold, up to order, side, factor and
/// form; if not, the term that is off. Stateless.
pub fn check_equation(request: &EquationCheckRequest) -> Result<EquationCheckResponse, ApiError> {
    Ok(crate::equation_check::check_equation(request)?)
}

pub use crate::expression::{ExpressionRequest, ExpressionResponse, ExpressionValue, WordUse};

/// An expression of the small dialect lessons written as data use (Quantus Learning's `is:`,
/// `when:` …): the names it reads and, given values, what it comes to, exactly where it can be.
/// Stateless.
pub fn expression(settings: &Settings, request: &ExpressionRequest) -> Result<ExpressionResponse, ApiError> {
    let _language = crate::text::Scope::new(settings.language);
    Ok(crate::expression::expression(request)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    fn request(latex: &str) -> CalculationRequest {
        CalculationRequest { latex: latex.into(), ..Default::default() }
    }

    fn json_of(response: &impl Serialize) -> Value {
        serde_json::to_value(response).unwrap()
    }

    /// Mirrors `CalculatorControllerTest`: the milestone, field by field.
    #[test]
    fn the_milestone_has_the_kotlin_response_shape() {
        let mut store = SessionStore::new();
        // The Kotlin engine showed one step per rule, as Brief does.
        store.settings.step_detail = crate::settings::StepDetail::Brief;
        let body = json_of(&evaluate(&mut store, &request("F = 2kg \\cdot 10\\frac{m}{s^2}")).unwrap());
        assert_eq!(body["latex"], "F = 20\\,\\mathrm{N}");
        assert_eq!(body["result"], "20\\,\\mathrm{N}");
        assert_eq!(body["value"], "20");
        assert_eq!(body["unit"], "N");
        assert_eq!(body["quantityName"], "force");
        assert!(body["dimension"].is_string());
        assert_eq!(body["steps"].as_array().unwrap().len(), 2);
        assert_eq!(body["steps"][0]["kind"], "symbolic");
        assert_eq!(body["steps"][1]["kind"], "result");
        assert!(body["alignBlock"].as_str().unwrap().contains("\\begin{align*}"));
        assert!(body["variable"].is_null());

        let mut keys: Vec<_> = body.as_object().unwrap().keys().cloned().collect();
        keys.sort();
        assert_eq!(
            keys,
            ["alignBlock", "dimension", "input", "latex", "quantityName", "result", "steps", "unit", "unitLatex", "value", "variable"]
        );
    }

    #[test]
    fn eng_steps_a_result_by_three() {
        let mut store = SessionStore::new();
        let body = evaluate(&mut store, &request("1234\\,\\mathrm{m}")).unwrap();
        assert_eq!(body.unit_latex, "\\mathrm{m}");
        let eng = |steps, settings: &Settings| {
            let request = EngineeringRequest { value: body.value.clone(), unit_latex: body.unit_latex.clone(), steps, ..Default::default() };
            engineering(settings, &request).unwrap().latex
        };
        assert_eq!(eng(0, &Settings::default()), "1{,}234 \\cdot 10^{3}\\,\\mathrm{m}");
        assert_eq!(eng(-1, &Settings::default()), "1234 \\cdot 10^{0}\\,\\mathrm{m}");
        let prefixes = Settings { decimal_prefixes: true, ..Settings::default() };
        let plain = EngineeringRequest { value: "0.047".into(), steps: 0, ..Default::default() };
        assert_eq!(engineering(&prefixes, &plain).unwrap().latex, "47\\,\\mathrm{m}");
        let complex = EngineeringRequest { value: "1500".into(), imaginary: Some("-2".into()), steps: 0, ..Default::default() };
        assert_eq!(engineering(&Settings::default(), &complex).unwrap().latex, "1{,}5 \\cdot 10^{3} - (2 \\cdot 10^{0})i");
    }

    #[test]
    fn dimension_is_indrias_string_of_the_simplified_unit() {
        let mut store = SessionStore::new();
        let body = json_of(&evaluate(&mut store, &request("F = 2kg \\cdot 10\\frac{m}{s^2}")).unwrap());
        // N, not kg·m/s²: the result is simplified first, and a Dimension keeps its build order.
        assert_eq!(body["dimension"], "[L]·[M]/[T]²");
    }

    #[test]
    fn a_definition_comes_back_as_a_variable() {
        let mut store = SessionStore::new();
        let body = json_of(&evaluate(&mut store, &request("m_1 = 2kg")).unwrap());
        assert_eq!(
            body["variable"],
            json!({ "key": "m_1", "symbol": "m_{1}", "latex": "2\\,\\mathrm{kg}", "value": "2", "unit": "kg" })
        );
    }

    #[test]
    fn variables_list_in_definition_order_and_delete() {
        let mut store = SessionStore::new();
        evaluate(&mut store, &request("m_1 = 2kg")).unwrap();
        evaluate(&mut store, &request("a_1 = 10\\frac{m}{s^2}")).unwrap();
        let listed = json_of(&list_variables(&mut store, None));
        assert_eq!(listed.as_array().unwrap().len(), 2);
        assert_eq!(listed[0]["key"], "m_1");
        assert_eq!(listed[1]["key"], "a_1");
        delete_variable(&mut store, "m_1", None);
        assert_eq!(list_variables(&mut store, None).len(), 1);
    }

    #[test]
    fn define_returns_the_variable_and_rejects_expressions() {
        let mut store = SessionStore::new();
        let variable = define_variable(&mut store, &request("r_1 = 0{,}5m")).unwrap();
        assert_eq!((variable.key.as_str(), variable.value.as_str()), ("r_1", "0.5"));
        let error = define_variable(&mut store, &request("2kg \\cdot 3")).unwrap_err();
        assert!(error.error.contains("does not define a variable"));
    }

    #[test]
    fn errors_carry_the_span_they_are_about() {
        let mut store = SessionStore::new();
        let parse = evaluate(&mut store, &request("2 +")).unwrap_err();
        assert!(parse.position.is_some());
        assert_eq!(json_of(&parse)["position"], json!(parse.position));

        let dimension = evaluate(&mut store, &request("1m + 1s")).unwrap_err();
        assert_eq!(
            json_of(&dimension),
            json!({
                "error": "Incompatible units: m (length) and s (time) cannot be added.",
                "position": 0,
                "span": { "start": 0, "end": 7 },
                "reason": "Incompatible units: m (length) and s (time) cannot be added."
            })
        );
    }

    #[test]
    fn requests_use_camel_case_and_tolerate_missing_fields() {
        let request: CalculationRequest =
            serde_json::from_value(json!({ "latex": "1m", "sessionId": "s", "precision": 7 })).unwrap();
        assert_eq!((request.session_id.as_deref(), request.precision), (Some("s"), Some(7)));
        let bare: CalculationRequest = serde_json::from_value(json!({ "latex": "1m" })).unwrap();
        assert_eq!((bare.session_id, bare.precision), (None, None));
    }

    #[test]
    fn settings_apply_to_later_calls_and_are_validated() {
        let mut store = SessionStore::new();
        assert_eq!(evaluate(&mut store, &request("a^2+2ab+b^2")).unwrap().result, "(a + b)^{2}");

        let expanded = Settings { binomial_form: crate::settings::BinomialForm::Expanded, precision: 3, ..Settings::default() };
        set_settings(&mut store, expanded.clone()).unwrap();
        assert_eq!(get_settings(&store), expanded);
        assert_eq!(evaluate(&mut store, &request("(a+b)^2")).unwrap().result, r"a^{2} + 2 \cdot a \cdot b + b^{2}");
        assert_eq!(evaluate(&mut store, &request("\\frac{1}{3}")).unwrap().result, "0{,}333");

        let error = set_settings(&mut store, Settings { precision: 0, ..Settings::default() }).unwrap_err();
        assert!(error.error.contains("between 1 and"));
        assert_eq!(get_settings(&store), expanded);
    }

    #[test]
    fn a_compact_binomial_stays_as_it_is_when_binomial_form_is_asked_for() {
        let mut store = SessionStore::new();
        let binomial = Settings { binomial_form: crate::settings::BinomialForm::Binomial, ..Settings::default() };
        set_settings(&mut store, binomial).unwrap();
        assert_eq!(evaluate(&mut store, &request("(x+1)^2")).unwrap().result, "(x + 1)^{2}");
        // A lone variable is shown as typed, with a warning that it has no value.
        let lone = evaluate(&mut store, &request("x")).unwrap();
        assert_eq!(lone.result, "x");
        assert!(lone.warning.unwrap().contains("The variable x has no value"));
    }

    #[test]
    fn an_expression_that_stays_as_typed_is_returned_with_a_warning() {
        let mut store = SessionStore::new();
        let kept = evaluate(&mut store, &request("4x^{83} + 5x^{17}")).unwrap();
        assert_eq!(kept.result, "4x^{83} + 5x^{17}");
        assert!(kept.warning.unwrap().contains("The variable x has no value"));
        // A simplified result is an answer, so it carries no warning.
        assert_eq!(evaluate(&mut store, &request("x + x")).unwrap().warning, None);
    }

    #[test]
    fn the_analysis_has_its_response_shape() {
        let request: AnalysisRequest = serde_json::from_value(json!({ "latex": "f(x) = x^3 - 3x" })).unwrap();
        let body = json_of(&analyze(&Settings::default(), &request).unwrap());
        let mut keys: Vec<_> = body.as_object().unwrap().keys().cloned().collect();
        keys.sort();
        assert_eq!(keys, ["asymptotes", "function", "parameters", "period", "plot", "points", "sections", "variable"]);
        assert_eq!(body["function"], "f(x) = x^{3} - 3x");
        let ids: Vec<_> = body["sections"].as_array().unwrap().iter().map(|s| s["id"].as_str().unwrap().to_string()).collect();
        assert_eq!(
            ids,
            ["derivatives", "domain", "symmetry", "yIntercept", "zeros", "extrema", "inflection", "monotonicity", "curvature", "behaviour", "antiderivative"]
        );
        assert_eq!(body["sections"][5]["status"], "ok");
        assert_eq!(body["sections"][0]["steps"][0]["kind"], "algebraic");
        let max = body["points"].as_array().unwrap().iter().find(|p| p["kind"] == "max").unwrap();
        assert_eq!((max["name"].clone(), max["x"].clone(), max["y"].clone()), (json!("Max"), json!(-1.0), json!(2.0)));
        assert!(body["plot"]["xMin"].as_f64().unwrap() < -1.8);
        assert!(!body["plot"]["segments"].as_array().unwrap().is_empty());
        assert!(body["period"].is_null());

        let keys_of = |value: &serde_json::Value| {
            let mut keys: Vec<String> = value.as_object().unwrap().keys().cloned().collect();
            keys.sort();
            keys
        };
        assert_eq!(keys_of(&body["sections"][0]), ["id", "message", "result", "status", "steps", "title"]);
        assert_eq!(keys_of(max), ["kind", "latex", "name", "period", "x", "y"]);
        assert_eq!(keys_of(&body["plot"]), ["ends", "segments", "xMax", "xMin", "yMax", "yMin"]);
        let pole = json_of(&analyze(&Settings::default(), &AnalysisRequest { latex: "\\frac{1}{x}".into(), ..Default::default() }).unwrap());
        assert_eq!(keys_of(&pole["asymptotes"][0]), ["intercept", "kind", "latex", "period", "side", "slope", "x"]);

        let german = Settings { language: crate::settings::Language::De, ..Settings::default() };
        let body = json_of(&analyze(&german, &request).unwrap());
        let titles: Vec<_> = body["sections"].as_array().unwrap().iter().map(|s| s["title"].as_str().unwrap().to_string()).collect();
        assert_eq!(
            titles,
            [
                "Ableitungen",
                "Definitionsbereich",
                "Symmetrie",
                "Schnittpunkt mit der y-Achse",
                "Nullstellen",
                "Extrempunkte",
                "Wendepunkte",
                "Monotonie",
                "Krümmung",
                "Verhalten an den Rändern und Asymptoten",
                "Stammfunktion"
            ]
        );
    }

    #[test]
    fn the_analysis_tasks_and_errors_go_through_the_api() {
        let settings = Settings::default();
        let pole = json_of(&analyze(&settings, &AnalysisRequest { latex: "\\frac{x^2-1}{x-2}".into(), ..Default::default() }).unwrap());
        let kinds: Vec<_> = pole["asymptotes"].as_array().unwrap().iter().map(|a| a["kind"].as_str().unwrap().to_string()).collect();
        assert_eq!(kinds, ["vertical", "oblique"]);
        assert_eq!(pole["asymptotes"][1]["side"], "both");

        let sampled = sample_function(&settings, &SampleRequest { latex: "\\frac{1}{x}".into(), x_min: -2.0, x_max: 2.0, samples: 100, ..Default::default() }).unwrap();
        assert_eq!(sampled.segments.len(), 2);

        let tangent = json_of(&tangent(&settings, &TangentRequest { latex: "x^2".into(), x0: "1".into(), ..Default::default() }).unwrap());
        assert_eq!(tangent["tangent"], json!({ "kind": "line", "slope": 2.0, "intercept": -1.0, "x": null, "latex": "t(x) = 2x - 1" }));
        assert_eq!(tangent["point"]["latex"], "P\\left(1 \\mid 1\\right)");

        let area = area(&settings, &AreaRequest { latex: "x^3 - 3x".into(), ..Default::default() }).unwrap();
        assert_eq!((area.area.as_str(), area.signed.as_str()), ("\\frac{9}{2}", "0"));
        assert_eq!(area.regions.len(), 2);
        assert!(!area.regions[0].segments.is_empty());

        let table = value_table(&settings, &TableRequest { latex: "x^2".into(), from: "0".into(), to: "2".into(), step: "1".into(), ..Default::default() }).unwrap();
        assert_eq!(table.rows[2], TableRowResponse { x: "2".into(), y: Some("4".into()), x_value: 2.0, y_value: Some(4.0) });

        let meet = json_of(&intersections(&settings, &IntersectionRequest { latex: "g(x) = f(x) + 1".into(), other: "x + 1".into(), definitions: vec!["f(x) = x^2".into()], ..Default::default() }).unwrap());
        assert_eq!(meet["points"][0]["name"], "P_{1}");
        assert_eq!(meet["points"][1]["latex"], "P_{2}\\left(1 \\mid 2\\right)");
        let parse = analyze(&settings, &AnalysisRequest { latex: "x^2 +".into(), ..Default::default() }).unwrap_err();
        assert!(parse.position.is_some());
        let ambiguous = analyze(&settings, &AnalysisRequest { latex: "t^2 + a".into(), ..Default::default() }).unwrap_err();
        assert!(ambiguous.error.contains("which is the variable") && ambiguous.position.is_none());
        let family = json_of(&analyze(&settings, &AnalysisRequest { latex: "x^2 + a".into(), ..Default::default() }).unwrap());
        assert_eq!(family["parameters"], serde_json::json!(["a"]));
        assert!(!family["plot"]["segments"].as_array().unwrap().is_empty());
    }

    #[test]
    fn the_linear_system_has_its_request_and_response_shape() {
        let typed: LinearSystemRequest = serde_json::from_value(json!({ "equations": "x + y = 1; x - y = 0" })).unwrap();
        let given: LinearSystemRequest = serde_json::from_value(json!({ "matrix": { "rows": [["1", "1", "1"], ["1", "-1", ""]] } })).unwrap();
        let body = json_of(&linear_system(&Settings::default(), &given).unwrap());
        let mut keys: Vec<_> = body.as_object().unwrap().keys().cloned().collect();
        keys.sort();
        assert_eq!(keys, ["alignBlock", "equations", "matrix", "result", "steps", "unknowns"]);
        assert_eq!(body["unknowns"], json!(["x_{1}", "x_{2}"]));
        assert_eq!(linear_system(&Settings::default(), &typed).unwrap().result, "x = \\frac{1}{2} \\land y = \\frac{1}{2}");
        let error = linear_system(&Settings::default(), &LinearSystemRequest::Equations("x^2 = 1; y = 2".into())).unwrap_err();
        assert!(error.error.contains("not linear") && error.position.is_none());
    }

    #[test]
    fn the_kirchhoff_mode_has_its_request_and_response_shape() {
        let request: KirchhoffRequest = serde_json::from_value(json!({ "elements": [
            { "id": "V1", "kind": "voltageSource", "u": "10V", "pa": { "x": 0, "y": 4 }, "pb": { "x": 0, "y": 0 } },
            { "id": "R1", "kind": "resistor", "r": "5\\Omega", "pa": { "x": 0, "y": 0 }, "pb": { "x": 4, "y": 0 } },
            { "id": "W1", "kind": "wire", "pa": { "x": 4, "y": 0 }, "pb": { "x": 4, "y": 4 } },
            { "id": "W2", "kind": "wire", "pa": { "x": 4, "y": 4 }, "pb": { "x": 0, "y": 4 } },
            { "id": "GND1", "kind": "ground" }
        ] })).unwrap();
        let body = json_of(&kirchhoff(&Settings::default(), &request).unwrap());
        let mut keys: Vec<_> = body.as_object().unwrap().keys().cloned().collect();
        keys.sort();
        assert_eq!(
            keys,
            ["alignBlock", "branches", "elements", "equivalent", "error", "junctions", "learner", "loops", "matrix", "notes", "powerBalance", "result", "source", "steps", "unknowns"]
        );
        assert_eq!(body["result"], json!(["I_{1} = 2\\,\\mathrm{A}"]));
        assert_eq!(body["loops"][0]["name"], "L_{1}");
        assert_eq!(body["branches"][0]["lead"], "V1");
        assert_eq!(body["elements"][1]["current"]["result"], "2\\,\\mathrm{A}");
        assert_eq!(body["powerBalance"]["latex"], "\\sum P_{\\mathrm{gen}} = 20\\,\\mathrm{W} = \\sum P_{\\mathrm{cons}}");
        assert!(body["alignBlock"].as_str().unwrap().contains("P_{\\mathrm{gen}}"));
    }

    #[test]
    fn sessions_are_separate_through_the_api() {
        let mut store = SessionStore::new();
        let mut one = request("r_1 = 1m");
        one.session_id = Some("one".into());
        evaluate(&mut store, &one).unwrap();
        let mut two = request("2 \\cdot r_1");
        two.session_id = Some("two".into());
        assert!(evaluate(&mut store, &two).unwrap_err().error.contains("r_1"));
    }
}
