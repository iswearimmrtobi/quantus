//! The working of an equation with one unknown, line by line: `2x + 4 = 10`, `2x = 6`, `x = 3`.
//! Linear and quadratic equations with rational coefficients; every other equation gets no lines.
//!
//! Each side is read exactly into its terms, in the order they were typed, and the moves work on
//! these. Before anything is shown, the reading is checked against the evaluator and the solutions
//! the lines end in against the solver's. Where either differs, there are no lines at all: wrong
//! working is worse than none.

use std::cell::Cell;

use dashu::base::{Abs, Sign, SquareRoot};
use dashu::integer::{IBig, UBig};
use dashu::rational::RBig;

use super::calculator::Step;
use super::evaluator::Evaluator;
use super::solver::Solutions;
use crate::algebra::poly::{term_to_node, Monomial};
use crate::latex::ast::{Node, Operator};
use crate::latex::serializer::algebraic_expression;
use crate::num::Value;
use crate::quantity::PhysicalQuantity;
use crate::settings::{Settings, StepDetail};
use crate::text::msg;
use crate::units::Unit;

/// Longer sides get no lines.
const MAX_TERMS: usize = 40;
/// The highest power a side may reach on the way; only powers up to 2 may remain.
const MAX_POWER: usize = 6;

#[derive(Clone, Debug, PartialEq)]
struct Term {
    coeff: RBig,
    power: usize,
}

type Side = Vec<Term>;

/// One line of the working, before the level is applied.
struct Line {
    after: String,
    rule: &'static str,
    text: String,
    level: StepDetail,
    /// The move written out, `2x + 4 - 4 = 10 - 4`, shown before `after` at Detailed.
    written: Option<String>,
}

impl Line {
    fn new(after: String, rule: &'static str, text: impl Into<String>, level: StepDetail) -> Self {
        Line { after, rule, text: text.into(), level, written: None }
    }
}

/// The equation's working between the input and the result; empty where there is none to show.
/// `equation` has the values of the other letters already put in, `result` is the solver's line.
pub(super) fn lines(equation: &Node, solutions: &Solutions, result: &str, evaluator: &Evaluator, settings: &Settings) -> Vec<Step> {
    let Node::Equation { left, right, .. } = equation else { return Vec::new() };
    let variable = solutions.variable.as_str();
    let typed = format!("{} = {}", algebraic_expression(left), algebraic_expression(right));
    let writer = Writer { variable, relation: Cell::new("=") };
    if let (Some(l), Some(r)) = (read(left, variable), read(right, variable)) {
        if !agrees(left, &l, variable, evaluator) || !agrees(right, &r, variable, evaluator) {
            return Vec::new();
        }
        return match writer.work(left, right, l, r, settings) {
            Some((lines, roots)) if roots_agree(&roots, solutions) => shown(typed, lines, settings.step_detail),
            _ => Vec::new(),
        };
    }
    // A denominator or a square root with the unknown goes first. Both can bring in values that
    // don't solve the equation as typed, which the last line then leaves out.
    let prepared = writer.without_denominators(left, right).or_else(|| writer.without_root(left, right));
    let Some((mut lines, l, r)) = prepared else { return Vec::new() };
    let Some(roots) = writer.solve(&mut lines, l, r, settings) else { return Vec::new() };
    let found: Option<Vec<f64>> =
        solutions.values.iter().map(|q| q.unit.is_one().then(|| approximate(&q.value)).flatten()).collect();
    let Some(found) = found else { return Vec::new() };
    if !found.iter().all(|value| roots.iter().any(|root| close(*value, *root))) {
        return Vec::new();
    }
    let extra: Vec<f64> = roots.iter().copied().filter(|root| !found.iter().any(|value| close(*value, *root))).collect();
    if !extra.is_empty() {
        // Only said when it is true: the solver may have missed one.
        if extra.iter().any(|value| holds_at(left, right, variable, *value, evaluator)) {
            return Vec::new();
        }
        let text = msg!("core.eval.equation_steps.check_solutions");
        lines.push(Line::new(result.to_string(), "CHECK_SOLUTIONS", text, StepDetail::Brief));
    }
    shown(typed, lines, settings.step_detail)
}

/// Whether both sides are equal at `value`; false where one is not defined there.
fn holds_at(left: &Node, right: &Node, variable: &str, value: f64, evaluator: &Evaluator) -> bool {
    let Some(x) = crate::num::Decimal::parse(&format!("{value}")) else { return true };
    let mut scope = evaluator.variables.clone();
    scope.insert(variable.to_string(), PhysicalQuantity::new(Value::from_decimal(&x), Unit::ONE));
    let at = evaluator.scoped_over(&scope);
    let side = |node: &Node| at.evaluate(node).ok().and_then(|q| approximate(&q.value));
    matches!((side(left), side(right)), (Some(a), Some(b)) if close(a, b))
}

