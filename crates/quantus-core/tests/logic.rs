//! The logic mode (`design/digital-logic.md` §11).

use quantus_core::logic::check::{term_of_rows, BlockFault, BlocksCheck, Counterexample, Equivalence, FormCheck, Hint};
use quantus_core::logic::circuit::{Element, GateType, Issue, Net, Netlist};
use quantus_core::logic::delay::{Delay, GateTimes};
use quantus_core::logic::expr::{Expr, Notation};
use quantus_core::logic::layout::{arrange, pins, CircuitLayout, DrawForm, Generated, Point};
use quantus_core::logic::joint::{JointCost, JointMinimisation};
use quantus_core::logic::kmap::{gray, gray_position, kv_working, Bar, Edge, Layout, Open, Piece, Place};
use quantus_core::logic::minimise::{Chart, Form, Minimisation, QuineMcCluskey, Reduction};
use quantus_core::logic::nand::{GateCost, GateForm, GateKind, Signal};
use quantus_core::logic::parse::{parse_expr, parse_line, parse_lines, Body, MintermList};
use quantus_core::logic::table::{constant_note, input_order, line_function, subexpressions, table_working, Canonical};
use quantus_core::logic::working::Working;
use quantus_core::settings::StepDetail;
use quantus_core::logic::{contains, rows_of, Bits, Function, Pattern, Value};
use std::collections::BTreeSet;

fn names(names: &str) -> Vec<String> {
    names.split_whitespace().map(String::from).collect()
}

#[test]
fn a_function_holds_ones_and_dont_cares_over_its_rows() {
    let mut f = Function::new(names("A B C")).unwrap();
    assert_eq!((f.arity(), f.rows()), (3, 8));
    f.set(5, Value::One);
    f.set(7, Value::DontCare);
    assert_eq!((f.value(5), f.value(7), f.value(0)), (Value::One, Value::DontCare, Value::Zero));
    assert_eq!(f.zeros()[0], 0b0101_1111);
    // Row 5 = 101: A = 1, B = 0, C = 1.
    assert_eq!((f.input(5, 0), f.input(5, 1), f.input(5, 2)), (true, false, true));
    let wide = Function::from_bits(names("A B C D E F G H"), [u64::MAX; 4], [0, 0, 0, 1 << 63]).unwrap();
    assert_eq!((wide.rows(), wide.value(255), wide.value(200)), (256, Value::DontCare, Value::One));
}

#[test]
fn a_function_has_at_most_eight_distinct_variables() {
    assert!(Function::new(names("A B C D E F G H I")).unwrap_err().to_string().contains("at most 8"));
    assert!(Function::new(names("A B A")).unwrap_err().to_string().contains("A appears twice"));
}

#[test]
fn patterns_combine_when_they_differ_in_one_variable() {
    let (m4, m6) = (Pattern::minterm(0b100), Pattern::minterm(0b110));
    let p = m4.combine(m6).unwrap();
    assert_eq!((p.text(3), p.literals(3)), ("1-0".to_string(), 2));
    assert_eq!(p.rows(3).collect::<Vec<_>>(), [4, 6]);
    assert!(Pattern::minterm(0b011).combine(m4).is_none());
    assert_eq!(p.combine(Pattern { value: 0b101, mask: 0b010 }).unwrap().text(3), "1--");
}

fn v(name: &str) -> Expr {
    Expr::var(name)
}

#[test]
fn expressions_evaluate_row_by_row() {
    let abc = names("A B C");
    let majority = Expr::Or(vec![Expr::And(vec![v("A"), v("B")]), Expr::And(vec![v("A"), v("C")]), Expr::And(vec![v("B"), v("C")])]);
    let ones: Vec<usize> = (0..8).filter(|row| majority.eval_row(&abc, *row)).collect();
    assert_eq!(ones, [3, 5, 6, 7]);
    // XOR of three is odd parity, XNOR of three even parity.
    let parity = |e: &Expr| (0..8).filter(|row| e.eval_row(&abc, *row)).collect::<Vec<_>>();
    assert_eq!(parity(&Expr::Xor(vec![v("A"), v("B"), v("C")])), [1, 2, 4, 7]);
    assert_eq!(parity(&Expr::Xnor(vec![v("A"), v("B"), v("C")])), [0, 3, 5, 6]);
    let nand = Expr::Nand(Box::new(v("A")), Box::new(v("B")));
    assert_eq!(parity(&nand), [0, 1, 2, 3, 4, 5]);
    assert_eq!(parity(&Expr::Nor(Box::new(v("A")), Box::new(Expr::Const(false)))), [0, 1, 2, 3]);
    assert_eq!(majority.variables(), ["A", "B", "C"]);
}

#[test]
fn expressions_are_written_in_both_notations_with_the_fewest_brackets() {
    let e = Expr::Or(vec![Expr::And(vec![v("A"), Expr::negation(v("B"))]), v("C")]);
    assert_eq!(e.latex(Notation::Logic), r"A \land \lnot B \lor C");
    assert_eq!(e.latex(Notation::Technical), r"A \cdot \overline{B} + C");
    let e = Expr::And(vec![Expr::Or(vec![v("A"), v("x_1")]), Expr::negation(Expr::And(vec![v("B"), v("Start")]))]);
    assert_eq!(e.latex(Notation::Logic), r"(A \lor x_{1}) \land \overline{B \land \mathrm{Start}}");
    // NAND and NOR are not associative; nested ones keep their brackets.
    let e = Expr::Nand(Box::new(Expr::Nand(Box::new(v("A")), Box::new(v("B")))), Box::new(v("C")));
    assert_eq!(e.latex(Notation::Logic), r"(A \uparrow B) \uparrow C");
    assert_eq!(e.latex(Notation::Technical), r"\overline{\overline{A \cdot B} \cdot C}");
    let e = Expr::Nor(Box::new(Expr::Or(vec![v("A"), v("B")])), Box::new(v("C")));
    assert_eq!(e.latex(Notation::Logic), r"A \lor B \downarrow C");
    // A chain of XNOR is read from the left; an XNOR of three is even parity.
    let e = Expr::Xnor(vec![Expr::Xnor(vec![v("A"), v("B")]), v("C")]);
    assert_eq!(e.latex(Notation::Technical), r"A \odot B \odot C");
    assert_eq!(Expr::Xnor(vec![v("A"), v("B"), v("C")]).latex(Notation::Logic), r"\overline{A \oplus B \oplus C}");
    let e = Expr::Xor(vec![Expr::Xor(vec![v("A"), v("B")]), v("C")]);
    assert_eq!(e.latex(Notation::Logic), r"(A \oplus B) \oplus C");
    assert_eq!(Expr::negation(Expr::negation(v("A"))).latex(Notation::Logic), r"\overline{\lnot A}");
}

/// The rows where `latex` is 1, over the variables `vars`.
fn ones_of(latex: &str, vars: &str) -> Vec<usize> {
    let expr = parse_expr(latex).unwrap_or_else(|e| panic!("{latex}: {e}"));
    let vars = names(vars);
    (0..1 << vars.len()).filter(|row| expr.eval_row(&vars, *row)).collect()
}

fn error(latex: &str) -> String {
    parse_line(latex).map(|l| format!("{l:?}")).unwrap_or_else(|e| e.to_string())
}

#[test]
fn every_operator_spelling_is_read() {
    let spellings: [(&[&str], &[usize]); 9] = [
        (&[r"\overline{A}", r"\neg A", r"\lnot A", "!A", "A'", r"A^{\prime}", r"\bar{A}", "not A", r"\overline A"], &[0, 1]),
        (&[r"A \land B", r"A \wedge B", r"A \cdot B", "A * B", r"A \& B", "AB", "A B", "A and B", r"A \operatorname{and} B"], &[3]),
        (&[r"A \lor B", r"A \vee B", "A + B", r"A \mid B", "A or B", r"A \mathrm{or} B"], &[1, 2, 3]),
        (&[r"A \oplus B", r"A \veebar B", "A xor B"], &[1, 2]),
        (&[r"A \odot B", r"A \leftrightarrow B", r"A \Leftrightarrow B", "A xnor B"], &[0, 3]),
        (&[r"A \uparrow B", r"A \barwedge B", "A nand B"], &[0, 1, 2]),
        (&[r"A \downarrow B", "A nor B"], &[0]),
        (&["A + 1", r"A \lor \top", r"\left(A \lor 1\right)", "{A + 1}"], &[0, 1, 2, 3]),
        (&["A 0", r"A \land \bot", r"\overline{1} + A \cdot 0"], &[]),
    ];
    for (latexes, ones) in spellings {
        for latex in latexes {
            assert_eq!(ones_of(latex, "A B"), ones, "{latex}");
        }
    }
}

#[test]
fn the_precedence_is_not_and_nand_xor_or_nor() {
    let parsed = |latex: &str| parse_expr(latex).unwrap();
    let and = |a: Expr, b: Expr| Expr::And(vec![a, b]);
    assert_eq!(parsed(r"A \lor B C"), Expr::Or(vec![v("A"), and(v("B"), v("C"))]));
    assert_eq!(parsed(r"\overline{A} B'"), and(Expr::negation(v("A")), Expr::negation(v("B"))));
    assert_eq!(parsed(r"A \oplus B \lor C"), Expr::Or(vec![Expr::Xor(vec![v("A"), v("B")]), v("C")]));
    assert_eq!(parsed(r"A B \uparrow C"), Expr::Nand(Box::new(and(v("A"), v("B"))), Box::new(v("C"))));
    assert_eq!(parsed(r"A \uparrow B \oplus C"), Expr::Xor(vec![Expr::Nand(Box::new(v("A")), Box::new(v("B"))), v("C")]));
    assert_eq!(parsed(r"A \lor B \downarrow C"), Expr::Nor(Box::new(Expr::Or(vec![v("A"), v("B")])), Box::new(v("C"))));
    assert_eq!(parsed(r"A \oplus B \oplus C"), Expr::Xor(vec![v("A"), v("B"), v("C")]));
    assert_eq!(parsed(r"A \odot B \odot C"), Expr::Xnor(vec![Expr::Xnor(vec![v("A"), v("B")]), v("C")]));
    // A chain of XNOR is odd parity, read from the left.
    assert_eq!(ones_of(r"A \odot B \odot C", "A B C"), [1, 2, 4, 7]);
    assert_eq!(parsed(r"(A B)'"), Expr::negation(and(v("A"), v("B"))));
}

#[test]
fn variables_are_letters_with_an_index_or_long_names_in_mathrm() {
    let parsed = parse_expr(r"AB x_1 Y_{12} \mathrm{Start} \mathrm{x_2}").unwrap();
    assert_eq!(parsed.variables(), ["A", "B", "x_1", "Y_12", "Start", "x_2"]);
    assert_eq!(parse_expr(r"A \mathrm{and} b").unwrap(), Expr::And(vec![v("A"), v("b")]));
}

#[test]
fn lines_name_their_output_and_inputs() {
    let line = parse_line(r"f(A, B, C) = AB + C").unwrap();
    assert_eq!((line.output.as_str(), line.inputs.clone()), ("f", Some(names("A B C"))));
    assert_eq!(line.body, Body::Expr(parse_expr("AB + C").unwrap()));
    let line = parse_line(r"Y_2 = \overline{A}").unwrap();
    assert_eq!((line.output.as_str(), line.inputs), ("Y_2", None));
    let lines = parse_lines(&["A + B", "f = A", "B C", r"\mathrm{Carry} = AB"]).unwrap();
    let outputs: Vec<&str> = lines.iter().map(|l| l.output.as_str()).collect();
    assert_eq!(outputs, ["g", "f", "h", "Carry"]);
}

#[test]
fn parse_errors_name_the_symbol() {
    assert_eq!(error(r"\sin A"), r"\sin is not a logic operator.");
    assert_eq!(error("A + 2"), "2 is not a logic value: only 0 and 1 are.");
    assert_eq!(error(r"A \land"), "The expression ends too early.");
    assert_eq!(error(r"A \lor \land B"), "An operand is missing before '∧'.");
    assert_eq!(error("(A + B"), "A bracket is not closed.");
    assert_eq!(error("A + B)"), "Unexpected ')'.");
    assert_eq!(error(""), "Type an expression.");
    assert!(error(r"A \uparrow B \uparrow C").starts_with("NAND is not associative"));
    assert!(error(r"A \downarrow B \downarrow C").starts_with("NOR is not associative"));
    assert_eq!(error("ABCDEFGHI"), "A function has at most 8 variables, not 9.");
    assert_eq!(error("f(A, B) = A C"), "C is not among the inputs of f.");
    assert_eq!(error("f = f A"), "f is the output, so it cannot be an input too.");
    assert_eq!(error("f(A, B = A"), "The left side is a name, such as f or f(A, B, C).");
    assert_eq!(error("A ? B"), "'?' is not part of a logic expression.");
}

#[test]
fn expressions_survive_a_round_trip_through_latex() {
    let cases = [
        r"A \lor B C",
        r"\overline{A \lor B} C \oplus D",
        r"(A \oplus B) \oplus C",
        r"A \oplus B \odot C \oplus D",
        r"A \odot (B \odot C)",
        r"(A \uparrow B) \uparrow (C \downarrow D)",
        r"A \lor B \downarrow C \land D",
        r"\overline{\overline{A}} \lor (B \lor C) \land 1",
        r"x_1 \overline{x_{10}} \mathrm{Start}",
        r"(A \lor B)(C \lor \lnot D)",
    ];
    for latex in cases {
        let expr = parse_expr(latex).unwrap();
        let logic = expr.latex(Notation::Logic);
        assert_eq!(parse_expr(&logic).unwrap(), expr, "{latex} → {logic}");
        let technical = expr.latex(Notation::Technical);
        let vars = expr.variables();
        let back = parse_expr(&technical).unwrap();
        assert!((0..1 << vars.len()).all(|row| back.eval_row(&vars, row) == expr.eval_row(&vars, row)), "{latex} → {technical}");
    }
}

fn list(latex: &str) -> MintermList {
    match parse_line(latex).unwrap_or_else(|e| panic!("{latex}: {e}")).body {
        Body::Minterms(list) => list,
        other => panic!("{latex} is not a minterm list: {other:?}"),
    }
}

#[test]
fn minterm_lists_have_their_spellings() {
    for latex in [r"\sum m(1, 3, 7) + d(5)", r"\sum_m(1,3,7) + d(5)", r"\sum_{m}\left(1, 3, 7\right) d(5)", r"\Sigma m(1, 3, 7) + d(5)", "m(1, 3, 7) + d(5)", r"\sum(1,3,7)+d(5)"] {
        assert_eq!(list(latex), MintermList { maxterms: false, indices: vec![1, 3, 7], dont_cares: vec![5] }, "{latex}");
    }
    for latex in [r"\prod M(0, 2, 4) \cdot d(6)", r"\prod_M(0,2,4) d(6)", r"\Pi M(0, 2, 4) \cdot d(6)", r"M(0, 2, 4) \cdot d(6)"] {
        assert_eq!(list(latex), MintermList { maxterms: true, indices: vec![0, 2, 4], dont_cares: vec![6] }, "{latex}");
    }
    // An expression that merely starts with m stays one.
    assert!(matches!(parse_line("m(A + B)").unwrap().body, Body::Expr(_)));
}

#[test]
fn a_minterm_list_takes_the_fewest_variables_that_hold_its_highest_index() {
    let f = list(r"\sum m(1, 3, 7) + d(5)").function(None, &[]).unwrap();
    assert_eq!((f.names(), rows_of(f.ones()).collect::<Vec<_>>(), rows_of(f.dont_cares()).collect::<Vec<_>>()), (&names("A B C")[..], vec![1, 3, 7], vec![5]));
    let f = list(r"\prod M(0, 2, 4, 5, 6)").function(None, &[]).unwrap();
    assert_eq!(rows_of(f.ones()).collect::<Vec<_>>(), [1, 3, 7]);
    // At least the scene's inputs, which then name the variables.
    let f = list("m(1)").function(None, &names("x y z")).unwrap();
    assert_eq!((f.names(), rows_of(f.ones()).collect::<Vec<_>>()), (&names("x y z")[..], vec![1]));
    let f = list("m(9)").function(None, &names("x y z")).unwrap();
    assert_eq!(f.names(), names("A B C D"));
    // f(A, B, C, D) = … sets them.
    let line = parse_line(r"f(P, Q, R, S) = \sum m(3)").unwrap();
    let Body::Minterms(ref minterms) = line.body else { panic!() };
    assert_eq!(minterms.function(line.inputs.as_deref(), &[]).unwrap().arity(), 4);
}

#[test]
fn minterm_list_errors() {
    assert_eq!(error(r"\sum m(1, 3, 3)"), "3 appears twice in the list.");
    assert_eq!(error(r"\sum m(1, 3) + d(3)"), "3 appears twice in the list.");
    assert!(error(r"\sum m(1, 3,)").starts_with("A minterm list is written"));
    assert!(error(r"\sum m(1, 3) + x(5)").starts_with("A minterm list is written"));
    let line = parse_line(r"f(A, B) = \sum m(1, 4)").unwrap();
    let Body::Minterms(minterms) = line.body else { panic!() };
    assert_eq!(minterms.function(line.inputs.as_deref(), &[]).unwrap_err().to_string(), "4 is too large for 2 variables: the rows go from 0 to 3.");
    assert_eq!(list("m(256)").function(None, &[]).unwrap_err().to_string(), "A function has at most 8 variables, not 9.");
}

fn function(latex: &str, inputs: &str) -> Function {
    line_function(&parse_line(latex).unwrap(), &names(inputs)).unwrap_or_else(|e| panic!("{latex}: {e}"))
}

#[test]
fn an_expression_gives_its_table_and_canonical_forms() {
    let f = function("AB + AC + BC", "A B C");
    assert_eq!(rows_of(f.ones()).collect::<Vec<_>>(), [3, 5, 6, 7]);
    let canonical = Canonical::of(&f);
    assert_eq!((canonical.sum_latex(), canonical.product_latex()), (r"\sum m(3, 5, 6, 7)".to_string(), r"\prod M(0, 1, 2, 4)".to_string()));
    assert_eq!(
        canonical.dnf.latex(Notation::Logic),
        r"\lnot A \land B \land C \lor A \land \lnot B \land C \lor A \land B \land \lnot C \lor A \land B \land C"
    );
    assert_eq!(
        canonical.knf.latex(Notation::Technical),
        r"(A + B + C) \cdot (A + B + \overline{C}) \cdot (A + \overline{B} + C) \cdot (\overline{A} + B + C)"
    );
    // The canonical DNF is the function again.
    assert_eq!(function(&canonical.dnf.latex(Notation::Logic), "A B C"), f);
    assert_eq!(function(&canonical.knf.latex(Notation::Technical), "A B C"), f);
    assert_eq!(constant_note(&f, "f"), None);
}

#[test]
fn dont_cares_are_listed_apart_and_left_out_of_both_forms() {
    let f = function(r"f(A, B, C) = \sum m(1, 3) + d(5, 7)", "");
    let canonical = Canonical::of(&f);
    assert_eq!(canonical.sum_latex(), r"\sum m(1, 3) + d(5, 7)");
    assert_eq!(canonical.product_latex(), r"\prod M(0, 2, 4, 6) \cdot d(5, 7)");
    assert_eq!(canonical.dnf.latex(Notation::Logic), r"\lnot A \land \lnot B \land C \lor \lnot A \land B \land C");
}

#[test]
fn constant_functions_say_so() {
    let one = function(r"A \lor \lnot A", "A");
    assert_eq!((one.constant(), constant_note(&one, "f").unwrap()), (Some(true), "f is always 1.".to_string()));
    let canonical = Canonical::of(&one);
    assert_eq!((canonical.dnf.latex(Notation::Logic), canonical.knf.clone(), canonical.product_latex()), (r"\lnot A \lor A".to_string(), Expr::Const(true), r"\prod M()".to_string()));
    let zero = function("g = A B'  B", "A B");
    assert_eq!(constant_note(&zero, "g").unwrap(), "g is always 0.");
    assert_eq!(Canonical::of(&zero).dnf, Expr::Const(false));
    // Don't cares do not stop a function from being constant.
    assert_eq!(function(r"\sum m(0, 1) + d(2, 3)", "A B").constant(), Some(true));
}

#[test]
fn inputs_come_in_declaration_order_else_alphabetically() {
    let vars = names("x_10 b x_2 A C");
    assert_eq!(input_order(&[], &vars).unwrap(), names("A b C x_2 x_10"));
    let (first, second) = (names("C x_10"), names("b C"));
    assert_eq!(input_order(&[&first, &second], &vars).unwrap(), names("C x_10 b A x_2"));
    assert!(input_order(&[], &names("A B C D E F G H I")).is_err());
    // The scene's inputs set the columns of an expression that uses fewer of them.
    assert_eq!(rows_of(function("B", "A B").ones()).collect::<Vec<_>>(), [1, 3]);
    assert_eq!(line_function(&parse_line("A C").unwrap(), &names("A B")).unwrap_err().to_string(), "C is not among the inputs of f.");
}

fn texts(patterns: &[Pattern], arity: usize) -> Vec<String> {
    patterns.iter().map(|p| p.text(arity)).collect()
}

