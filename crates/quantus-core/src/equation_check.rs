//! Checking an equation someone typed against the equations that hold, as a teacher would: the
//! order of the terms, the side they stand on, a common factor and the form (solved for one
//! quantity or not) do not matter. Where it does not match, the likeliest slip is named: a term
//! with the wrong sign, a term too many, or one missing.
//!
//! The typed equation counts as an expected one when it holds wherever that one does: solved for a
//! quantity the expected equation is linear in, the solution makes the typed one hold, for any
//! values of the others. That is tested on exact rational sample points, so
//! `I_{1} = \frac{U_{q1} - U}{R_{1}}` matches `R_{1} I_{1} + U - U_{q1} = 0`. A factor the typed
//! equation was multiplied by is taken as not zero.
//!
//! Definitions (`U_{R1} = R_{1} I_{1}`) let one quantity stand for an expression, so both forms
//! of a rule count; known values let numbers stand for symbols. Subscripts are compared by their
//! letters and digits only: `U_{\mathrm{AB}}`, `U_{AB}` and `U_{A_B}` are one quantity.
//!
//! A list of solutions (`x = -3 \lor x = 3`, `x = \pm 3`) is compared by its values with the
//! solutions of a polynomial equation. Where the sample points can't be worked out (roots,
//! logarithms, symbolic powers), two equations still count as one when the algebra pipeline
//! simplifies the difference of their sides to 0.

use std::collections::{BTreeMap, BTreeSet};

use dashu::integer::{IBig, UBig};
use dashu::rational::RBig;
use serde::{Deserialize, Serialize};

