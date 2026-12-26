//! Other ways to write a term, which the simplification pipeline doesn't turn to by itself: a
//! common factor taken out, `ab + ac = a(b + c)`, and a logarithm split, `\log(ab) = \log a +
//! \log b`.

use dashu::rational::RBig;

use crate::algebra::factor::factor_polynomial_node;
use crate::algebra::poly::{Monomial, Poly, Term};
use crate::equation_check::expression;
use crate::eval::Step;
use crate::latex::ast::{Node, Operator};
use crate::latex::serializer::algebraic_expression;
use crate::text::msg;
use crate::Result;

/// The other forms of `latex`, each a step from it.
pub fn other_forms(latex: &str) -> Result<Vec<Step>> {
    let node = expression(latex)?;
    let typed = algebraic_expression(&node);
    let step = |after: String, rule: &str, text: String| {
        Step::algebraic(after.clone(), Some(rule.to_string()), text, Some(typed.clone()), Some(after))
    };
    let mut out = Vec::new();
    if let Some((after, common)) = common_factor(&node) {
        out.push(step(after, "FACTOR_POLYNOMIAL", msg!("core.algebra.factor.factor_out", common)));
    } else if let Some(factored) = factor_polynomial_node(&node) {
        let after = algebraic_expression(&factored.after);
        if after != typed {
            out.push(step(after, "FACTOR_POLYNOMIAL", factored.explanation));
        }
    }
    if let Some((after, text)) = split_log(&node) {
        out.push(step(after, "SPLIT_LOG", text));
    }
    Ok(out)
}

/// `a(b + c)`: what every term shares, in front of the rest.
fn common_factor(node: &Node) -> Option<(String, String)> {
    let poly = Poly::from_node(node).ok()?;
    if poly.terms.len() < 2 {
        return None;
    }
    let common = Poly::from_term(poly.content(), poly.monomial_gcd());
    if common == Poly::from_const(RBig::ONE) {
        return None;
    }
    let terms = poly.terms.iter().map(|t| {
        let mut vars = t.monomial.vars.clone();
        for (name, power) in &common.terms[0].monomial.vars {
            match vars.get_mut(name) {
                Some(found) if *found > *power => *found -= power,
                _ => drop(vars.remove(name)),
            }
        }
        Term::new(&t.coeff / &poly.content(), Monomial::from_map(vars))
    });
    let rest = Poly::from_terms(terms.collect());
    let common = algebraic_expression(&common.to_node());
    Some((format!("{common}({})", algebraic_expression(&rest.to_node())), common))
}

fn ungrouped(mut node: &Node) -> &Node {
    while let Node::Group { inner, .. } = node {
        node = inner;
    }
    node
}

/// The factors of a product.
fn factors<'a>(node: &'a Node, out: &mut Vec<&'a Node>) {
    match ungrouped(node) {
        Node::Binary { operator: Operator::Times | Operator::ImplicitTimes, left, right, .. } => {
            factors(left, out);
            factors(right, out);
        }
        other => out.push(other),
    }
}

/// `\log` of a product, a quotient or a power, taken apart; it holds for positive parts.
fn split_log(node: &Node) -> Option<(String, String)> {
    let Node::Function { name, argument, position } = ungrouped(node) else { return None };
    if !matches!(name.as_str(), "ln" | "log" | "lg" | "lb") {
        return None;
    }
    let log = |of: &Node| {
        let argument = Box::new(ungrouped(of).clone());
        algebraic_expression(&Node::Function { name: name.clone(), argument, position: *position })
    };
    // A factor's power goes in front of its logarithm.
    let term = |of: &Node| match ungrouped(of) {
        Node::Power { base, exponent, .. } => format!("{} \\cdot {}", algebraic_expression(exponent), log(base)),
        other => log(other),
    };
    let after = match ungrouped(argument) {
        Node::Fraction { numerator, denominator, .. } => format!("{} - {}", term(numerator), term(denominator)),
        power @ Node::Power { .. } => term(power),
        product => {
            let mut parts = Vec::new();
            factors(product, &mut parts);
            if parts.len() < 2 {
                return None;
            }
            parts.into_iter().map(term).collect::<Vec<_>>().join(" + ")
        }
    };
    let text = msg!("core.algebra.logs.split_logarithm", algebraic_expression(node), after);
    Some((after, text))
}