#[test]
fn quine_mccluskey_finds_the_prime_implicants_round_by_round() {
    let f = function(r"\sum m(4, 8, 10, 11, 12, 15) + d(9, 14)", "A B C D");
    let qm = QuineMcCluskey::of(4, f.ones(), f.dont_cares());
    // Minterms grouped by their 1s: {4, 8}, {9, 10, 12}, {11, 14}, {15}.
    let sizes: Vec<Vec<(u32, usize)>> = qm.rounds.iter().map(|r| r.groups.iter().map(|(o, t)| (*o, t.len())).collect()).collect();
    assert_eq!(sizes, [vec![(1, 2), (2, 3), (3, 2), (4, 1)], vec![(1, 4), (2, 4), (3, 2)], vec![(1, 2), (2, 1)]]);
    assert_eq!(qm.rounds[1].groups[0].1[0].rows, [4, 12]);
    assert!(qm.rounds[0].terms().all(|t| t.combined));
    assert_eq!(texts(&qm.primes, 4), ["-100", "10--", "1--0", "1-1-"]);
    let names = names("A B C D");
    assert_eq!(qm.primes[0].product(&names).latex(Notation::Logic), r"B \land \lnot C \land \lnot D");
    assert_eq!(qm.primes[0].sum(&names).latex(Notation::Logic), r"\lnot B \lor C \lor D");
    assert_eq!(Pattern { value: 0, mask: 0b11 }.product(&names[..2]), Expr::Const(true));
    // Nothing combines in the XOR of three.
    let xor = function(r"A \oplus B \oplus C", "A B C");
    let qm = QuineMcCluskey::of(3, xor.ones(), xor.dont_cares());
    assert_eq!((qm.rounds.len(), texts(&qm.primes, 3)), (1, vec!["001".into(), "010".into(), "100".into(), "111".into()]));
}

fn chart_of(latex: &str, inputs: &str) -> (Chart, usize) {
    let f = function(latex, inputs);
    let qm = QuineMcCluskey::of(f.arity(), f.ones(), f.dont_cares());
    (Chart::of(f.arity(), &qm.primes, f.ones()), f.arity())
}

#[test]
fn the_chart_takes_the_essential_prime_implicants() {
    let (chart, n) = chart_of(r"\sum m(4, 8, 10, 11, 12, 15) + d(9, 14)", "A B C D");
    let taken: Vec<String> = chart.taken.iter().map(|r| chart.primes[*r].text(n)).collect();
    assert_eq!(taken, ["-100", "1-1-"]);
    assert_eq!(chart.essential, chart.taken);
    // m(8) is left: 10-- and 1--0 both cover it, with as many literals, so both stay.
    assert_eq!((chart.columns_left.clone(), chart.rows_left.len()), (vec![8], 2));
    // The majority has three essential prime implicants and nothing left.
    let (chart, n) = chart_of("AB + AC + BC", "A B C");
    assert_eq!(texts(&chart.essential.iter().map(|r| chart.primes[*r]).collect::<Vec<_>>(), n), ["-11", "1-1", "11-"]);
    assert!(chart.rows_left.is_empty() && chart.columns_left.is_empty());
}

#[test]
fn the_chart_is_reduced_by_dominance() {
    // The cyclic chart: no essential prime implicant, no dominance, all left.
    let (chart, _) = chart_of(r"\sum m(0, 1, 2, 5, 6, 7)", "A B C");
    assert!(chart.essential.is_empty() && chart.reductions.is_empty());
    assert_eq!((chart.rows_left.len(), chart.columns_left.len()), (6, 6));
    // After 0-1-, 01-- and 100-, m(0) is left under 0--0 and -000; -000 has more literals.
    let (chart, n) = chart_of(r"\sum m(0, 2, 3, 4, 5, 6, 7, 8, 9)", "A B C D");
    assert_eq!(texts(&chart.essential.iter().map(|r| chart.primes[*r]).collect::<Vec<_>>(), n), ["0-1-", "01--", "100-"]);
    let dominated = chart.reductions.iter().find_map(|r| match r {
        Reduction::RowDominated { row, by } => Some((chart.primes[*row].text(n), chart.primes[*by].text(n))),
        _ => None,
    });
    assert_eq!(dominated, Some(("-000".into(), "0--0".into())));
    // 0--0 then alone covers m(0): taken, though not essential.
    assert_eq!((chart.taken.len(), chart.essential.len()), (4, 3));
    // m(0) and m(1) under the same rows: the later column goes.
    let (chart, _) = chart_of(r"\sum m(0, 1, 4, 5, 6, 7, 8, 9, 10, 11)", "A B C D");
    assert!(chart.reductions.contains(&Reduction::ColumnDominates { column: 1, over: 0 }));
    assert_eq!((chart.columns_left.clone(), chart.rows_left.len()), (vec![0], 2));
    assert!(chart.columns_left.iter().all(|c| !chart.rows_over(*c).is_empty()));
}


fn minimal(latex: &str, inputs: &str) -> (Minimisation, Vec<String>) {
    let f = function(latex, inputs);
    (Minimisation::of(&f).unwrap(), f.names().to_vec())
}

fn forms(m: &Minimisation, names: &[String], notation: Notation) -> Vec<String> {
    (0..m.covers.len()).map(|i| m.expr(i, names).latex(notation)).collect()
}

#[test]
fn petrick_lists_every_minimal_cover_of_a_cyclic_chart() {
    let (m, names) = minimal(r"\sum m(0, 1, 2, 5, 6, 7)", "A B C");
    let petrick = m.petrick.as_ref().unwrap();
    assert_eq!(petrick.sums.len(), 6);
    // Absorption leaves the irredundant covers only: two of three terms, three of four.
    assert!(petrick.products().iter().all(|p| p.len() == 3 || p.len() == 4));
    assert_eq!(m.cost(), (3, 6));
    assert_eq!(
        forms(&m, &names, Notation::Technical),
        [r"\overline{A} \cdot \overline{B} + B \cdot \overline{C} + A \cdot C", r"\overline{A} \cdot \overline{C} + \overline{B} \cdot C + A \cdot B"]
    );
}

#[test]
fn a_chart_reduced_to_nothing_needs_no_petrick() {
    let (m, names) = minimal("AB + AC + BC", "A B C");
    assert!(m.petrick.is_none());
    assert_eq!(forms(&m, &names, Notation::Logic), [r"B \land C \lor A \land C \lor A \land B"]);
    // Petrick picks 01-1 over 0-01 and 011- together.
    let (m, names) = minimal(r"\sum m(0, 1, 2, 5, 6, 7, 8, 9, 10, 14)", "A B C D");
    assert_eq!(m.petrick.as_ref().unwrap().products(), [vec![4], vec![2, 5]]);
    assert_eq!(forms(&m, &names, Notation::Technical), [r"\overline{B} \cdot \overline{C} + C \cdot \overline{D} + \overline{A} \cdot B \cdot D"]);
    assert_eq!(m.cost(), (3, 7));
}

#[test]
fn petrick_drops_products_dearer_than_a_greedy_cover_and_else_gives_up() {
    let f = Function::from_bits(names("A B C D E F"), [765355759196986280, 0, 0, 0], [4692795414456369173, 0, 0, 0]).unwrap();
    let m = Minimisation::of(&f).unwrap();
    let bound = m.petrick.as_ref().unwrap().bound.unwrap();
    for cover in &m.covers {
        assert!(rows_of(f.ones()).all(|row| cover.iter().any(|t| t.covers(row))));
        let rest: Vec<Pattern> = cover.iter().copied().filter(|t| !m.chart.taken.iter().any(|r| m.chart.primes[*r] == *t)).collect();
        assert!(quantus_core::logic::minimise::cost(&rest, 6) <= bound);
    }
    let f = Function::from_bits(names("A B C D E F G"), [4970467940897231760, 14106837520289901734, 0, 0], [1153282333399318601, 2898629310714024473, 0, 0]).unwrap();
    assert_eq!(Minimisation::of(&f).unwrap_err().to_string(), "Too many solutions to compare.");
}

#[test]
fn the_minimal_knf_covers_the_zeros_and_is_negated_by_de_morgan() {
    let f = function("AB + AC + BC", "A B C");
    let knf = Minimisation::knf(&f).unwrap();
    assert_eq!(knf.form, Form::Knf);
    // \bar f = \bar A \bar B + \bar A \bar C + \bar B \bar C, so f = (A + B)(A + C)(B + C).
    assert_eq!(texts(&knf.covers[0], 3), ["00-", "0-0", "-00"]);
    assert_eq!(knf.expr(0, f.names()).latex(Notation::Technical), "(A + B) \\cdot (A + C) \\cdot (B + C)");
    assert_eq!(function(&knf.expr(0, f.names()).latex(Notation::Logic), "A B C"), f);
    // Don't cares help both forms.
    let f = function(r"\sum m(1, 3) + d(5, 7)", "A B C");
    assert_eq!(Minimisation::knf(&f).unwrap().expr(0, f.names()), Expr::var("C"));
    assert_eq!(Minimisation::of(&f).unwrap().expr(0, f.names()), Expr::var("C"));
    // Constants: an empty cover.
    let one = function(r"A \lor \lnot A", "A");
    assert_eq!((Minimisation::of(&one).unwrap().expr(0, one.names()), Minimisation::knf(&one).unwrap().expr(0, one.names())), (Expr::Const(true), Expr::Const(true)));
    let zero = function(r"A \land \lnot A", "A");
    assert_eq!((Minimisation::of(&zero).unwrap().expr(0, zero.names()), Minimisation::knf(&zero).unwrap().expr(0, zero.names())), (Expr::Const(false), Expr::Const(false)));
}

#[test]
fn reference_functions_minimise_as_in_the_textbooks() {
    // XOR of three: nothing combines, four minterms of three literals.
    let (m, names) = minimal(r"A \oplus B \oplus C", "A B C");
    assert_eq!((m.qm.rounds.len(), m.covers.len(), m.cost()), (1, 1, (4, 12)));
    assert_eq!(m.chart.essential.len(), 4);
    assert_eq!(forms(&m, &names, Notation::Technical), [r"\overline{A} \cdot \overline{B} \cdot C + \overline{A} \cdot B \cdot \overline{C} + A \cdot \overline{B} \cdot \overline{C} + A \cdot B \cdot C"]);
    // The full adder: the sum is the XOR of three, the carry the majority.
    let (sum, _) = minimal(r"s(A, B, C) = \sum m(1, 2, 4, 7)", "");
    assert_eq!(sum.covers, m.covers);
    let (carry, names) = minimal(r"c(A, B, C) = \sum m(3, 5, 6, 7)", "");
    assert_eq!((carry.covers.len(), carry.cost()), (1, (3, 6)));
    assert_eq!(forms(&carry, &names, Notation::Technical), [r"B \cdot C + A \cdot C + A \cdot B"]);
    // Segment a of a BCD 7-segment decoder: off for 1 and 4, 10 to 15 never occur.
    let (a, names) = minimal(r"a(A, B, C, D) = \sum m(0, 2, 3, 5, 6, 7, 8, 9) + d(10, 11, 12, 13, 14, 15)", "");
    assert_eq!(forms(&a, &names, Notation::Technical), [r"\overline{B} \cdot \overline{D} + C + B \cdot D + A"]);
    assert_eq!(a.cost(), (4, 6));
    let knf = Minimisation::knf(&function(r"a(A, B, C, D) = \sum m(0, 2, 3, 5, 6, 7, 8, 9) + d(10, 11, 12, 13, 14, 15)", "")).unwrap();
    assert_eq!(knf.expr(0, &names).latex(Notation::Technical), r"(A + B + C + \overline{D}) \cdot (\overline{B} + C + D)");
}

/// Every minimal cover by an exhaustive search over all implicants, prime or not: branch over
/// each implicant covering the first row still open.
fn brute_force(arity: usize, ones: &Bits, dont_cares: &Bits) -> BTreeSet<Vec<Pattern>> {
    let allowed: Vec<usize> = rows_of(ones).chain(rows_of(dont_cares)).collect();
    let mut implicants = Vec::new();
    for mask in 0..1u16 << arity {
        for value in 0..1u16 << arity {
            let p = Pattern { value: value as u8, mask: mask as u8 };
            if value & mask == 0 && p.rows(arity).all(|r| allowed.contains(&r)) && p.rows(arity).any(|r| contains(ones, r)) {
                implicants.push(p);
            }
        }
    }
    fn search(arity: usize, open: Vec<usize>, chosen: &mut Vec<Pattern>, implicants: &[Pattern], best: &mut (usize, usize), found: &mut BTreeSet<Vec<Pattern>>) {
        let cost = quantus_core::logic::minimise::cost(chosen, arity);
        if cost > *best {
            return;
        }
        let Some(&first) = open.first() else {
            if cost < *best {
                *best = cost;
                found.clear();
            }
            let mut cover = chosen.clone();
            cover.sort();
            found.insert(cover);
            return;
        };
        for p in implicants.iter().filter(|p| p.covers(first)) {
            chosen.push(*p);
            search(arity, open.iter().copied().filter(|r| !p.covers(*r)).collect(), chosen, implicants, best, found);
            chosen.pop();
        }
    }
    let mut found = BTreeSet::new();
    search(arity, rows_of(ones).collect(), &mut Vec::new(), &implicants, &mut (usize::MAX, usize::MAX), &mut found);
    found
}

fn check_against_brute_force(f: &Function) {
    for m in [Minimisation::of(f).unwrap(), Minimisation::knf(f).unwrap()] {
        let rows = if m.form == Form::Dnf { *f.ones() } else { f.zeros() };
        let ours: BTreeSet<Vec<Pattern>> = m.covers.iter().map(|c| { let mut c = c.clone(); c.sort(); c }).collect();
        assert_eq!(ours.len(), m.covers.len());
        assert_eq!(ours, brute_force(f.arity(), &rows, f.dont_cares()), "{:?} {:?} {:?}", m.form, f.ones(), f.dont_cares());
    }
}

#[test]
fn every_function_of_three_variables_is_minimal() {
    for bits in 0..256u64 {
        check_against_brute_force(&Function::from_bits(names("A B C"), [bits, 0, 0, 0], [0; 4]).unwrap());
    }
}

#[test]
fn a_sample_of_four_variables_is_minimal() {
    let mut seed = 0x9e37_79b9_7f4a_7c15u64;
    let mut next = || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed
    };
    for i in 0..300 {
        let ones = next() & 0xffff;
        // Every third function with don't cares.
        let dont_cares = if i % 3 == 0 { next() & next() & 0xffff } else { 0 };
        check_against_brute_force(&Function::from_bits(names("A B C D"), [ones, 0, 0, 0], [dont_cares, 0, 0, 0]).unwrap());
    }
}

#[test]
fn a_working_line_shows_from_its_level_until_a_fuller_one_replaces_it() {
    use quantus_core::logic::working::{Note, Working};
    use quantus_core::settings::StepDetail::{self, Brief, Detailed, Maximal, Standard};
    let note = |text: &str, level, replaced| Note { text: text.into(), latex: String::new(), level, replaced };
    let working = Working {
        notes: vec![note("table", Brief, Some(Detailed)), note("rows", Standard, Option::None), note("columns", Detailed, Option::None)],
    };
    let shown = |detail| working.at(detail).map(|n| n.text.as_str()).collect::<Vec<_>>();
    assert_eq!(shown(StepDetail::None), ["table"]);
    assert_eq!(shown(Standard), ["table", "rows"]);
    assert_eq!(shown(Detailed), ["rows", "columns"]);
    assert_eq!(shown(Maximal), ["rows", "columns"]);
}

/// The lines of `working` shown at `detail`, text and formula.
fn lines(working: &Working, detail: StepDetail) -> Vec<(String, String)> {
    working.at(detail).map(|n| (n.text.clone(), n.latex.clone())).collect()
}

#[test]
fn the_table_working_adds_a_column_per_part_and_an_example_row() {
    let expr = parse_expr(r"\overline{A B} \lor C").unwrap();
    assert_eq!(subexpressions(&expr).iter().map(|e| e.latex(Notation::Logic)).collect::<Vec<_>>(), [r"A \land B", r"\overline{A \land B}", r"\overline{A \land B} \lor C"]);
    let f = function(r"\overline{A B} \lor C", "A B C");
    let working = table_working(&f, Some(&expr), "f", Notation::Logic);
    let brief = lines(&working, StepDetail::Brief);
    assert_eq!(brief.len(), 1);
    assert_eq!(brief[0].0, "The truth table of f:");
    assert!(brief[0].1.starts_with("\\begin{array}{r|ccc|c}\ni & A & B & C & f \\\\ \\hline\n0 & 0 & 0 & 0 & 1 \\\\\n"), "{}", brief[0].1);
    // From Detailed the table with the parts replaces it.
    let detailed = lines(&working, StepDetail::Detailed);
    assert_eq!(detailed.len(), 1);
    assert!(detailed[0].1.contains(r"i & A & B & C & A \land B & \overline{A \land B} & f"), "{}", detailed[0].1);
    assert!(detailed[0].1.contains(r"6 & 1 & 1 & 0 & 1 & 0 & 0 \\"), "{}", detailed[0].1);
    let maximal = lines(&working, StepDetail::Maximal);
    assert_eq!(maximal[1], ("Row 0, A = 0, B = 0, C = 0, as an example:".to_string(), r"f = \overline{0 \land 0} \lor 0 = 1".to_string()));
    // A minterm list has no parts and no example; don't cares show as –.
    let list = function(r"\sum m(1) + d(2)", "A B");
    let working = table_working(&list, None, "g", Notation::Logic);
    assert_eq!(working.notes.len(), 1);
    assert!(working.notes[0].latex.contains(r"2 & 1 & 0 & \text{–}"));
}

#[test]
fn the_canonical_forms_come_with_their_rows_and_terms() {
    let f = function(r"f(A, B, C) = \sum m(3, 5, 6, 7) + d(1)", "");
    let working = Canonical::of(&f).working(&f, "f", Notation::Logic);
    let texts = |detail| lines(&working, detail).into_iter().map(|(t, _)| t).collect::<Vec<_>>();
    assert_eq!(texts(StepDetail::Brief), ["The canonical DNF, the OR of the minterms:", "The canonical KNF, the AND of the maxterms:"]);
    let standard = lines(&working, StepDetail::Standard);
    assert_eq!(standard[0], ("The don't cares (–) are left out of both forms:".to_string(), "d(1)".to_string()));
    assert_eq!(standard[1], ("The rows that are 1 give the minterms of f:".to_string(), r"f = \sum m(3, 5, 6, 7) + d(1)".to_string()));
    assert_eq!(standard[3].1, r"f = \prod M(0, 2, 4) \cdot d(1)");
    let detailed = lines(&working, StepDetail::Detailed);
    assert_eq!(detailed.len(), 7);
    assert!(detailed[2].1.contains(r"5 & 1 & 0 & 1 & m_{5} = A \land \lnot B \land C \\"), "{}", detailed[2].1);
    assert!(detailed[5].1.contains(r"4 & 1 & 0 & 0 & M_{4} = \lnot A \lor B \lor C \\"), "{}", detailed[5].1);
    // A constant says so and has no rows of the missing kind.
    let one = function(r"A \lor \lnot A", "A");
    let working = Canonical::of(&one).working(&one, "f", Notation::Logic);
    assert_eq!(lines(&working, StepDetail::Maximal).into_iter().map(|(t, l)| format!("{t} {l}")).collect::<Vec<_>>(), [
        "f is always 1. ",
        r"The rows that are 1 give the minterms of f: f = \sum m(0, 1)",
        "Each row with 1 gives a minterm: the AND of every variable, negated where the row has a 0. \\begin{array}{r|c|l}\ni & A &  \\\\ \\hline\n0 & 0 & m_{0} = \\lnot A \\\\\n1 & 1 & m_{1} = A \\\\\n\\end{array}",
        r"The canonical DNF, the OR of the minterms: f = \lnot A \lor A",
        "The canonical KNF, the AND of the maxterms: f = 1",
    ]);
}


/// The texts of the lines of `working` shown at `detail`.
fn texts_at(working: &Working, detail: StepDetail) -> Vec<String> {
    working.at(detail).map(|n| n.text.clone()).collect()
}

#[test]
fn the_minimisation_working_goes_from_the_form_to_the_grouping_tables() {
    let (m, names) = minimal("AB + AC + BC", "A B C");
    let working = m.working(&names, "f", Notation::Logic);
    assert_eq!(lines(&working, StepDetail::Brief), [("The minimal DNF:".to_string(), r"f = B \land C \lor A \land C \lor A \land B".to_string())]);
    assert_eq!(texts_at(&working, StepDetail::Standard), [
        "The prime implicants, the terms that never combined:",
        "The essential prime implicants, each the only one that covers some row:",
        "The minimal covers, 3 terms with 6 literals:",
        "The minimal DNF:",
    ]);
    let standard = lines(&working, StepDetail::Standard);
    assert!(standard[0].1.contains(r"P_{2} & \texttt{1-1} & A \land C & 5, 7 \\"), "{}", standard[0].1);
    assert_eq!(standard[1].1, r"P_{1} = B \land C,\ P_{2} = A \land C,\ P_{3} = A \land B");
    assert_eq!(standard[2].1, r"\{P_{1}, P_{2}, P_{3}\}");
    // At Detailed the grouping tables with ✓, the chart, and each essential row in place of the
    // summary.
    let detailed = lines(&working, StepDetail::Detailed);
    assert!(detailed[0].1.contains("2 & 3 & \\texttt{011} & \\checkmark \\\\\n & 5 & \\texttt{101} & \\checkmark"), "{}", detailed[0].1);
    assert!(detailed[1].0.starts_with("Round 2:") && detailed[1].1.contains(r"2 & 3, 7 & \texttt{-11} &  \\"));
    assert!(detailed[3].1.contains(r"P_{1} & \times &  &  & \times \\"), "{}", detailed[3].1);
    assert_eq!(detailed[4], ("The only prime implicant left over a column is taken:".to_string(), r"m_{3}\colon\ P_{1} = B \land C".to_string()));
    assert!(!texts_at(&working, StepDetail::Detailed).iter().any(|t| t.starts_with("The essential")));
    // Don't cares in brackets.
    let (m, names) = minimal(r"\sum m(4, 8, 10, 11, 12, 15) + d(9, 14)", "A B C D");
    let working = m.working(&names, "f", Notation::Logic);
    assert!(working.notes[0].latex.contains(r"2 & (9) & \texttt{1001}"), "{}", working.notes[0].latex);
}