use crate::algebra::pipeline::{collect_variables, simplify_node};
use crate::algebra::poly::Poly;
use crate::analysis::calculus::differentiate;
use crate::algebra::verify::eval_rational;
use crate::latex::ast::{Node, Operator};
use crate::latex::parser::{parse_with, ParseOptions};
use crate::latex::serializer;
use crate::eval::{Evaluator, Variables};
use crate::quantity::PhysicalQuantity;
use crate::num::DEFAULT_PRECISION;
use crate::settings::{Mode, Settings};
use crate::num::Decimal;
use crate::{QuantusError, Result};

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct EquationCheckRequest {
    /// The equation as typed, LaTeX.
    pub equation: String,
    /// Equations that hold, LaTeX; the typed one is right if it is one of them.
    pub expected: Vec<String>,
    /// Quantities that stand for an expression, symbol → expression: `U_{R1}` → `R_{1} I_{1}`.
    pub definitions: BTreeMap<String, String>,
    /// Known values, symbol → number (in SI units, without a unit). They are tried only when the
    /// equation in symbols does not match, so numbers typed in place of symbols count.
    pub values: BTreeMap<String, String>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Verdict {
    /// It is one of the expected equations.
    Right,
    /// It has no `=`.
    NoEquation,
    /// It uses quantities none of the expected equations, definitions or values know.
    UnknownSymbols,
    /// One term has the wrong sign.
    Sign,
    /// One term is too many; in a list of solutions, one that is none.
    Extra,
    /// One term is missing; in a list of solutions, one of them.
    Missing,
    Wrong,
    /// It can't be worked out at the sample points, as with roots, logarithms or `\sin`, so it
    /// is called neither right nor wrong.
    CannotTell,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EquationCheckResponse {
    pub verdict: Verdict,
    /// The expected equation it is (`right`) or is closest to (`sign`, `extra`, `missing`).
    pub expected: Option<usize>,
    /// The term that is off, LaTeX: as typed for `sign` and `extra`, as expected for `missing`.
    pub term: Option<String>,
    /// The quantities nobody knows, LaTeX: `U_{R4}`.
    pub symbols: Vec<String>,
}

/// The letters and digits of every subscript, so `U_{\mathrm{AB}}` reads as `U_{AB}`.
fn plain_subscripts(source: &str) -> String {
    let chars: Vec<char> = source.chars().collect();
    let mut out = String::new();
    let mut k = 0;
    while k < chars.len() {
        if chars[k] == '_' && chars.get(k + 1) == Some(&'{') {
            let mut depth = 0;
            let mut end = k + 1;
            while end < chars.len() {
                match chars[end] {
                    '{' => depth += 1,
                    '}' => {
                        depth -= 1;
                        if depth == 0 {
                            break;
                        }
                    }
                    _ => {}
                }
                end += 1;
            }
            let inner: String = chars[k + 2..end.min(chars.len())].iter().collect();
            let mut plain = String::new();
            let mut letters = inner.chars().peekable();
            while let Some(c) = letters.next() {
                if c == '\\' {
                    // A command such as `\mathrm` or `\text` is dropped, its argument kept.
                    while letters.peek().is_some_and(|c| c.is_ascii_alphabetic()) {
                        letters.next();
                    }
                } else if c.is_alphanumeric() {
                    plain.push(c);
                }
            }
            out.push_str(&format!("_{{{plain}}}"));
            k = end + 1;
        } else {
            out.push(chars[k]);
            k += 1;
        }
    }
    out
}

fn options() -> ParseOptions {
    // Every letter is a quantity: `V` and `A` are not volt and ampere here.
    ParseOptions { units: false, imaginary_i: false, ..ParseOptions::default() }
}

/// An input as `left = right`, or as an expression if it has no `=`.
enum Input {
    Equation(Node, Node),
    Expression(Node),
}

fn read(source: &str) -> Result<Input> {
    let formula = parse_with(&plain_subscripts(source), &options())?;
    if let Some(label) = formula.label {
        let left = Node::Variable { name: label.name, index: label.index.unwrap_or_default(), position: Node::SYNTHETIC };
        return Ok(Input::Equation(left, formula.expression));
    }
    Ok(match formula.expression {
        Node::Equation { left, right, .. } => Input::Equation(*left, *right),
        other => Input::Expression(other),
    })
}

pub(crate) fn expression(source: &str) -> Result<Node> {
    match read(source)? {
        Input::Expression(node) => Ok(node),
        Input::Equation(..) => Err(QuantusError::other(format!("{source}: an expression, not an equation"))),
    }
}

pub(crate) fn equation(source: &str) -> Result<(Node, Node)> {
    match read(source)? {
        Input::Equation(left, right) => Ok((left, right)),
        Input::Expression(_) => Err(QuantusError::other(format!("{source}: not an equation"))),
    }
}

/// The key of a symbol as written in a request: `U_{R1}` → `U_R1`.
fn key_of(source: &str) -> Result<String> {
    match expression(source)? {
        Node::Variable { name, index, .. } => Ok(Node::variable_key(&name, &index)),
        _ => Err(QuantusError::other(format!("{source}: not a symbol"))),
    }
}

/// `U_R1` → `U_{R1}`.
fn latex_of(key: &str) -> String {
    match key.split_once('_') {
        Some((name, index)) => format!("{name}_{{{index}}}"),
        None => key.to_string(),
    }
}

/// The terms of a sum, each with whether it is subtracted.
fn terms(node: &Node, minus: bool, out: &mut Vec<(bool, Node)>) {
    match node {
        Node::Binary { operator: Operator::Plus, left, right, .. } => {
            terms(left, minus, out);
            terms(right, minus, out);
        }
        Node::Binary { operator: Operator::Minus, left, right, .. } => {
            terms(left, minus, out);
            terms(right, !minus, out);
        }
        Node::Negation { operand, .. } => terms(operand, !minus, out),
        other => out.push((minus, other.clone())),
    }
}

/// `left − right` as terms.
fn difference(left: &Node, right: &Node) -> Vec<(bool, Node)> {
    let mut out = Vec::new();
    terms(left, false, &mut out);
    terms(right, true, &mut out);
    out
}

fn sum(terms: &[(bool, Node)]) -> Node {
    let zero = || Node::Number { value: Decimal::from_i64(0), position: Node::SYNTHETIC };
    terms.iter().fold(zero(), |sum, (minus, term)| Node::Binary {
        operator: if *minus { Operator::Minus } else { Operator::Plus },
        left: Box::new(sum),
        right: Box::new(Node::Group { inner: Box::new(term.clone()), position: Node::SYNTHETIC }),
        position: Node::SYNTHETIC,
    })
}

/// Every defined quantity replaced by its expression, again inside those, a few levels deep.
fn substituted(node: &Node, definitions: &BTreeMap<String, Node>, depth: usize) -> Node {
    if let Node::Variable { name, index, .. } = node {
        if let Some(expression) = definitions.get(&Node::variable_key(name, index)) {
            if depth < 8 {
                let inner = substituted(expression, definitions, depth + 1);
                return Node::Group { inner: Box::new(inner), position: Node::SYNTHETIC };
            }
        }
        return node.clone();
    }
    node.clone().map_children(&mut |child| substituted(&child, definitions, depth))
}

/// Sample values that are neither small integers nor alike, so no coincidence makes two
/// different equations agree.
fn sample(point: usize, variable: usize) -> RBig {
    let n = (point * 7919 + variable * 104_729 + 31) % 211 + 3;
    let d = (point * 13 + variable * 29) % 17 + 2;
    let sign = if (point + variable).is_multiple_of(3) { -1 } else { 1 };
    RBig::from_parts(IBig::from(sign * n as i64), UBig::from(d as u64))
}

const POINTS: usize = 8;

struct Checker {
    definitions: BTreeMap<String, Node>,
}

impl Checker {
    /// Whether an equation has values at enough sample points to be compared at all.
    fn can_work_out(&self, terms: &[(bool, Node)], passes: &[BTreeMap<String, RBig>]) -> bool {
        let node = self.prepared(terms);
        let variables = collect_variables(&node);
        passes.iter().any(|fixed| {
            let worked = (0..POINTS).filter(|&point| {
                let mut env = fixed.clone();
                for (k, v) in variables.iter().filter(|v| !fixed.contains_key(*v)).enumerate() {
                    env.insert(v.clone(), sample(point, k));
                }
                eval_rational(&node, &env).is_some()
            });
            worked.count() >= 3
        })
    }

    /// Whether `typed` and `expected` (both `left − right`, definitions put in) are the same
    /// equation when the quantities in `fixed` have those values.
    fn same(&self, typed: &Node, expected: &Node, fixed: &BTreeMap<String, RBig>) -> bool {
        let mut variables: Vec<String> = collect_variables(typed).union(&collect_variables(expected)).cloned().collect();
        variables.retain(|v| !fixed.contains_key(v));
        let environment = |point: usize| {
            let mut env = fixed.clone();
            for (k, v) in variables.iter().enumerate() {
                env.insert(v.clone(), sample(point, k));
            }
            env
        };
        // The typed equation must not hold always: `0 = 0` says nothing.
        if (0..POINTS).all(|p| eval_rational(typed, &environment(p)).is_none_or(|t| t == RBig::ZERO)) {
            return false;
        }
        // Solved for a quantity the expected equation is linear in, its solution makes the typed
        // one hold too: the two have the same solutions, up to a factor taken as not zero.
        let xs = [RBig::from_parts(IBig::from(3), UBig::from(7u8)), RBig::from_parts(IBig::from(-5), UBig::from(3u8)), RBig::from(4)];
        let with = |env: &BTreeMap<String, RBig>, v: &str, x: &RBig| {
            let mut env = env.clone();
            env.insert(v.to_string(), x.clone());
            env
        };
        let expected_variables = collect_variables(expected);
        for unknown in variables.iter().filter(|v| expected_variables.contains(*v)) {
            let mut checked = 0;
            let mut linear = true;
            for point in 0..POINTS {
                let env = environment(point);
                let f: Option<Vec<RBig>> = xs.iter().map(|x| eval_rational(expected, &with(&env, unknown, x))).collect();
                let Some(f) = f else { continue };
                let a = (&f[1] - &f[0]) / (&xs[1] - &xs[0]);
                let b = &f[0] - &a * &xs[0];
                if &a * &xs[2] + &b != f[2] {
                    linear = false;
                    break;
                }
                if a == RBig::ZERO {
                    continue;
                }
                let root = -b / a;
                match eval_rational(typed, &with(&env, unknown, &root)) {
                    Some(t) if t != RBig::ZERO => return false,
                    Some(_) => checked += 1,
                    None => {}
                }
            }
            if linear && checked >= 3 {
                return true;
            }
        }
        // Nothing to solve for: equal up to a constant factor.
        self.proportional(typed, expected, &environment)
    }

    fn proportional(&self, typed: &Node, expected: &Node, environment: &dyn Fn(usize) -> BTreeMap<String, RBig>) -> bool {
        let mut ratio: Option<RBig> = None;
        for point in 0..POINTS {
            let env = environment(point);
            let (Some(t), Some(e)) = (eval_rational(typed, &env), eval_rational(expected, &env)) else { continue };
            match (t == RBig::ZERO, e == RBig::ZERO) {
                (true, true) => continue,
                (false, false) => {}
                _ => return false,
            }
            let r = t / e;
            if ratio.as_ref().is_some_and(|q| *q != r) {
                return false;
            }
            ratio = Some(r);
        }
        ratio.is_some()
    }

    fn prepared(&self, terms: &[(bool, Node)]) -> Node {
        substituted(&sum(terms), &self.definitions, 0)
    }
}

/// The alternatives of a line: the parts around `\lor`, and `\pm` once with each sign.
fn alternatives(source: &str) -> Vec<String> {
    let mut out = Vec::new();
    for part in source.split("\\lor").flat_map(|part| part.split("\\vee")) {
        if part.contains("\\pm") {
            out.push(part.replace("\\pm", "-"));
            out.push(part.replace("\\pm", "+"));
        } else {
            out.push(part.to_string());
        }
    }
    out
}

/// A line as the values its one unknown can take: a list such as `x = -3 \lor x = 3`, or a
/// polynomial equation up to degree four, which the solver solves completely. `None` for
/// every other line.
fn solution_set(source: &str) -> Option<(String, Vec<f64>)> {
    let variables = Variables::new();
    let evaluator = Evaluator::new(&variables).with_mode(Mode::Algebra);
    let approximate = |q: &PhysicalQuantity| -> Option<f64> {
        q.unit.is_one().then(|| q.value.decimal(20).ok()?.to_plain_string().parse().ok())?
    };
    let parts = alternatives(source);
    let mut unknown: Option<String> = None;
    let mut values = Vec::new();
    for part in &parts {
        let (left, right) = equation(part).ok()?;
        let named = match &left {
            Node::Variable { name, index, .. } if collect_variables(&right).is_empty() => Some(Node::variable_key(name, index)),
            _ => None,
        };
        if let Some(name) = named {
            if unknown.as_ref().is_some_and(|u| *u != name) {
                return None;
            }
            unknown = Some(name);
            values.push(approximate(&evaluator.evaluate(&right).ok()?)?);
            continue;
        }
        if parts.len() > 1 {
            return None;
        }
        let difference = Node::Binary {
            operator: Operator::Minus,
            left: Box::new(left.clone()),
            right: Box::new(Node::Group { inner: Box::new(right.clone()), position: Node::SYNTHETIC }),
            position: Node::SYNTHETIC,
        };
        let polynomial = Poly::from_node(&difference).ok()?;
        let name = polynomial.main_variable()?;
        if !polynomial.is_univariate() || polynomial.total_degree() > 4 {
            return None;
        }
        let whole = Node::Equation { left: Box::new(left), right: Box::new(right), position: Node::SYNTHETIC };
        for value in evaluator.solve_for(&whole, Some(&name), None).ok()?.values {
            values.push(approximate(&value)?);
        }
        unknown = Some(name);
    }
    values.sort_by(f64::total_cmp);
    values.dedup_by(|a, b| close(*a, *b));
    Some((unknown?, values))
}

fn close(a: f64, b: f64) -> bool {
    (a - b).abs() <= 1e-9 * a.abs().max(b.abs()).max(1.0)
}

/// The verdict by the solutions, where both lines have a set of them.
fn compare_solutions(request: &EquationCheckRequest) -> Option<EquationCheckResponse> {
    let (unknown, typed) = solution_set(&request.equation)?;
    let response = |verdict, expected, term| EquationCheckResponse { verdict, expected, term, symbols: Vec::new() };
    let lacks = |set: &[f64], of: &[f64]| of.iter().copied().find(|v| !set.iter().any(|w| close(*v, *w)));
    let shown = |value: f64| {
        let decimal = Decimal::parse(&format!("{value}"));
        decimal.map(|d| format!("{} = {}", latex_of(&unknown), serializer::expression(&Node::Number { value: d, position: Node::SYNTHETIC })))
    };
    let mut closest = None;
    for (index, line) in request.expected.iter().enumerate() {
        let (name, expected) = solution_set(line)?;
        if name != unknown {
            continue;
        }
        match (lacks(&typed, &expected), lacks(&expected, &typed)) {
            (None, None) => return Some(response(Verdict::Right, Some(index), None)),
            (Some(missing), None) => closest = closest.or(Some(response(Verdict::Missing, Some(index), shown(missing)))),
            (None, Some(extra)) => closest = closest.or(Some(response(Verdict::Extra, Some(index), shown(extra)))),
            _ => {}
        }
    }
    Some(closest.unwrap_or_else(|| response(Verdict::Wrong, None, None)))
}

fn inequality(source: &str) -> Option<(String, Vec<Node>)> {
    match parse_with(&plain_subscripts(source), &options()).ok()?.expression {
        Node::Call { name, arguments, .. } => Some((name.strip_prefix("relation ")?.to_string(), arguments)),
        _ => None,
    }
}

fn is_inequality(source: &str) -> bool {
    alternatives(source).iter().any(|part| inequality(part).is_some())
}

/// A piece of a solution set: its ends, and whether each belongs to it.
type Piece = (f64, f64, bool, bool);

/// The solution set of a line of inequalities in one unknown, in order and merged.
fn pieces(source: &str) -> Option<(String, Vec<Piece>)> {
    let variables = Variables::new();
    let evaluator = Evaluator::new(&variables).with_mode(Mode::Algebra);
    let approximate = |value: &crate::num::Value| -> Option<f64> { value.decimal(20).ok()?.to_plain_string().parse().ok() };
    let mut unknown: Option<String> = None;
    let mut all = Vec::new();
    for part in alternatives(source) {
        let (relations, operands) = inequality(&part)?;
        let letters: BTreeSet<String> = operands.iter().flat_map(collect_variables).collect();
        let name = letters.iter().next().filter(|_| letters.len() == 1)?.clone();
        if unknown.as_ref().is_some_and(|u| *u != name) {
            return None;
        }
        let relations: Vec<&str> = relations.split(' ').collect();
        let solution = crate::eval::inequality::solve(&evaluator, &operands, &relations, &name, DEFAULT_PRECISION).ok()?;
        for interval in solution.intervals {
            let lo = interval.lo.as_ref().map_or(Some(f64::NEG_INFINITY), |p| approximate(&p.value))?;
            let hi = interval.hi.as_ref().map_or(Some(f64::INFINITY), |p| approximate(&p.value))?;
            all.push((lo, hi, interval.lo_closed, interval.hi_closed));
        }
        unknown = Some(name);
    }
    all.sort_by(|a: &Piece, b| a.0.total_cmp(&b.0));
    let mut merged: Vec<Piece> = Vec::new();
    for piece in all {
        match merged.last_mut() {
            Some(last) if piece.0 < last.1 || (piece.0 == last.1 && (piece.2 || last.3)) => {
                if piece.1 > last.1 || (piece.1 == last.1 && piece.3) {
                    (last.1, last.3) = (piece.1, piece.3);
                }
            }
            _ => merged.push(piece),
        }
    }
    Some((unknown?, merged))
}

/// Inequalities are the same when their solution sets are.
fn compare_inequalities(request: &EquationCheckRequest) -> Option<EquationCheckResponse> {
    let response = |verdict, expected| EquationCheckResponse { verdict, expected, term: None, symbols: Vec::new() };
    let typed = pieces(&request.equation)?;
    let same = |a: f64, b: f64| a == b || close(a, b) && a.is_finite();
    let mut compared = false;
    for (index, line) in request.expected.iter().enumerate() {
        let Some(expected) = pieces(line) else { continue };
        compared = true;
        let equal = typed.0 == expected.0
            && typed.1.len() == expected.1.len()
            && typed.1.iter().zip(&expected.1).all(|(a, b)| same(a.0, b.0) && same(a.1, b.1) && a.2 == b.2 && a.3 == b.3);
        if equal {
            return Some(response(Verdict::Right, Some(index)));
        }
    }
    compared.then(|| response(Verdict::Wrong, None))
}

/// `f'(a) = value`: a line about the function `f`, `g` or `h`.
struct FunctionLine {
    name: char,
    derivative: usize,
    argument: String,
    value: String,
}

fn function_line(source: &str) -> Option<FunctionLine> {
    let mut rest = source.trim();
    let name = rest.chars().next().filter(|c| matches!(c, 'f' | 'g' | 'h'))?;
    rest = &rest[1..];
    let mut derivative = 0;
    loop {
        rest = rest.trim_start();
        if let Some(after) = rest.strip_prefix('\'').or_else(|| rest.strip_prefix("^{\\prime}")).or_else(|| rest.strip_prefix("^\\prime")) {
            (rest, derivative) = (after, derivative + 1);
        } else {
            break;
        }
    }
    rest = rest.strip_prefix("\\left").unwrap_or(rest).strip_prefix('(')?;
    let mut depth = 1;
    let close = rest.char_indices().find_map(|(i, c)| {
        match c {
            '(' => depth += 1,
            ')' => depth -= 1,
            _ => {}
        }
        (depth == 0).then_some(i)
    })?;
    let argument = rest[..close].strip_suffix("\\right").unwrap_or(&rest[..close]).to_string();
    let value = rest[close + 1..].trim_start().strip_prefix('=')?.to_string();
    Some(FunctionLine { name, derivative, argument, value })
}

/// A line about a function against its definition `f(x) = …`: the definition is derived as
/// often as the line has primes, its argument put in, and compared with the line's value.
fn compare_functions(request: &EquationCheckRequest) -> Option<EquationCheckResponse> {
    let response = |verdict, expected| EquationCheckResponse { verdict, expected, term: None, symbols: Vec::new() };
    let typed = function_line(&request.equation)?;
    let argument = expression(&typed.argument).ok()?;
    let value = expression(&typed.value).ok()?;
    for (index, line) in request.expected.iter().enumerate() {
        let Some(definition) = function_line(line) else { continue };
        let Ok(Node::Variable { name, index: subscript, .. }) = expression(&definition.argument) else { continue };
        if definition.name != typed.name || definition.derivative != 0 {
            continue;
        }
        let variable = Node::variable_key(&name, &subscript);
        let mut body = expression(&definition.value).ok()?;
        if typed.derivative > 0 {
            let derived = differentiate(&body, &variable, typed.derivative, &Settings::default()).ok()?;
            body = expression(&derived.result).ok()?;
        }
        let definitions = BTreeMap::from([(variable, argument.clone())]);
        // Put in once: `f(x + 1)` must not go round again.
        let at = replaced(&body, &definitions);
        let difference = [(false, at), (true, value.clone())];
        let whole = sum(&difference);
        let letters = collect_variables(&whole);
        let samples: Vec<RBig> = (0..POINTS)
            .filter_map(|point| {
                let env = letters.iter().enumerate().map(|(k, v)| (v.clone(), sample(point, k))).collect();
                eval_rational(&whole, &env)
            })
            .collect();
        let simplified_away = || simplify_node(&whole).is_ok_and(|r| serializer::expression(&r.node) == "0");
        return Some(if samples.len() >= 3 {
            let right = samples.iter().all(|s| *s == RBig::ZERO);
            response(if right { Verdict::Right } else { Verdict::Wrong }, right.then_some(index))
        } else if simplified_away() {
            response(Verdict::Right, Some(index))
        } else {
            response(Verdict::CannotTell, None)
        });
    }
    None
}

fn replaced(node: &Node, values: &BTreeMap<String, Node>) -> Node {
    if let Node::Variable { name, index, .. } = node {
        if let Some(value) = values.get(&Node::variable_key(name, index)) {
            return Node::Group { inner: Box::new(value.clone()), position: Node::SYNTHETIC };
        }
    }
    node.clone().map_children(&mut |child| replaced(&child, values))
}

/// The value of an expression as a float, where it is real and defined.
fn float(node: &Node, env: &BTreeMap<String, f64>) -> Option<f64> {
    let value = match node {
        Node::Number { value, .. } => value.to_rational().to_f64().value(),
        Node::Variable { name, index, .. } => *env.get(&Node::variable_key(name, index))?,
        Node::Group { inner, .. } => float(inner, env)?,
        Node::Negation { operand, .. } => -float(operand, env)?,
        Node::Abs { operand, .. } => float(operand, env)?.abs(),
        Node::Binary { operator, left, right, .. } => {
            let (l, r) = (float(left, env)?, float(right, env)?);
            match operator {
                Operator::Plus => l + r,
                Operator::Minus => l - r,
                Operator::Times | Operator::ImplicitTimes => l * r,
                Operator::Divide => l / r,
            }
        }
        Node::Fraction { numerator, denominator, .. } => float(numerator, env)? / float(denominator, env)?,
        Node::Power { base, exponent, .. } => float(base, env)?.powf(float(exponent, env)?),
        Node::Root { radicand, degree: None, .. } => float(radicand, env)?.sqrt(),
        _ => return None,
    };
    value.is_finite().then_some(value)
}

/// A formula with letters, `x = -\frac{p}{2} \pm \sqrt{\ldots}`, against a polynomial equation
/// in `x`: its values are put in at sample points. Right when every alternative is a solution
/// and there are as many as the degree.
fn compare_formula(request: &EquationCheckRequest) -> Option<EquationCheckResponse> {
    let response = |verdict, expected| EquationCheckResponse { verdict, expected, term: None, symbols: Vec::new() };
    let mut formulas = Vec::new();
    let mut unknown: Option<String> = None;
    for part in alternatives(&request.equation) {
        let (Node::Variable { name, index, .. }, value) = equation(&part).ok()? else { return None };
        let name = Node::variable_key(&name, &index);
        if unknown.as_ref().is_some_and(|u| *u != name) || collect_variables(&value).contains(&name) {
            return None;
        }
        unknown = Some(name);
        formulas.push(value);
    }
    let unknown = unknown?;
    for (index, line) in request.expected.iter().enumerate() {
        let (left, right) = equation(line).ok()?;
        let difference = Node::Binary {
            operator: Operator::Minus,
            left: Box::new(left),
            right: Box::new(Node::Group { inner: Box::new(right), position: Node::SYNTHETIC }),
            position: Node::SYNTHETIC,
        };
        let Ok(polynomial) = Poly::from_node(&difference) else { continue };
        let degree = polynomial.degree_of(&unknown);
        if degree == 0 || degree > 2 {
            continue;
        }
        let mut letters = collect_variables(&difference);
        for formula in &formulas {
            letters.extend(collect_variables(formula));
        }
        letters.remove(&unknown);
        let (mut checked, mut most) = (0, 0);
        let mut all_hold = true;
        for point in 0..60 {
            let env: BTreeMap<String, f64> =
                letters.iter().enumerate().map(|(k, v)| (v.clone(), sample(point, k).to_f64().value() / 7.0)).collect();
            let Some(mut values) = formulas.iter().map(|f| float(f, &env)).collect::<Option<Vec<_>>>() else { continue };
            for value in &values {
                let mut env = env.clone();
                env.insert(unknown.clone(), *value);
                let residual = float(&difference, &env)?;
                let scale = env.values().fold(1.0f64, |m, v| m.max(v.abs())).powi(2);
                all_hold &= residual.abs() <= 1e-7 * scale;
            }
            values.sort_by(f64::total_cmp);
            values.dedup_by(|a, b| close(*a, *b));
            most = most.max(values.len());
            checked += 1;
        }
        if checked < 3 {
            continue;
        }
        return Some(match (all_hold, most >= degree) {
            (true, true) => response(Verdict::Right, Some(index)),
            (true, false) => response(Verdict::Missing, Some(index)),
            (false, _) => response(Verdict::Wrong, None),
        });
    }
    None
}

/// Whether the algebra pipeline sees that both equations say the same, whichever side is which.
fn same_simplified(typed: &[(bool, Node)], expected: &[(bool, Node)]) -> bool {
    [false, true].iter().any(|&turned| {
        let mut both = typed.to_vec();
        both.extend(expected.iter().map(|(minus, term)| (*minus == turned, term.clone())));
        simplify_node(&sum(&both)).is_ok_and(|r| serializer::expression(&r.node) == "0")
    })
}

pub fn check_equation(request: &EquationCheckRequest) -> Result<EquationCheckResponse> {
    let response = |verdict, expected, term, symbols| EquationCheckResponse { verdict, expected, term, symbols };
    let plain = request.definitions.is_empty() && request.values.is_empty();
    if function_line(&request.equation).is_some() || request.expected.iter().any(|e| function_line(e).is_some()) {
        return Ok(compare_functions(request).unwrap_or_else(|| response(Verdict::CannotTell, None, None, Vec::new())));
    }
    let listed = |source: &String| alternatives(source).len() > 1;
    if is_inequality(&request.equation) || request.expected.iter().any(|e| is_inequality(e)) {
        return Ok(compare_inequalities(request).unwrap_or_else(|| response(Verdict::CannotTell, None, None, Vec::new())));
    }
    if plain && (listed(&request.equation) || request.expected.iter().any(listed)) {
        return Ok(compare_solutions(request)
            .or_else(|| compare_formula(request))
            .unwrap_or_else(|| response(Verdict::CannotTell, None, None, Vec::new())));
    }
    let (left, right) = match read(&request.equation)? {
        Input::Equation(left, right) => (left, right),
        Input::Expression(_) => return Ok(response(Verdict::NoEquation, None, None, Vec::new())),
    };
    let mut definitions = BTreeMap::new();
    for (symbol, definition) in &request.definitions {
        definitions.insert(key_of(symbol)?, expression(definition)?);
    }
    let mut values = BTreeMap::new();
    for (symbol, value) in &request.values {
        let number = eval_rational(&expression(value)?, &BTreeMap::new()).ok_or_else(|| QuantusError::other(format!("{value}: not a number")))?;
        values.insert(key_of(symbol)?, number);
    }
    let checker = Checker { definitions };
    let expected: Vec<Vec<(bool, Node)>> = request
        .expected
        .iter()
        .map(|e| equation(e).map(|(l, r)| difference(&l, &r)))
        .collect::<Result<_>>()?;
    let typed = difference(&left, &right);

    // Quantities nobody knows.
    let mut known: BTreeSet<String> = BTreeSet::new();
    for terms in &expected {
        known.extend(collect_variables(&sum(terms)));
    }
    for (key, definition) in &checker.definitions {
        known.insert(key.clone());
        known.extend(collect_variables(definition));
    }
    known.extend(values.keys().cloned());
    let unknown: Vec<String> = collect_variables(&sum(&typed)).into_iter().filter(|v| !known.contains(v)).map(|v| latex_of(&v)).collect();
    if !unknown.is_empty() {
        return Ok(response(Verdict::UnknownSymbols, None, None, unknown));
    }

    let prepared: Vec<Node> = expected.iter().map(|e| checker.prepared(e)).collect();
    let passes = if values.is_empty() { vec![BTreeMap::new()] } else { vec![BTreeMap::new(), values] };
    let find = |typed: &[(bool, Node)]| -> Option<usize> {
        let typed = checker.prepared(typed);
        passes.iter().find_map(|fixed| prepared.iter().position(|e| checker.same(&typed, e, fixed)))
    };
    if let Some(index) = find(&typed) {
        return Ok(response(Verdict::Right, Some(index), None, Vec::new()));
    }

    if !checker.can_work_out(&typed, &passes) || !expected.iter().any(|e| checker.can_work_out(e, &passes)) {
        if plain {
            if let Some(solutions) = compare_solutions(request).or_else(|| compare_formula(request)) {
                return Ok(solutions);
            }
        }
        if let Some(index) = expected.iter().position(|e| same_simplified(&typed, e)) {
            return Ok(response(Verdict::Right, Some(index), None, Vec::new()));
        }
        return Ok(response(Verdict::CannotTell, None, None, Vec::new()));
    }

    let shown = |node: &Node| serializer::expression(node);
    // One term turned round, or one too many.
    for k in 0..typed.len() {
        let mut turned = typed.clone();
        turned[k].0 = !turned[k].0;
        if let Some(index) = find(&turned) {
            return Ok(response(Verdict::Sign, Some(index), Some(shown(&typed[k].1)), Vec::new()));
        }
    }
    if typed.len() > 1 {
        for k in 0..typed.len() {
            let mut fewer = typed.clone();
            fewer.remove(k);
            if let Some(index) = find(&fewer) {
                return Ok(response(Verdict::Extra, Some(index), Some(shown(&typed[k].1)), Vec::new()));
            }
        }
    }
    // One term of an expected equation missing, on whichever side.
    for (index, terms) in expected.iter().enumerate() {
        for (minus, term) in terms {
            for sign in [*minus, !*minus] {
                let mut more = typed.clone();
                more.push((sign, term.clone()));
                let more = checker.prepared(&more);
                if passes.iter().any(|fixed| checker.same(&more, &prepared[index], fixed)) {
                    return Ok(response(Verdict::Missing, Some(index), Some(shown(term)), Vec::new()));
                }
            }
        }
    }
    Ok(response(Verdict::Wrong, None, None, Vec::new()))
}