fn turned(relation: &'static str) -> &'static str {
    match relation {
        "<" => ">",
        ">" => "<",
        "\\le" => "\\ge",
        "\\ge" => "\\le",
        same => same,
    }
}

/// The working of a linear inequality, `3 - 2x \le 7`, `-2x \le 4`, `x \ge -2`; empty where
/// there is none. `solved` is the solver's one bound: its value, whether it belongs to the set,
/// and whether the set lies above it.
pub(super) fn inequality_lines(
    operands: &[Node],
    relation: &str,
    variable: &str,
    solved: (f64, bool, bool),
    evaluator: &Evaluator,
    settings: &Settings,
) -> Vec<Step> {
    let [left, right] = operands else { return Vec::new() };
    let relation = match relation {
        "<" => "<",
        ">" => ">",
        "\\le" | "\\leq" => "\\le",
        "\\ge" | "\\geq" => "\\ge",
        _ => return Vec::new(),
    };
    let (Some(mut l), Some(mut r)) = (read(left, variable), read(right, variable)) else { return Vec::new() };
    if !agrees(left, &l, variable, evaluator) || !agrees(right, &r, variable, evaluator) {
        return Vec::new();
    }
    let typed = format!("{} {relation} {}", algebraic_expression(left), algebraic_expression(right));
    let writer = Writer { variable, relation: Cell::new(relation) };
    let mut lines = Vec::new();
    if has_brackets(left) || has_brackets(right) {
        let text = msg!("core.eval.equation_steps.expand_brackets");
        lines.push(Line::new(writer.equation(&l, &r), "EXPAND_BRACKETS", text, StepDetail::Standard));
    }
    let (combined_left, combined_right) = (combined(&l), combined(&r));
    if combined_left != l || combined_right != r {
        let text = msg!("core.eval.equation_steps.collect_like_terms");
        (l, r) = (combined_left, combined_right);
        lines.push(Line::new(writer.equation(&l, &r), "COLLECT_LIKE_TERMS", text, StepDetail::Standard));
    }
    if l.iter().chain(&r).any(|t| t.power > 1) || coefficient(&l, 1) == coefficient(&r, 1) {
        return Vec::new();
    }
    let (value, _) = writer.isolate(&mut lines, l, r, 1);
    // What the last line says, with the unknown on the left, against the solver.
    let last = writer.relation.get();
    let above = matches!(last, ">" | "\\ge");
    let closed = matches!(last, "\\le" | "\\ge");
    let matches_solver = approximate(&Value::Rat(value)).is_some_and(|v| close(v, solved.0));
    if !matches_solver || closed != solved.1 || above != solved.2 {
        return Vec::new();
    }
    shown(typed, lines, settings.step_detail)
}

/// The lines at `detail`. A hidden line merges into the next shown one; hidden lines at the end
/// merge into the last shown one.
fn shown(typed: String, lines: Vec<Line>, detail: StepDetail) -> Vec<Step> {
    let mut steps: Vec<Step> = Vec::new();
    let mut previous = typed;
    let mut hidden: Option<String> = None;
    let push = |steps: &mut Vec<Step>, previous: &mut String, after: String, rule: &str, text: String| {
        if after != *previous {
            let before = std::mem::replace(previous, after.clone());
            steps.push(Step::algebraic(after.clone(), Some(rule.to_string()), text, Some(before), Some(after)));
        }
    };
    for line in lines {
        if !detail.shows(line.level) {
            hidden = Some(line.after);
            continue;
        }
        hidden = None;
        match line.written {
            Some(written) if detail.shows(StepDetail::Detailed) => {
                push(&mut steps, &mut previous, written, line.rule, line.text);
                push(&mut steps, &mut previous, line.after, line.rule, msg!("core.eval.equation_steps.simplify"));
            }
            _ => push(&mut steps, &mut previous, line.after, line.rule, line.text),
        }
    }
    if let (Some(after), Some(last)) = (hidden, steps.last_mut()) {
        last.latex = after.clone();
        last.after = Some(after);
    }
    steps
}

/// The terms of a side as typed, brackets multiplied out but like terms not combined; `None`
/// where it is no polynomial in `variable` with rational coefficients.
fn read(node: &Node, variable: &str) -> Option<Side> {
    let terms = match node {
        Node::Number { value, .. } => vec![Term { coeff: value.to_rational(), power: 0 }],
        Node::Variable { name, index, .. } => {
            (Node::variable_key(name, index) == variable).then(|| vec![Term { coeff: RBig::ONE, power: 1 }])?
        }
        Node::Group { inner, .. } => read(inner, variable)?,
        Node::Negation { operand, .. } => negated(read(operand, variable)?),
        Node::Binary { operator, left, right, .. } => match operator {
            Operator::Plus => [read(left, variable)?, read(right, variable)?].concat(),
            Operator::Minus => [read(left, variable)?, negated(read(right, variable)?)].concat(),
            Operator::Times | Operator::ImplicitTimes => product(&read(left, variable)?, &read(right, variable)?)?,
            Operator::Divide => divided(read(left, variable)?, &read(right, variable)?)?,
        },
        Node::Fraction { numerator, denominator, .. } => divided(read(numerator, variable)?, &read(denominator, variable)?)?,
        Node::Power { base, exponent, .. } => {
            let exponent = constant(&read(exponent, variable)?)?;
            if *exponent.denominator() != UBig::ONE || exponent.sign() == Sign::Negative {
                return None;
            }
            let exponent = usize::try_from(exponent.numerator()).ok().filter(|n| *n <= MAX_POWER)?;
            let base = read(base, variable)?;
            let mut power = vec![Term { coeff: RBig::ONE, power: 0 }];
            for _ in 0..exponent {
                power = product(&power, &base)?;
            }
            power
        }
        _ => return None,
    };
    (terms.len() <= MAX_TERMS).then_some(terms)
}

/// The value of a side without the unknown.
fn constant(side: &[Term]) -> Option<RBig> {
    side.iter().all(|t| t.power == 0).then(|| side.iter().fold(RBig::ZERO, |sum, t| sum + &t.coeff))
}

fn negated(mut side: Side) -> Side {
    for term in &mut side {
        term.coeff = -term.coeff.clone();
    }
    side
}

fn scaled(side: &[Term], factor: &RBig) -> Side {
    side.iter().map(|t| Term { coeff: &t.coeff * factor, power: t.power }).collect()
}

fn product(a: &[Term], b: &[Term]) -> Option<Side> {
    if a.len() * b.len() > MAX_TERMS {
        return None;
    }
    let mut out = Vec::new();
    for x in a {
        for y in b {
            let power = x.power + y.power;
            if power > MAX_POWER {
                return None;
            }
            out.push(Term { coeff: &x.coeff * &y.coeff, power });
        }
    }
    Some(out)
}

fn divided(side: Side, by: &[Term]) -> Option<Side> {
    let by = constant(by).filter(|c| *c != RBig::ZERO)?;
    Some(scaled(&side, &(RBig::ONE / by)))
}

/// Like terms added up, each where its power first appeared; terms that cancel are dropped.
fn combined(side: &[Term]) -> Side {
    let mut out: Side = Vec::new();
    for term in side {
        match out.iter_mut().find(|t| t.power == term.power) {
            Some(found) => found.coeff = &found.coeff + &term.coeff,
            None => out.push(term.clone()),
        }
    }
    out.retain(|t| t.coeff != RBig::ZERO);
    out
}

fn coefficient(side: &[Term], power: usize) -> RBig {
    side.iter().filter(|t| t.power == power).fold(RBig::ZERO, |sum, t| sum + &t.coeff)
}

fn approximate(value: &Value) -> Option<f64> {
    value.decimal(20).ok()?.to_plain_string().parse().ok()
}

fn close(a: f64, b: f64) -> bool {
    (a - b).abs() <= 1e-9 * a.abs().max(b.abs()).max(1.0)
}

/// Whether the terms give the same values as the evaluator at a few points.
fn agrees(node: &Node, side: &[Term], variable: &str, evaluator: &Evaluator) -> bool {
    [(3i64, 7u64), (-5, 3), (4, 1)].iter().all(|&(numerator, denominator)| {
        let x = RBig::from_parts(IBig::from(numerator), UBig::from(denominator));
        let mut expected = RBig::ZERO;
        for term in side {
            let mut value = term.coeff.clone();
            for _ in 0..term.power {
                value *= &x;
            }
            expected += value;
        }
        let mut scope = evaluator.variables.clone();
        scope.insert(variable.to_string(), PhysicalQuantity::new(Value::Rat(x), Unit::ONE));
        let found = evaluator.scoped_over(&scope).evaluate(node).ok();
        let found = found.filter(|q| q.unit.is_one()).and_then(|q| approximate(&q.value));
        matches!((found, approximate(&Value::Rat(expected))), (Some(a), Some(b)) if close(a, b))
    })
}

/// Whether the lines end in the solutions the solver found, none of them with a unit.
fn roots_agree(roots: &[f64], solutions: &Solutions) -> bool {
    roots.len() == solutions.values.len()
        && roots.iter().zip(&solutions.values).all(|(root, solution)| {
            solution.unit.is_one() && approximate(&solution.value).is_some_and(|value| close(value, *root))
        })
}

fn integer(n: IBig) -> RBig {
    RBig::from(n)
}

/// The square root of a rational number, if it is rational too.
fn rational_root(value: &RBig) -> Option<RBig> {
    let numerator = UBig::try_from(value.numerator().clone()).ok()?;
    let denominator = value.denominator().clone();
    let (n, d) = (numerator.sqrt(), denominator.sqrt());
    (&n * &n == numerator && &d * &d == denominator).then(|| RBig::from_parts(IBig::from(n), d))
}

fn lcm(a: UBig, b: &UBig) -> UBig {
    crate::algebra::poly::lcm_ubig(&a, b)
}

/// The sum `parts`, each `(negative, magnitude)`.
fn joined(parts: &[(bool, String)]) -> String {
    let mut out = String::new();
    for (negative, text) in parts {
        match (out.is_empty(), negative) {
            (true, false) => out.push_str(text),
            (true, true) => out = format!("-{text}"),
            (false, false) => out = format!("{out} + {text}"),
            (false, true) => out = format!("{out} - {text}"),
        }
    }
    if out.is_empty() {
        out.push('0');
    }
    out
}

/// The top-level addends of a side, each with its sign.
fn addends<'a>(node: &'a Node, negative: bool, out: &mut Vec<(bool, &'a Node)>) {
    match node {
        Node::Binary { operator: Operator::Plus, left, right, .. } => {
            addends(left, negative, out);
            addends(right, negative, out);
        }
        Node::Binary { operator: Operator::Minus, left, right, .. } => {
            addends(left, negative, out);
            addends(right, !negative, out);
        }
        Node::Negation { operand, .. } => addends(operand, !negative, out),
        _ => out.push((negative, node)),
    }
}

/// Whether there is something to multiply out.
fn has_brackets(node: &Node) -> bool {
    let is_sum = |node: &Node| {
        let mut node = node;
        while let Node::Group { inner, .. } = node {
            node = inner;
        }
        matches!(node, Node::Binary { operator: Operator::Plus | Operator::Minus, .. })
    };
    let here = match node {
        Node::Binary { operator: Operator::Times | Operator::ImplicitTimes, left, right, .. } => is_sum(left) || is_sum(right),
        Node::Binary { operator: Operator::Minus, right, .. } => is_sum(right),
        Node::Power { base, .. } => is_sum(base),
        Node::Negation { operand, .. } => is_sum(operand),
        _ => false,
    };
    here || node.children().into_iter().any(has_brackets)
}

struct Writer<'a> {
    variable: &'a str,
    /// `=`, or an inequality's relation, which turns when the sides swap or a negative number
    /// multiplies them.
    relation: Cell<&'static str>,
}

