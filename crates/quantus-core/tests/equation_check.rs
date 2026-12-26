//! The equation check: equivalent forms count, a slip is named by its term.

use std::collections::BTreeMap;

use quantus_core::api::{check_equation, EquationCheckRequest, EquationVerdict as Verdict};

fn check(equation: &str, expected: &[&str], definitions: &[(&str, &str)], values: &[(&str, &str)]) -> (Verdict, Option<usize>, Option<String>, Vec<String>) {
    let map = |pairs: &[(&str, &str)]| pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect::<BTreeMap<_, _>>();
    let request = EquationCheckRequest {
        equation: equation.into(),
        expected: expected.iter().map(|e| e.to_string()).collect(),
        definitions: map(definitions),
        values: map(values),
    };
    let r = check_equation(&request).expect("checked");
    (r.verdict, r.expected, r.term, r.symbols)
}

const JUNCTIONS: [&str; 2] = ["I_{1} + I_{2} - I_{3} = 0", "-I_{1} - I_{2} + I_{3} = 0"];
const LOOP: &str = "U_{V1} - U_{R1} - U_{R3} = 0";

#[test]
fn the_order_the_side_and_a_factor_do_not_matter() {
    for typed in ["I_1 + I_2 = I_3", "I_3 = I_2 + I_1", "2I_1 + 2I_2 - 2I_3 = 0", "I_3 - I_1 - I_2 = 0", "0 = I_1 + I_2 - I_3"] {
        let (verdict, expected, ..) = check(typed, &JUNCTIONS, &[], &[]);
        assert_eq!(verdict, Verdict::Right, "{typed}");
        assert_eq!(expected, Some(0), "{typed}");
    }
}

#[test]
fn the_dropped_junction_counts_as_one_of_the_expected() {
    let (verdict, expected, ..) = check("I_3 = I_1 + I_2", &["I_{1} - I_{4} = 0", "I_{1} + I_{2} - I_{3} = 0"], &[], &[]);
    assert_eq!((verdict, expected), (Verdict::Right, Some(1)));
}

#[test]
fn an_equation_solved_for_a_quantity_is_the_same_equation() {
    let expected = ["U_{q1} - R_{1} I_{1} - U_{\\mathrm{AB}} = 0"];
    for typed in ["I_1 = \\frac{U_{q1} - U_{AB}}{R_1}", "R_1 = \\frac{U_{q1} - U_{\\text{AB}}}{I_1}", "U_{AB} = U_{q1} - R_1 \\cdot I_1"] {
        assert_eq!(check(typed, &expected, &[], &[]).0, Verdict::Right, "{typed}");
    }
    assert_eq!(check("0 = 0", &expected, &[], &[]).0, Verdict::Wrong);
}

#[test]
fn definitions_let_both_forms_of_a_rule_count() {
    let definitions = [("U_{R1}", "R_{1} I_{1}"), ("U_{R3}", "R_{3} I_{3}"), ("U_{V1}", "U_{1}")];
    for typed in ["U_{V1} = U_{R1} + U_{R3}", "R_1 I_1 + R_3 I_3 = U_1", "U_{V1} - R_1 I_1 - U_{R3} = 0"] {
        assert_eq!(check(typed, &[LOOP], &definitions, &[]).0, Verdict::Right, "{typed}");
    }
}

#[test]
fn numbers_may_stand_for_known_quantities() {
    let values = [("U_{V1}", "12"), ("R_{1}", "4{,}7")];
    let definitions = [("U_{R1}", "R_{1} I_{1}")];
    assert_eq!(check("12 = 4{,}7 I_1 + U_{R3}", &[LOOP], &definitions, &values).0, Verdict::Right);
    assert_eq!(check("12 = 4{,}8 I_1 + U_{R3}", &[LOOP], &definitions, &values).0, Verdict::Wrong);
}

#[test]
fn a_term_with_the_wrong_sign_is_named() {
    let (verdict, expected, term, _) = check("U_{V1} + U_{R1} - U_{R3} = 0", &[LOOP], &[], &[]);
    assert_eq!((verdict, expected, term.as_deref()), (Verdict::Sign, Some(0), Some("U_{R1}")));
}

#[test]
fn a_term_too_many_or_missing_is_named() {
    let (verdict, _, term, _) = check("I_1 + I_2 + I_4 = I_3", &["I_{1} + I_{2} - I_{3} = 0", "I_{4} - I_{5} = 0"], &[], &[]);
    assert_eq!((verdict, term.as_deref()), (Verdict::Extra, Some("I_{4}")));
    let (verdict, _, term, _) = check("U_{V1} = U_{R1}", &[LOOP], &[], &[]);
    assert_eq!((verdict, term.as_deref()), (Verdict::Missing, Some("U_{R3}")));
}

#[test]
fn unknown_quantities_and_expressions_are_told() {
    let (verdict, _, _, symbols) = check("I_1 + I_7 = I_3", &JUNCTIONS, &[], &[]);
    assert_eq!((verdict, symbols), (Verdict::UnknownSymbols, vec!["I_{7}".to_string()]));
    assert_eq!(check("I_1 + I_2", &JUNCTIONS, &[], &[]).0, Verdict::NoEquation);
    assert_eq!(check("I_1 = I_2", &JUNCTIONS, &[], &[]).0, Verdict::Wrong);
}