#[test]
fn the_maximal_working_names_the_failed_pairs_and_multiplies_petrick_out() {
    let (m, names) = minimal(r"\sum m(0, 1, 2, 5, 6, 7)", "A B C");
    let working = m.working(&names, "f", Notation::Technical);
    let maximal = lines(&working, StepDetail::Maximal);
    let failed: Vec<&String> = maximal.iter().filter(|(t, _)| t.starts_with("These pairs")).map(|(_, l)| l).collect();
    // Round 2 holds no pair with the same dashes that fails.
    assert_eq!(failed, [r"\texttt{001} \,/\, \texttt{110},\ \texttt{010} \,/\, \texttt{101}"]);
    assert_eq!(texts_at(&working, StepDetail::Standard)[1], "No prime implicant is essential.");
    let petrick: Vec<&String> = maximal.iter().skip_while(|(t, _)| !t.starts_with("Petrick")).map(|(_, l)| l).collect();
    assert_eq!(petrick[0], r"(P_{1} + P_{2})(P_{1} + P_{3})(P_{2} + P_{4})(P_{3} + P_{5})(P_{4} + P_{6})(P_{5} + P_{6})");
    assert_eq!(petrick[1], "= P_{1} + P_{2}");
    assert_eq!(petrick.len(), 1 + 6 + 2);
    assert_eq!(petrick[6], r"= P_{1} P_{4} P_{5} + P_{2} P_{3} P_{6} + P_{1} P_{2} P_{5} P_{6} + P_{1} P_{3} P_{4} P_{6} + P_{2} P_{3} P_{4} P_{5}");
    assert_eq!(petrick[7], r"\{P_{1}, P_{4}, P_{5}\},\ \{P_{2}, P_{3}, P_{6}\}");
    assert_eq!(maximal.last().unwrap().0, "The 2 minimal DNFs:");
    assert!(maximal.last().unwrap().1.starts_with(r"\begin{gathered}f = \overline{A} \cdot \overline{B} + B \cdot \overline{C} + A \cdot C \\ f = "));
    // Petrick's sums are part of Detailed, its steps not.
    let detailed = texts_at(&working, StepDetail::Detailed);
    assert!(detailed.iter().any(|t| t.starts_with("Petrick")) && !detailed.iter().any(|t| t.starts_with("Multiplied")));
}

#[test]
fn the_chart_working_names_each_dominance() {
    let (m, names) = minimal(r"\sum m(0, 2, 3, 4, 5, 6, 7, 8, 9)", "A B C D");
    let detailed = lines(&m.working(&names, "f", Notation::Logic), StepDetail::Detailed);
    let row = detailed.iter().find(|(t, _)| t.starts_with("A prime implicant whose columns")).unwrap();
    assert_eq!(row.1, r"P_{2}\colon\ m_{0} \subseteq P_{1}\colon\ m_{0}");
    let (m, names) = minimal(r"\sum m(0, 1, 4, 5, 6, 7, 8, 9, 10, 11)", "A B C D");
    let detailed = lines(&m.working(&names, "f", Notation::Logic), StepDetail::Detailed);
    let column = detailed.iter().find(|(t, _)| t.starts_with("A column over")).unwrap();
    assert_eq!(column.1, r"m_{1}\colon\ P_{1}, P_{2} \supseteq m_{0}\colon\ P_{1}, P_{2}");
}

#[test]
fn the_knf_working_covers_the_zeros_and_constants_need_no_tables() {
    let (m, names) = (Minimisation::knf(&function("AB + AC + BC", "A B C")).unwrap(), names("A B C"));
    let working = m.working(&names, "f", Notation::Logic);
    assert!(texts_at(&working, StepDetail::Standard)[0].starts_with("The minimal KNF covers the 0s"));
    assert!(working.notes[1].latex.contains(r"\#1 & M_{i}"));
    assert_eq!(lines(&working, StepDetail::Brief), [("The minimal KNF:".to_string(), r"f = (A \lor B) \land (A \lor C) \land (B \lor C)".to_string())]);
    let zero = function("A A'", "A");
    let working = Minimisation::of(&zero).unwrap().working(zero.names(), "g", Notation::Logic);
    assert_eq!(lines(&working, StepDetail::Maximal), [("The minimal DNF:".to_string(), "g = 0".to_string())]);
}

#[test]
fn the_working_speaks_german() {
    let _german = quantus_core::logic::text::Scope::new(quantus_core::settings::Language::De);
    let (m, names) = minimal(r"\sum m(0, 1, 2, 5, 6, 7)", "A B C");
    let working = m.working(&names, "f", Notation::Logic);
    assert_eq!(texts_at(&working, StepDetail::Standard), [
        "Die Primimplikanten, die Terme, die sich nie zusammenfassen ließen:",
        "Kein Primimplikant ist wesentlich.",
        "Die minimalen Überdeckungen, 3 Terme mit 6 Literalen:",
        "Die 2 minimalen DNF:",
    ]);
    let f = function("A B", "A B");
    assert_eq!(texts_at(&Canonical::of(&f).working(&f, "f", Notation::Logic), StepDetail::Brief), [
        "Die DNF in Vollform, die ODER-Verknüpfung der Minterme:",
        "Die KNF in Vollform, die UND-Verknüpfung der Maxterme:",
    ]);
}

// KV diagrams.


#[test]
fn kv_layouts_spread_the_variables_over_maps_columns_and_rows() {
    assert_eq!([gray(0), gray(1), gray(2), gray(3)], [0, 1, 3, 2]);
    assert!((0..16).all(|k| gray_position(gray(k)) == k));
    assert_eq!(Layout::new(1), None);
    assert_eq!(Layout::new(7), None);
    let shape = |n| {
        let l = Layout::new(n).unwrap();
        (l.map_vars, l.col_vars, l.row_vars, l.maps(), l.columns(), l.rows(), l.map_grid())
    };
    assert_eq!(shape(2), (0, 1, 1, 1, 2, 2, (1, 1)));
    assert_eq!(shape(3), (0, 2, 1, 1, 4, 2, (1, 1)));
    assert_eq!(shape(4), (0, 2, 2, 1, 4, 4, (1, 1)));
    assert_eq!(shape(5), (1, 2, 2, 2, 4, 4, (2, 1)));
    assert_eq!(shape(6), (2, 2, 2, 4, 4, 4, (2, 2)));
    let six = Layout::new(6).unwrap();
    assert_eq!((six.map_variables(), six.column_variables(), six.row_variables()), (0..2, vec![3, 5], vec![2, 4]));
    let three = Layout::new(3).unwrap();
    assert_eq!((three.column_variables(), three.row_variables()), (vec![0, 2], vec![1]));
    assert_eq!((0..4).map(|m| six.map_place(m)).collect::<Vec<_>>(), [(0, 0), (0, 1), (1, 0), (1, 1)]);
}

#[test]
fn kv_cells_and_rows_correspond_both_ways() {
    let four = Layout::new(4).unwrap();
    // Variables d c b a: the columns c a and the rows d b in Gray order, as taught in German
    // schools.
    let grid = |layout: &Layout| -> Vec<Vec<usize>> {
        (0..layout.rows()).map(|row| (0..layout.columns()).map(|col| layout.row_number(Place { map: 0, row, col })).collect()).collect()
    };
    assert_eq!(grid(&four), [[0, 1, 5, 4], [2, 3, 7, 6], [10, 11, 15, 14], [8, 9, 13, 12]]);
    assert_eq!(grid(&Layout::new(3).unwrap()), [[0, 1, 5, 4], [2, 3, 7, 6]]);
    assert_eq!(grid(&Layout::new(2).unwrap()), [[0, 1], [2, 3]]);
    assert_eq!(four.place(13), Place { map: 0, row: 3, col: 2 });
    let five = Layout::new(5).unwrap();
    assert_eq!(five.place(16 + 13), Place { map: 1, row: 3, col: 2 });
    for n in 2..=6 {
        let layout = Layout::new(n).unwrap();
        for row in 0..1 << n {
            assert_eq!(layout.row_number(layout.place(row)), row);
        }
    }
}

#[test]
fn kv_neighbours_wrap_over_the_edges_and_across_maps() {
    let four = Layout::new(4).unwrap();
    // Row 8 sits in the last row: its neighbour over the edge is 0, in the first row.
    assert_eq!(four.neighbours(8), [0, 12, 10, 9]);
    assert_eq!((four.place(8).row, four.place(0).row), (3, 0));
    let six = Layout::new(6).unwrap();
    let neighbours = six.neighbours(0);
    // The same cell in the maps to the right and below, then the cells of its own map.
    assert_eq!(neighbours, [32, 16, 8, 4, 2, 1]);
    assert_eq!(six.place(32), Place { map: 2, ..six.place(0) });
    assert_eq!(six.map_place(six.place(32).map), (1, 0));
    assert_eq!(six.map_place(six.place(16).map), (0, 1));
    // In every layout, neighbours differ in one variable and sit next to each other or in the
    // same place of neighbouring maps.
    for n in 2..=6 {
        let layout = Layout::new(n).unwrap();
        for row in 0..1usize << n {
            for other in layout.neighbours(row) {
                let (a, b) = (layout.place(row), layout.place(other));
                let step = |x: usize, y: usize, len: usize| (x + 1) % len == y || (y + 1) % len == x;
                let (ma, mb) = (layout.map_place(a.map), layout.map_place(b.map));
                let near = if a.map == b.map {
                    (a.row == b.row && step(a.col, b.col, layout.columns())) || (a.col == b.col && step(a.row, b.row, layout.rows()))
                } else {
                    a.row == b.row && a.col == b.col && ma.0.abs_diff(mb.0) + ma.1.abs_diff(mb.1) == 1
                };
                assert!(near, "{n} variables: {row} and {other}");
            }
        }
    }
}

#[test]
fn kv_bars_lie_over_the_ones_of_their_variable() {
    let bar = |variable, edge, start, len, maps| Bar { variable, edge, start, len, maps };
    assert_eq!(Layout::new(2).unwrap().bars(), [bar(1, Edge::Top, 1, 1, false), bar(0, Edge::Left, 1, 1, false)]);
    // BD along the columns 00, 01, 11, 10: B over the last two, D over the middle two; AC alike
    // along the rows.
    assert_eq!(Layout::new(4).unwrap().bars(), [
        bar(1, Edge::Top, 2, 2, false),
        bar(3, Edge::Bottom, 1, 2, false),
        bar(0, Edge::Left, 2, 2, false),
        bar(2, Edge::Right, 1, 2, false),
    ]);
    let six = Layout::new(6).unwrap().bars();
    assert_eq!(six[..2], [bar(0, Edge::Top, 1, 1, true), bar(1, Edge::Left, 1, 1, true)]);
    assert_eq!(Layout::new(5).unwrap().bars()[0], bar(0, Edge::Top, 1, 1, true));
    // Every bar covers exactly the cells where its variable is 1.
    for n in 2..=6 {
        let layout = Layout::new(n).unwrap();
        let f = Function::new((0..n).map(|k| format!("x_{k}")).collect()).unwrap();
        for b in layout.bars() {
            for cell in layout.cells(&f) {
                let (x, y) = layout.map_place(cell.place.map);
                let at = match (b.maps, b.edge) {
                    (true, Edge::Top | Edge::Bottom) => x,
                    (true, _) => y,
                    (false, Edge::Top | Edge::Bottom) => cell.place.col,
                    (false, _) => cell.place.row,
                };
                let under = (b.start..b.start + b.len).contains(&at);
                assert_eq!(under, f.input(cell.index, b.variable), "{n} variables, bar of {}", b.variable);
            }
        }
    }
}

#[test]
fn kv_cells_carry_their_row_its_inputs_and_the_value() {
    let f = function(r"\sum m(3, 5, 6, 7) + d(0)", "A B C");
    let cells = Layout::new(3).unwrap().cells(&f);
    assert_eq!(cells.iter().map(|c| c.index).collect::<Vec<_>>(), [0, 1, 5, 4, 2, 3, 7, 6]);
    assert_eq!((cells[5].code.as_str(), cells[5].value, cells[5].place), ("011", Value::One, Place { map: 0, row: 1, col: 1 }));
    assert_eq!((cells[0].value, cells[1].value), (Value::DontCare, Value::Zero));
}

fn piece(map: usize, col: usize, row: usize, width: usize, height: usize, open: &str) -> Piece {
    let open = Open { left: open.contains('l'), right: open.contains('r'), top: open.contains('t'), bottom: open.contains('b') };
    Piece { map, col, row, width, height, open }
}

#[test]
fn kv_blocks_are_cell_sets_drawn_as_rectangles() {
    let four = Layout::new(4).unwrap();
    // C·D: columns 01 and 11 (D), rows 01 and 11 (C), one square in the middle.
    let cd = four.block(Pattern { value: 0b0011, mask: 0b1100 });
    assert_eq!(cd.cells, [3, 7, 11, 15]);
    assert_eq!(cd.pieces, [piece(0, 1, 1, 2, 2, "")]);
    // A whole row: Ā·C̄.
    assert_eq!(four.block(Pattern { value: 0, mask: 0b0101 }).pieces, [piece(0, 0, 0, 4, 1, "")]);
    // A single cell.
    assert_eq!(four.block(Pattern::minterm(13)).pieces, [piece(0, 2, 3, 1, 1, "")]);
}

#[test]
fn kv_blocks_wrap_over_the_edges_in_two_or_four_pieces() {
    let four = Layout::new(4).unwrap();
    // C̄·D̄ wraps left–right and top–bottom: the four corners.
    let corners = four.block(Pattern { value: 0, mask: 0b1100 });
    assert_eq!(corners.cells, [0, 4, 8, 12]);
    assert_eq!(corners.pieces, [piece(0, 0, 0, 1, 1, "lt"), piece(0, 3, 0, 1, 1, "rt"), piece(0, 0, 3, 1, 1, "lb"), piece(0, 3, 3, 1, 1, "rb")]);
    // C·D̄ wraps left–right only.
    let sides = four.block(Pattern { value: 0b0010, mask: 0b1100 });
    assert_eq!(sides.cells, [2, 6, 10, 14]);
    assert_eq!(sides.pieces, [piece(0, 0, 1, 1, 2, "l"), piece(0, 3, 1, 1, 2, "r")]);
    // Over three variables, B̄ is the top row, C̄ the outer columns.
    let three = Layout::new(3).unwrap();
    assert_eq!(three.block(Pattern { value: 0, mask: 0b101 }).pieces, [piece(0, 0, 0, 4, 1, "")]);
    assert_eq!(three.block(Pattern { value: 0, mask: 0b110 }).pieces, [piece(0, 0, 0, 1, 2, "l"), piece(0, 3, 0, 1, 2, "r")]);
}

#[test]
fn kv_blocks_go_across_maps_in_the_same_place() {
    // Over five variables, a term without A lies in both maps.
    let five = Layout::new(5).unwrap();
    let block = five.block(Pattern { value: 0b00011, mask: 0b11100 });
    assert_eq!(block.cells, [3, 7, 11, 15, 19, 23, 27, 31]);
    assert_eq!(block.pieces, [piece(0, 1, 1, 2, 2, ""), piece(1, 1, 1, 2, 2, "")]);
    // Over six, B̄·Ē·F̄ (the corners) lies in the two maps with B = 0, wrapping in each: 8 pieces.
    let six = Layout::new(6).unwrap();
    let block = six.block(Pattern { value: 0, mask: 0b101100 });
    assert_eq!(block.cells.len(), 8);
    assert_eq!(block.pieces.iter().map(|p| p.map).collect::<Vec<_>>(), [0, 0, 0, 0, 2, 2, 2, 2]);
    // Every block's pieces cover exactly its cells, for every term over 2 to 6 variables.
    for n in 2..=6usize {
        let layout = Layout::new(n).unwrap();
        for mask in 0..1u8 << n {
            for value in (0..1u8 << n).filter(|v| v & mask == 0) {
                let block = layout.block(Pattern { value, mask });
                let mut drawn: Vec<usize> = block
                    .pieces
                    .iter()
                    .flat_map(|p| (p.row..p.row + p.height).flat_map(move |row| (p.col..p.col + p.width).map(move |col| Place { map: p.map, row, col })))
                    .map(|place| layout.row_number(place))
                    .collect();
                drawn.sort();
                assert_eq!(drawn, block.cells, "{n} variables, {}", Pattern { value, mask }.text(n));
            }
        }
    }
}

#[test]
fn kv_blocks_of_the_minimal_dnf_and_knf() {
    let f = function("AB + AC + BC", "A B C");
    let three = Layout::new(3).unwrap();
    let dnf: Vec<Vec<usize>> = three.blocks(&Minimisation::of(&f).unwrap(), 0).into_iter().map(|b| b.cells).collect();
    assert_eq!(dnf, [vec![3, 7], vec![5, 7], vec![6, 7]]);
    let knf: Vec<Vec<usize>> = three.blocks(&Minimisation::knf(&f).unwrap(), 0).into_iter().map(|b| b.cells).collect();
    assert_eq!(knf, [vec![0, 1], vec![0, 2], vec![0, 4]]);
    // The cyclic chart has two covers, each with its own blocks.
    let (m, _) = minimal(r"\sum m(0, 1, 2, 5, 6, 7)", "A B C");
    assert_ne!(three.blocks(&m, 0), three.blocks(&m, 1));
}

#[test]
fn the_kv_diagram_is_written_as_arrays_with_gray_codes() {
    let f = function(r"\sum m(3, 5, 6, 7) + d(0)", "A B C");
    assert_eq!(
        Layout::new(3).unwrap().latex(&f),
        "\\begin{array}{c|cccc}\nB \\backslash AC & 00 & 01 & 11 & 10 \\\\ \\hline\n0 & \\text{–} & 0 & 1 & 0 \\\\\n1 & 0 & 1 & 1 & 1 \\\\\n\\end{array}"
    );
    let five = function(r"\sum m(31)", "A B C D E");
    let latex = Layout::new(5).unwrap().latex(&five);
    assert!(latex.starts_with(r"\begin{gathered}A = 0 \\ \begin{array}{c|cccc}"));
    assert!(latex.contains(r"\end{array}\end{gathered} \qquad \begin{gathered}A = 1 \\ "));
    let six = Layout::new(6).unwrap().latex(&function(r"\sum m(63)", "A B C D E F"));
    // The grid: A = 0, B = 0 and A = 1, B = 0 on top.
    assert!(six.starts_with(r"\begin{gathered}\begin{gathered}A = 0,\ B = 0 \\ "));
    assert_eq!(six.matches(r"\qquad").count(), 2);
    assert!(six.contains(r"\qquad \begin{gathered}A = 1,\ B = 0 \\ "));
}

#[test]
fn the_kv_working_goes_from_the_form_to_the_blocks_and_why_variables_go() {
    let f = function("AB + AC + BC", "A B C");
    let m = Minimisation::of(&f).unwrap();
    let working = kv_working(&f, &m, 0, "f", Notation::Logic);
    assert_eq!(lines(&working, StepDetail::Brief), [("The minimal DNF:".to_string(), r"f = B \land C \lor A \land C \lor A \land B".to_string())]);
    assert_eq!(texts_at(&working, StepDetail::Standard), ["The KV diagram of f:", "The blocks of 1s, each a term of the minimal DNF:", "The minimal DNF:"]);
    let standard = lines(&working, StepDetail::Standard);
    assert!(standard[1].1.contains(r"P_{1} & \texttt{-11} & B \land C & 3, 7 \\"));
    let detailed = lines(&working, StepDetail::Detailed);
    assert_eq!(detailed[2], ("Over the cells 3, 7, changing and dropped: A; unchanged: B = 1, C = 1, giving the term:".to_string(), r"P_{1} = B \land C".to_string()));
    assert_eq!(detailed.len(), 2 + 3 + 1);
    // The majority uses every prime implicant: nothing more at Maximal.
    assert_eq!(lines(&working, StepDetail::Maximal), detailed);
    // The cyclic chart leaves three prime implicants unused, per cover.
    let (m, names) = minimal(r"\sum m(0, 1, 2, 5, 6, 7)", "A B C");
    let f = function(r"\sum m(0, 1, 2, 5, 6, 7)", "A B C");
    let maximal = lines(&kv_working(&f, &m, 1, "f", Notation::Technical), StepDetail::Maximal);
    let unused = maximal.iter().find(|(t, _)| t.starts_with("The prime implicants not used")).unwrap();
    assert_eq!(unused.1, r"P_{1} = \overline{A} \cdot \overline{B},\ P_{4} = B \cdot \overline{C},\ P_{5} = A \cdot C");
    assert_eq!(names.len(), 3);
}

