//! An equation with several letters solved for one of them, line by line: `a + b = c`,
//! `a = c - b`. Linear and quadratic in that letter, with the other side of the lines a
//! polynomial or a quotient in the others. Every letter is a quantity, as in the equation check.
//!
//! A linear result is put back into the equation at sample points; where it doesn't hold there,
//! there are no lines.

use std::collections::BTreeMap;

use dashu::integer::{IBig, UBig};
use dashu::rational::RBig;

use crate::algebra::pipeline::collect_variables;
use crate::algebra::poly::{term_to_node, Monomial, Poly, Term};
use crate::algebra::verify::eval_rational;
use crate::equation_check::equation;
use crate::eval::Step;
use crate::latex::ast::Node;
use crate::latex::parser::{parse_with, ParseOptions};
use crate::latex::serializer::algebraic_expression;
use crate::settings::Settings;
use crate::text::msg;
use crate::Result;

/// The lines that solve `latex` for `variable`, by default its first letter; empty where there
/// are none.
pub fn rearrange(latex: &str, variable: Option<&str>, settings: &Settings) -> Result<Vec<Step>> {
    let options = ParseOptions { units: false, imaginary_i: false, ..ParseOptions::default() };
    if let Node::System { equations, .. } = parse_with(latex, &options)?.expression {
        return Ok(system(&equations, variable).unwrap_or_default());
    }
    let (left, right) = equation(latex)?;
    let variable = match variable {
        Some(name) => name.to_string(),
        None => match first_variable(&left).or_else(|| first_variable(&right)) {
            Some(name) => name,
            None => return Ok(Vec::new()),
        },
    };
    let present = collect_variables(&left).into_iter().chain(collect_variables(&right)).any(|v| v == variable);
    let typed = format!("{} = {}", algebraic_expression(&left), algebraic_expression(&right));
    Ok(match present.then(|| work(&left, &right, &variable, settings)).flatten() {
        Some(lines) => steps(typed, lines),
        None => Vec::new(),
    })
}

/// `a x + b y = c`.
type Row = [RBig; 3];

