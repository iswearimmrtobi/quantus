//! The checks of what a learner writes (§6.8), beside the KV blocks and the minimal form of
//! [`super::check`]: an expression of a form asked (a DNF, KNF, canonical, minimal, NAND-only or
//! NOR-only form), its size as gates and gate inputs, a set of terms (implicants, the prime
//! implicants, the essential ones, a cover) and a Quine–McCluskey table.

use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};

use super::check::{literal, normal_terms};
use super::expr::Expr;
use super::minimise::{cost, Form, Minimisation, QuineMcCluskey};
use super::parse::{parse_expr, Body};
use super::table::expr_function;
use super::text::msg;
use super::{rows_of, Bits, Function, Pattern};
use crate::Result;

// ---------------------------------------------------------------------------------------------
// The form of an expression.

/// The form an expression is asked in.
#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ExpressionForm {
    #[default]
    Any,
    Dnf,
    Knf,
    CanonicalDnf,
    CanonicalKnf,
    MinimalDnf,
    MinimalKnf,
    NandOnly,
    NorOnly,
}

/// Whether every operand of `expr` is written with NANDs only (`nand`) or NORs only: a NAND is
/// $\overline{x \land y \land …}$ or $x \uparrow y$, an inverter $\overline{x}$ (a gate with its
/// inputs tied); variables and constants are the inputs.
pub fn gate_only(expr: &Expr, nand: bool) -> bool {
    match expr {
        Expr::Var(_) | Expr::Const(_) => true,
        Expr::Not(inner) => match &**inner {
            Expr::And(operands) if nand => operands.iter().all(|o| gate_only(o, nand)),
            Expr::Or(operands) if !nand => operands.iter().all(|o| gate_only(o, nand)),
            other => gate_only(other, nand),
        },
        Expr::Nand(a, b) if nand => gate_only(a, nand) && gate_only(b, nand),
        Expr::Nor(a, b) if !nand => gate_only(a, nand) && gate_only(b, nand),
        _ => false,
    }
}

/// The terms of `expr` read as `form` over `names`, if each holds every variable exactly once and
/// no term is there twice: a canonical form.
fn canonical(expr: &Expr, form: Form, names: &[String]) -> bool {
    let Some(terms) = normal_terms(expr, form) else { return false };
    let mut seen = BTreeSet::new();
    terms.iter().all(|term| {
        let mut variables: Vec<&str> = term.iter().filter_map(|l| literal(l).map(|(name, _)| name)).collect();
        let key: Vec<(String, bool)> = term.iter().filter_map(|l| literal(l).map(|(n, p)| (n.to_string(), p))).collect();
        variables.sort_unstable();
        let mut wanted: Vec<&str> = names.iter().map(String::as_str).collect();
        wanted.sort_unstable();
        variables == wanted && seen.insert({
            let mut key = key;
            key.sort();
            key
        })
    })
}

/// Whether `expr` is a minimal `form` of `function`: equal to it, a form of that kind, and of the
/// fewest terms, then literals.
fn minimal(expr: &Expr, form: Form, function: &Function) -> Result<bool> {
    let Some(terms) = normal_terms(expr, form) else { return Ok(false) };
    let written = (terms.len(), terms.iter().map(Vec::len).sum::<usize>());
    let minimum = match form {
        Form::Dnf => Minimisation::of(function)?.cost(),
        Form::Knf => Minimisation::knf(function)?.cost(),
    };
    Ok(written == minimum)
}