#[test]
fn the_kv_working_of_single_cells_the_whole_map_and_the_knf() {
    let xor = function(r"A \oplus B", "A B");
    let detailed = texts_at(&kv_working(&xor, &Minimisation::of(&xor).unwrap(), 0, "f", Notation::Logic), StepDetail::Detailed);
    assert_eq!(detailed[2], "The block of the single cell 1 keeps every variable:");
    let one = function(r"\sum m(0, 1, 2) + d(3)", "A B");
    let detailed = texts_at(&kv_working(&one, &Minimisation::of(&one).unwrap(), 0, "f", Notation::Logic), StepDetail::Detailed);
    assert_eq!(detailed[2], "The block over the whole diagram: every variable changes and drops out:");
    let f = function("AB + AC + BC", "A B C");
    let working = kv_working(&f, &Minimisation::knf(&f).unwrap(), 0, "f", Notation::Logic);
    let detailed = lines(&working, StepDetail::Detailed);
    assert_eq!(detailed[1].0, "The blocks of 0s, each a sum of the minimal KNF by De Morgan:");
    assert_eq!(detailed[2], ("Over the cells 0, 1, changing and dropped: C; unchanged: A = 0, B = 0, giving the sum, each negated:".to_string(), r"P_{1} = A \lor B".to_string()));
    assert_eq!(lines(&working, StepDetail::Brief)[0].1, r"f = (A \lor B) \land (A \lor C) \land (B \lor C)");
    // Constant 0 has no blocks.
    let zero = function("A A' B", "A B");
    assert_eq!(texts_at(&kv_working(&zero, &Minimisation::of(&zero).unwrap(), 0, "g", Notation::Logic), StepDetail::Maximal), ["The KV diagram of g:", "The minimal DNF:"]);
}

#[test]
fn seven_variables_give_the_quine_mccluskey_working_instead() {
    let f = function(r"\sum m(0, 127)", "A B C D E F G");
    let m = Minimisation::of(&f).unwrap();
    let working = kv_working(&f, &m, 0, "f", Notation::Logic);
    assert_eq!(working.notes[0].text, "With 7 variables there is no KV diagram; the Quine–McCluskey tables take its place.");
    assert_eq!(working.notes[1..], m.working(f.names(), "f", Notation::Logic).notes[..]);
}

#[test]
fn the_kv_working_speaks_german() {
    let _german = quantus_core::logic::text::Scope::new(quantus_core::settings::Language::De);
    let f = function("AB + AC + BC", "A B C");
    let detailed = texts_at(&kv_working(&f, &Minimisation::of(&f).unwrap(), 0, "f", Notation::Logic), StepDetail::Detailed);
    assert_eq!(detailed[..3], [
        "Das KV-Diagramm von f:",
        "Die Blöcke aus Einsen, jeder ein Term der minimalen DNF:",
        "Über den Feldern 3, 7 wechselnd und entfallen: A; gleichbleibend: B = 1, C = 1, daraus der Term:",
    ]);
}

/// Whether `form` agrees with `f` on every row that is not a don't care.
fn agrees(form: &GateForm, f: &Function) -> bool {
    (0..f.rows()).all(|row| f.value(row) == Value::DontCare || form.eval(row) == (f.value(row) == Value::One))
}

#[test]
fn the_nand_form_of_the_majority_is_nand_nand() {
    let f = function("AB + AC + BC", "A B C");
    let nand = GateForm::nand(&Minimisation::of(&f).unwrap(), 0, false);
    assert_eq!(nand.gate_count(), 4);
    assert_eq!(nand.expr(f.names()).latex(Notation::Logic), r"\overline{\overline{B \land C} \land \overline{A \land C} \land \overline{A \land B}}");
    assert!(agrees(&nand, &f));
}

#[test]
fn the_nand_form_shares_inverters_and_feeds_single_literals_straight_in() {
    // A ∨ ¬B·C ∨ ¬B·D: one inverter for B, A goes in as ¬A.
    let f = function(r"A + \overline{B} C + \overline{B} D", "A B C D");
    let nand = GateForm::nand(&Minimisation::of(&f).unwrap(), 0, false);
    assert_eq!(nand.expr(f.names()).latex(Notation::Technical), r"\overline{\overline{\overline{B} \cdot D} \cdot \overline{\overline{B} \cdot C} \cdot \overline{A}}");
    assert_eq!(nand.gate_count(), 5);
    assert!(agrees(&nand, &f));
    // A single literal is the variable itself, or one inverter; a single product a NAND and an inverter.
    let count = |latex: &str| GateForm::nand(&Minimisation::of(&function(latex, "A B")).unwrap(), 0, false).gate_count();
    assert_eq!((count("A"), count(r"\overline{A}"), count("AB"), count("A + B")), (0, 1, 2, 3));
    // Constants need no gate.
    for latex in ["A A'", "A + A'"] {
        let f = function(latex, "A B");
        let nand = GateForm::nand(&Minimisation::of(&f).unwrap(), 0, false);
        assert_eq!((nand.gate_count(), nand.output), (0, Signal::Const(latex.contains('+'))));
    }
}

#[test]
fn every_nand_and_nor_form_of_three_variables_equals_its_function() {
    for ones in 0..256u64 {
        let f = Function::from_bits(names("A B C"), [ones, 0, 0, 0], [0; 4]).unwrap();
        let m = Minimisation::of(&f).unwrap();
        for cover in 0..m.covers.len() {
            for two_input in [false, true] {
                assert!(agrees(&GateForm::nand(&m, cover, two_input), &f), "{ones:08b}, cover {cover}");
            }
        }
        let knf = Minimisation::knf(&f).unwrap();
        for cover in 0..knf.covers.len() {
            for two_input in [false, true] {
                assert!(agrees(&GateForm::nor(&knf, cover, two_input), &f), "NOR {ones:08b}, cover {cover}");
            }
        }
    }
    let segment_a = function(r"\sum m(0, 2, 3, 5, 6, 7, 8, 9) + d(10, 11, 12, 13, 14, 15)", "A B C D");
    assert!(agrees(&GateForm::nand(&Minimisation::of(&segment_a).unwrap(), 0, true), &segment_a));
}

#[test]
fn with_only_two_input_gates_wider_nands_become_balanced_trees() {
    let nand = |latex: &str, inputs: &str| {
        let f = function(latex, inputs);
        let form = GateForm::nand(&Minimisation::of(&f).unwrap(), 0, true);
        assert!(agrees(&form, &f), "{latex}");
        assert!(form.gates.iter().all(|g| g.inputs.len() == 2));
        form
    };
    // The majority: 3 NANDs and the output NAND of 3 as 3 gates.
    let majority = nand("AB + AC + BC", "A B C");
    assert_eq!((majority.gate_count(), majority.split.clone()), (6, vec![3]));
    assert_eq!(majority.expr(&names("A B C")).latex(Notation::Logic), r"\overline{\overline{\overline{\overline{B \land C} \land \overline{A \land C}}} \land \overline{A \land B}}");
    // A NAND of 3 inputs is 3 gates, of 4 inputs 5, of 5 inputs 7.
    assert_eq!(nand(r"\overline{A B C}", "A B C").gate_count(), 3);
    assert_eq!(nand(r"\overline{A B C D}", "A B C D").gate_count(), 5);
    assert_eq!(nand(r"\overline{A B C D E}", "A B C D E").gate_count(), 7);
    let without = GateForm::nand(&Minimisation::of(&function(r"\overline{A B C D}", "A B C D")).unwrap(), 0, false);
    assert_eq!((without.gate_count(), without.split.len()), (1, 0));
    // A sample of four variables.
    for ones in (0..65536u64).step_by(331) {
        let f = Function::from_bits(names("A B C D"), [ones, 0, 0, 0], [0; 4]).unwrap();
        assert!(agrees(&GateForm::nand(&Minimisation::of(&f).unwrap(), 0, true), &f), "{ones:016b}");
    }
}

#[test]
fn the_nor_form_is_the_dual_from_the_minimal_knf() {
    let f = function("AB + AC + BC", "A B C");
    let knf = Minimisation::knf(&f).unwrap();
    let nor = GateForm::nor(&knf, 0, false);
    assert_eq!(nor.gate_count(), 4);
    assert_eq!(nor.expr(f.names()).latex(Notation::Logic), r"\overline{\overline{A \lor B} \lor \overline{A \lor C} \lor \overline{B \lor C}}");
    assert_eq!(GateForm::nor(&knf, 0, true).gate_count(), 6);
    // (A ∨ ¬B)(C): an inverter NOR(B, B), the single literal C negated into the output NOR.
    let f = function(r"(A + \overline{B}) C", "A B C");
    let nor = GateForm::nor(&Minimisation::knf(&f).unwrap(), 0, false);
    assert_eq!(nor.expr(f.names()).latex(Notation::Technical), r"\overline{\overline{C} + \overline{A + \overline{B}}}");
    assert_eq!(nor.gate_count(), 4);
    assert!(agrees(&nor, &f));
    // Constants need no gate.
    for latex in ["A A'", "A + A'"] {
        let f = function(latex, "A B");
        let nor = GateForm::nor(&Minimisation::knf(&f).unwrap(), 0, true);
        assert_eq!((nor.gate_count(), nor.output), (0, Signal::Const(latex.contains('+'))));
    }
}

#[test]
fn the_rewrite_turns_each_gate_of_an_expression_into_nands_or_nors() {
    let abc = names("A B C");
    let rewrite = |latex: &str, kind: GateKind, two_input: bool| {
        let expr = parse_expr(latex).unwrap();
        let form = GateForm::rewrite(&expr, &abc, kind, two_input);
        assert!((0..8).all(|row| form.eval(row) == expr.eval_row(&abc, row)), "{latex} as {kind:?}");
        form
    };
    // AB ∨ C: the AND's inverter and the OR's inverter cancel.
    let form = rewrite("AB + C", GateKind::Nand, false);
    assert_eq!(form.expr(&abc).latex(Notation::Logic), r"\overline{\overline{A \land B} \land \lnot C}");
    assert_eq!((form.gate_count(), form.cancelled.clone()), (3, vec![Signal::Gate(0)]));
    // An XOR is the four-NAND circuit, against 5 gates from the minimal DNF.
    assert_eq!(rewrite(r"A \oplus B", GateKind::Nand, false).gate_count(), 4);
    let xor = function(r"A \oplus B", "A B");
    assert_eq!(GateForm::nand(&Minimisation::of(&xor).unwrap(), 0, false).gate_count(), 5);
    // For NOR, an XNOR is four gates, an XOR five.
    assert_eq!(rewrite(r"A \odot B", GateKind::Nor, false).gate_count(), 4);
    assert_eq!(rewrite(r"A \oplus B", GateKind::Nor, false).gate_count(), 5);
    // (A ∨ B) C in NOR: the OR's inverter cancels against the AND's inverted input.
    let form = rewrite("(A + B) C", GateKind::Nor, false);
    assert_eq!((form.gate_count(), form.cancelled.len()), (3, 1));
    // Every operator, both kinds, with and without the split.
    for latex in [r"\overline{A B C} + A", r"A \uparrow B", r"A \downarrow (B + C)", r"A \oplus B \oplus C", r"\overline{A \oplus B \oplus C}", r"A \odot B", r"A B C + 1", r"(A + B + C) \cdot 0 + \overline{\overline{A}}"] {
        for kind in [GateKind::Nand, GateKind::Nor] {
            for two_input in [false, true] {
                let form = rewrite(latex, kind, two_input);
                if two_input {
                    assert!(form.gates.iter().all(|g| g.inputs.len() == 2), "{latex}");
                }
            }
        }
    }
}

#[test]
fn each_form_has_its_gates_gate_inputs_and_levels() {
    let f = function("AB + AC + BC", "A B C");
    let m = Minimisation::of(&f).unwrap();
    assert_eq!(GateForm::nand(&m, 0, false).cost(), GateCost { gates: 4, inputs: 9, levels: 2 });
    let split = GateForm::nand(&m, 0, true);
    assert_eq!(split.cost(), GateCost { gates: 6, inputs: 12, levels: 4 });
    assert_eq!(split.gate_levels(), [1, 1, 1, 2, 3, 4]);
    let knf = Minimisation::knf(&f).unwrap();
    assert_eq!(GateForm::nor(&knf, 0, true).cost(), GateCost { gates: 6, inputs: 12, levels: 4 });
    // An inverter counts two gate inputs; a variable alone needs no level.
    let not_a = GateForm::nand(&Minimisation::of(&function(r"\overline{A}", "A B")).unwrap(), 0, false);
    assert_eq!(not_a.cost(), GateCost { gates: 1, inputs: 2, levels: 1 });
    let a = GateForm::nand(&Minimisation::of(&function("A", "A B")).unwrap(), 0, false);
    assert_eq!(a.cost(), GateCost { gates: 0, inputs: 0, levels: 0 });
}

#[test]
fn the_nand_working_goes_from_de_morgan_to_the_gates() {
    let f = function("AB + AC + BC", "A B C");
    let m = Minimisation::of(&f).unwrap();
    let from = m.expr(0, f.names());
    let working = GateForm::nand(&m, 0, true).working(&from, f.names(), "f", Notation::Technical);
    assert_eq!(lines(&working, StepDetail::Brief), [(
        "The NAND form (gates: 6, gate inputs: 12, levels: 4):".to_string(),
        r"f = \overline{\overline{\overline{\overline{B \cdot C} \cdot \overline{A \cdot C}}} \cdot \overline{A \cdot B}}".to_string()
    )]);
    let standard = lines(&working, StepDetail::Standard);
    assert_eq!(standard[0], (
        "Double negation, then De Morgan: the OR of the products becomes a NAND of the products' NANDs:".to_string(),
        r"f = \overline{\overline{B \cdot C + A \cdot C + A \cdot B}} = \overline{\overline{B \cdot C} \cdot \overline{A \cdot C} \cdot \overline{A \cdot B}}".to_string()
    ));
    assert_eq!(texts_at(&working, StepDetail::Detailed)[1..3], [
        "With only 2-input gates, a NAND of 3 inputs becomes a balanced tree of 3 gates:",
        "The gates, each over the inputs and the earlier gates, with its level:",
    ]);
    let detailed = lines(&working, StepDetail::Detailed);
    assert_eq!(detailed[1].1, r"\overline{x_{1} \cdot x_{2} \cdot x_{3}} = \overline{\overline{\overline{x_{1} \cdot x_{2}}} \cdot x_{3}}");
    assert!(detailed[2].1.starts_with(r"\begin{aligned}G_{1} &= \overline{B \cdot C} &&\text{level 1} \\ "));
    assert!(detailed[2].1.ends_with(r"G_{5} &= \overline{G_{4} \cdot G_{4}} &&\text{level 3} \\ G_{6} &= \overline{G_{5} \cdot G_{3}} &&\text{level 4} \\ f &= G_{6}\end{aligned}"));
    // Inverters and single literals: A ∨ ¬B·C ∨ ¬B·D.
    let f = function(r"A + \overline{B} C + \overline{B} D", "A B C D");
    let m = Minimisation::of(&f).unwrap();
    let working = GateForm::nand(&m, 0, false).working(&m.expr(0, f.names()), f.names(), "f", Notation::Logic);
    let detailed = lines(&working, StepDetail::Detailed);
    assert_eq!(detailed[1], ("A term of one literal needs no NAND of its own; it goes negated straight into the output NAND:".to_string(), "A".to_string()));
    assert_eq!(detailed[2], ("Each negated variable from a NAND with both inputs tied, one per variable:".to_string(), r"\lnot B = \overline{B \land B},\ \lnot A = \overline{A \land A}".to_string()));
}

#[test]
fn the_rewrite_working_names_its_rules_and_the_cancelled_negations() {
    let abc = names("A B C");
    let expr = parse_expr("AB + C").unwrap();
    let working = GateForm::rewrite(&expr, &abc, GateKind::Nand, false).working(&expr, &abc, "f", Notation::Logic);
    assert_eq!(lines(&working, StepDetail::Brief)[0].0, "The NAND form gate by gate (gates: 3, gate inputs: 6, levels: 2):");
    assert_eq!(texts_at(&working, StepDetail::Standard)[0], "Gate by gate: each NOT an inverter, each AND a NAND and an inverter, each OR a NAND of the inverted inputs, each XOR four NANDs:");
    let maximal = lines(&working, StepDetail::Maximal);
    assert_eq!(maximal[maximal.len() - 2], ("Double negations cancelled:".to_string(), r"\overline{\overline{\overline{A \land B}}} = \overline{A \land B}".to_string()));
    assert_eq!(lines(&working, StepDetail::Detailed).len(), maximal.len() - 1);
    // The NOR form from the minimal KNF, and a constant.
    let f = function("AB + AC + BC", "A B C");
    let knf = Minimisation::knf(&f).unwrap();
    let working = GateForm::nor(&knf, 0, false).working(&knf.expr(0, f.names()), f.names(), "f", Notation::Logic);
    assert_eq!(lines(&working, StepDetail::Standard)[0].1, r"f = \overline{\overline{(A \lor B) \land (A \lor C) \land (B \lor C)}} = \overline{\overline{A \lor B} \lor \overline{A \lor C} \lor \overline{B \lor C}}");
    let one = function("A + A'", "A B");
    let m = Minimisation::of(&one).unwrap();
    let working = GateForm::nand(&m, 0, true).working(&m.expr(0, one.names()), one.names(), "g", Notation::Logic);
    assert_eq!(lines(&working, StepDetail::Maximal), [("The NAND form (gates: 0, gate inputs: 0, levels: 0):".to_string(), "g = 1".to_string())]);
}

#[test]
fn the_nand_working_speaks_german() {
    let _german = quantus_core::logic::text::Scope::new(quantus_core::settings::Language::De);
    let f = function("AB + AC + BC", "A B C");
    let m = Minimisation::of(&f).unwrap();
    let working = GateForm::nand(&m, 0, true).working(&m.expr(0, f.names()), f.names(), "f", Notation::Logic);
    assert_eq!(texts_at(&working, StepDetail::Detailed), [
        "Doppelte Negation, dann De Morgan: aus dem ODER der Produkte wird ein NAND der NANDs der Produkte:",
        "Nur mit Gattern aus 2 Eingängen wird ein NAND mit 3 Eingängen zu einem ausgeglichenen Baum aus 3 Gattern:",
        "Die Gatter, jedes über den Eingängen und den früheren Gattern, mit seiner Stufe:",
        "Die NAND-Form (Gatter: 6, Gattereingänge: 12, Stufen: 4):",
    ]);
    assert!(lines(&working, StepDetail::Detailed)[2].1.contains(r"&&\text{Stufe 1}"));
}

/// The majority of three from NANDs, as drawn: nets 1–3 the inputs, 4–6 the first NANDs, 7 the
/// output.
fn majority_netlist() -> Netlist {
    Netlist {
        elements: vec![
            Element::input("A", "A", 1),
            Element::input("B", "B", 2),
            Element::input("C", "C", 3),
            Element::gate("G1", GateType::Nand, &[1, 2], 4),
            Element::gate("G2", GateType::Nand, &[1, 3], 5),
            Element::gate("G3", GateType::Nand, &[2, 3], 6),
            Element::gate("G4", GateType::Nand, &[4, 5, 6], 7),
            Element::output("f", "f", 7),
        ],
    }
}

fn errors(netlist: &Netlist) -> Vec<Issue> {
    netlist.check().unwrap_err()
}

#[test]
fn a_netlist_without_faults_becomes_a_circuit_with_its_gates_in_order() {
    // The output gate first in the netlist: the order puts it after its inputs.
    let mut netlist = majority_netlist();
    netlist.elements.rotate_right(2);
    let circuit = netlist.check().unwrap();
    assert_eq!(circuit.inputs.iter().map(|(_, name)| name.as_str()).collect::<Vec<_>>(), ["A", "B", "C"]);
    let ids: Vec<&str> = circuit.gates.iter().map(|g| g.id.as_str()).collect();
    assert_eq!(ids.last(), Some(&"G4"));
    assert_eq!(circuit.gates[3].inputs.len(), 3);
    assert_eq!(circuit.outputs[0].name, "f");
    assert_eq!(circuit.outputs[0].driver, Signal::Gate(3));
    assert_eq!(circuit.nets[&1], Signal::Input(0));
    assert_eq!(circuit.drivers[&7], "G4");
    assert!(circuit.warnings.is_empty());
}

#[test]
fn an_unconnected_pin_names_the_gate_and_the_pin() {
    let mut netlist = majority_netlist();
    netlist.elements[6].inputs[1] = None;
    netlist.elements[3].inputs[0] = Some(99);
    let found = errors(&netlist);
    assert_eq!(found.len(), 2);
    assert_eq!((found[0].message.as_str(), found[0].elements.as_slice()), ("G1, input 1 is not connected.", &["G1".to_string()][..]));
    assert_eq!(found[1].message, "G4, input 2 is not connected.");
}

#[test]
fn a_net_with_two_drivers_names_both() {
    let mut netlist = majority_netlist();
    netlist.elements[4].output = Some(4);
    let found = errors(&netlist);
    assert_eq!(found[0].message, "G1 and G2 drive the same net.");
    assert_eq!(found[0].elements, ["G1", "G2"]);
}

#[test]
fn a_feedback_loop_is_an_error_along_the_signal() {
    let mut netlist = majority_netlist();
    // G1 reads G4's output: G1 → G4 → G1.
    netlist.elements[3].inputs[1] = Some(7);
    let found = errors(&netlist);
    assert_eq!(found.len(), 1);
    assert_eq!(found[0].message, "Feedback loop over G1 → G4 → G1: sequential circuits are not supported yet.");
    assert_eq!(found[0].elements, ["G1", "G4"]);
}

#[test]
fn names_ids_and_numbers_of_inputs_are_checked() {
    let mut netlist = majority_netlist();
    netlist.elements[1] = Element::input("B", "A", 2);
    netlist.elements.push(Element::output("g", "C", 4));
    netlist.elements.push(Element::gate("G1", GateType::Not, &[1, 2], 8));
    netlist.elements.push(Element::output("h", " ", 8));
    let messages: Vec<String> = errors(&netlist).into_iter().map(|e| e.message).collect();
    assert_eq!(messages, [
        "The element id G1 appears twice.",
        "NOT has 1 inputs, not 2.",
        "h has no name.",
        "The variable A appears twice.",
        "C is the output, so it cannot be an input too.",
    ]);
    let mut wide = Netlist::default();
    for k in 0..9 {
        wide.elements.push(Element::input(&format!("I{k}"), &format!("x_{k}"), k));
    }
    wide.elements.push(Element::gate("G", GateType::And, &(0..9).collect::<Vec<_>>(), 20));
    let messages: Vec<String> = errors(&wide).into_iter().map(|e| e.message).collect();
    assert_eq!(messages, ["AND has 2 to 8 inputs, not 9.", "A function has at most 8 variables, not 9."]);
}