/// Two linear equations in two unknowns by elimination: one unknown is taken out by adding or
/// subtracting the equations, the other follows from the first equation.
fn system(equations: &[Node], variable: Option<&str>) -> Option<Vec<Step>> {
    let [first, second] = equations else { return None };
    let mut sides = Vec::new();
    for equation in [first, second] {
        let Node::Equation { left, right, .. } = equation else { return None };
        sides.push((Poly::from_node(left).ok()?, Poly::from_node(right).ok()?, &**left, &**right));
    }
    let mut letters: Vec<String> = sides.iter().flat_map(|(l, r, ..)| l.variables().into_iter().chain(r.variables())).collect();
    letters.sort();
    letters.dedup();
    let [a, b] = letters.as_slice() else { return None };
    // The named unknown is found first.
    let (x, y) = if variable == Some(b.as_str()) { (b, a) } else { (a, b) };
    let row = |(l, r, ..): &(Poly, Poly, &Node, &Node)| -> Option<Row> {
        let all = l - r;
        if all.total_degree() > 1 {
            return None;
        }
        let of = |name: &str| all.coeff_of(&Monomial::from_var(name));
        Some([of(x), of(y), -all.coeff_of(&Monomial::one())])
    };
    let (one, two) = (row(&sides[0])?, row(&sides[1])?);
    let determinant = &one[0] * &two[1] - &two[0] * &one[1];
    if determinant == RBig::ZERO {
        return None;
    }
    let value_x = (&one[2] * &two[1] - &two[2] * &one[1]) / &determinant;
    let value_y = (&one[0] * &two[2] - &two[0] * &one[2]) / &determinant;

    let number = |value: &RBig| latex(&Poly::from_const(value.clone()));
    let equation = |row: &Row| {
        let left = Poly::from_terms(vec![
            Term::new(row[0].clone(), Monomial::from_var(x.as_str())),
            Term::new(row[1].clone(), Monomial::from_var(y.as_str())),
        ]);
        format!("{} = {}", latex(&left), number(&row[2]))
    };
    let mut lines: Vec<Line> = Vec::new();
    // The equation without `y`, if one of them is, else the two combined.
    let alone = [&one, &two].into_iter().find(|row| row[1] == RBig::ZERO).cloned();
    let without = match alone {
        Some(row) => row,
        None => {
            let ratio = &one[1] / &two[1];
            // The smallest whole factors that make the coefficients of `y` alike.
            let q = RBig::from(IBig::from(ratio.denominator().clone()));
            let p = RBig::from(ratio.numerator().clone());
            let (by_one, by_two) = (q, if p < RBig::ZERO { -p } else { p });
            let scaled = |row: &Row, by: &RBig| -> Row { [&row[0] * by, &row[1] * by, &row[2] * by] };
            let (first, second) = (scaled(&one, &by_one), scaled(&two, &by_two));
            for (row, by, which) in [(&first, &by_one, "I"), (&second, &by_two, "II")] {
                if *by != RBig::ONE {
                    let text = msg!("core.eval.equation_steps.multiply_equation", which, number(by));
                    lines.push((equation(row), "MULTIPLY_EQUATION", text));
                }
            }
            let add = first[1] == -second[1].clone();
            let combined: Row = std::array::from_fn(|i| if add { &first[i] + &second[i] } else { &first[i] - &second[i] });
            let (rule, text) = if add {
                ("ADD_EQUATIONS", msg!("core.eval.equation_steps.add_equations").to_string())
            } else {
                ("SUBTRACT_EQUATIONS", msg!("core.eval.equation_steps.subtract_equations").to_string())
            };
            lines.push((equation(&combined), rule, text));
            combined
        }
    };
    if without[0] != RBig::ONE {
        let text = msg!("core.eval.equation_steps.divide_both_sides", number(&without[0]));
        lines.push((format!("{x} = {}", number(&value_x)), "DIVIDE_BOTH_SIDES", text));
    }
    // The equation that has `y` gives it.
    let used = if one[1] != RBig::ZERO { &one } else { &two };
    let at_x = &used[0] * &value_x;
    let y_term = latex(&Poly::from_term(used[1].clone(), Monomial::from_var(y.as_str())));
    let put_in = if at_x == RBig::ZERO { format!("{y_term} = {}", number(&used[2])) } else {
        let rest = latex(&Poly::from_term(used[1].clone().max(-used[1].clone()), Monomial::from_var(y.as_str())));
        let sign = if used[1] < RBig::ZERO { "-" } else { "+" };
        format!("{} {sign} {rest} = {}", number(&at_x), number(&used[2]))
    };
    lines.push((put_in, "SUBSTITUTE", msg!("core.eval.equation_steps.put_in", x)));
    if used[1] != RBig::ONE || at_x != RBig::ZERO {
        let text = msg!("core.eval.equation_steps.solve_for", y);
        lines.push((format!("{y} = {}", number(&value_y)), "SOLVE_FOR", text));
    }
    let both = format!("{x} = {} \\land {y} = {}", number(&value_x), number(&value_y));
    lines.push((both, "RESULT", msg!("core.eval.equation_steps.both_values")));
    let typed: Vec<String> =
        sides.iter().map(|(.., l, r)| format!("{} = {}", algebraic_expression(l), algebraic_expression(r))).collect();
    Some(steps(typed.join("; "), lines))
}

fn first_variable(node: &Node) -> Option<String> {
    match node {
        Node::Variable { name, index, .. } => Some(Node::variable_key(name, index)),
        other => other.children().into_iter().find_map(first_variable),
    }
}