/// Whether the typed body (an expression or a list) has `form`, as a form of `function`; the
/// message why not.
pub fn form_holds(body: &Body, form: ExpressionForm, function: &Function) -> Result<(bool, Option<String>)> {
    let names = function.names();
    let fault = match body {
        Body::Minterms(list) => match form {
            ExpressionForm::Any => None,
            ExpressionForm::Dnf | ExpressionForm::CanonicalDnf if !list.maxterms => None,
            ExpressionForm::Knf | ExpressionForm::CanonicalKnf if list.maxterms => None,
            _ => Some(msg!("core.logic.form.not_expression")),
        },
        Body::Expr(expr) => match form {
            ExpressionForm::Any => None,
            ExpressionForm::Dnf => normal_terms(expr, Form::Dnf).is_none().then(|| msg!("core.logic.form.not_dnf")),
            ExpressionForm::Knf => normal_terms(expr, Form::Knf).is_none().then(|| msg!("core.logic.form.not_knf")),
            ExpressionForm::CanonicalDnf => (!canonical(expr, Form::Dnf, names)).then(|| msg!("core.logic.form.not_canonical_dnf")),
            ExpressionForm::CanonicalKnf => (!canonical(expr, Form::Knf, names)).then(|| msg!("core.logic.form.not_canonical_knf")),
            ExpressionForm::MinimalDnf if normal_terms(expr, Form::Dnf).is_none() => Some(msg!("core.logic.form.not_dnf")),
            ExpressionForm::MinimalKnf if normal_terms(expr, Form::Knf).is_none() => Some(msg!("core.logic.form.not_knf")),
            ExpressionForm::MinimalDnf => (!minimal(expr, Form::Dnf, function)?).then(|| msg!("core.logic.form.not_minimal")),
            ExpressionForm::MinimalKnf => (!minimal(expr, Form::Knf, function)?).then(|| msg!("core.logic.form.not_minimal")),
            ExpressionForm::NandOnly => (!gate_only(expr, true)).then(|| msg!("core.logic.form.not_nand")),
            ExpressionForm::NorOnly => (!gate_only(expr, false)).then(|| msg!("core.logic.form.not_nor")),
        },
    };
    Ok((fault.is_none(), fault))
}

// ---------------------------------------------------------------------------------------------
// The cost of an expression as gates.

/// The size of an expression built as written, one gate per operator: its gates (the inverters
/// at the inputs apart), their inputs, the inverters of negated variables (one per variable), and
/// its levels, the most gates on a path from an input, without and with those inverters.
#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ExprCost {
    pub gates: usize,
    pub gate_inputs: usize,
    pub inverters: usize,
    pub levels: usize,
    pub levels_with_inverters: usize,
}

impl ExprCost {
    pub fn of(expr: &Expr) -> ExprCost {
        let mut cost = ExprCost::default();
        let mut negated = BTreeSet::new();
        let (levels, with) = walk(expr, &mut cost, &mut negated);
        cost.inverters = negated.len();
        cost.levels = levels;
        cost.levels_with_inverters = with;
        cost
    }
}

/// The levels of `expr` without and with the input inverters, counting its gates into `cost`.
fn walk(expr: &Expr, cost: &mut ExprCost, negated: &mut BTreeSet<String>) -> (usize, usize) {
    let gate = |operands: &[&Expr], cost: &mut ExprCost, negated: &mut BTreeSet<String>| {
        cost.gates += 1;
        cost.gate_inputs += operands.len();
        let (a, b) = operands.iter().map(|o| walk(o, cost, negated)).fold((0, 0), |(a, b), (x, y)| (a.max(x), b.max(y)));
        (a + 1, b + 1)
    };
    match expr {
        Expr::Var(_) | Expr::Const(_) => (0, 0),
        Expr::Not(inner) => match &**inner {
            Expr::Var(name) => {
                negated.insert(name.clone());
                (0, 1)
            }
            Expr::And(operands) | Expr::Or(operands) | Expr::Xor(operands) | Expr::Xnor(operands) => gate(&operands.iter().collect::<Vec<_>>(), cost, negated),
            Expr::Nand(a, b) | Expr::Nor(a, b) => {
                let (x, y) = gate(&[a, b], cost, negated);
                cost.gates += 1;
                cost.gate_inputs += 1;
                (x + 1, y + 1)
            }
            other => gate(&[other], cost, negated),
        },
        Expr::And(operands) | Expr::Or(operands) | Expr::Xor(operands) | Expr::Xnor(operands) => gate(&operands.iter().collect::<Vec<_>>(), cost, negated),
        Expr::Nand(a, b) | Expr::Nor(a, b) => gate(&[a, b], cost, negated),
    }
}

// ---------------------------------------------------------------------------------------------
// A set of terms.

/// The terms a learner lists.
#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum TermsAsked {
    /// Any implicants: each covers no 0 (no 1 for the KNF's implicates).
    #[default]
    Implicants,
    /// All the prime implicants.
    Primes,
    /// All the essential prime implicants.
    Essentials,
    /// Prime implicants that together cover every 1 (0 for the KNF).
    Cover,
}

/// What is wrong with a term of the learner's.
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum TermFault {
    /// Not a product (a sum for the KNF) of the function's variables.
    NotTerm,
    /// Covers a row that is 0 (1 for the KNF).
    NotImplicant,
    /// An implicant, but a larger one covers it.
    NotPrime,
    /// A prime implicant, but not essential.
    NotEssential,
    /// Listed before.
    Duplicate,
}