#[test]
fn a_gate_that_drives_nothing_is_a_warning() {
    let mut netlist = majority_netlist();
    netlist.elements.push(Element::gate("G7", GateType::Not, &[1], 30));
    netlist.elements.push(Element { output: None, ..Element::gate("G8", GateType::Not, &[2], 0) });
    let circuit = netlist.check().unwrap();
    let warnings: Vec<(&str, &[String])> = circuit.warnings.iter().map(|w| (w.message.as_str(), w.elements.as_slice())).collect();
    assert_eq!(warnings, [("G7 drives nothing.", &["G7".to_string()][..]), ("G8 drives nothing.", &["G8".to_string()][..])]);
}

#[test]
fn an_output_traces_to_an_expression_with_the_circuits_structure() {
    let circuit = majority_netlist().check().unwrap();
    let traced = circuit.expr(0);
    assert_eq!(traced.latex(Notation::Technical), r"\overline{\overline{A \cdot B} \cdot \overline{A \cdot C} \cdot \overline{B \cdot C}}");
    assert_eq!(traced.latex(Notation::Logic), r"\overline{(A \uparrow B) \land (A \uparrow C) \land (B \uparrow C)}");
    // Every gate type, a buffer without an operator, a shared gate written at each use.
    let netlist = Netlist {
        elements: vec![
            Element::input("A", "A", 1),
            Element::input("B", "B", 2),
            Element::constant("K", true, 3),
            Element::gate("G1", GateType::Xor, &[1, 2, 3], 4),
            Element::gate("G2", GateType::Buffer, &[4], 5),
            Element::gate("G3", GateType::Nor, &[5, 1], 6),
            Element::gate("G4", GateType::Xnor, &[6, 4], 7),
            Element::gate("G5", GateType::Not, &[7], 8),
            Element::output("f", "f", 8),
            Element::output("g", "g", 2),
        ],
    };
    let circuit = netlist.check().unwrap();
    assert_eq!(circuit.expr(0).latex(Notation::Logic), r"\overline{(A \oplus B \oplus 1 \downarrow A) \leftrightarrow (A \oplus B \oplus 1)}");
    assert_eq!(circuit.expr(1), Expr::var("B"));
}

#[test]
fn the_circuit_evaluates_each_net_and_gives_the_function_of_each_output() {
    let circuit = majority_netlist().check().unwrap();
    // Row 5: A = 1, B = 0, C = 1; only the NAND of A and C is 0.
    let values = circuit.net_values(5);
    assert_eq!(values.iter().map(|(net, v)| (*net, *v)).collect::<Vec<_>>(), [(1, true), (2, false), (3, true), (4, true), (5, false), (6, true), (7, true)]);
    assert_eq!(circuit.output_values(5), [true]);
    let f = circuit.function(0, &names("A B C")).unwrap();
    assert_eq!(rows_of(f.ones()).collect::<Vec<_>>(), [3, 5, 6, 7]);
    // Over the scene's inputs in another order, with one more.
    let f = circuit.function(0, &names("D C B A")).unwrap();
    assert_eq!(f, function("AB + AC + BC", "D C B A"));
    let traced = circuit.expr(0);
    for row in 0..8 {
        assert_eq!(traced.eval_row(&names("A B C"), row), circuit.output_values(row)[0]);
    }
    assert_eq!(circuit.function(0, &names("A B")).unwrap_err().to_string(), "C is not among the inputs of f.");
}

fn time(value: i64, unit: &str) -> quantus_core::PhysicalQuantity {
    quantus_core::PhysicalQuantity::new(quantus_core::num::Value::int(value), quantus_core::units::find(unit).unwrap())
}

/// f = ¬A ∧ (B ⊕ C) and g = ¬A.
fn mixed_netlist() -> Netlist {
    Netlist {
        elements: vec![
            Element::input("A", "A", 1),
            Element::input("B", "B", 2),
            Element::input("C", "C", 3),
            Element::gate("G1", GateType::Not, &[1], 4),
            Element::gate("G2", GateType::Xor, &[2, 3], 5),
            Element::gate("G3", GateType::And, &[4, 5], 6),
            Element::output("g", "g", 4),
            Element::output("f", "f", 6),
        ],
    }
}

#[test]
fn the_levels_give_the_delay_and_the_critical_path() {
    let circuit = majority_netlist().check().unwrap();
    let delay = Delay::of(&circuit, &GateTimes::default()).unwrap();
    assert_eq!(delay.gate_levels, [1, 1, 1, 2]);
    assert_eq!((delay.levels(), delay.critical, delay.gates, delay.gate_inputs), (2, Some(0), 4, 9));
    assert_eq!(delay.counts, [(GateType::Nand, 4)]);
    assert_eq!(delay.outputs[0].path, ["A", "G1", "G4", "f"]);
    assert_eq!(delay.outputs[0].time, None);
    // Levels × t_pd.
    let delay = Delay::of(&circuit, &GateTimes { common: Some(time(10, "ns")), per_type: vec![] }).unwrap();
    assert_eq!(delay.outputs[0].time, Some(time(20, "ns")));

    let circuit = mixed_netlist().check().unwrap();
    let delay = Delay::of(&circuit, &GateTimes::default()).unwrap();
    assert_eq!(delay.counts, [(GateType::And, 1), (GateType::Not, 1), (GateType::Xor, 1)]);
    assert_eq!((delay.outputs[0].levels, delay.outputs[1].levels, delay.critical), (1, 2, Some(1)));
    assert_eq!(delay.outputs[0].path, ["A", "G1", "g"]);
    // On a tie of levels the first input.
    assert_eq!(delay.outputs[1].path, ["A", "G1", "G3", "f"]);
}

#[test]
fn with_a_time_per_gate_type_the_delay_is_the_longest_path_in_time() {
    let circuit = mixed_netlist().check().unwrap();
    // XOR 18 ns, NOT 0.006 µs, the AND the common 10 ns: through the XOR 28 ns, through the NOT 16.
    let times = GateTimes { common: Some(time(10, "ns")), per_type: vec![(GateType::Xor, time(18, "ns")), (GateType::Not, time(6, "ns").to(&quantus_core::units::find("µs").unwrap()).unwrap())] };
    let delay = Delay::of(&circuit, &times).unwrap();
    assert_eq!(delay.outputs[1].time, Some(time(28, "ns")));
    assert_eq!(delay.outputs[1].path, ["B", "G2", "G3", "f"]);
    assert_eq!(delay.outputs[0].time, Some(time(6, "ns")));
    assert_eq!(delay.critical, Some(1));
    let missing = GateTimes { common: None, per_type: vec![(GateType::Xor, time(18, "ns"))] };
    assert_eq!(Delay::of(&circuit, &missing).unwrap_err().to_string(), "No time is set for the NOT gates.");
    assert!(Delay::of(&circuit, &GateTimes { common: Some(time(10, "m")), per_type: vec![] }).is_err());
}

#[test]
fn a_path_starts_at_an_input_rather_than_a_constant_and_an_output_may_have_no_gates() {
    let netlist = Netlist {
        elements: vec![
            Element::constant("K", true, 1),
            Element::input("A", "A", 2),
            Element::gate("G1", GateType::And, &[1, 2], 3),
            Element::output("f", "f", 3),
            Element::output("g", "g", 2),
            Element::output("h", "h", 1),
        ],
    };
    let delay = Delay::of(&netlist.check().unwrap(), &GateTimes::default()).unwrap();
    let paths: Vec<&[String]> = delay.outputs.iter().map(|o| o.path.as_slice()).collect();
    assert_eq!(paths, [&["A", "G1", "f"][..], &["A", "g"][..], &["h"][..]]);
    assert_eq!((delay.outputs[1].levels, delay.outputs[2].levels), (0, 0));
}

#[test]
fn a_circuit_is_out_of_date_where_its_table_differs_from_the_source() {
    let circuit = majority_netlist().check().unwrap();
    // The source now says A ∨ B, 1 in rows 2 and 4 where the majority is 0.
    let source = function("A + B", "A B C");
    assert_eq!(circuit.out_of_date("f", &source).unwrap(), Some(vec![2, 4]));
    assert_eq!(circuit.out_of_date("f", &function("BC + AC + AB", "A B C")).unwrap(), Some(vec![]));
    // A don't care matches either value.
    let mut relaxed = source.clone();
    relaxed.set(2, Value::DontCare);
    assert_eq!(circuit.out_of_date("f", &relaxed).unwrap(), Some(vec![4]));
    // Over more inputs: the circuit does not read D.
    assert_eq!(circuit.out_of_date("f", &function("AB + AC + BC + D", "A B C D")).unwrap(), Some(vec![1, 3, 5, 9]));
    assert_eq!(circuit.out_of_date("g", &source).unwrap(), None);
}

#[test]
fn the_circuit_working_goes_from_the_traced_expression_gate_by_gate() {
    let circuit = majority_netlist().check().unwrap();
    let working = circuit.working(0, Notation::Technical);
    assert_eq!(lines(&working, StepDetail::Brief), [(
        "The expression of the circuit, traced from the output back to the inputs:".to_string(),
        r"f = \overline{\overline{A \cdot B} \cdot \overline{A \cdot C} \cdot \overline{B \cdot C}}".to_string(),
    )]);
    assert_eq!(lines(&working, StepDetail::Standard), [(
        "Gate by gate, from the output back to the inputs:".to_string(),
        r"f = \overline{G_{1} \cdot G_{2} \cdot G_{3}} = \overline{\overline{A \cdot B} \cdot \overline{A \cdot C} \cdot \overline{B \cdot C}}".to_string(),
    )]);
    let detailed = lines(&working, StepDetail::Detailed);
    assert_eq!(detailed[0].0, "Each gate's output, over the inputs and the earlier gates:");
    assert_eq!(detailed[0].1, r"\begin{aligned}G_{1} &= \overline{A \cdot B} \\ G_{2} &= \overline{A \cdot C} \\ G_{3} &= \overline{B \cdot C} \\ G_{4} &= \overline{G_{1} \cdot G_{2} \cdot G_{3}}\end{aligned}");
    // An output on an input: the expression alone.
    let netlist = Netlist { elements: vec![Element::input("A", "A", 1), Element::output("f", "f", 1)] };
    let working = netlist.check().unwrap().working(0, Notation::Logic);
    assert_eq!(lines(&working, StepDetail::Maximal), [("The expression of the circuit, traced from the output back to the inputs:".to_string(), "f = A".to_string())]);
}

#[test]
fn the_steps_expand_one_gate_level_at_a_time_and_name_only_the_gates_used() {
    let circuit = mixed_netlist().check().unwrap();
    let working = circuit.working(1, Notation::Logic);
    assert_eq!(lines(&working, StepDetail::Standard)[0].1, r"f = G_{1} \land G_{2} = \lnot A \land (B \oplus C)");
    let g = circuit.working(0, Notation::Logic);
    assert_eq!(lines(&g, StepDetail::Detailed)[0].1, r"\begin{aligned}G_{1} &= \lnot A\end{aligned}");
}

#[test]
fn the_delay_working_gives_the_levels_the_path_and_each_gate() {
    let circuit = majority_netlist().check().unwrap();
    let delay = Delay::of(&circuit, &GateTimes::default()).unwrap();
    let working = delay.working(&circuit, 0, 6).unwrap();
    assert_eq!(lines(&working, StepDetail::Brief), [
        ("The circuit has 4 gates with 9 gate inputs:".to_string(), r"4 \times \text{NAND}".to_string()),
        ("The longest path to f goes through 2 gates; the delay:".to_string(), r"t_{f} = 2\,t_{pd}".to_string()),
    ]);
    assert_eq!(lines(&working, StepDetail::Standard)[2], ("The critical path, the one with the most delay:".to_string(), r"A \to G_{1} \to G_{4} \to f".to_string()));
    let each = &lines(&working, StepDetail::Detailed)[3].1;
    assert!(each.starts_with(r"\begin{aligned}G_{1} &\quad \text{NAND, level 1}"), "{each}");

    let circuit = mixed_netlist().check().unwrap();
    let times = GateTimes { common: Some(time(10, "ns")), per_type: vec![(GateType::Xor, time(18, "ns"))] };
    let delay = Delay::of(&circuit, &times).unwrap();
    let working = delay.working(&circuit, 1, 6).unwrap();
    let detailed = lines(&working, StepDetail::Detailed);
    assert_eq!(detailed[0].1, r"1 \times \text{AND},\ 1 \times \text{NOT},\ 1 \times \text{XOR}");
    assert_eq!(detailed[1].1, r"t_{f} = 28\,\mathrm{ns}");
    assert_eq!(detailed[2].1, r"B \to G_{2} \to G_{3} \to f");
    assert_eq!(detailed[3].1, r"\begin{aligned}G_{1} &\quad \text{NOT, level 1} &\quad 10\,\mathrm{ns} \\ G_{2} &\quad \text{XOR, level 1} &\quad 18\,\mathrm{ns} \\ G_{3} &\quad \text{AND, level 2} &\quad 28\,\mathrm{ns}\end{aligned}");
}

#[test]
fn the_circuit_and_delay_workings_speak_german() {
    let _german = quantus_core::logic::text::Scope::new(quantus_core::settings::Language::De);
    let circuit = majority_netlist().check().unwrap();
    assert_eq!(texts_at(&circuit.working(0, Notation::Logic), StepDetail::Detailed), [
        "Der Ausgang jedes Gatters, über den Eingängen und den früheren Gattern:",
        "Gatter für Gatter, vom Ausgang zurück zu den Eingängen:",
    ]);
    let delay = Delay::of(&circuit, &GateTimes::default()).unwrap();
    assert_eq!(texts_at(&delay.working(&circuit, 0, 6).unwrap(), StepDetail::Detailed), [
        "Die Schaltung hat 4 Gatter mit 9 Gattereingängen:",
        "Der längste Weg zu f führt durch 2 Gatter; die Laufzeit:",
        "Der kritische Pfad, der mit der größten Laufzeit:",
        "Die Stufe jedes Gatters auf dem Weg, die Zahl der Gatter bis einschließlich ihm:",
    ]);
    let mut netlist = majority_netlist();
    netlist.elements[6].inputs[1] = None;
    assert_eq!(errors(&netlist)[0].message, "G4, Eingang 2 ist nicht verbunden.");
}

// Generated circuits (§6.6).

/// The gate types of a netlist's gates, in order.
fn gate_types(netlist: &Netlist) -> Vec<GateType> {
    netlist
        .elements
        .iter()
        .filter_map(|e| match e.kind {
            quantus_core::logic::circuit::ElementKind::Gate { gate } => Some(gate),
            _ => None,
        })
        .collect()
}

#[test]
fn the_minimal_dnf_becomes_inverters_ands_and_an_or() {
    let f = function(r"A \overline{C} + B", "A B C");
    let mut circuit = Generated::new(names("A B C")).unwrap();
    circuit.add("f", &f, DrawForm::Dnf, 0).unwrap();
    let netlist = circuit.netlist();
    // B goes straight into the OR; ¬C from a NOT.
    assert_eq!(gate_types(&netlist), [GateType::Not, GateType::And, GateType::Or]);
    let checked = netlist.check().unwrap();
    assert_eq!(checked.expr(0).latex(Notation::Logic), r"B \lor A \land \lnot C");
    // The KNF: (A ∨ B)(B ∨ ¬C).
    let mut circuit = Generated::new(names("A B C")).unwrap();
    circuit.add("f", &f, DrawForm::Knf, 0).unwrap();
    assert_eq!(circuit.netlist().check().unwrap().expr(0).latex(Notation::Logic), r"(A \lor B) \land (B \lor \lnot C)");
}

#[test]
fn an_implication_is_read_as_not_a_or_b_and_binds_loosest() {
    let read = |latex: &str| parse_expr(latex).unwrap().latex(Notation::Logic);
    assert_eq!(read(r"a \rightarrow b"), r"\lnot a \lor b");
    assert_eq!(read("a → b ∨ c"), r"\lnot a \lor b \lor c");
    // From the right: a → (b → c).
    assert_eq!(read(r"a \to b \to c"), r"\lnot a \lor \lnot b \lor c");
}

#[test]
fn an_expression_is_drawn_gate_by_gate_as_written() {
    // (A ∧ B) ∨ ¬(A ∨ C), not simplified: AND, OR, NOT, OR.
    let expr = parse_expr(r"(A \land B) \lor \lnot (A \lor C)").unwrap();
    let mut circuit = Generated::new(names("A B C")).unwrap();
    circuit.add_expr("f", &names("A B C"), &expr).unwrap();
    let netlist = circuit.netlist();
    assert_eq!(gate_types(&netlist), [GateType::And, GateType::Or, GateType::Not, GateType::Or]);
    assert_eq!(netlist.check().unwrap().expr(0).latex(Notation::Logic), r"A \land B \lor \overline{A \lor C}");
}

#[test]
fn identical_gates_of_several_outputs_are_built_once() {
    let inputs = names("A B C");
    let mut circuit = Generated::new(inputs.clone()).unwrap();
    circuit.add("f", &function("AB + C", "A B C"), DrawForm::Dnf, 0).unwrap();
    circuit.add("g", &function("AB + C'", "A B C"), DrawForm::Dnf, 0).unwrap();
    // AB once; f's OR, g's NOT and OR.
    assert_eq!(gate_types(&circuit.netlist()), [GateType::And, GateType::Or, GateType::Not, GateType::Or]);
    // An output of a function over fewer inputs, by name; one not among them is an error.
    circuit.add("h", &function("B", "B"), DrawForm::Nand2, 0).unwrap();
    assert_eq!(circuit.outputs[2].1, Signal::Input(1));
    let err = circuit.add("k", &function("D", "D"), DrawForm::Dnf, 0).unwrap_err();
    assert!(err.to_string().contains("D is not among the inputs of k"));
}

#[test]
fn constants_and_wide_gates_in_a_generated_circuit() {
    let mut circuit = Generated::new(names("A B")).unwrap();
    circuit.add("one", &function("A + A'", "A B"), DrawForm::Nand2, 0).unwrap();
    circuit.add("zero", &function("A A'", "A B"), DrawForm::Dnf, 0).unwrap();
    let netlist = circuit.netlist();
    let checked = netlist.check().unwrap();
    assert_eq!((checked.output_values(0), checked.gates.len()), (vec![true, false], 0));
    // A parity of 4 has 8 products: one OR of 8; with 5 variables 16, two ORs of 8 and one of 2.
    let parity = |n: usize| {
        let inputs: Vec<String> = ["A", "B", "C", "D", "E"][..n].iter().map(|s| s.to_string()).collect();
        let mut f = Function::new(inputs.clone()).unwrap();
        for row in (0..1 << n).filter(|r: &usize| r.count_ones() % 2 == 1) {
            f.set(row, Value::One);
        }
        let mut circuit = Generated::new(inputs).unwrap();
        circuit.add("p", &f, DrawForm::Dnf, 0).unwrap();
        circuit.gates.iter().filter(|g| g.gate == GateType::Or).map(|g| g.inputs.len()).collect::<Vec<_>>()
    };
    assert_eq!((parity(4), parity(5)), (vec![8], vec![8, 8, 2]));
}

/// The nets the editor sees in `layout`: pins on the same point, or a pin or a wire's end on
/// the middle of a wire, are connected. Each pin of `netlist` (inputs, then output, per
/// element) with the number of its connected part.
fn drawn_nets(netlist: &Netlist, layout: &CircuitLayout) -> Vec<(Net, usize)> {
    let mut points: Vec<Point> = layout.wires.iter().flat_map(|w| [w.from, w.to]).collect();
    let mut element_pins: Vec<(Net, Point)> = Vec::new();
    for (element, placed) in netlist.elements.iter().zip(&layout.elements) {
        assert_eq!(element.id, placed.id);
        let (inputs, output) = pins(element, placed.at);
        assert_eq!(inputs.len(), element.inputs.len());
        element_pins.extend(element.inputs.iter().zip(inputs).map(|(net, p)| (net.unwrap(), p)));
        element_pins.extend(element.output.zip(output));
    }
    points.extend(element_pins.iter().map(|(_, p)| *p));
    points.sort();
    points.dedup();
    let mut parent: Vec<usize> = (0..points.len()).collect();
    fn find(parent: &mut [usize], i: usize) -> usize {
        if parent[i] != i {
            parent[i] = find(parent, parent[i]);
        }
        parent[i]
    }
    let index = |p: Point| points.binary_search(&p).unwrap();
    for wire in &layout.wires {
        assert!(wire.from.x == wire.to.x || wire.from.y == wire.to.y, "a wire across or down: {wire:?}");
        assert_ne!(wire.from, wire.to, "a wire of no length");
        let (lo, hi) = (wire.from.min(wire.to), wire.from.max(wire.to));
        let a = index(wire.from);
        for (i, p) in points.iter().enumerate() {
            let on = if lo.x == hi.x { p.x == lo.x && (lo.y..=hi.y).contains(&p.y) } else { p.y == lo.y && (lo.x..=hi.x).contains(&p.x) };
            if on {
                let (ra, rb) = (find(&mut parent, a), find(&mut parent, i));
                parent[ra] = rb;
            }
        }
    }
    element_pins.iter().map(|(net, p)| (*net, find(&mut parent, index(*p)))).collect()
}