/// `(line, rule, explanation)`.
type Line = (String, &'static str, String);

fn steps(typed: String, lines: Vec<Line>) -> Vec<Step> {
    let mut previous = typed;
    let mut out = Vec::new();
    for (after, rule, text) in lines {
        if after != previous {
            let before = std::mem::replace(&mut previous, after.clone());
            out.push(Step::algebraic(after.clone(), Some(rule.to_string()), text, Some(before), Some(after)));
        }
    }
    out
}

/// A side as numerator over denominator, both polynomials.
fn quotient(node: &Node) -> Option<(Poly, Poly)> {
    match node {
        Node::Fraction { numerator, denominator, .. } => {
            Some((Poly::from_node(numerator).ok()?, Poly::from_node(denominator).ok()?))
        }
        other => Some((Poly::from_node(other).ok()?, Poly::from_const(RBig::ONE))),
    }
}

/// A polynomial with a positive term in front where it has one: `c - b` rather than `-b + c`.
fn latex(poly: &Poly) -> String {
    let first = poly.terms.iter().position(|t| t.coeff > RBig::ZERO).unwrap_or(0);
    let mut out = String::new();
    let order = (first..poly.terms.len()).take(1).chain((0..poly.terms.len()).filter(|i| *i != first));
    for term in order.map(|i| &poly.terms[i]) {
        let negative = term.coeff < RBig::ZERO;
        let magnitude = if negative { -term.coeff.clone() } else { term.coeff.clone() };
        let text = algebraic_expression(&term_to_node(&magnitude, &term.monomial));
        match (out.is_empty(), negative) {
            (true, false) => out = text,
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

/// `\frac{top}{bottom}` without a number fraction left in the denominator: `\frac{2s}{a}`.
fn over(top: &Poly, bottom: &Poly) -> String {
    let content = bottom.content();
    format!("\\frac{{{}}}{{{}}}", latex(&(top / &content)), latex(&(bottom / &content)))
}

/// A factor in a product: in brackets when it is a sum or negative.
fn factor(poly: &Poly) -> String {
    let text = latex(poly);
    if poly.terms.len() > 1 || text.starts_with('-') {
        format!("({text})")
    } else {
        text
    }
}

/// The coefficient of `variable^power`, a polynomial in the other letters.
fn coefficient(poly: &Poly, variable: &str, power: usize) -> Poly {
    let terms = poly.terms.iter().filter(|t| t.monomial.degree_of(variable) == power).map(|t| {
        let mut vars = t.monomial.vars.clone();
        vars.remove(variable);
        Term::new(t.coeff.clone(), Monomial::from_map(vars))
    });
    Poly::from_terms(terms.collect())
}

fn work(left: &Node, right: &Node, variable: &str, settings: &Settings) -> Option<Vec<Line>> {
    let (mut l, l_under) = quotient(left)?;
    let (mut r, r_under) = quotient(right)?;
    let mut lines = Vec::new();
    let one = Poly::from_const(RBig::ONE);
    if l_under.is_zero() || r_under.is_zero() {
        return None;
    }
    if l_under != one || r_under != one {
        let by = &l_under * &r_under;
        l = &l * &r_under;
        r = &r * &l_under;
        let text = msg!("core.eval.equation_steps.multiply_both_sides", latex(&by));
        lines.push((format!("{} = {}", latex(&l), latex(&r)), "CLEAR_DENOMINATORS", text));
    }
    let all = &l - &r;
    let degree = all.degree_of(variable);
    let lines_of = match degree {
        1 => linear(&mut lines, l, r, variable),
        2 => quadratic(&mut lines, &all, variable, settings),
        _ => None,
    };
    let solution = lines_of?;
    if let Some(solution) = solution {
        if !holds(left, right, variable, &solution) {
            return None;
        }
    }
    Some(lines)
}

/// Moves the terms with the unknown to the left and the others to the right. Gives the result as
/// numerator and denominator.
fn linear(lines: &mut Vec<Line>, mut l: Poly, mut r: Poly, variable: &str) -> Option<Option<(Poly, Poly)>> {
    let with = |poly: &Poly| &(&coefficient(poly, variable, 1) * &Poly::from_var(variable)) * &Poly::from_const(RBig::ONE);
    // Where only the right side has it, the sides change places first.
    if with(&l).is_zero() {
        std::mem::swap(&mut l, &mut r);
        let text = msg!("core.eval.equation_steps.swap_sides");
        lines.push((format!("{} = {}", latex(&l), latex(&r)), "SWAP_SIDES", text));
    }
    for (moved, from_left) in [(with(&r), false), (coefficient(&l, variable, 0), true)] {
        if moved.is_zero() {
            continue;
        }
        l = &l - &moved;
        r = &r - &moved;
        let negative = moved.leading_coeff() < RBig::ZERO && moved.terms.len() == 1;
        let (rule, text) = if negative {
            ("ADD_TO_BOTH_SIDES", msg!("core.eval.equation_steps.add_to_both_sides", latex(&-&moved)))
        } else {
            let shown = if from_left || moved.terms.len() == 1 { latex(&moved) } else { factor(&moved) };
            ("SUBTRACT_FROM_BOTH_SIDES", msg!("core.eval.equation_steps.subtract_from_both_sides", shown))
        };
        lines.push((format!("{} = {}", latex(&l), latex(&r)), rule, text));
    }
    let by = coefficient(&l, variable, 1);
    if by.is_zero() {
        return None;
    }
    if by.terms.len() > 1 {
        let written = format!("{variable}{} = {}", factor(&by), latex(&r));
        lines.push((written, "FACTOR_OUT", msg!("core.algebra.factor.factor_out", variable)));
    }
    if by == Poly::from_const(RBig::ONE) {
        return Some(Some((r, by)));
    }
    let (result, text) = if by.is_constant() {
        let value = &r / &by.leading_coeff();
        (latex(&value), msg!("core.eval.equation_steps.divide_both_sides", latex(&by)))
    } else {
        let text = msg!("core.eval.equation_steps.divide_both_sides", latex(&by));
        (over(&r, &by), text)
    };
    lines.push((format!("{variable} = {result}"), "DIVIDE_BOTH_SIDES", text));
    Some(Some((r, by)))
}

/// `x^2 = q` by the root, everything else by the pq or abc formula with the letters put in.
fn quadratic(lines: &mut Vec<Line>, all: &Poly, variable: &str, settings: &Settings) -> Option<Option<(Poly, Poly)>> {
    let mut a = coefficient(all, variable, 2);
    let mut b = coefficient(all, variable, 1);
    let mut c = coefficient(all, variable, 0);
    if a.leading_coeff() < RBig::ZERO {
        (a, b, c) = (-&a, -&b, -&c);
    }
    let one = Poly::from_const(RBig::ONE);
    if b.is_zero() {
        let under = -&c;
        // A negative number has no real root.
        if under.is_constant() && under.leading_coeff() < RBig::ZERO {
            return None;
        }
        let under = match (a == one, a.is_constant()) {
            (true, _) => latex(&under),
            (false, true) => latex(&(&under / &a.leading_coeff())),
            (false, false) => over(&under, &a),
        };
        let square = format!("{variable}^{{2}} = {under}");
        lines.push((square, "BRING_TO_ONE_SIDE", msg!("core.eval.calculator.bring_everything_one_side")));
        let roots = format!("{variable} = -\\sqrt{{{under}}} \\lor {variable} = \\sqrt{{{under}}}");
        lines.push((roots, "TAKE_ROOT", msg!("core.eval.equation_steps.take_root")));
        return Some(None);
    }
    // With numbers only, the calculator's own lines are the better ones.
    if a.is_constant() && b.is_constant() && c.is_constant() {
        return None;
    }
    if settings.uses_pq_formula() && a.is_constant() {
        let lead = a.leading_coeff();
        let (p, q) = (&b / &lead, &c / &lead);
        let half = format!("\\frac{{{}}}{{2}}", latex(&p));
        let formula = format!("{variable} = -{half} \\pm \\sqrt{{\\left({half}\\right)^{{2}} - {}}}", factor(&q));
        lines.push((formula, "QUADRATIC_FORMULA", msg!("core.eval.equation_steps.pq_formula")));
    } else {
        let formula = format!(
            "{variable} = \\frac{{-{} \\pm \\sqrt{{{}^{{2}} - 4 \\cdot {} \\cdot {}}}}}{{2 \\cdot {}}}",
            factor(&b),
            factor(&b),
            factor(&a),
            factor(&c),
            factor(&a)
        );
        lines.push((formula, "QUADRATIC_FORMULA", msg!("core.eval.equation_steps.abc_formula")));
    }
    Some(None)
}

/// Whether `variable = numerator / denominator` makes both sides equal at a few points.
fn holds(left: &Node, right: &Node, variable: &str, (numerator, denominator): &(Poly, Poly)) -> bool {
    let mut letters = collect_variables(left);
    letters.extend(collect_variables(right));
    letters.remove(variable);
    let mut checked = 0;
    for point in 0..8u64 {
        let env: BTreeMap<String, RBig> = letters
            .iter()
            .enumerate()
            .map(|(k, name)| {
                let k = k as u64;
                let value = RBig::from_parts(IBig::from((point * 7919 + k * 104_729 + 31) % 211 + 3), UBig::from((point * 13 + k * 29) % 17 + 2));
                (name.clone(), value)
            })
            .collect();
        let (Some(top), Some(bottom)) = (eval_rational(&numerator.to_node(), &env), eval_rational(&denominator.to_node(), &env)) else {
            continue;
        };
        if bottom == RBig::ZERO {
            continue;
        }
        let mut env = env;
        env.insert(variable.to_string(), top / bottom);
        let (Some(l), Some(r)) = (eval_rational(left, &env), eval_rational(right, &env)) else { continue };
        if l != r {
            return false;
        }
        checked += 1;
    }
    checked >= 3
}