/// A term of the learner's checked.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TermCheck {
    pub pattern: Option<Pattern>,
    pub fault: Option<TermFault>,
}

/// The learner's terms checked against the engine's.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TermsCheck {
    pub terms: Vec<TermCheck>,
    /// The engine's terms the learner left out (primes, essentials), or none.
    pub missing: Vec<Pattern>,
    /// For a cover: the rows no term covers.
    pub uncovered: Vec<usize>,
    /// For a cover: whether it has the fewest terms, then literals.
    pub minimal: Option<bool>,
    /// Whether no term is the right answer, as for the essentials of a cyclic function.
    pub none_expected: bool,
}

impl TermsCheck {
    pub fn correct(&self) -> bool {
        self.terms.iter().all(|t| t.fault.is_none()) && self.missing.is_empty() && self.uncovered.is_empty() && (!self.terms.is_empty() || self.none_expected)
    }
}

/// The rows a term must cover (1s, or 0s for the KNF), the rows it may (–) and the ones it must not.
fn rows(function: &Function, form: Form) -> (Bits, Bits, Bits) {
    match form {
        Form::Dnf => (*function.ones(), *function.dont_cares(), function.zeros()),
        Form::Knf => (function.zeros(), *function.dont_cares(), *function.ones()),
    }
}

/// The essential prime implicants: each the only prime over some row that must be covered.
pub fn essentials(primes: &[Pattern], wanted: &Bits) -> Vec<Pattern> {
    primes.iter().copied().filter(|p| rows_of(wanted).any(|row| p.covers(row) && primes.iter().filter(|q| q.covers(row)).count() == 1)).collect()
}

/// A term as typed: a pattern such as `1-0` over the function's variables, or a product (a sum for
/// the KNF) of literals; the KNF's sums as the pattern of the 0s they cover.
pub fn parse_term(typed: &str, form: Form, names: &[String]) -> Option<Pattern> {
    let n = names.len();
    let compact: String = typed.chars().filter(|c| !c.is_whitespace()).map(|c| if c == '–' || c == '_' { '-' } else { c }).collect();
    if compact.len() == n && compact.chars().all(|c| matches!(c, '0' | '1' | '-')) {
        let (mut value, mut mask) = (0u8, 0u8);
        for (k, c) in compact.chars().enumerate() {
            let bit = 1u8 << (n - 1 - k);
            match c {
                '1' => value |= bit,
                '-' => mask |= bit,
                _ => {}
            }
        }
        return Some(Pattern { value, mask });
    }
    let expr = parse_expr(typed).ok()?;
    let terms = normal_terms(&expr, form)?;
    let [term] = terms.as_slice() else { return None };
    let (mut value, mut fixed) = (0u8, 0u8);
    for l in term {
        let (name, plain) = literal(l)?;
        let k = names.iter().position(|x| x == name)?;
        let bit = 1u8 << (n - 1 - k);
        // A product's literal is 1 where the variable is plain; a sum's covers the 0s where it is.
        let one = plain == (form == Form::Dnf);
        if fixed & bit != 0 && (value & bit != 0) != one {
            return None;
        }
        fixed |= bit;
        if one {
            value |= bit;
        }
    }
    Some(Pattern { value, mask: !fixed & ((1u16 << n) - 1) as u8 })
}