/// The drawn connectivity of a generated circuit is its netlist's, and its elements don't overlap.
fn assert_drawn_as_netlist(circuit: &Generated) {
    assert_drawn(&circuit.netlist(), &circuit.layout());
}

/// The drawn connectivity of `layout` is that of `netlist`, and its elements don't overlap.
fn assert_drawn(netlist: &Netlist, layout: &CircuitLayout) {
    let nets = drawn_nets(netlist, layout);
    for (a, b) in nets.iter().flat_map(|a| nets.iter().map(move |b| (a, b))) {
        assert_eq!(a.0 == b.0, a.1 == b.1, "nets {} and {} drawn {}", a.0, b.0, if a.1 == b.1 { "joined" } else { "apart" });
    }
    // No two elements on the same place, no gate's rows over another's in its column.
    let mut places: Vec<Point> = layout.elements.iter().map(|p| p.at).collect();
    places.sort();
    places.dedup();
    assert_eq!(places.len(), layout.elements.len());
}

#[test]
fn a_generated_circuit_is_laid_out_from_the_inputs_on_the_left_to_the_outputs_on_the_right() {
    let mut circuit = Generated::new(names("A B C")).unwrap();
    circuit.add("f", &function(r"A \overline{C} + B", "A B C"), DrawForm::Dnf, 0).unwrap();
    let layout = circuit.layout();
    let at = |id: &str| layout.elements.iter().find(|p| p.id == id).unwrap().at;
    // The inputs one under the other on the left, the NOT of C by C's bus, under the inputs.
    assert_eq!((at("I1"), at("I2"), at("I3")), (Point::new(-1, 0), Point::new(-1, 2), Point::new(-1, 4)));
    let not = at("G1");
    assert!(not.y > 4 && not.x < at("G2").x);
    // The AND in column 1, the OR in column 2, the output right of it.
    assert!(at("G2").x < at("G3").x && at("G3").x < at("O1").x);
    assert_drawn_as_netlist(&circuit);
}

#[test]
fn a_pin_lies_in_the_row_of_the_gate_that_drives_it_where_it_can() {
    // The majority as NAND–NAND without the 2-input split: G4 over three NANDs in a column.
    let mut circuit = Generated::new(names("A B C")).unwrap();
    circuit.add("f", &function("AB + AC + BC", "A B C"), DrawForm::Nand, 0).unwrap();
    let layout = circuit.layout();
    let row = |id: &str| layout.elements.iter().find(|p| p.id == id).unwrap().at.y;
    let out = circuit.gates.len();
    // The output in the row of the last gate; its middle input in the row of the middle NAND.
    assert_eq!(row("O1"), row(&format!("G{out}")));
    let firsts: Vec<i32> = (1..out).map(|g| row(&format!("G{g}"))).collect();
    assert!(firsts.contains(&row(&format!("G{out}"))));
    assert_drawn_as_netlist(&circuit);
}

#[test]
fn nets_that_skip_a_column_run_under_the_circuit() {
    // A + ¬B·C·D with 2-input NANDs: A goes into the last NAND, several columns on.
    let mut circuit = Generated::new(names("A B C D")).unwrap();
    circuit.add("f", &function(r"A + \overline{B} C D", "A B C D"), DrawForm::Nand2, 0).unwrap();
    circuit.add("g", &function("A", "A B C D"), DrawForm::Dnf, 0).unwrap();
    circuit.add("h", &function("A + A'", "A B C D"), DrawForm::Dnf, 0).unwrap();
    let layout = circuit.layout();
    let lowest = layout.elements.iter().map(|p| p.at.y).max().unwrap();
    assert!(layout.wires.iter().any(|w| w.from.y == w.to.y && w.from.y > lowest + 1));
    assert_drawn_as_netlist(&circuit);
}

/// A drawn circuit: two NOTs of A, both used, an AND, an OR, a lamp, a constant that drives
/// nothing; the editor's own ids.
fn hand_drawn() -> Netlist {
    Netlist {
        elements: vec![
            Element::input("sw-a", "A", 1),
            Element::input("sw-b", "B", 2),
            Element::constant("one", true, 9),
            Element::gate("n1", GateType::Not, &[1], 3),
            Element::gate("n2", GateType::Not, &[1], 4),
            Element::gate("x", GateType::And, &[3, 2], 5),
            Element::gate("y", GateType::Or, &[4, 5], 6),
            Element::output("lamp", "f", 6),
        ],
    }
}

#[test]
fn arranging_a_drawn_circuit_keeps_its_gates_and_ids() {
    let circuit = hand_drawn().check().unwrap();
    let (netlist, layout) = arrange(&circuit);
    let ids: Vec<&str> = netlist.elements.iter().map(|e| e.id.as_str()).collect();
    // Both NOTs stay, though identical; the constant that drives nothing goes.
    assert_eq!(ids, ["sw-a", "sw-b", "n1", "n2", "x", "y", "lamp"]);
    assert_eq!(layout.elements.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(), ids);
    let again = netlist.check().unwrap();
    assert!(again.warnings.is_empty(), "{:?}", again.warnings);
    assert_eq!(again.function(0, &names("A B")).unwrap().differing_rows(&circuit.function(0, &names("A B")).unwrap()), Vec::<usize>::new());
    assert_drawn(&netlist, &layout);
    // The inputs on the left, the lamp on the right.
    let at = |id: &str| layout.elements.iter().find(|p| p.id == id).unwrap().at;
    assert!(at("sw-a").x < at("x").x && at("x").x < at("y").x && at("y").x < at("lamp").x);
}

#[test]
fn the_api_arranges_the_drawn_circuit() {
    let scene = serde_json::json!({ "outputs": [], "circuit": serde_json::to_value(hand_drawn()).unwrap() });
    let response = logic_api(scene, Some(serde_json::json!({ "kind": "arrange" })));
    let circuit = &response["task"]["circuit"];
    assert_eq!(circuit["netlist"]["elements"].as_array().unwrap().len(), 7);
    assert_eq!(circuit["layout"]["elements"][0]["id"], "sw-a");
    assert!(!circuit["layout"]["wires"].as_array().unwrap().is_empty());
    let none = logic_api(serde_json::json!({ "outputs": [{ "source": { "kind": "expression", "latex": "A" } }] }), Some(serde_json::json!({ "kind": "arrange" })));
    assert!(none["task"]["error"].is_string());
}

const ALL_FORMS: [DrawForm; 6] = [DrawForm::Dnf, DrawForm::Knf, DrawForm::Nand, DrawForm::Nand2, DrawForm::Nor, DrawForm::Nor2];

/// The generated circuit of each of `outputs` drawn from `form`: it passes the checks without
/// warnings, each output equals its function wherever that is not –, and the drawing connects
/// what the netlist does.
fn assert_generated(outputs: &[(&str, &Function)], form: DrawForm) -> Generated {
    let inputs = outputs[0].1.names().to_vec();
    let mut circuit = Generated::new(inputs.clone()).unwrap();
    for (name, f) in outputs {
        circuit.add(name, f, form, 0).unwrap();
    }
    let checked = circuit.netlist().check().unwrap();
    assert!(checked.warnings.is_empty(), "{:?}", checked.warnings);
    for (o, (name, f)) in outputs.iter().enumerate() {
        assert_eq!(checked.function(o, &inputs).unwrap().differing_rows(f), Vec::<usize>::new(), "{name} drawn from {form:?}");
    }
    assert_drawn_as_netlist(&circuit);
    circuit
}

#[test]
fn the_full_adder_shares_its_common_gates() {
    let (sum, carry) = (function(r"A \oplus B \oplus C", "A B C"), function("AB + AC + BC", "A B C"));
    for form in ALL_FORMS {
        let alone = |f: &Function| assert_generated(&[("f", f)], form).gates.len();
        let both = assert_generated(&[("s", &sum), ("c", &carry)], form);
        let checked = both.netlist().check().unwrap();
        let (s, c): (BTreeSet<usize>, BTreeSet<usize>) = (checked.gates_of(0).into_iter().collect(), checked.gates_of(1).into_iter().collect());
        // Every gate once: the two outputs' gates less the ones they share.
        assert_eq!(both.gates.len(), alone(&sum) + alone(&carry) - s.intersection(&c).count(), "{form:?}");
        assert_eq!(s.union(&c).count(), both.gates.len());
    }
    // From 2-input NANDs, the sum's A·B·C and the carry's A·B both start with NAND(A, B).
    let nand = assert_generated(&[("s", &sum), ("c", &carry)], DrawForm::Nand2).netlist().check().unwrap();
    let shared: Vec<usize> = nand.gates_of(0).into_iter().filter(|g| nand.gates_of(1).contains(g)).collect();
    assert!(shared.iter().any(|g| nand.gates[*g].inputs == [Signal::Input(0), Signal::Input(1)]));
}

#[test]
fn every_generated_circuit_of_three_variables_passes_the_checks_and_equals_its_function() {
    for bits in 0..256u64 {
        let f = Function::from_bits(names("A B C"), [bits, 0, 0, 0], [0; 4]).unwrap();
        for form in ALL_FORMS {
            assert_generated(&[("f", &f)], form);
        }
    }
}

#[test]
fn generated_circuits_of_several_outputs_with_dont_cares_pass_the_checks() {
    // Segment a of a BCD 7-segment decoder, with 10–15 don't care, beside segments b and g.
    let segment = |ones: &[usize]| {
        let mut f = Function::new(names("A B C D")).unwrap();
        for row in 0..16 {
            f.set(row, if row >= 10 { Value::DontCare } else if ones.contains(&row) { Value::One } else { Value::Zero });
        }
        f
    };
    let (a, b, g) = (segment(&[0, 2, 3, 5, 6, 7, 8, 9]), segment(&[0, 1, 2, 3, 4, 7, 8, 9]), segment(&[2, 3, 4, 5, 6, 8, 9]));
    for form in ALL_FORMS {
        assert_generated(&[("a", &a), ("b", &b), ("g", &g)], form);
    }
    // A sample of 4-variable functions in pairs, every form.
    let mut state = 0x9e37_79b9_u64;
    for _ in 0..40 {
        let mut next = || {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            state & 0xffff
        };
        let (f, h) = (Function::from_bits(names("A B C D"), [next(), 0, 0, 0], [next() & next(), 0, 0, 0]).unwrap(), Function::from_bits(names("A B C D"), [next(), 0, 0, 0], [0; 4]).unwrap());
        for form in [DrawForm::Dnf, DrawForm::Knf, DrawForm::Nand2, DrawForm::Nor2] {
            assert_generated(&[("f", &f), ("h", &h)], form);
        }
    }
}

// Joint minimisation (§6.4.1).

fn joint(form: Form, functions: &[&Function]) -> JointMinimisation {
    JointMinimisation::of(form, functions).unwrap()
}

/// Every joint cover: each output's terms are implicants of it (over its 1s and –) and cover its
/// 1s (0s for the KNF), and the cover's terms are the outputs' terms.
fn assert_joint_valid(j: &JointMinimisation, functions: &[&Function]) {
    let n = j.arity;
    for cover in &j.covers {
        for (i, f) in functions.iter().enumerate() {
            let (ones, others) = match j.form {
                Form::Dnf => (*f.ones(), f.zeros()),
                Form::Knf => (f.zeros(), *f.ones()),
            };
            let terms = &cover.outputs[i];
            for t in terms {
                assert!(cover.terms.contains(t));
                assert!(t.rows(n).all(|r| !contains(&others, r)), "{} is no implicant of output {i}", t.text(n));
            }
            assert!(rows_of(&ones).all(|r| terms.iter().any(|t| t.covers(r))), "output {i} not covered");
        }
        let used: BTreeSet<Pattern> = cover.outputs.iter().flatten().copied().collect();
        assert_eq!(used, cover.terms.iter().copied().collect::<BTreeSet<_>>(), "every term used");
    }
}

#[test]
fn joint_minimisation_shares_a_product_where_each_output_alone_would_not() {
    // f = Σm(1, 3, 7) and g = Σm(2, 6, 7): alone ¬A C ∨ B C and B ¬C ∨ A B, four products;
    // together A B C serves both, three products.
    let (f, g) = (function(r"\sum m(1, 3, 7)", "A B C"), function(r"\sum m(2, 6, 7)", "A B C"));
    let j = joint(Form::Dnf, &[&f, &g]);
    assert_joint_valid(&j, &[&f, &g]);
    assert_eq!(j.cost(), JointCost { terms: 3, literals: 7, joins: 4 });
    assert_eq!(j.separate, Some(JointCost { terms: 4, literals: 8, joins: 4 }));
    assert_eq!(j.covers.len(), 1);
    let abc = names("A B C");
    let forms: Vec<String> = (0..2).map(|o| j.expr(0, o, &abc).latex(Notation::Technical)).collect();
    assert_eq!(forms, [r"\overline{A} \cdot C + A \cdot B \cdot C", r"B \cdot \overline{C} + A \cdot B \cdot C"]);
    // A B C (111) is a prime of f and g together, tagged with both.
    assert!(j.primes.contains(&(Pattern::minterm(7), 0b11)));
}

#[test]
fn joint_minimisation_of_one_output_is_its_own_minimisation() {
    for bits in (0..256u64).step_by(7) {
        let f = Function::from_bits(names("A B C"), [bits, 0, 0, 0], [bits.rotate_left(3) & 0x55, 0, 0, 0]).unwrap();
        for form in [Form::Dnf, Form::Knf] {
            let alone = if form == Form::Dnf { Minimisation::of(&f) } else { Minimisation::knf(&f) }.unwrap();
            let j = joint(form, &[&f]);
            let covers: Vec<Vec<Pattern>> = j.covers.iter().map(|c| c.outputs[0].clone()).collect();
            assert_eq!(covers, alone.covers, "{bits:#x} {form:?}");
            assert_eq!(j.primes.iter().map(|(p, _)| *p).collect::<Vec<_>>(), alone.qm.primes);
        }
    }
}

/// The cheapest joint cost by brute force: subsets of the implicants of some output, by
/// size, then literals, then the fewest of the subset's terms each output needs.
fn brute_joint_cost(form: Form, functions: &[&Function]) -> JointCost {
    let n = functions[0].arity();
    let rows = 1usize << n;
    let sets = |f: &Function| match form {
        Form::Dnf => (*f.ones(), f.zeros()),
        Form::Knf => (f.zeros(), *f.ones()),
    };
    let all: Vec<Pattern> = (0..1u8 << n).flat_map(|mask| (0..1u8 << n).filter(move |v| v & mask == 0).map(move |value| Pattern { value, mask })).collect();
    let implies = |p: &Pattern, i: usize| p.rows(n).all(|r| !contains(&sets(functions[i]).1, r));
    let useful: Vec<Pattern> = all.into_iter().filter(|p| (0..functions.len()).any(|i| implies(p, i) && p.rows(n).any(|r| contains(&sets(functions[i]).0, r)))).collect();
    let covered = |terms: &[Pattern], i: usize| (0..rows).filter(|r| contains(&sets(functions[i]).0, *r)).all(|r| terms.iter().any(|t| implies(t, i) && t.covers(r)));
    // The fewest of `terms` that give output i.
    let fewest = |terms: &[Pattern], i: usize| {
        let own: Vec<Pattern> = terms.iter().copied().filter(|t| implies(t, i)).collect();
        (0..1usize << own.len()).filter(|s| covered(&own.iter().enumerate().filter(|(k, _)| s >> k & 1 == 1).map(|(_, t)| *t).collect::<Vec<_>>(), i)).map(|s: usize| s.count_ones() as usize).min().unwrap()
    };
    let mut best: Option<JointCost> = None;
    let mut stack: Vec<(usize, Vec<Pattern>)> = vec![(0, Vec::new())];
    while let Some((start, chosen)) = stack.pop() {
        if (0..functions.len()).all(|i| covered(&chosen, i)) {
            let cost = JointCost { terms: chosen.len(), literals: chosen.iter().map(|t| t.literals(n)).sum(), joins: (0..functions.len()).map(|i| fewest(&chosen, i)).sum() };
            best = Some(best.map_or(cost, |b| b.min(cost)));
            continue;
        }
        if best.is_some_and(|b| chosen.len() >= b.terms) {
            continue;
        }
        for (k, term) in useful.iter().enumerate().skip(start) {
            let mut more = chosen.clone();
            more.push(*term);
            stack.push((k + 1, more));
        }
    }
    best.unwrap()
}

#[test]
fn joint_minimisation_finds_the_cheapest_cover_of_random_outputs() {
    let mut state = 0x2545_f491_u64;
    let mut next = || {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        state
    };
    for case in 0..16 {
        let count = 2 + case % 2;
        let functions: Vec<Function> = (0..count)
            .map(|_| {
                let (ones, dc) = (next() & 0xff, next() & next() & next() & 0xff);
                Function::from_bits(names("A B C"), [ones, 0, 0, 0], [dc, 0, 0, 0]).unwrap()
            })
            .collect();
        let refs: Vec<&Function> = functions.iter().collect();
        for form in [Form::Dnf, Form::Knf] {
            let j = joint(form, &refs);
            assert_joint_valid(&j, &refs);
            assert_eq!(j.cost(), brute_joint_cost(form, &refs), "case {case} {form:?}");
            assert!(j.covers.iter().all(|c| c.cost(3) == j.cost()));
            let separate = j.separate.unwrap();
            assert!((j.cost().terms, j.cost().literals) <= (separate.terms, separate.literals), "case {case}");
        }
    }
}

#[test]
fn joint_minimisation_covers_the_zeros_for_the_knf_and_uses_dont_cares() {
    // The dual of the first example: f over its 0s Σm(1, 3, 7) is f = Π M(1, 3, 7).
    let (f, g) = (function(r"\prod M(1, 3, 7)", "A B C"), function(r"\prod M(2, 6, 7)", "A B C"));
    let j = joint(Form::Knf, &[&f, &g]);
    assert_joint_valid(&j, &[&f, &g]);
    assert_eq!(j.cost(), JointCost { terms: 3, literals: 7, joins: 4 });
    let abc = names("A B C");
    assert_eq!(j.expr(0, 0, &abc).latex(Notation::Technical), r"(A + \overline{C}) \cdot (\overline{A} + \overline{B} + \overline{C})");
    // With f(7) = – f is ¬A C alone, its – left out, and g keeps B ¬C ∨ A B.
    let mut relaxed = function(r"\sum m(1, 3, 7)", "A B C");
    relaxed.set(7, Value::DontCare);
    let g = function(r"\sum m(2, 6, 7)", "A B C");
    let j = joint(Form::Dnf, &[&relaxed, &g]);
    assert_joint_valid(&j, &[&relaxed, &g]);
    assert_eq!(j.cost(), JointCost { terms: 3, literals: 6, joins: 3 });
    assert_eq!(j.expr(0, 0, &abc).latex(Notation::Technical), r"\overline{A} \cdot C");
}

#[test]
fn the_joint_working_names_the_shared_primes_and_the_saving() {
    let (f, g) = (function(r"\sum m(1, 3, 7)", "A B C"), function(r"\sum m(2, 6, 7)", "A B C"));
    let j = joint(Form::Dnf, &[&f, &g]);
    let working = j.working(&names("A B C"), &names("f g"), 0, Notation::Technical);
    let at = |detail: StepDetail| working.at(detail).map(|n| format!("{} {}", n.text, n.latex)).collect::<Vec<_>>().join("\n");
    let brief = at(StepDetail::Brief);
    assert!(brief.contains(r"f = \overline{A} \cdot C + A \cdot B \cdot C \\ g = B \cdot \overline{C} + A \cdot B \cdot C"), "{brief}");
    let standard = at(StepDetail::Standard);
    assert!(standard.contains("Together: 3 products with 7 literals and 4 inputs to the ORs. Each output alone, identical products built once: 4 products with 8 literals."), "{standard}");
    assert!(standard.contains("f, g"), "the shared prime's outputs: {standard}");
    let detailed = at(StepDetail::Detailed);
    assert!(detailed.contains(r"m_{7}^{(f)}") || detailed.contains(r"7^{(f)}"), "{detailed}");
}

// Checks (§6.8).

#[test]
fn two_functions_are_equal_when_they_agree_wherever_neither_is_a_dont_care() {
    let majority = function("AB + AC + BC", "A B C");
    let same = Equivalence::of(&majority, &function(r"\sum m(3, 5, 6, 7)", "A B C")).unwrap();
    assert!(same.equal());
    assert_eq!(same.counterexample, None);
    // A ∨ B is 1 in rows 2 and 4 where the majority is 0.
    let other = Equivalence::of(&majority, &function("A + B", "A B C")).unwrap();
    assert!(!other.equal());
    assert_eq!(other.rows, [2, 4]);
    assert_eq!(other.counterexample, Some(Counterexample { row: 2, first: Value::Zero, second: Value::One }));
    // A don't care matches either value.
    let mut relaxed = function("A + B", "A B C");
    relaxed.set(2, Value::DontCare);
    relaxed.set(4, Value::DontCare);
    assert!(Equivalence::of(&majority, &relaxed).unwrap().equal());
}

#[test]
fn functions_of_different_variables_are_compared_over_all_of_them() {
    // A ∨ B over A, B against A ∨ B over C, B, A: equal, C ignored.
    let a = function("A + B", "A B");
    let check = Equivalence::of(&a, &function("A + B", "C B A")).unwrap();
    assert_eq!(check.names, names("A B C"));
    assert!(check.equal());
    // A ∨ B against A ∨ C: they differ where B ≠ C and A = 0, rows 01x of A B C.
    let check = Equivalence::of(&a, &function("A + C", "A C")).unwrap();
    assert_eq!(check.names, names("A B C"));
    assert_eq!(check.rows, [1, 2]);
    assert_eq!(check.counterexample, Some(Counterexample { row: 1, first: Value::Zero, second: Value::One }));
    assert!(Equivalence::of(&function("A", "A B C D E"), &function("F + G + H + I", "F G H I")).unwrap_err().to_string().contains("at most 8"));
}