#[test]
fn a_power_balance_is_checked_without_a_quantity_to_solve_for() {
    let expected = ["U_{1} I_{1} = R_{1} I_{1}^{2} + R_{2} I_{1}^{2}"];
    assert_eq!(check("I_1^2 (R_1 + R_2) = U_1 I_1", &expected, &[], &[]).0, Verdict::Right);
    assert_eq!(check("U_1 I_1 = R_1 I_1^2", &expected, &[], &[]).0, Verdict::Missing);
}

#[test]
fn what_cannot_be_worked_out_is_neither_right_nor_wrong() {
    for (typed, expected) in [("x = 9", r"\sqrt{x} = 3"), (r"\ln x = 1", "x = e"), (r"\sin x = 0", "x = 0")] {
        assert_eq!(check(typed, &[expected], &[], &[]).0, Verdict::CannotTell, "{typed} from {expected}");
    }
    assert_eq!(check("x = 2", &["x^2 = 4"], &[], &[]).0, Verdict::Wrong);
}

#[test]
fn a_list_of_solutions_is_compared_by_its_values() {
    for typed in [r"x = -3 \lor x = 3", r"x = \pm 3", r"x = 3 \lor x = -3"] {
        assert_eq!(check(typed, &["x^2 = 9"], &[], &[]).0, Verdict::Right, "{typed}");
    }
    assert_eq!(check("x^2 = 9", &[r"x = -3 \lor x = 3"], &[], &[]).0, Verdict::Right);
    assert_eq!(check(r"x = 1 - \sqrt{2} \lor x = 1 + \sqrt{2}", &["x^2-2x-1=0"], &[], &[]).0, Verdict::Right);
    let (verdict, _, term, _) = check(r"x = \sqrt{9}", &["x^2 = 9"], &[], &[]);
    assert_eq!((verdict, term.as_deref()), (Verdict::Missing, Some("x = -3")));
    assert_eq!(check(r"x = 3 \lor x = 4", &["x^2 = 9"], &[], &[]).0, Verdict::Wrong);
}

#[test]
fn what_the_pipeline_simplifies_to_the_same_is_right() {
    for (typed, expected) in [("Q = a^{m+n}", "Q = a^m a^n"), (r"Q = \log(ab)", r"Q = \log a + \log b"), (r"Q = \log a + \log b", r"Q = \log(ab)")] {
        assert_eq!(check(typed, &[expected], &[], &[]).0, Verdict::Right, "{typed}");
    }
    assert_eq!(check("Q = a^{mn}", &["Q = a^m a^n"], &[], &[]).0, Verdict::CannotTell);
}

#[test]
fn a_formula_with_letters_is_put_into_the_equation() {
    let equation = ["x^2+px+q=0"];
    let pq = r"x = -\frac{p}{2} \pm \sqrt{\left(\frac{p}{2}\right)^{2} - q}";
    let abc = r"x = \frac{-p \pm \sqrt{p^{2} - 4 \cdot 1 \cdot q}}{2 \cdot 1}";
    for typed in [pq, abc] {
        assert_eq!(check(typed, &equation, &[], &[]).0, Verdict::Right, "{typed}");
    }
    assert_eq!(check(r"x = -\frac{p}{2} + \sqrt{\left(\frac{p}{2}\right)^{2} - q}", &equation, &[], &[]).0, Verdict::Missing);
    assert_eq!(check(r"x = \frac{p}{2} \pm \sqrt{\left(\frac{p}{2}\right)^{2} - q}", &equation, &[], &[]).0, Verdict::Wrong);
    assert_eq!(check(r"x = -\sqrt{a} \lor x = \sqrt{a}", &["x^2 = a"], &[], &[]).0, Verdict::Right);
}

#[test]
fn inequalities_are_compared_by_their_solutions() {
    for (typed, expected) in [("x<3", "2x<6"), (r"x \ge -2", r"3-2x\le 7"), (r"x < -2 \lor x > 2", "x^2>4"), ("-2<x<2", "x^2<4")] {
        assert_eq!(check(typed, &[expected], &[], &[]).0, Verdict::Right, "{typed} from {expected}");
    }
    for (typed, expected) in [("x>3", "2x<6"), (r"x \le 3", "2x<6"), (r"x \le -2", r"3-2x\le 7")] {
        assert_eq!(check(typed, &[expected], &[], &[]).0, Verdict::Wrong, "{typed} from {expected}");
    }
    assert_eq!(check("y<3", &["2x<6"], &[], &[]).0, Verdict::Wrong);
    assert_eq!(check("x<3", &[r"\sqrt{x}<2"], &[], &[]).0, Verdict::CannotTell);
}

#[test]
fn a_line_about_a_function_is_compared_with_its_definition() {
    let f = ["f(x) = x^3"];
    for typed in ["f'(x) = 3x^2", "f''(x) = 6x", "f(2) = 8", "f'(2) = 12", "f(x+1) = (x+1)^3", r"f\left(x\right) = x \cdot x^2"] {
        assert_eq!(check(typed, &f, &[], &[]).0, Verdict::Right, "{typed}");
    }
    for typed in ["f'(x) = 2x^2", "f(2) = 6", "f(x) = 3x"] {
        assert_eq!(check(typed, &f, &[], &[]).0, Verdict::Wrong, "{typed}");
    }
    assert_eq!(check("g(2) = 8", &f, &[], &[]).0, Verdict::CannotTell);
    assert_eq!(check("y = 8", &f, &[], &[]).0, Verdict::CannotTell);
}