impl Writer<'_> {
    fn number(&self, value: &RBig) -> String {
        self.term(&Term { coeff: value.clone(), power: 0 })
    }

    /// A number as a factor or the base of a power: in brackets when negative.
    fn factor(&self, value: &RBig) -> String {
        match value.sign() {
            Sign::Negative => format!("({})", self.number(value)),
            Sign::Positive => self.number(value),
        }
    }

    /// A term without its sign.
    fn magnitude(&self, term: &Term) -> String {
        let monomial = match term.power {
            0 => Monomial::one(),
            power => Monomial::single(self.variable, power),
        };
        algebraic_expression(&term_to_node(&term.coeff.clone().abs(), &monomial))
    }

    fn term(&self, term: &Term) -> String {
        let magnitude = self.magnitude(term);
        match term.coeff.sign() {
            Sign::Negative => format!("-{magnitude}"),
            Sign::Positive => magnitude,
        }
    }

    fn side(&self, side: &[Term]) -> String {
        let parts: Vec<(bool, String)> = side.iter().map(|t| (t.coeff.sign() == Sign::Negative, self.magnitude(t))).collect();
        joined(&parts)
    }

    fn equation(&self, left: &[Term], right: &[Term]) -> String {
        format!("{} {} {}", self.side(left), self.relation.get(), self.side(right))
    }

    /// The lines, and the solutions they end in, smallest first.
    fn work(&self, left: &Node, right: &Node, mut l: Side, mut r: Side, settings: &Settings) -> Option<(Vec<Line>, Vec<f64>)> {
        let mut lines = Vec::new();
        let mut brackets = has_brackets(left) || has_brackets(right);
        let k = self.common_denominator(left).zip(self.common_denominator(right)).map(|(a, b)| lcm(a, &b))?;
        if k != UBig::ONE {
            let factor = integer(IBig::from(k));
            let (new_left, left_brackets) = self.cleared(left, &factor)?;
            let (new_right, right_brackets) = self.cleared(right, &factor)?;
            brackets = left_brackets || right_brackets;
            let text = msg!("core.eval.equation_steps.multiply_both_sides", self.number(&factor));
            lines.push(Line::new(format!("{new_left} = {new_right}"), "CLEAR_DENOMINATORS", text, StepDetail::Standard));
            l = scaled(&l, &factor);
            r = scaled(&r, &factor);
        }
        if brackets {
            let text = msg!("core.eval.equation_steps.expand_brackets");
            lines.push(Line::new(self.equation(&l, &r), "EXPAND_BRACKETS", text, StepDetail::Standard));
        }
        let roots = self.solve(&mut lines, l, r, settings)?;
        Some((lines, roots))
    }

    /// Both sides multiplied by the denominators that have the unknown.
    fn without_denominators(&self, left: &Node, right: &Node) -> Option<(Vec<Line>, Side, Side)> {
        let split = |part: &Node| -> (Node, Option<Node>) {
            match part {
                Node::Fraction { numerator, denominator, .. } => ((**numerator).clone(), Some((**denominator).clone())),
                Node::Binary { operator: Operator::Divide, left, right, .. } => ((**left).clone(), Some((**right).clone())),
                other => (other.clone(), None),
            }
        };
        let mut sides = [Vec::new(), Vec::new()];
        addends(left, false, &mut sides[0]);
        addends(right, false, &mut sides[1]);
        // The different denominators with the unknown, as written and read.
        let mut by: Vec<(String, Node, Side)> = Vec::new();
        for (_, part) in sides.iter().flatten() {
            if let (_, Some(under)) = split(part) {
                let terms = read(&under, self.variable)?;
                if terms.iter().any(|t| t.power > 0) && !by.iter().any(|(text, ..)| *text == algebraic_expression(&under)) {
                    by.push((algebraic_expression(&under), under, terms));
                }
            }
        }
        if by.is_empty() || by.len() > 2 {
            return None;
        }
        let is_sum = |terms: &[Term]| terms.len() > 1;
        let bracketed = |text: String, sum: bool| if sum { format!("({text})") } else { text };
        let mut written = Vec::new();
        let mut terms = Vec::new();
        let mut brackets = false;
        for side in &sides {
            let mut parts = Vec::new();
            let mut all: Side = Vec::new();
            for (negative, part) in side {
                let (top, under) = split(part);
                let mut over = RBig::ONE;
                let mut own = None;
                if let Some(under) = &under {
                    let value = read(under, self.variable)?;
                    match constant(&value) {
                        Some(number) => over = number,
                        None => own = Some(algebraic_expression(under)),
                    }
                }
                if over == RBig::ZERO {
                    return None;
                }
                let others: Vec<&(String, Node, Side)> = by.iter().filter(|(text, ..)| own.as_ref() != Some(text)).collect();
                let numerator = read(&top, self.variable)?;
                let mut expanded = scaled(&numerator, &(RBig::ONE / &over));
                for (_, _, factor) in &others {
                    expanded = product(&expanded, factor)?;
                }
                if *negative {
                    expanded = negated(expanded);
                }
                all.extend(expanded.clone());
                if let [term] = expanded.as_slice() {
                    parts.push((term.coeff.sign() == Sign::Negative, self.magnitude(term)));
                    continue;
                }
                let mut top = &top;
                while let Node::Group { inner, .. } = top {
                    top = inner;
                }
                let sum = is_sum(&numerator);
                let mut text = algebraic_expression(top);
                // `1 \cdot (x + 1)` is written `x + 1`.
                if let ([(factor, _, value)], "1") = (others.as_slice(), text.as_str()) {
                    parts.push((*negative, bracketed(factor.clone(), is_sum(value) && *negative)));
                    continue;
                }
                if !others.is_empty() {
                    text = bracketed(text, sum);
                    for (factor, _, value) in &others {
                        text = format!("{text}{}", bracketed(factor.clone(), is_sum(value)));
                        brackets = true;
                    }
                }
                parts.push((*negative, text));
            }
            written.push(joined(&parts));
            terms.push(all);
        }
        let factors: String = by.iter().map(|(text, _, value)| bracketed(text.clone(), is_sum(value) && by.len() > 1)).collect();
        let text = msg!("core.eval.equation_steps.multiply_both_sides", factors);
        let mut lines = vec![Line::new(format!("{} = {}", written[0], written[1]), "CLEAR_DENOMINATORS", text, StepDetail::Brief)];
        let (r, l) = (terms.pop()?, terms.pop()?);
        if brackets {
            let text = msg!("core.eval.equation_steps.expand_brackets");
            lines.push(Line::new(self.equation(&l, &r), "EXPAND_BRACKETS", text, StepDetail::Standard));
        }
        Some((lines, l, r))
    }

    /// One square root with the unknown, alone on its side and then squared away.
    fn without_root(&self, left: &Node, right: &Node) -> Option<(Vec<Line>, Side, Side)> {
        let radicand = |part: &Node| match part {
            Node::Root { radicand, degree: None, .. } => Some((**radicand).clone()),
            _ => None,
        };
        let mut sides = [Vec::new(), Vec::new()];
        addends(left, false, &mut sides[0]);
        addends(right, false, &mut sides[1]);
        let at: Vec<(usize, bool, Node)> = sides
            .iter()
            .enumerate()
            .flat_map(|(side, parts)| parts.iter().filter_map(move |(minus, part)| radicand(part).map(|r| (side, *minus, r))))
            .collect();
        let [(side, minus, under)] = at.as_slice() else { return None };
        let inner = read(under, self.variable)?;
        let mut beside: Side = Vec::new();
        for (negative, part) in &sides[*side] {
            if radicand(part).is_none() {
                let terms = read(part, self.variable)?;
                beside.extend(if *negative { negated(terms) } else { terms });
            }
        }
        let other = read(if *side == 0 { right } else { left }, self.variable)?;
        let mut rest = combined(&[other, negated(beside.clone())].concat());
        if *minus {
            rest = negated(rest);
        }
        // A root is never negative.
        if constant(&rest).is_some_and(|value| value.sign() == Sign::Negative && value != RBig::ZERO) {
            return None;
        }
        let under_text = algebraic_expression(under);
        let mut lines = Vec::new();
        if !beside.is_empty() || *minus {
            let written = format!("\\sqrt{{{under_text}}} = {}", self.side(&rest));
            let text = msg!("core.eval.equation_steps.isolate_root");
            lines.push(Line::new(written, "ISOLATE_ROOT", text, StepDetail::Brief));
        }
        let base = self.side(&rest);
        let base = if rest.len() > 1 || base.starts_with('-') { format!("({base})") } else { base };
        let text = msg!("core.eval.equation_steps.square_both_sides");
        lines.push(Line::new(format!("{under_text} = {base}^{{2}}"), "SQUARE_BOTH_SIDES", text, StepDetail::Brief));
        let squared = product(&rest, &rest)?;
        let text = msg!("core.eval.equation_steps.simplify");
        lines.push(Line::new(self.equation(&inner, &squared), "EXPAND_BRACKETS", text, StepDetail::Brief));
        Some((lines, inner, squared))
    }

    /// The moves from two sides without brackets to the solutions.
    fn solve(&self, lines: &mut Vec<Line>, mut l: Side, mut r: Side, settings: &Settings) -> Option<Vec<f64>> {
        let (combined_left, combined_right) = (combined(&l), combined(&r));
        if combined_left != l || combined_right != r {
            let text = msg!("core.eval.equation_steps.collect_like_terms");
            l = combined_left;
            r = combined_right;
            lines.push(Line::new(self.equation(&l, &r), "COLLECT_LIKE_TERMS", text, StepDetail::Standard));
        }
        if l.iter().chain(&r).any(|t| t.power > 2) {
            return None;
        }
        let squares = &coefficient(&l, 2) - &coefficient(&r, 2);
        let linear = &coefficient(&l, 1) - &coefficient(&r, 1);
        let roots = if squares == RBig::ZERO {
            // `x^2` that stands alike on both sides goes first.
            if coefficient(&l, 2) != RBig::ZERO {
                let square = Term { coeff: coefficient(&r, 2), power: 2 };
                self.remove(lines, &mut l, &mut r, &square);
            }
            if linear == RBig::ZERO {
                return None;
            }
            let (value, _) = self.isolate(lines, l, r, 1);
            vec![approximate(&Value::Rat(value))?]
        } else if linear == RBig::ZERO {
            let (value, _) = self.isolate(lines, l, r, 2);
            self.take_root(lines, &value)?
        } else {
            self.quadratic(lines, l, r, settings)?
        };
        Some(roots)
    }

    /// The common denominator of a side's number fractions, 1 without any.
    fn common_denominator(&self, side: &Node) -> Option<UBig> {
        let mut parts = Vec::new();
        addends(side, false, &mut parts);
        let mut common = UBig::ONE;
        for (_, part) in parts {
            let denominator = match part {
                Node::Fraction { denominator, .. } => denominator,
                Node::Binary { operator: Operator::Divide, right, .. } => right,
                _ => continue,
            };
            let value = constant(&read(denominator, self.variable)?)?;
            if *value.denominator() == UBig::ONE {
                common = lcm(common, &UBig::try_from(value.numerator().clone().abs()).ok()?);
            }
        }
        Some(common)
    }

    /// A side multiplied by `factor` as one writes it, and whether brackets are left in it.
    fn cleared(&self, side: &Node, factor: &RBig) -> Option<(String, bool)> {
        let mut parts = Vec::new();
        addends(side, false, &mut parts);
        let mut out = Vec::new();
        let mut brackets = false;
        for (negative, part) in parts {
            let fraction = match part {
                Node::Fraction { numerator, denominator, .. } => Some((numerator, denominator)),
                Node::Binary { operator: Operator::Divide, left, right, .. } => Some((left, right)),
                _ => None,
            };
            let (inner, times) = match fraction {
                Some((numerator, denominator)) => {
                    let by = constant(&read(denominator, self.variable)?).filter(|c| *c != RBig::ZERO)?;
                    (&**numerator, factor / &by)
                }
                None => (part, factor.clone()),
            };
            let terms = read(inner, self.variable)?;
            if let [term] = terms.as_slice() {
                let term = Term { coeff: &term.coeff * &times, power: term.power };
                out.push((negative != (term.coeff.sign() == Sign::Negative), self.magnitude(&term)));
                continue;
            }
            let mut inner = inner;
            while let Node::Group { inner: deeper, .. } = inner {
                inner = deeper;
            }
            let is_sum = matches!(inner, Node::Binary { operator: Operator::Plus | Operator::Minus, .. });
            let written = algebraic_expression(inner);
            let written = if is_sum { format!("({written})") } else { written };
            let minus = negative != (times.sign() == Sign::Negative);
            let times = times.abs();
            brackets = true;
            if times == RBig::ONE {
                out.push((minus, written));
            } else if is_sum {
                out.push((minus, format!("{}{written}", self.number(&times))));
            } else {
                out.push((minus, format!("{} \\cdot {written}", self.number(&times))));
            }
        }
        Some((joined(&out), brackets))
    }

    /// Takes `term` away from both sides.
    fn remove(&self, lines: &mut Vec<Line>, l: &mut Side, r: &mut Side, term: &Term) {
        let opposite = Term { coeff: -term.coeff.clone(), power: term.power };
        l.push(opposite.clone());
        r.push(opposite);
        let written = self.equation(l, r);
        *l = combined(l);
        *r = combined(r);
        let magnitude = self.magnitude(term);
        let (rule, text) = match term.coeff.sign() {
            Sign::Negative => ("ADD_TO_BOTH_SIDES", msg!("core.eval.equation_steps.add_to_both_sides", magnitude)),
            Sign::Positive => ("SUBTRACT_FROM_BOTH_SIDES", msg!("core.eval.equation_steps.subtract_from_both_sides", magnitude)),
        };
        let mut line = Line::new(self.equation(l, r), rule, text, StepDetail::Brief);
        line.written = Some(written);
        lines.push(line);
    }

    /// Solves for `x` or `x^2` (`power`), whose coefficients differ between the sides, and gives
    /// its value, and whether it stood on the left before the sides were swapped.
    fn isolate(&self, lines: &mut Vec<Line>, mut l: Side, mut r: Side, power: usize) -> (RBig, bool) {
        let (a, c) = (coefficient(&l, power), coefficient(&r, power));
        // The side with the larger coefficient keeps the unknown, so that it stays positive; a
        // side that alone has it keeps it anyway.
        let keep_left = if c == RBig::ZERO { true } else { a != RBig::ZERO && a > c };
        let other = if keep_left { c } else { a };
        if other != RBig::ZERO {
            self.remove(lines, &mut l, &mut r, &Term { coeff: other, power });
        }
        let constant = coefficient(if keep_left { &l } else { &r }, 0);
        if constant != RBig::ZERO {
            self.remove(lines, &mut l, &mut r, &Term { coeff: constant, power: 0 });
        }
        let (mut unknown, mut value) = if keep_left { (l, r) } else { (r, l) };
        let coeff = coefficient(&unknown, power);
        let result = coefficient(&value, 0) / &coeff;
        if coeff != RBig::ONE {
            let relation = self.relation.get();
            let order = |unknown: &str, value: &str, relation: &str| match keep_left {
                true => format!("{unknown} {relation} {value}"),
                false => format!("{value} {relation} {unknown}"),
            };
            // A negative number turns an inequality round.
            let after_relation = if coeff.sign() == Sign::Negative { turned(relation) } else { relation };
            // `-x` and `x/3` are multiplied, everything else is divided.
            let inverse = RBig::ONE / &coeff;
            let multiply = *inverse.denominator() == UBig::ONE;
            let (written, rule, text) = if multiply {
                let by = self.factor(&inverse);
                let written = order(
                    &format!("{by} \\cdot ({})", self.side(&unknown)),
                    &format!("{by} \\cdot {}", self.factor(&coefficient(&value, 0))),
                    after_relation,
                );
                (written, "MULTIPLY_BOTH_SIDES", msg!("core.eval.equation_steps.multiply_both_sides", self.number(&inverse)))
            } else {
                let by = self.number(&coeff);
                let written = order(
                    &format!("\\frac{{{}}}{{{by}}}", self.side(&unknown)),
                    &format!("\\frac{{{}}}{{{by}}}", self.side(&value)),
                    after_relation,
                );
                (written, "DIVIDE_BOTH_SIDES", msg!("core.eval.equation_steps.divide_both_sides", by))
            };
            unknown = vec![Term { coeff: RBig::ONE, power }];
            value = combined(&[Term { coeff: result.clone(), power: 0 }]);
            self.relation.set(after_relation);
            let after = order(&self.side(&unknown), &self.side(&value), after_relation);
            let mut line = Line::new(after, rule, text, StepDetail::Brief);
            line.written = Some(written);
            lines.push(line);
        }
        if !keep_left {
            self.relation.set(turned(self.relation.get()));
            let text = msg!("core.eval.equation_steps.swap_sides");
            lines.push(Line::new(self.equation(&unknown, &value), "SWAP_SIDES", text, StepDetail::Standard));
        }
        (result, keep_left)
    }

    /// `x = r_1 \lor x = r_2`, from values already written.
    fn solutions(&self, values: &[String]) -> String {
        let parts: Vec<String> = values.iter().map(|value| format!("{} = {value}", self.variable)).collect();
        parts.join(" \\lor ")
    }

    /// `x^2 = value` solved by the root on both sides.
    fn take_root(&self, lines: &mut Vec<Line>, value: &RBig) -> Option<Vec<f64>> {
        if value.sign() == Sign::Negative {
            return None;
        }
        let text = msg!("core.eval.equation_steps.take_root");
        if *value == RBig::ZERO {
            lines.push(Line::new(self.solutions(&["0".into()]), "TAKE_ROOT", text, StepDetail::Brief));
            return Some(vec![0.0]);
        }
        let root = approximate(&Value::Rat(value.clone()))?.sqrt();
        let magnitude = match rational_root(value) {
            Some(root) => self.number(&root),
            None => self.radical(value)?,
        };
        let values = [format!("-{magnitude}"), magnitude];
        lines.push(Line::new(self.solutions(&values), "TAKE_ROOT", text, StepDetail::Brief));
        Some(vec![-root, root])
    }

    /// `\sqrt{value}` for a positive irrational root, the denominator made rational and square
    /// factors taken out: `\frac{3\sqrt{2}}{2}`.
    fn radical(&self, value: &RBig) -> Option<String> {
        let denominator = value.denominator().clone();
        let mut radicand = UBig::try_from(value.numerator().clone()).ok()? * &denominator;
        let mut outside = UBig::ONE;
        for factor in 2u32..1000 {
            let square = UBig::from(factor) * UBig::from(factor);
            while &radicand % &square == UBig::ZERO {
                radicand /= &square;
                outside *= UBig::from(factor);
            }
        }
        let times = RBig::from_parts(IBig::from(outside), denominator);
        let top = match times.numerator() {
            n if *n == IBig::ONE => format!("\\sqrt{{{radicand}}}"),
            n => format!("{n}\\sqrt{{{radicand}}}"),
        };
        Some(match times.denominator() {
            d if *d == UBig::ONE => top,
            d => format!("\\frac{{{top}}}{{{d}}}"),
        })
    }

    /// A quadratic equation with a linear term: everything to one side, then factored where the
    /// roots are rational, else the formula.
    fn quadratic(&self, lines: &mut Vec<Line>, l: Side, r: Side, settings: &Settings) -> Option<Vec<f64>> {
        let zero: Side = Vec::new();
        let mut all = combined(&[l.clone(), negated(r.clone())].concat());
        all.sort_by_key(|t| std::cmp::Reverse(t.power));
        if !r.is_empty() || all != l {
            let text = msg!("core.eval.calculator.bring_everything_one_side");
            lines.push(Line::new(self.equation(&all, &zero), "BRING_TO_ONE_SIDE", text, StepDetail::Brief));
        }
        if coefficient(&all, 2).sign() == Sign::Negative {
            all = negated(all);
            let text = msg!("core.eval.equation_steps.multiply_both_sides", "-1");
            lines.push(Line::new(self.equation(&all, &zero), "MULTIPLY_BOTH_SIDES", text, StepDetail::Standard));
        }
        let (a, b, c) = (coefficient(&all, 2), coefficient(&all, 1), coefficient(&all, 0));
        let two = integer(IBig::from(2));
        let discriminant = &b * &b - integer(IBig::from(4)) * &a * &c;
        if discriminant.sign() == Sign::Negative {
            return None;
        }
        let center = -b.clone() / (&two * &a);
        let Some(root) = rational_root(&discriminant) else {
            return self.formula(lines, &a, &b, &c, settings);
        };
        let half = root / (&two * &a);
        let mut roots = vec![&center - &half, &center + &half];
        roots.sort();
        roots.dedup();
        let factored = if c == RBig::ZERO {
            // `x(x - 3) = 0`.
            let inner = vec![Term { coeff: a.clone(), power: 1 }, Term { coeff: b.clone(), power: 0 }];
            format!("{}({}) = 0", self.variable, self.side(&inner))
        } else {
            let mut leading = a.clone();
            let mut factors = String::new();
            for value in &roots {
                let q = integer(IBig::from(value.denominator().clone()));
                let factor = vec![
                    Term { coeff: q.clone(), power: 1 },
                    Term { coeff: -integer(value.numerator().clone()), power: 0 },
                ];
                leading /= &q;
                let factor = format!("({})", self.side(&factor));
                if roots.len() == 1 {
                    leading /= &q;
                    factors = format!("{factor}^{{2}}");
                } else {
                    factors.push_str(&factor);
                }
            }
            let leading = match leading {
                value if value == RBig::ONE => String::new(),
                value => self.number(&value),
            };
            format!("{leading}{factors} = 0")
        };
        let text = msg!("core.eval.equation_steps.factor");
        lines.push(Line::new(factored, "FACTOR_POLYNOMIAL", text, StepDetail::Brief));
        let values: Vec<String> = roots.iter().map(|value| self.number(value)).collect();
        let text = msg!("core.eval.equation_steps.zero_product");
        lines.push(Line::new(self.solutions(&values), "ZERO_PRODUCT", text, StepDetail::Brief));
        roots.into_iter().map(|value| approximate(&Value::Rat(value))).collect()
    }

    /// The pq or the abc formula with the numbers put in, for irrational roots; `a` is positive.
    fn formula(&self, lines: &mut Vec<Line>, a: &RBig, b: &RBig, c: &RBig, settings: &Settings) -> Option<Vec<f64>> {
        let two = integer(IBig::from(2));
        let center = -b.clone() / (&two * a);
        let under = (b * b - integer(IBig::from(4)) * a * c) / (integer(IBig::from(4)) * a * a);
        let (formula, text) = if settings.uses_pq_formula() {
            let (p, q) = (b / a, c / a);
            if *a != RBig::ONE {
                let monic = vec![
                    Term { coeff: RBig::ONE, power: 2 },
                    Term { coeff: p.clone(), power: 1 },
                    Term { coeff: q.clone(), power: 0 },
                ];
                let text = msg!("core.eval.equation_steps.divide_both_sides", self.number(a));
                let after = self.equation(&combined(&monic), &Vec::new());
                lines.push(Line::new(after, "DIVIDE_BOTH_SIDES", text, StepDetail::Standard));
            }
            let half = format!("\\frac{{{}}}{{2}}", self.number(&p));
            let formula = format!(
                "{} = -{half} \\pm \\sqrt{{\\left({half}\\right)^{{2}} - {}}}",
                self.variable,
                self.factor(&q)
            );
            (formula, msg!("core.eval.equation_steps.pq_formula"))
        } else {
            let formula = format!(
                "{} = \\frac{{-{} \\pm \\sqrt{{{}^{{2}} - 4 \\cdot {} \\cdot {}}}}}{{2 \\cdot {}}}",
                self.variable,
                self.factor(b),
                self.factor(b),
                self.factor(a),
                self.factor(c),
                self.factor(a)
            );
            (formula, msg!("core.eval.equation_steps.abc_formula"))
        };
        lines.push(Line::new(formula, "QUADRATIC_FORMULA", text, StepDetail::Standard));
        let radical = self.radical(&under)?;
        let middle = self.number(&center);
        let values = [format!("{middle} - {radical}"), format!("{middle} + {radical}")];
        let text = msg!("core.eval.equation_steps.simplify");
        lines.push(Line::new(self.solutions(&values), "QUADRATIC_FORMULA", text, StepDetail::Brief));
        let (center, root) = (approximate(&Value::Rat(center))?, approximate(&Value::Rat(under))?.sqrt());
        Some(vec![center - root, center + root])
    }
}