#[test]
fn a_function_over_more_variables_keeps_its_values() {
    let f = function(r"\sum m(1, 2) + d(3)", "A B");
    let g = f.over(&names("B C A")).unwrap();
    // Row of B C A: f's row is A B.
    for row in 0..8 {
        let (b, a) = (row >> 2 & 1, row & 1);
        assert_eq!(g.value(row), f.value(a << 1 | b), "row {row}");
    }
    assert!(f.over(&names("A C")).unwrap_err().to_string().contains("B is not among"));
}

fn faults(check: &BlocksCheck) -> Vec<Vec<BlockFault>> {
    check.blocks.iter().map(|b| b.faults.clone()).collect()
}

#[test]
fn a_set_of_rows_is_a_term_when_it_is_a_block_in_the_gray_code_sense() {
    assert_eq!(term_of_rows(&[3, 7], 3), Some(Pattern { value: 0b011, mask: 0b100 }));
    assert_eq!(term_of_rows(&[0, 2, 8, 10], 4).map(|p| p.text(4)), Some("-0-0".to_string()));
    assert_eq!(term_of_rows(&[3, 6], 3), None);
    assert_eq!(term_of_rows(&[0, 1, 2], 3), None);
    assert_eq!(term_of_rows(&[0, 3, 5, 6], 3), None);
    assert_eq!(term_of_rows(&[], 3), None);
    // A rectangle over the right edge: columns BD = 10 and 00, row AC = 00.
    let layout = Layout::new(4).unwrap();
    assert_eq!(layout.rectangle(&[0], 3, 0, 2, 1), [0, 4]);
    // The four corners.
    assert_eq!(layout.rectangle(&[0], 3, 3, 2, 2), [0, 4, 8, 12]);
    // The same cells of both maps of five variables.
    assert_eq!(Layout::new(5).unwrap().rectangle(&[0, 1], 1, 1, 1, 1), [3, 19]);
}

#[test]
fn the_blocks_of_a_minimal_form_pass() {
    let majority = function("AB + AC + BC", "A B C");
    let check = BlocksCheck::of(&majority, Form::Dnf, &[vec![3, 7], vec![5, 7], vec![6, 7]]).unwrap();
    assert!(check.correct() && check.minimal());
    assert_eq!((check.cost, check.minimum), ((3, 6), (3, 6)));
    assert_eq!(check.expr(&names("A B C")).latex(Notation::Technical), r"B \cdot C + A \cdot C + A \cdot B");
    // The 0s of the KNF.
    let check = BlocksCheck::of(&majority, Form::Knf, &[vec![0, 1], vec![0, 2], vec![0, 4]]).unwrap();
    assert!(check.minimal());
    assert_eq!(check.expr(&names("A B C")).latex(Notation::Technical), r"(A + B) \cdot (A + C) \cdot (B + C)");
}

#[test]
fn each_block_is_checked_for_its_size_its_shape_and_its_values() {
    let majority = function("AB + AC + BC", "A B C");
    let check = BlocksCheck::of(&majority, Form::Dnf, &[vec![3, 5, 6], vec![3, 6], vec![2, 3], vec![], vec![6, 7]]).unwrap();
    assert_eq!(faults(&check), [
        vec![BlockFault::Size { cells: 3 }],
        vec![BlockFault::Shape],
        vec![BlockFault::WrongValue { rows: vec![2] }],
        vec![BlockFault::Empty],
        vec![],
    ]);
    assert!(!check.correct());
    // Only AB counts: 3 and 5 are not covered.
    assert_eq!((check.uncovered.clone(), check.terms.len()), (vec![3, 5], 1));
    // In the KNF a 1 is the wrong value.
    let check = BlocksCheck::of(&majority, Form::Knf, &[vec![1, 3]]).unwrap();
    assert_eq!(faults(&check), [vec![BlockFault::WrongValue { rows: vec![3] }]]);
    assert_eq!(check.uncovered, [0, 1, 2, 4]);
}

#[test]
fn blocks_that_could_grow_or_are_not_needed_are_named() {
    let majority = function("AB + AC + BC", "A B C");
    let check = BlocksCheck::of(&majority, Form::Dnf, &[vec![3, 7], vec![5, 7], vec![6, 7], vec![7]]).unwrap();
    let bc = Pattern { value: 0b011, mask: 0b100 };
    assert_eq!(faults(&check)[3], [BlockFault::Grow { to: bc }, BlockFault::Redundant]);
    assert!(check.correct() && !check.minimal());
    assert_eq!(check.cost, (4, 9));
    // With don't cares: Σm(1, 3) + d(5, 7) is C; A'C could grow, AC holds only don't cares.
    let f = function(r"\sum m(1, 3) + d(5, 7)", "A B C");
    let c = Pattern { value: 0b001, mask: 0b110 };
    let check = BlocksCheck::of(&f, Form::Dnf, &[vec![1, 3], vec![5, 7], vec![1, 3, 5, 7]]).unwrap();
    assert_eq!(faults(&check), [
        vec![BlockFault::Grow { to: c }, BlockFault::Redundant],
        vec![BlockFault::Grow { to: c }, BlockFault::Redundant],
        vec![],
    ]);
}

#[test]
fn an_irredundant_cover_of_prime_implicants_may_still_cost_more_than_the_minimum() {
    // The cyclic chart: A'B' A'C' AC AB covers every 1, each block needed, but three suffice.
    let f = function(r"\sum m(0, 1, 2, 5, 6, 7)", "A B C");
    let check = BlocksCheck::of(&f, Form::Dnf, &[vec![0, 1], vec![0, 2], vec![5, 7], vec![6, 7]]).unwrap();
    assert!(faults(&check).iter().all(|f| f.is_empty()));
    assert!(check.correct() && !check.minimal());
    assert_eq!((check.cost, check.minimum), ((4, 8), (3, 6)));
}

#[test]
fn of_two_blocks_covering_each_other_only_one_is_redundant() {
    let majority = function("AB + AC + BC", "A B C");
    let check = BlocksCheck::of(&majority, Form::Dnf, &[vec![3, 7], vec![5, 7], vec![6, 7], vec![3, 7]]).unwrap();
    assert_eq!(faults(&check), [vec![], vec![], vec![], vec![BlockFault::Redundant]]);
    // The whole C column of Σm(1, 3, 5, 7) drawn as the block and as two halves: the halves go.
    let c = function("C", "A B C");
    let check = BlocksCheck::of(&c, Form::Dnf, &[vec![1, 3], vec![1, 3, 5, 7], vec![5, 7]]).unwrap();
    let grow = BlockFault::Grow { to: Pattern { value: 0b001, mask: 0b110 } };
    assert_eq!(faults(&check), [vec![grow.clone(), BlockFault::Redundant], vec![], vec![grow, BlockFault::Redundant]]);
}

fn form_check(written: &str, f: &str, inputs: &str) -> FormCheck {
    FormCheck::of(&parse_expr(written).unwrap(), &function(f, inputs)).unwrap()
}

#[test]
fn a_minimal_form_is_equal_normal_and_as_cheap_as_the_minimum() {
    let check = form_check("AB + AC + BC", "AB + AC + BC", "A B C");
    assert!(check.minimal());
    assert_eq!((check.form, check.cost, check.minimum, check.hint), (Some(Form::Dnf), (3, 6), (3, 6), None));
    let check = form_check("(A + B)(A + C)(B + C)", "AB + AC + BC", "A B C");
    assert!(check.minimal());
    assert_eq!(check.form, Some(Form::Knf));
    // Only minimal as a KNF: (A ∨ B)(C ∨ D) has 4 terms as a DNF.
    let check = form_check("(A + B)(C + D)", "(A + B)(C + D)", "A B C D");
    assert_eq!((check.form, check.cost, check.minimum, check.minimal()), (Some(Form::Knf), (2, 4), (2, 4), true));
    // A product reads as both; AB is minimal as a DNF.
    let check = form_check("AB", "AB", "A B");
    assert_eq!((check.form, check.minimal()), (Some(Form::Dnf), true));
    // Constants.
    assert!(form_check("1", r"A + \bar{A}", "A").minimal());
    assert!(form_check("0", r"A \bar{A}", "A").minimal());
}

#[test]
fn a_form_that_differs_gives_the_counterexample() {
    let check = form_check("A + B", "AB + AC + BC", "A B C");
    assert!(!check.minimal());
    assert_eq!(check.equivalence.counterexample, Some(Counterexample { row: 2, first: Value::One, second: Value::Zero }));
    assert_eq!(check.hint, None);
}

#[test]
fn a_form_that_is_not_minimal_names_the_first_improvement() {
    let majority = "AB + AC + BC";
    let check = form_check("AB + AC + BC + ABC", majority, "A B C");
    assert_eq!((check.cost, check.hint), ((4, 9), Some(Hint::DropTerm { term: 3 })));
    // AB\bar C covers only row 6, which no other term does, but it can lose \bar C.
    let check = form_check(r"AB\bar{C} + AC + BC", majority, "A B C");
    assert_eq!(check.hint, Some(Hint::DropLiteral { term: 0, literal: 2 }));
    assert_eq!(check.terms[0][2], Expr::negation(v("C")));
    // A literal twice.
    assert_eq!(form_check("AAB", "AB", "A B").hint, Some(Hint::DropLiteral { term: 0, literal: 0 }));
    // The KNF: a sum the others cover.
    let check = form_check("(A + B)(A + C)(B + C)(A + B + C)", majority, "A B C");
    assert_eq!((check.form, check.hint), (Some(Form::Knf), Some(Hint::DropTerm { term: 3 })));
    // The cyclic chart: every term needed and prime, but three suffice.
    let check = form_check(r"\bar{A}\bar{B} + \bar{A}\bar{C} + AC + AB", r"\sum m(0, 1, 2, 5, 6, 7)", "A B C");
    assert_eq!((check.cost, check.minimum, check.hint), ((4, 8), (3, 6), Some(Hint::Cheaper)));
    // A variable the function does not have.
    let check = form_check("AB + AC + BC + ABD", majority, "A B C");
    assert_eq!((check.equivalence.names.clone(), check.hint), (names("A B C D"), Some(Hint::DropTerm { term: 3 })));
}

#[test]
fn a_form_that_is_neither_a_dnf_nor_a_knf_is_not_minimal() {
    let check = form_check(r"A \oplus B", r"A \oplus B", "A B");
    assert!(check.equivalence.equal());
    assert_eq!((check.form, check.minimal(), check.minimum), (None, false, (2, 4)));
    assert_eq!(form_check(r"\overline{AB}", r"\bar{A} + \bar{B}", "A B").form, None);
}

#[test]
fn the_equivalence_working_gives_the_counterexample_and_the_rows_that_differ() {
    let majority = function("AB + AC + BC", "A B C");
    let check = Equivalence::of(&majority, &function("A + B", "A B C")).unwrap();
    let working = check.working("f", "g");
    assert_eq!(lines(&working, StepDetail::Brief), [("f and g are not equal.".to_string(), String::new())]);
    assert_eq!(texts_at(&working, StepDetail::Standard)[1], "For A = 0, B = 1, C = 0 (row 2), f gives 0, g 1.");
    let detailed = lines(&working, StepDetail::Detailed);
    assert_eq!(detailed[2].0, "They differ in 2 rows:");
    assert_eq!(detailed[2].1, "\\begin{array}{c|ccc|cc}\ni & A & B & C & \\text{f} & \\text{g} \\\\ \\hline\n2 & 0 & 1 & 0 & 0 & 1 \\\\\n4 & 1 & 0 & 0 & 0 & 1 \\\\\n\\end{array}");
    let same = Equivalence::of(&majority, &majority).unwrap().working("the circuit", "f");
    assert_eq!(texts_at(&same, StepDetail::Maximal), ["the circuit and f are equal: they agree in every row where neither is a don't care."]);
}

#[test]
fn the_blocks_working_names_the_faults_of_each_block() {
    let abc = names("A B C");
    let majority = function("AB + AC + BC", "A B C");
    let check = BlocksCheck::of(&majority, Form::Dnf, &[vec![3, 7], vec![5, 7], vec![6, 7]]).unwrap();
    let working = check.working(&abc, "f", Notation::Technical);
    assert_eq!(lines(&working, StepDetail::Standard), [("The blocks drawn give a minimal form of f:".to_string(), r"f = B \cdot C + A \cdot C + A \cdot B".to_string())]);
    assert_eq!(lines(&working, StepDetail::Detailed)[1], ("Block 1 is right, a prime implicant that is needed:".to_string(), r"\{3, 7\} \colon\ B \cdot C".to_string()));

    let check = BlocksCheck::of(&majority, Form::Dnf, &[vec![3, 7], vec![5, 7], vec![6, 7], vec![7]]).unwrap();
    let working = check.working(&abc, "f", Notation::Technical);
    assert_eq!(lines(&working, StepDetail::Standard), [
        ("The blocks drawn give f, but not a minimal form (4 terms with 9 literals; the minimum is 3 with 6):".to_string(), r"f = B \cdot C + A \cdot C + A \cdot B + A \cdot B \cdot C".to_string()),
        ("Block 4 could grow, with fewer literals:".to_string(), r"A \cdot B \cdot C \to B \cdot C".to_string()),
        ("Block 4 is not needed: each of its 1s is in another block.".to_string(), r"A \cdot B \cdot C".to_string()),
    ]);

    let check = BlocksCheck::of(&majority, Form::Dnf, &[vec![3, 5, 6], vec![2, 3], vec![6, 7]]).unwrap();
    assert_eq!(lines(&check.working(&abc, "f", Notation::Logic), StepDetail::Standard), [
        ("The blocks drawn do not give f.".to_string(), String::new()),
        ("Block 1 has 3 cells, not a power of two:".to_string(), r"\{3, 5, 6\}".to_string()),
        ("Block 2 covers 0s, in the rows:".to_string(), r"\{2\}".to_string()),
        ("These 1s are in no block:".to_string(), r"\{3, 5\}".to_string()),
    ]);
}

#[test]
fn the_form_working_gives_the_first_improvement_and_the_cost() {
    let majority = "AB + AC + BC";
    let working = form_check(r"AB\bar{C} + AC + BC", majority, "A B C").working("f", Notation::Technical);
    assert_eq!(lines(&working, StepDetail::Detailed), [
        ("The form given is a DNF of f, but not a minimal one.".to_string(), String::new()),
        ("This term can lose a literal and still cover no 0:".to_string(), r"A \cdot B \cdot \overline{C} \to A \cdot B".to_string()),
        ("The form has 3 terms with 7 literals; the minimum is 3 with 6.".to_string(), String::new()),
    ]);
    let working = form_check("(A + B)(A + C)(B + C)(A + B + C)", majority, "A B C").working("f", Notation::Technical);
    assert_eq!(lines(&working, StepDetail::Standard)[1], ("This sum can go: the other sums cover its 0s.".to_string(), "A + B + C".to_string()));
    let working = form_check("AB + AC + BC", majority, "A B C").working("f", Notation::Logic);
    assert_eq!(texts_at(&working, StepDetail::Standard), ["The form given is a minimal DNF of f."]);
    let working = form_check("A + B", majority, "A B C").working("f", Notation::Logic);
    assert_eq!(texts_at(&working, StepDetail::Detailed), ["The form given is not equal to f.", "For A = 0, B = 1, C = 0 (row 2), the form gives 1, f 0."]);
    let working = form_check(r"A \oplus B", r"A \oplus B", "A B").working("f", Notation::Logic);
    assert_eq!(texts_at(&working, StepDetail::Detailed), ["The form given equals f, but it is neither a DNF nor a KNF."]);
}

#[test]
fn the_check_workings_speak_german() {
    let _german = quantus_core::logic::text::Scope::new(quantus_core::settings::Language::De);
    let majority = function("AB + AC + BC", "A B C");
    let check = Equivalence::of(&majority, &function("A + B", "A B C")).unwrap();
    assert_eq!(texts_at(&check.working("f", "g"), StepDetail::Detailed), [
        "f und g sind nicht gleich.",
        "Für A = 0, B = 1, C = 0 (Zeile 2) ergibt f 0, g 1.",
        "Sie unterscheiden sich in 2 Zeilen:",
    ]);
    let check = BlocksCheck::of(&majority, Form::Dnf, &[vec![3, 7], vec![5, 7], vec![6, 7], vec![7]]).unwrap();
    assert_eq!(texts_at(&check.working(&names("A B C"), "f", Notation::Logic), StepDetail::Standard)[1], "Block 4 könnte größer sein, mit weniger Literalen:");
    let working = form_check(r"\bar{A}\bar{B} + \bar{A}\bar{C} + AC + AB", r"\sum m(0, 1, 2, 5, 6, 7)", "A B C").working("f", Notation::Logic);
    assert_eq!(texts_at(&working, StepDetail::Standard), [
        "Die eingegebene Form ist eine DNF von f, aber keine minimale.",
        "Kein Term und kein Literal kann allein wegfallen, aber es gibt eine Form mit weniger Termen oder Literalen.",
    ]);
}

/// The response of `api::logic` to a scene given as JSON, with the task `task`.
fn logic_api(scene: serde_json::Value, task: Option<serde_json::Value>) -> serde_json::Value {
    let request: quantus_core::api::LogicRequest = serde_json::from_value(serde_json::json!({ "scene": scene, "task": task })).unwrap();
    let response = quantus_core::api::logic(&quantus_core::settings::Settings::default(), &request).unwrap();
    serde_json::to_value(&response).unwrap()
}

#[test]
fn the_api_works_out_every_view_of_an_expression() {
    let response = logic_api(serde_json::json!({ "outputs": [{ "source": { "kind": "expression", "latex": "AB + AC + BC" } }] }), None);
    assert_eq!(response["inputs"], serde_json::json!(["A", "B", "C"]));
    assert_eq!(response["errors"], serde_json::json!([]));
    let f = &response["outputs"][0];
    assert_eq!((f["name"].as_str(), f["source"].as_str()), (Some("f"), Some("expression")));
    assert_eq!(f["table"], serde_json::json!(["0", "0", "0", "1", "0", "1", "1", "1"]));
    assert_eq!(f["canonical"]["minterms"], serde_json::json!([3, 5, 6, 7]));
    assert_eq!(f["canonical"]["sum"], r"\sum m(3, 5, 6, 7)");
    let dnf = &f["minimal"]["dnf"];
    assert_eq!(dnf.as_array().unwrap().len(), 1);
    assert_eq!(dnf[0]["cost"], serde_json::json!({ "terms": 3, "literals": 6 }));
    assert_eq!(dnf[0]["terms"][0]["pattern"], "-11");
    assert_eq!(f["kmap"]["blocks"].as_array().unwrap().len(), 3);
    assert_eq!(f["kmap"]["cells"].as_array().unwrap().len(), 8);
    // NAND, NAND of 2 inputs, NOR, NOR of 2 inputs, then the same rewritten from the expression.
    let forms = f["gateForms"].as_array().unwrap();
    let shape: Vec<(&str, bool, &str)> = forms.iter().map(|g| (g["kind"].as_str().unwrap(), g["twoInput"].as_bool().unwrap(), g["origin"].as_str().unwrap())).collect();
    assert_eq!(shape, [
        ("nand", false, "minimal"), ("nand", true, "minimal"), ("nor", false, "minimal"), ("nor", true, "minimal"),
        ("nand", false, "rewrite"), ("nand", true, "rewrite"), ("nor", false, "rewrite"), ("nor", true, "rewrite"),
    ]);
    assert_eq!((forms[0]["gates"].as_u64(), forms[0]["levels"].as_u64()), (Some(4), Some(2)));
    assert_eq!((forms[1]["gates"].as_u64(), forms[1]["levels"].as_u64()), (Some(6), Some(4)));
    assert!(f["minimal"]["worked"]["alignBlock"].as_str().unwrap().starts_with(r"\begin{align*}"));
}

#[test]
fn the_api_reads_tables_and_minterm_lists_and_names_their_errors() {
    let scene = serde_json::json!({
        "inputs": ["A", "B"],
        "outputs": [
            { "name": "f", "source": { "kind": "table", "values": ["0", "1", "1", "-"] } },
            { "name": "g", "source": { "kind": "table", "values": ["0", null, "1", null] } },
            { "source": { "kind": "minterms", "latex": r"\sum m(1, 2)" } },
            { "source": { "kind": "expression", "latex": "A +" } },
        ],
    });
    let response = logic_api(scene, None);
    let outputs = response["outputs"].as_array().unwrap();
    let names: Vec<&str> = outputs.iter().map(|o| o["name"].as_str().unwrap()).collect();
    assert_eq!(names, ["f", "g", "h", "i"]);
    assert_eq!(outputs[0]["table"], serde_json::json!(["0", "1", "1", "-"]));
    // The terms in the order of their first rows.
    assert_eq!(outputs[0]["minimal"]["dnf"][0]["latex"], r"B \lor A");
    assert_eq!(outputs[2]["table"], serde_json::json!(["0", "1", "1", "0"]));
    assert!(outputs[1]["minimal"].is_null() && outputs[3]["minimal"].is_null());
    let errors = response["errors"].as_array().unwrap();
    assert_eq!(errors.len(), 2);
    let error = errors.iter().find(|e| e["output"] == 1).unwrap();
    assert_eq!(error["message"], "Rows 1, 3 of g have no value.");
    assert_eq!(error["rows"], serde_json::json!([1, 3]));
    assert!(errors.iter().any(|e| e["output"] == 3));
}