impl TermsCheck {
    /// The terms `typed` of `function` as `asked`, products for the DNF, sums for the KNF.
    pub fn of(function: &Function, form: Form, asked: TermsAsked, typed: &[String]) -> Result<TermsCheck> {
        let names = function.names();
        let arity = function.arity();
        let (wanted, dont_cares, wrong) = rows(function, form);
        let primes = QuineMcCluskey::of(arity, &wanted, &dont_cares).primes;
        let essential = essentials(&primes, &wanted);
        let mut seen: Vec<Pattern> = Vec::new();
        let terms: Vec<TermCheck> = typed
            .iter()
            .map(|t| {
                let Some(pattern) = parse_term(t, form, names) else { return TermCheck { pattern: None, fault: Some(TermFault::NotTerm) } };
                let fault = if seen.contains(&pattern) {
                    Some(TermFault::Duplicate)
                } else if rows_of(&wrong).any(|row| pattern.covers(row)) {
                    Some(TermFault::NotImplicant)
                } else if asked != TermsAsked::Implicants && !primes.contains(&pattern) {
                    Some(TermFault::NotPrime)
                } else if asked == TermsAsked::Essentials && !essential.contains(&pattern) {
                    Some(TermFault::NotEssential)
                } else {
                    None
                };
                seen.push(pattern);
                TermCheck { pattern: Some(pattern), fault }
            })
            .collect();
        let given: Vec<Pattern> = terms.iter().filter(|t| t.fault.is_none()).filter_map(|t| t.pattern).collect();
        let missing = match asked {
            TermsAsked::Primes => primes.iter().copied().filter(|p| !given.contains(p)).collect(),
            TermsAsked::Essentials => essential.iter().copied().filter(|p| !given.contains(p)).collect(),
            _ => Vec::new(),
        };
        let (uncovered, minimal) = if asked == TermsAsked::Cover {
            let uncovered: Vec<usize> = rows_of(&wanted).filter(|row| !given.iter().any(|p| p.covers(*row))).collect();
            let minimum = match form {
                Form::Dnf => Minimisation::of(function)?.cost(),
                Form::Knf => Minimisation::knf(function)?.cost(),
            };
            (uncovered, Some(cost(&given, arity) == minimum))
        } else {
            (Vec::new(), None)
        };
        let none_expected = match asked {
            TermsAsked::Primes => primes.is_empty(),
            TermsAsked::Essentials => essential.is_empty(),
            TermsAsked::Implicants | TermsAsked::Cover => rows_of(&wanted).next().is_none(),
        };
        Ok(TermsCheck { terms, missing, uncovered, minimal, none_expected })
    }
}

// ---------------------------------------------------------------------------------------------
// A Quine–McCluskey table.

/// A term of the learner's table: its pattern (`1-0-`), the group it is put in (its number of
/// 1s), and whether it is ticked as combined.
#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct TableTerm {
    pub pattern: String,
    pub group: Option<u32>,
    pub combined: bool,
}

/// A round of the learner's table checked against the engine's.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct RoundCheck {
    /// The engine's terms the round lacks.
    pub missing: Vec<Pattern>,
    /// Terms that are not in the round, or no pattern at all (as typed).
    pub extra: Vec<String>,
    /// Terms ticked wrongly: ticked but combining with none, or not ticked but combining.
    pub ticks: Vec<Pattern>,
    /// Terms put in the wrong group.
    pub groups: Vec<Pattern>,
}

impl RoundCheck {
    pub fn correct(&self) -> bool {
        self.missing.is_empty() && self.extra.is_empty() && self.ticks.is_empty() && self.groups.is_empty()
    }
}

/// The learner's rounds of Quine–McCluskey over the 1s and don't cares of `function`; a round
/// the learner left out is checked as empty.
pub fn check_table(function: &Function, rounds: &[Vec<TableTerm>]) -> Vec<RoundCheck> {
    let arity = function.arity();
    let names = function.names();
    let qmc = QuineMcCluskey::of(arity, function.ones(), function.dont_cares());
    let count = qmc.rounds.len().max(rounds.len());
    (0..count)
        .map(|r| {
            let expected: Vec<(Pattern, bool)> = qmc.rounds.get(r).map(|round| round.terms().map(|t| (t.pattern, t.combined)).collect()).unwrap_or_default();
            let given: &[TableTerm] = rounds.get(r).map(Vec::as_slice).unwrap_or_default();
            let mut check = RoundCheck::default();
            let mut found: Vec<Pattern> = Vec::new();
            for term in given {
                let pattern = parse_term(&term.pattern, Form::Dnf, names);
                match pattern.and_then(|p| expected.iter().find(|(e, _)| *e == p).map(|(e, c)| (*e, *c))) {
                    Some((p, combined)) if !found.contains(&p) => {
                        found.push(p);
                        if term.combined != combined {
                            check.ticks.push(p);
                        }
                        if term.group.is_some_and(|g| g != p.value.count_ones()) {
                            check.groups.push(p);
                        }
                    }
                    _ => check.extra.push(term.pattern.clone()),
                }
            }
            check.missing = expected.iter().map(|(p, _)| *p).filter(|p| !found.contains(p)).collect();
            check
        })
        .collect()
}

/// The function of a typed body over the names of `function` and any more it uses.
pub fn body_function(body: &Body, function: &Function, inputs: &[String]) -> Result<Function> {
    match body {
        Body::Expr(expr) => {
            let mut names = function.names().to_vec();
            let more: Vec<String> = expr.variables().into_iter().filter(|v| !names.contains(v)).collect();
            names.extend(more);
            expr_function(expr, names, "")
        }
        Body::Minterms(list) => list.function(Some(function.names()), inputs),
    }
}