#[test]
fn the_api_checks_the_circuit_and_simulates_a_row() {
    // f = NOT(NAND(A, B)) and g = NAND(A, B) drawn; the line gives g = A ∨ B.
    let netlist = serde_json::json!({ "elements": [
        { "id": "S1", "kind": "input", "name": "A", "output": 1 },
        { "id": "S2", "kind": "input", "name": "B", "output": 2 },
        { "id": "G1", "kind": "gate", "gate": "nand", "inputs": [1, 2], "output": 3 },
        { "id": "G2", "kind": "gate", "gate": "not", "inputs": [3], "output": 4 },
        { "id": "L1", "kind": "output", "name": "f", "inputs": [4] },
        { "id": "L2", "kind": "output", "name": "g", "inputs": [3] },
    ] });
    let scene = serde_json::json!({
        "inputs": ["A", "B"],
        "outputs": [{ "name": "g", "source": { "kind": "expression", "latex": "g = A + B" } }],
        "circuit": netlist,
        "row": 3,
        "gateTimes": { "common": r"10\,\mathrm{ns}" },
    });
    let response = logic_api(scene, None);
    assert_eq!(response["errors"], serde_json::json!([]));
    let outputs = response["outputs"].as_array().unwrap();
    assert_eq!((outputs[1]["name"].as_str(), outputs[1]["source"].as_str()), (Some("f"), Some("circuit")));
    assert_eq!(outputs[1]["table"], serde_json::json!(["0", "0", "0", "1"]));
    assert!(outputs[1]["expression"]["latex"].is_string());
    let circuit = &response["circuit"];
    assert_eq!(circuit["values"], serde_json::json!([
        { "net": 1, "value": true }, { "net": 2, "value": true }, { "net": 3, "value": false }, { "net": 4, "value": true },
    ]));
    assert_eq!(circuit["critical"], "f");
    assert_eq!(circuit["criticalPath"], serde_json::json!(["S1", "G1", "G2", "L1"]));
    assert_eq!(circuit["outputs"][0]["time"], r"20\,\mathrm{ns}");
    // g = A ∨ B, the circuit's g is NAND(A, B): they differ in rows 0 and 3.
    assert_eq!(circuit["outOfDate"], serde_json::json!([{ "output": "g", "rows": [0, 3] }]));

    let mut broken = netlist_without_pin();
    broken["outputs"] = serde_json::json!([]);
    let response = logic_api(broken, None);
    assert_eq!(response["errors"][0]["elements"], serde_json::json!(["G1"]));
    assert!(response["circuit"].is_null());
}

/// A scene whose NAND's second input is open.
fn netlist_without_pin() -> serde_json::Value {
    serde_json::json!({ "circuit": { "elements": [
        { "id": "S1", "kind": "input", "name": "A", "output": 1 },
        { "id": "G1", "kind": "gate", "gate": "nand", "inputs": [1, null], "output": 2 },
        { "id": "L1", "kind": "output", "name": "f", "inputs": [2] },
    ] } })
}

#[test]
fn the_api_answers_the_tasks() {
    let scene = serde_json::json!({ "outputs": [{ "source": { "kind": "minterms", "latex": r"f = \sum m(3, 5, 6, 7)" } }] });

    let gate_count = |form: &str| {
        let draw = logic_api(scene.clone(), Some(serde_json::json!({ "kind": "draw", "form": form })));
        let task = &draw["task"];
        assert!(task["error"].is_null(), "{form}: {}", task["error"]);
        let elements = task["circuit"]["netlist"]["elements"].as_array().unwrap();
        assert_eq!(task["circuit"]["layout"]["elements"].as_array().unwrap().len(), elements.len());
        elements.iter().filter(|e| e["kind"] == "gate").count()
    };
    // NAND–NAND with a 3-input NAND at the output, and with that split into 2-input gates.
    assert_eq!(gate_count("nand"), 4);
    assert_eq!(gate_count("nand2"), 6);
    // A minterm list has no expression to rewrite.
    let draw = logic_api(scene.clone(), Some(serde_json::json!({ "kind": "draw", "form": "nand", "fromExpression": true })));
    assert_eq!(draw["task"]["error"], "f has no expression to rewrite: it is neither typed nor traced from the circuit.");

    let equal = logic_api(scene.clone(), Some(serde_json::json!({
        "kind": "equivalent", "first": { "kind": "output", "name": "f" }, "second": { "kind": "expression", "latex": "A + B" },
    })));
    assert_eq!(equal["task"]["equal"], false);
    assert_eq!(equal["task"]["rows"], serde_json::json!([2, 4]));
    assert_eq!(equal["task"]["result"][0], "f and the expression are not equal.");

    let blocks = logic_api(scene.clone(), Some(serde_json::json!({
        "kind": "checkBlocks", "output": "f", "form": "dnf", "blocks": [[3, 7], [5, 7], { "maps": [0], "col": 3, "row": 1, "width": 1, "height": 1 }],
    })));
    assert_eq!((blocks["task"]["equal"].as_bool(), blocks["task"]["minimal"].as_bool()), (Some(true), Some(false)));
    // Each block checked on its own: the dragged cell 6 is right but could grow to AB.
    let checked = blocks["task"]["blocks"].as_array().unwrap();
    assert_eq!(checked.len(), 3);
    assert_eq!((checked[0]["valid"].as_bool(), checked[0]["faults"].as_array().unwrap().len()), (Some(true), 0));
    assert_eq!(checked[2]["cells"], serde_json::json!([6]));
    assert_eq!(checked[2]["faults"][0]["kind"], "grow");
    assert_eq!(checked[2]["faults"][0]["text"], "Block 3 could grow, with fewer literals:");
    assert_eq!(blocks["task"]["uncovered"], serde_json::json!([]));

    let form = logic_api(scene.clone(), Some(serde_json::json!({ "kind": "checkForm", "output": "f", "latex": "AB + AC + BC" })));
    assert_eq!((form["task"]["equal"].as_bool(), form["task"]["minimal"].as_bool()), (Some(true), Some(true)));

    let missing = logic_api(scene, Some(serde_json::json!({ "kind": "checkForm", "output": "g", "latex": "A" })));
    assert_eq!(missing["task"]["error"], "There is no output g.");
}

#[test]
fn every_output_has_the_nand_and_nor_forms_of_any_width_and_of_two_inputs() {
    let majority = serde_json::json!({ "outputs": [{ "source": { "kind": "minterms", "latex": r"f = \sum m(3, 5, 6, 7)" } }] });
    let response = logic_api(majority.clone(), None);
    let forms = response["outputs"][0]["gateForms"].as_array().unwrap();
    let shape: Vec<(&str, bool)> = forms.iter().map(|g| (g["kind"].as_str().unwrap(), g["twoInput"].as_bool().unwrap())).collect();
    assert_eq!(shape, [("nand", false), ("nand", true), ("nor", false), ("nor", true)]);
    assert_eq!(forms[0]["gates"].as_u64(), Some(4));
    assert!(forms[1]["gates"].as_u64().unwrap() > 4);

    // Drawn from 2-input NANDs or NORs, no gate has more than 2 inputs.
    for form in ["nand2", "nor2"] {
        let draw = logic_api(majority.clone(), Some(serde_json::json!({ "kind": "draw", "form": form })));
        let elements = draw["task"]["circuit"]["netlist"]["elements"].as_array().unwrap();
        let gates: Vec<_> = elements.iter().filter(|e| e["kind"] == "gate").collect();
        assert!(!gates.is_empty());
        assert!(gates.iter().all(|g| g["inputs"].as_array().unwrap().len() <= 2), "{form}");
    }

    // Two variables: nothing to split, so one NAND and one NOR form, each of 2-input gates.
    let response = logic_api(serde_json::json!({ "outputs": [{ "source": { "kind": "expression", "latex": r"A \land B" } }] }), None);
    let minimal: Vec<(&str, bool)> = response["outputs"][0]["gateForms"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|g| g["origin"] == "minimal")
        .map(|g| (g["kind"].as_str().unwrap(), g["twoInput"].as_bool().unwrap()))
        .collect();
    assert_eq!(minimal, [("nand", true), ("nor", true)]);
}

#[test]
fn a_typed_expression_is_drawn_rewritten_gate_by_gate() {
    let scene = serde_json::json!({ "outputs": [{ "source": { "kind": "expression", "latex": r"f = (A \lor B) \land C" } }] });
    let response = logic_api(scene.clone(), None);
    let rewrite = response["outputs"][0]["gateForms"].as_array().unwrap().iter().find(|g| g["origin"] == "rewrite" && g["kind"] == "nand").unwrap().clone();
    let draw = logic_api(scene.clone(), Some(serde_json::json!({ "kind": "draw", "form": "nand", "fromExpression": true })));
    assert!(draw["task"]["error"].is_null(), "{}", draw["task"]["error"]);
    let elements = draw["task"]["circuit"]["netlist"]["elements"].as_array().unwrap();
    assert_eq!(elements.iter().filter(|e| e["kind"] == "gate").count() as u64, rewrite["gates"].as_u64().unwrap());
    // Only NAND and NOR forms are rewritten.
    let dnf = logic_api(scene, Some(serde_json::json!({ "kind": "draw", "form": "dnf", "fromExpression": true })));
    assert_eq!(dnf["task"]["error"], "Only a NAND or NOR form can be rewritten from the expression.");
}

#[test]
fn several_outputs_are_drawn_into_one_circuit() {
    // XOR and NOR of A and B from a table: one circuit with both lamps, sharing the NOTs.
    let scene = serde_json::json!({
        "inputs": ["A", "B"],
        "outputs": [
            { "name": "s", "source": { "kind": "table", "values": ["0", "1", "1", "0"] } },
            { "name": "n", "source": { "kind": "table", "values": ["1", "0", "0", "0"] } },
        ],
    });
    let draw = logic_api(scene, Some(serde_json::json!({ "kind": "draw", "form": "dnf" })));
    assert!(draw["task"]["error"].is_null(), "{}", draw["task"]["error"]);
    let elements = draw["task"]["circuit"]["netlist"]["elements"].as_array().unwrap();
    let lamps: Vec<&str> = elements.iter().filter(|e| e["kind"] == "output").map(|e| e["name"].as_str().unwrap()).collect();
    assert_eq!(lamps, ["s", "n"]);
    assert_eq!(elements.iter().filter(|e| e["gate"] == "not").count(), 2);

    // Rewritten from the expression: the typed output is rewritten, the table's takes its
    // minimal form in NAND gates.
    let scene = serde_json::json!({
        "inputs": ["A", "B"],
        "outputs": [
            { "source": { "kind": "expression", "latex": r"f = A \lor B" } },
            { "name": "g", "source": { "kind": "table", "values": ["1", "0", "0", "0"] } },
        ],
    });
    let draw = logic_api(scene, Some(serde_json::json!({ "kind": "draw", "form": "nand", "fromExpression": true })));
    assert!(draw["task"]["error"].is_null(), "{}", draw["task"]["error"]);
    let elements = draw["task"]["circuit"]["netlist"]["elements"].as_array().unwrap();
    assert_eq!(elements.iter().filter(|e| e["kind"] == "output").count(), 2);
    assert!(elements.iter().filter(|e| e["kind"] == "gate").all(|e| e["gate"] == "nand"));
}

fn joint_scene() -> serde_json::Value {
    // f = Σm(1, 3, 7), g = Σm(2, 6, 7): together they share A B C.
    serde_json::json!({
        "inputs": ["A", "B", "C"],
        "outputs": [
            { "name": "f", "source": { "kind": "table", "values": ["0", "1", "0", "1", "0", "0", "0", "1"] } },
            { "name": "g", "source": { "kind": "table", "values": ["0", "0", "1", "0", "0", "0", "1", "1"] } },
        ],
    })
}

#[test]
fn the_api_minimises_several_outputs_jointly() {
    let response = logic_api(joint_scene(), None);
    let joint = &response["joint"];
    assert_eq!(joint["outputs"], serde_json::json!(["f", "g"]));
    let dnf = &joint["dnf"];
    assert!(dnf["error"].is_null());
    assert_eq!(dnf["forms"][0]["cost"], serde_json::json!({ "terms": 3, "literals": 7, "joins": 4 }));
    assert_eq!(dnf["separate"], serde_json::json!({ "terms": 4, "literals": 8, "joins": 4 }));
    let terms = dnf["forms"][0]["terms"].as_array().unwrap();
    let abc = terms.iter().find(|t| t["pattern"] == "111").unwrap();
    assert_eq!(abc["outputs"], serde_json::json!([0, 1]));
    assert_eq!(dnf["forms"][0]["outputs"][0]["terms"].as_array().unwrap().len(), 2);
    assert!(!dnf["worked"]["steps"].as_array().unwrap().is_empty());
    assert!(joint["knf"]["forms"][0]["cost"]["terms"].as_u64().is_some());
    // Each output alone keeps its own minimal form.
    assert_eq!(response["outputs"][0]["minimal"]["dnf"][0]["cost"], serde_json::json!({ "terms": 2, "literals": 4 }));

    // One output, or one with a function beside one with an error: no joint minimisation.
    let one = logic_api(serde_json::json!({ "outputs": [{ "source": { "kind": "expression", "latex": "AB + C" } }] }), None);
    assert!(one["joint"].is_null());
    let mut scene = joint_scene();
    scene["outputs"].as_array_mut().unwrap().push(serde_json::json!({ "name": "h", "source": { "kind": "expression", "latex": r"h = A \land" } }));
    let response = logic_api(scene, None);
    assert_eq!(response["joint"]["skipped"], serde_json::json!(["h"]));
    assert_eq!(response["joint"]["outputs"], serde_json::json!(["f", "g"]));
}

/// The netlist of a draw task, checked, with each lamp's function over `inputs`.
fn drawn_functions(draw: &serde_json::Value, inputs: &[String]) -> (Vec<Function>, usize) {
    assert!(draw["task"]["error"].is_null(), "{}", draw["task"]["error"]);
    let netlist: Netlist = serde_json::from_value(draw["task"]["circuit"]["netlist"].clone()).unwrap();
    let circuit = netlist.check().unwrap();
    ((0..circuit.outputs.len()).map(|o| circuit.function(o, inputs).unwrap()).collect(), circuit.gates.len())
}

#[test]
fn every_output_drawn_together_takes_the_joint_minimal_form() {
    let abc = names("A B C");
    let (f, g) = (function(r"\sum m(1, 3, 7)", "A B C"), function(r"\sum m(2, 6, 7)", "A B C"));
    for (form, gates) in [("dnf", 7), ("nand", 7), ("nand2", 9), ("knf", 0), ("nor", 0), ("nor2", 0)] {
        let draw = logic_api(joint_scene(), Some(serde_json::json!({ "kind": "draw", "form": form })));
        let (functions, count) = drawn_functions(&draw, &abc);
        assert_eq!(functions[0].differing_rows(&f), Vec::<usize>::new(), "{form}");
        assert_eq!(functions[1].differing_rows(&g), Vec::<usize>::new(), "{form}");
        // Two NOTs, the three shared products and two ORs; the same in NAND gates.
        if gates > 0 {
            assert_eq!(count, gates, "{form}");
        }
    }
    // A single output is drawn from its own minimal form.
    let draw = logic_api(joint_scene(), Some(serde_json::json!({ "kind": "draw", "form": "dnf", "output": "f" })));
    let (functions, _) = drawn_functions(&draw, &abc);
    assert_eq!(functions.len(), 1);
}

#[test]
fn the_api_follows_the_logic_settings() {
    let request: quantus_core::api::LogicRequest = serde_json::from_value(serde_json::json!({
        "scene": { "outputs": [{ "source": { "kind": "expression", "latex": "AB + AC + BC" } }] },
    }))
    .unwrap();
    let settings = quantus_core::settings::Settings { logic_notation: Notation::Technical, ..Default::default() };
    let response = serde_json::to_value(quantus_core::api::logic(&settings, &request).unwrap()).unwrap();
    let f = &response["outputs"][0];
    assert_eq!(f["minimal"]["dnf"][0]["latex"], r"B \cdot C + A \cdot C + A \cdot B");
    // NAND–NAND with a 3-input NAND at the output: 4 gates, 2 levels.
    let nand = &f["gateForms"][0];
    assert_eq!((nand["kind"].as_str(), nand["twoInput"].as_bool()), (Some("nand"), Some(false)));
    assert_eq!((nand["gates"].as_u64(), nand["levels"].as_u64()), (Some(4), Some(2)));
}

#[test]
fn the_truth_table_copies_as_a_tabular() {
    let response = logic_api(
        serde_json::json!({ "outputs": [
            { "source": { "kind": "expression", "latex": "f = A \\land B" } },
            { "source": { "kind": "minterms", "latex": "g = \\sum m(1) + d(2)" } },
        ] }),
        None,
    );
    assert_eq!(
        response["tableLatex"],
        "\\begin{tabular}{r|cc|cc}\n$i$ & $A$ & $B$ & $f$ & $g$ \\\\ \\hline\n0 & 0 & 0 & 0 & 0 \\\\\n1 & 0 & 1 & 0 & 1 \\\\\n2 & 1 & 0 & 0 & -- \\\\\n3 & 1 & 1 & 1 & 0 \\\\\n\\end{tabular}"
    );
    // Without 0s (`logic_zeros` off) their cells stay empty; without a function nothing is copied.
    let zeros = quantus_core::logic::table::table_tabular(&names("A"), &[("f", &[Value::Zero, Value::One])], false);
    assert_eq!(zeros, "\\begin{tabular}{r|c|c}\n$i$ & $A$ & $f$ \\\\ \\hline\n0 & 0 &  \\\\\n1 & 1 & 1 \\\\\n\\end{tabular}");
    let none = logic_api(serde_json::json!({ "outputs": [{ "source": { "kind": "expression", "latex": "A \\land" } }] }), None);
    assert_eq!(none["tableLatex"], "");
}

#[test]
fn the_kv_diagram_copies_as_a_tabular_with_its_bars() {
    // Two variables: B along the columns (the bar over the second), A along the rows.
    let mut f = Function::new(names("A B")).unwrap();
    f.set(3, Value::One);
    f.set(1, Value::DontCare);
    let two = Layout::new(2).unwrap().tabular(&f, true);
    assert_eq!(
        two,
        "\\begin{tabular}{cc|c|c|}\n\
         \\multicolumn{1}{c}{} & \\multicolumn{1}{c}{} & \\multicolumn{1}{c}{} & \\multicolumn{1}{c}{$B$} \\\\\n\
         \\multicolumn{1}{c}{} & \\multicolumn{1}{c}{} & \\multicolumn{1}{c}{} & \\multicolumn{1}{c}{\\hrulefill} \\\\\n\
         \\cline{3-4}\n\
         \x20&  & 0 & -- \\\\ \\cline{3-4}\n\
         $A$ & \\vline & 0 & 1 \\\\ \\cline{3-4}\n\
         \\end{tabular}"
    );
    // Four variables: a bar on every edge, two cells long; the row bars' names lowered between their rows.
    let four = Layout::new(4).unwrap().tabular(&Function::new(names("A B C D")).unwrap(), false);
    assert!(four.starts_with("\\begin{tabular}{cc|c|c|c|c|cc}\n"));
    assert!(four.contains("\\multicolumn{2}{c}{$B$}") && four.contains("\\multicolumn{2}{c}{$D$}"));
    assert!(four.contains("\\smash{\\raisebox{-0.5\\normalbaselineskip}{$A$}} & \\vline"));
    assert!(four.contains("\\vline & \\smash{\\raisebox{-0.5\\normalbaselineskip}{$C$}}"));
    // The 0s left empty: no digit 0 in the cells.
    assert!(!four.lines().any(|line| line.contains("& 0")));
    // Six variables: four maps in an outer tabular, A's bar over the right ones, B's left of the bottom ones.
    let six = Layout::new(6).unwrap().tabular(&Function::new(names("A B C D E F")).unwrap(), true);
    assert!(six.starts_with("\\begin{tabular}{cccc}\n &  &  & $A$ \\\\\n &  &  & \\hrulefill \\\\\n"));
    assert_eq!(six.matches("\\begin{tabular}").count(), 5);
    assert!(six.contains("$B$ & \\vline & \\begin{tabular}"));
}

/// Circuits whose buses the layout reorders, with their form.
fn crossing_cases() -> Vec<(Generated, &'static str)> {
    let mut cases = Vec::new();
    for (expr, vars) in [
        ("AB + AC + BC", "A B C"),
        (r"\overline{A} B + C D + A \overline{D}", "A B C D"),
        (r"A \overline{B} C + \overline{A} D + B \overline{C} \overline{D}", "A B C D"),
        (r"D \overline{A} + C B", "A B C D"),
    ] {
        for form in [DrawForm::Dnf, DrawForm::Knf, DrawForm::Nand, DrawForm::Nand2, DrawForm::Nor2] {
            let mut circuit = Generated::new(names(vars)).unwrap();
            circuit.add("f", &function(expr, vars), form, 0).unwrap();
            cases.push((circuit, expr));
        }
    }
    cases
}

#[test]
fn the_buses_are_ordered_so_that_fewer_wires_cross() {
    let mut saved = 0;
    for (circuit, expr) in crossing_cases() {
        let identity: Vec<usize> = (0..circuit.inputs.len()).collect();
        let (chosen, plain) = (circuit.layout(), circuit.layout_with_buses(&identity));
        assert!(chosen.crossings() <= plain.crossings(), "{expr}: more crossings than in the switches' order");
        assert_drawn(&circuit.netlist(), &chosen);
        saved += plain.crossings() - chosen.crossings();
    }
    // The majority of three as AND–OR crosses 7 times in the switches' order, fewer reordered.
    assert!(saved > 0);
    let (majority, _) = &crossing_cases()[0];
    assert!(majority.layout().crossings() < majority.layout_with_buses(&[0, 1, 2]).crossings());
}
