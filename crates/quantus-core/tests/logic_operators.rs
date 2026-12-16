//! Every operator of the logic mode, one at a time: its truth table, its spellings, its
//! precedence, how it is written back, and its gate (`docs/docs/guides/logic/operators.md`).

use quantus_core::logic::circuit::{Element, GateType, Netlist};
use quantus_core::logic::expr::{Expr, Notation};
use quantus_core::logic::parse::parse_expr;

fn names(names: &str) -> Vec<String> {
    names.split_whitespace().map(String::from).collect()
}

/// The rows where `latex` is 1, over the variables `vars`.
fn ones_of(latex: &str, vars: &str) -> Vec<usize> {
    let expr = parse_expr(latex).unwrap_or_else(|e| panic!("{latex}: {e}"));
    let vars = names(vars);
    (0..1 << vars.len()).filter(|row| expr.eval_row(&vars, *row)).collect()
}

/// The rows of `arity` inputs (the first the MSB) where `reference` is 1.
fn ones_by(arity: usize, reference: impl Fn(&[bool]) -> bool) -> Vec<usize> {
    (0..1 << arity).filter(|row| reference(&bits(*row, arity))).collect()
}

/// The input values of row `row` of `arity` inputs, the first the MSB.
fn bits(row: usize, arity: usize) -> Vec<bool> {
    (0..arity).map(|k| row >> (arity - 1 - k) & 1 == 1).collect()
}

/// What a binary operator gives for its two operands.
type Reference = fn(bool, bool) -> bool;

/// The binary operators as typed, each with its reference.
const BINARY: [(&str, &str, Reference); 6] = [
    ("AND", r"A \land B", |a, b| a && b),
    ("OR", r"A \lor B", |a, b| a || b),
    ("XOR", r"A \oplus B", |a, b| a != b),
    ("XNOR", r"A \odot B", |a, b| a == b),
    ("NAND", r"A \uparrow B", |a, b| !(a && b)),
    ("NOR", r"A \downarrow B", |a, b| !(a || b)),
];

#[test]
fn not_inverts_its_operand() {
    assert_eq!(ones_of(r"\lnot A", "A"), [0]);
    assert_eq!(ones_of(r"\lnot \lnot A", "A"), [1]);
    assert_eq!(parse_expr(r"\lnot A").unwrap(), Expr::negation(Expr::var("A")));
}

#[test]
fn each_binary_operator_has_its_textbook_truth_table() {
    // Rows 0–3 are AB = 00, 01, 10, 11.
    let tables: [(&str, &[usize]); 6] =
        [("AND", &[3]), ("OR", &[1, 2, 3]), ("XOR", &[1, 2]), ("XNOR", &[0, 3]), ("NAND", &[0, 1, 2]), ("NOR", &[0])];
    for ((name, latex, reference), (table_name, ones)) in BINARY.iter().zip(tables) {
        assert_eq!(*name, table_name);
        assert_eq!(ones_of(latex, "A B"), ones, "{name}");
        assert_eq!(ones_by(2, |v| reference(v[0], v[1])), ones, "{name} reference");
    }
}

#[test]
fn the_constants_are_one_and_zero() {
    assert_eq!(ones_of("1", "A"), [0, 1]);
    assert_eq!(ones_of("0", "A"), Vec::<usize>::new());
    assert_eq!(parse_expr("1").unwrap(), Expr::Const(true));
    assert_eq!(parse_expr("0").unwrap(), Expr::Const(false));
    // Each operator with a constant: the identity and the absorbing element.
    let with_constants: [(&str, &[usize]); 12] = [
        (r"A \land 1", &[1]),
        (r"A \land 0", &[]),
        (r"A \lor 0", &[1]),
        (r"A \lor 1", &[0, 1]),
        (r"A \oplus 0", &[1]),
        (r"A \oplus 1", &[0]),
        (r"A \odot 1", &[1]),
        (r"A \odot 0", &[0]),
        (r"A \uparrow 1", &[0]),
        (r"A \uparrow 0", &[0, 1]),
        (r"A \downarrow 0", &[0]),
        (r"A \downarrow 1", &[]),
    ];
    for (latex, ones) in with_constants {
        assert_eq!(ones_of(latex, "A"), ones, "{latex}");
    }
}

/// Each spelling gives the table of its operator over A and B.
fn assert_spellings(operator: &str, spellings: &[&str], ones: &[usize]) {
    for latex in spellings {
        assert_eq!(ones_of(latex, "A B"), ones, "{operator}: {latex}");
    }
}

/// The word commands, whose argument may be an operator word in any case.
const WORD_COMMANDS: [&str; 8] = ["mathrm", "operatorname", "text", "textrm", "mathit", "mathbf", "mathsf", "textit"];

#[test]
fn every_spelling_of_not_is_read() {
    let spellings = [
        r"\overline{A}", r"\overline A", r"\bar{A}", r"\bar A", r"\neg A", r"\lnot A", "!A", "¬A", "not A",
        "A'", "A′", r"A^{\prime}", r"A^\prime", "A^'", "A^{'}", r"A \prime", r"A^{ \prime }",
    ];
    for latex in spellings {
        assert_eq!(ones_of(latex, "A"), [0], "NOT: {latex}");
    }
    for command in WORD_COMMANDS {
        for word in ["not", "NOT", "Not"] {
            let latex = format!(r"\{command}{{{word}}} A");
            assert_eq!(ones_of(&latex, "A"), [0], "NOT: {latex}");
        }
    }
    // A prime after a bracket negates the bracket.
    assert_eq!(ones_of("(AB)'", "A B"), [0, 1, 2]);
}

#[test]
fn every_spelling_of_and_is_read() {
    assert_spellings("AND", &[
        r"A \land B", r"A \wedge B", r"A \cdot B", r"A \ast B", r"A \times B",
        "A * B", "A & B", r"A \& B", "A · B", "A ∧ B", "A × B", "A and B", "AB", "A B", "A(B)", "(A)(B)",
    ], &[3]);
    for command in WORD_COMMANDS {
        assert_spellings("AND", &[&format!(r"A \{command}{{and}} B"), &format!(r"A \{command}{{AND}} B")], &[3]);
    }
}

#[test]
fn every_spelling_of_or_is_read() {
    assert_spellings("OR", &[
        r"A \lor B", r"A \vee B", r"A \mid B", r"A \vert B", "A + B", "A | B", r"A \| B", "A ∨ B", "A or B",
    ], &[1, 2, 3]);
    for command in WORD_COMMANDS {
        assert_spellings("OR", &[&format!(r"A \{command}{{or}} B"), &format!(r"A \{command}{{OR}} B")], &[1, 2, 3]);
    }
}

#[test]
fn every_spelling_of_xor_is_read() {
    assert_spellings("XOR", &[r"A \oplus B", r"A \veebar B", "A ⊕ B", "A xor B", r"A \mathrm{XOR} B", r"A \text{Xor} B", r"A \operatorname{xor} B"], &[1, 2]);
}

#[test]
fn every_spelling_of_xnor_is_read() {
    assert_spellings("XNOR", &[
        r"A \odot B", r"A \leftrightarrow B", r"A \Leftrightarrow B", r"A \equiv B", "A ⊙ B", "A ↔ B", "A xnor B",
        r"A \mathrm{XNOR} B", r"A \operatorname{xnor} B",
    ], &[0, 3]);
}

#[test]
fn every_spelling_of_nand_is_read() {
    assert_spellings("NAND", &[r"A \uparrow B", r"A \barwedge B", "A ↑ B", "A nand B", r"A \mathrm{NAND} B", r"A \text{nand} B", r"A \operatorname{nand} B"], &[0, 1, 2]);
}

#[test]
fn every_spelling_of_nor_is_read() {
    assert_spellings("NOR", &[r"A \downarrow B", "A ↓ B", "A nor B", r"A \mathrm{NOR} B", r"A \text{nor} B", r"A \operatorname{nor} B"], &[0]);
}

#[test]
fn every_spelling_of_the_constants_is_read() {
    assert_spellings("1", &["A + 1", r"A \lor \top", r"A \lor \mathrm{1}"], &[0, 1, 2, 3]);
    assert_spellings("0", &["A 0", r"A \land \bot", r"A \land \text{0}"], &[]);
}

#[test]
fn every_bracket_and_spacing_is_read() {
    assert_spellings("brackets", &[
        "(A + B)", "[A + B]", "{A + B}", r"\{A + B\}", r"\left(A + B\right)", r"\left[A + B\right]", r"\big(A + B\big)",
        r"\Bigl(A + B\Bigr)", r"\bigl[A + B\bigr]", r"A \, + \; B", r"A\ +\ B", "A ~+~ B", r"A \quad + \qquad B",
        r"\displaystyle A + B",
    ], &[1, 2, 3]);
}

/// `\mathopen` and `\mathclose` are the bracket in their braces, not a group of their own.
#[test]
fn mathopen_and_mathclose_are_brackets() {
    assert_spellings("brackets", &[
        r"\mathopen{(}A + B\mathclose{)}", r"\mathopen{[}A + B\mathclose{]}", r"\mathopen{}(A + B\mathclose{})",
        r"\mathopen{} \left(A + B\right) \mathclose{}", r"\mathopen(A + B\mathclose)",
    ], &[1, 2, 3]);
    assert_eq!(ones_of(r"\lnot \mathopen{(}A + B\mathclose{)}", "A B"), [0]);
}

/// `n` variables `A`, `B`, … joined by `operator`, and their names.
fn chain(n: usize, operator: &str) -> (String, String) {
    let vars: Vec<String> = (0..n).map(|k| ((b'A' + k as u8) as char).to_string()).collect();
    (vars.join(&format!(" {operator} ")), vars.join(" "))
}

fn odd(v: &[bool]) -> bool {
    v.iter().filter(|b| **b).count() % 2 == 1
}

#[test]
fn and_or_and_xor_join_any_number_of_operands() {
    for n in 2..=8 {
        let (and, vars) = chain(n, r"\land");
        assert_eq!(ones_of(&and, &vars), ones_by(n, |v| v.iter().all(|b| *b)), "{and}");
        let (or, vars) = chain(n, r"\lor");
        assert_eq!(ones_of(&or, &vars), ones_by(n, |v| v.iter().any(|b| *b)), "{or}");
        let (xor, vars) = chain(n, r"\oplus");
        assert_eq!(ones_of(&xor, &vars), ones_by(n, odd), "{xor}: odd parity");
    }
    // A chain is one operator over all operands, not nested ones.
    let abc = || vec![Expr::var("A"), Expr::var("B"), Expr::var("C")];
    assert_eq!(parse_expr(r"A \land B \land C").unwrap(), Expr::And(abc()));
    assert_eq!(parse_expr("ABC").unwrap(), Expr::And(abc()));
    assert_eq!(parse_expr(r"A \lor B \lor C").unwrap(), Expr::Or(abc()));
    assert_eq!(parse_expr(r"A \oplus B \oplus C").unwrap(), Expr::Xor(abc()));
}

#[test]
fn a_chain_of_xnor_is_nested_from_the_left() {
    // n operands, n − 1 XNORs: odd parity for an odd n, even parity for an even n.
    for n in 2..=8 {
        let (xnor, vars) = chain(n, r"\odot");
        let expected = ones_by(n, |v| odd(v) == (n % 2 == 1));
        assert_eq!(ones_of(&xnor, &vars), expected, "{xnor}");
    }
    let (a, b, c) = (Expr::var("A"), Expr::var("B"), Expr::var("C"));
    assert_eq!(parse_expr(r"A \odot B \odot C").unwrap(), Expr::Xnor(vec![Expr::Xnor(vec![a.clone(), b.clone()]), c.clone()]));
    // The n-ary XNOR (as a gate gives it) is even parity, which the chain of three is not.
    let gate = Expr::Xnor(vec![a, b, c]);
    let abc = names("A B C");
    assert_eq!((0..8).filter(|r| gate.eval_row(&abc, *r)).collect::<Vec<_>>(), ones_by(3, |v| !odd(v)));
    assert_ne!(ones_of(r"A \odot B \odot C", "A B C"), ones_by(3, |v| !odd(v)));
}

#[test]
fn xor_and_xnor_mix_from_the_left() {
    // Same level, read from the left: (A ⊕ B) ⊙ C.
    let expr = parse_expr(r"A \oplus B \odot C").unwrap();
    assert_eq!(expr, Expr::Xnor(vec![Expr::Xor(vec![Expr::var("A"), Expr::var("B")]), Expr::var("C")]));
    assert_eq!(ones_of(r"A \oplus B \odot C", "A B C"), ones_by(3, |v| (v[0] != v[1]) == v[2]));
}

/// The binary operators with their level, highest first (NOT is above them all).
const LEVELS: [(&str, usize); 6] =
    [(r"\land", 1), (r"\uparrow", 2), (r"\oplus", 3), (r"\odot", 3), (r"\lor", 4), (r"\downarrow", 5)];

#[test]
fn every_pair_of_levels_binds_the_higher_first() {
    for (high, high_level) in LEVELS {
        for (low, _) in LEVELS.iter().filter(|(_, level)| *level > high_level) {
            let left = format!(r"A {high} B {low} C");
            let right = format!(r"A {low} B {high} C");
            assert_eq!(ones_of(&left, "A B C"), ones_of(&format!(r"(A {high} B) {low} C"), "A B C"), "{left}");
            assert_eq!(ones_of(&right, "A B C"), ones_of(&format!(r"A {low} (B {high} C)"), "A B C"), "{right}");
            assert_eq!(parse_expr(&left).unwrap(), parse_expr(&format!(r"(A {high} B) {low} C")).unwrap(), "{left}");
            assert_eq!(parse_expr(&right).unwrap(), parse_expr(&format!(r"A {low} (B {high} C)")).unwrap(), "{right}");
        }
    }
}

#[test]
fn the_levels_differ_where_the_table_shows_it() {
    // The other reading is another function: each pair below differs in some row.
    let differing = [
        (r"A \lor B \land C", r"(A \lor B) \land C"),
        (r"A \oplus B \land C", r"(A \oplus B) \land C"),
        (r"A \uparrow B \land C", r"(A \uparrow B) \land C"),
        (r"A \lor B \oplus C", r"(A \lor B) \oplus C"),
        (r"A \lor B \downarrow C", r"A \lor (B \downarrow C)"),
        (r"A \oplus B \uparrow C", r"(A \oplus B) \uparrow C"),
    ];
    for (typed, other) in differing {
        assert_ne!(ones_of(typed, "A B C"), ones_of(other, "A B C"), "{typed}");
    }
}

#[test]
fn not_binds_tighter_than_every_binary_operator() {
    for (op, _) in LEVELS {
        for not in [r"\lnot A", "!A", "A'", r"\neg A", "not A"] {
            let typed = format!("{not} {op} B");
            assert_eq!(ones_of(&typed, "A B"), ones_of(&format!(r"(\lnot A) {op} B"), "A B"), "{typed}");
        }
        // An overline covers just what is under it.
        let typed = format!(r"\overline{{A {op} B}} {op} C");
        assert_eq!(ones_of(&typed, "A B C"), ones_of(&format!(r"(\lnot (A {op} B)) {op} C"), "A B C"), "{typed}");
    }
    // `not` before a bracket negates the bracket; a prime after one too.
    assert_eq!(ones_of(r"\lnot (A \lor B)", "A B"), [0]);
    assert_eq!(ones_of(r"(A \lor B)'", "A B"), [0]);
    assert_eq!(ones_of(r"A \lor B'", "A B"), [0, 2, 3]);
}

#[test]
fn juxtaposition_is_and_at_its_level() {
    // `AB` is the same as `A \land B`, above NAND and below NOT.
    assert_eq!(parse_expr(r"A \lor BC").unwrap(), parse_expr(r"A \lor (B \land C)").unwrap());
    assert_eq!(parse_expr(r"AB \uparrow C").unwrap(), parse_expr(r"(A \land B) \uparrow C").unwrap());
    assert_eq!(parse_expr(r"A' B").unwrap(), parse_expr(r"(\lnot A) \land B").unwrap());
    assert_eq!(parse_expr(r"A \land BC").unwrap(), parse_expr("ABC").unwrap());
    assert_eq!(parse_expr(r"(A \lor B)(C \lor D)").unwrap(), parse_expr(r"(A \lor B) \land (C \lor D)").unwrap());
    assert_eq!(parse_expr(r"A \overline{B}").unwrap(), parse_expr(r"A \land \lnot B").unwrap());
}

fn error(latex: &str) -> String {
    parse_expr(latex).map(|e| format!("read as {e:?}")).unwrap_or_else(|e| e.to_string())
}

#[test]
fn a_chain_of_nand_or_nor_asks_for_brackets() {
    for typed in [r"A \uparrow B \uparrow C", "A nand B nand C", r"A ↑ B \barwedge C", r"A \uparrow B \uparrow C \uparrow D"] {
        assert_eq!(error(typed), "NAND is not associative: write brackets, (A NAND B) NAND C or A NAND (B NAND C).", "{typed}");
    }
    for typed in [r"A \downarrow B \downarrow C", "A nor B nor C", r"A ↓ B \downarrow C"] {
        assert_eq!(error(typed), "NOR is not associative: write brackets, (A NOR B) NOR C or A NOR (B NOR C).", "{typed}");
    }
    // With brackets both readings are read, and they are different functions.
    let (left, right) = (ones_of(r"(A \uparrow B) \uparrow C", "A B C"), ones_of(r"A \uparrow (B \uparrow C)", "A B C"));
    assert_eq!(left, ones_by(3, |v| !(!(v[0] && v[1]) && v[2])));
    assert_eq!(right, ones_by(3, |v| !(v[0] && !(v[1] && v[2]))));
    assert_ne!(left, right);
    let (left, right) = (ones_of(r"(A \downarrow B) \downarrow C", "A B C"), ones_of(r"A \downarrow (B \downarrow C)", "A B C"));
    assert_ne!(left, right);
    // NAND then NOR are different levels, so no brackets are needed.
    assert_eq!(parse_expr(r"A \uparrow B \downarrow C").unwrap(), parse_expr(r"(A \uparrow B) \downarrow C").unwrap());
}

#[test]
fn other_arrows_and_commands_are_not_logic_operators() {
    // The implication's spellings are read as it, ¬A ∨ B.
    let implication = parse_expr(r"\lnot A \lor B").unwrap();
    for typed in [r"A \to B", r"A \rightarrow B", r"A \Rightarrow B", r"A \implies B", "A → B", "A ⇒ B"] {
        assert_eq!(parse_expr(typed).unwrap(), implication, "{typed}");
    }
    for command in ["leftarrow", "gets", "iff", "sin", "neq"] {
        assert_eq!(error(&format!(r"A \{command} B")), format!(r"\{command} is not a logic operator."));
    }
    for sign in ['≠', '?'] {
        assert_eq!(error(&format!("A {sign} B")), format!("'{sign}' is not part of a logic expression."));
    }
    assert_eq!(error("A + 2"), "2 is not a logic value: only 0 and 1 are.");
}

#[test]
fn operator_words_in_capitals_are_variables_unless_in_mathrm() {
    // Plain words count only in lower case: `AND` is the variables A, N and D.
    assert_eq!(parse_expr("A AND B").unwrap().variables(), ["A", "N", "D", "B"]);
    assert_eq!(parse_expr("A Or B").unwrap().variables(), ["A", "O", "r", "B"]);
    assert_eq!(parse_expr(r"A \mathrm{AND} B").unwrap().variables(), ["A", "B"]);
}

#[test]
fn an_operator_without_its_operands_is_an_error() {
    assert_eq!(error(r"\lnot"), "The expression ends too early.");
    for (op, sign) in [(r"\land", '∧'), (r"\lor", '∨'), (r"\oplus", '⊕'), (r"\odot", '⊙'), (r"\uparrow", '↑'), (r"\downarrow", '↓')] {
        assert_eq!(error(&format!("A {op}")), "The expression ends too early.", "{op}");
        assert_eq!(error(&format!("{op} A")), format!("An operand is missing before '{sign}'."), "{op}");
    }
    assert_eq!(error("A'"), "read as Not(Var(\"A\"))");
    assert_eq!(error("'A"), "An operand is missing before '''.");
}

#[test]
fn each_operator_is_written_in_both_notations() {
    // Typed, then in logic notation and in technical notation.
    let written = [
        (r"!A", r"\lnot A", r"\overline{A}"),
        (r"!(A + B)", r"\overline{A \lor B}", r"\overline{A + B}"),
        (r"A and B", r"A \land B", r"A \cdot B"),
        (r"A or B", r"A \lor B", r"A + B"),
        (r"A xor B", r"A \oplus B", r"A \oplus B"),
        (r"A xnor B", r"A \leftrightarrow B", r"A \odot B"),
        (r"A nand B", r"A \uparrow B", r"\overline{A \cdot B}"),
        (r"A nor B", r"A \downarrow B", r"\overline{A + B}"),
        (r"\top \lor \bot", r"1 \lor 0", "1 + 0"),
    ];
    for (typed, logic, technical) in written {
        let expr = parse_expr(typed).unwrap();
        assert_eq!(expr.latex(Notation::Logic), logic, "{typed}");
        assert_eq!(expr.latex(Notation::Technical), technical, "{typed}");
    }
}

#[test]
fn each_operator_is_read_back_as_it_was_written() {
    let typed = [
        r"\lnot A", r"\overline{A \land B}", r"A \land B \land C", r"A \lor B \lor C", r"A \oplus B \oplus C",
        r"A \odot B", r"A \odot B \odot C", r"A \odot (B \odot C)", r"A \uparrow B", r"(A \uparrow B) \uparrow C",
        r"A \uparrow (B \uparrow C)", r"A \downarrow B", r"(A \downarrow B) \downarrow C", r"A \downarrow (B \downarrow C)",
        r"A \lor B \downarrow C \uparrow D", r"(A \lor B) \land (C \oplus D)", r"\overline{A \oplus B} \lor C", "1", "0",
    ];
    for latex in typed {
        let expr = parse_expr(latex).unwrap();
        let vars: Vec<String> = ["A", "B", "C", "D"].map(String::from).to_vec();
        let table = |e: &Expr| (0..16).map(|r| e.eval_row(&vars, r)).collect::<Vec<_>>();
        // Logic notation keeps every operator, so it is read back as the same expression.
        let logic = expr.latex(Notation::Logic);
        assert_eq!(parse_expr(&logic).unwrap(), expr, "{latex} → {logic}");
        // Technical notation writes NAND and NOR as overlines: the same function.
        let technical = expr.latex(Notation::Technical);
        assert_eq!(table(&parse_expr(&technical).unwrap()), table(&expr), "{latex} → {technical}");
    }
}

#[test]
fn an_xnor_of_three_is_written_as_the_negated_xor() {
    let gate = Expr::Xnor(vec![Expr::var("A"), Expr::var("B"), Expr::var("C")]);
    assert_eq!(gate.latex(Notation::Logic), r"\overline{A \oplus B \oplus C}");
    assert_eq!(gate.latex(Notation::Technical), r"\overline{A \oplus B \oplus C}");
    let abc = names("A B C");
    let back = parse_expr(&gate.latex(Notation::Logic)).unwrap();
    assert!((0..8).all(|r| back.eval_row(&abc, r) == gate.eval_row(&abc, r)));
}

/// Whether `a` and `b` have the same table over A, B, C.
fn equivalent(a: &str, b: &str) -> bool {
    ones_of(a, "A B C") == ones_of(b, "A B C")
}

#[test]
fn the_laws_of_boolean_algebra_hold() {
    let laws = [
        // Commutative.
        (r"A \land B", r"B \land A"), (r"A \lor B", r"B \lor A"), (r"A \oplus B", r"B \oplus A"),
        (r"A \odot B", r"B \odot A"), (r"A \uparrow B", r"B \uparrow A"), (r"A \downarrow B", r"B \downarrow A"),
        // Associative (XNOR of two is associative too; NAND and NOR are not, see below).
        (r"(A \land B) \land C", r"A \land (B \land C)"), (r"(A \lor B) \lor C", r"A \lor (B \lor C)"),
        (r"(A \oplus B) \oplus C", r"A \oplus (B \oplus C)"), (r"(A \odot B) \odot C", r"A \odot (B \odot C)"),
        // Distributive.
        (r"A \land (B \lor C)", r"A \land B \lor A \land C"), (r"A \lor B \land C", r"(A \lor B) \land (A \lor C)"),
        (r"A \land (B \oplus C)", r"A \land B \oplus A \land C"),
        // De Morgan.
        (r"\overline{A \land B}", r"\lnot A \lor \lnot B"), (r"\overline{A \lor B}", r"\lnot A \land \lnot B"),
        (r"\overline{A \land B \land C}", r"\lnot A \lor \lnot B \lor \lnot C"),
        // Absorption, idempotence, complement, involution.
        (r"A \lor A \land B", "A"), (r"A \land (A \lor B)", "A"), (r"A \land A", "A"), (r"A \lor A", "A"),
        (r"A \land \lnot A", "0"), (r"A \lor \lnot A", "1"), (r"\lnot \lnot A", "A"),
        // XOR and XNOR.
        (r"A \oplus B", r"A \lnot B \lor \lnot A B"), (r"A \oplus B", r"(A \lor B) \land \overline{A \land B}"),
        (r"A \odot B", r"\overline{A \oplus B}"), (r"A \odot B", r"A B \lor \lnot A \lnot B"),
        (r"A \oplus \lnot B", r"A \odot B"), (r"A \oplus A", "0"), (r"A \oplus 1", r"\lnot A"), (r"A \odot A", "1"),
        // NAND and NOR are the negated AND and OR.
        (r"A \uparrow B", r"\overline{A \land B}"), (r"A \downarrow B", r"\overline{A \lor B}"),
        (r"A \uparrow B", r"\lnot A \lor \lnot B"), (r"A \downarrow B", r"\lnot A \land \lnot B"),
    ];
    for (a, b) in laws {
        assert!(equivalent(a, b), "{a} = {b}");
    }
    assert!(!equivalent(r"(A \uparrow B) \uparrow C", r"A \uparrow (B \uparrow C)"));
    assert!(!equivalent(r"(A \downarrow B) \downarrow C", r"A \downarrow (B \downarrow C)"));
    assert!(!equivalent(r"A \lor (B \oplus C)", r"A \lor B \oplus A \lor C"));
}

#[test]
fn nand_alone_and_nor_alone_build_every_operator() {
    let nand = [
        (r"\lnot A", r"A \uparrow A"),
        (r"A \land B", r"(A \uparrow B) \uparrow (A \uparrow B)"),
        (r"A \lor B", r"(A \uparrow A) \uparrow (B \uparrow B)"),
        (r"A \oplus B", r"(A \uparrow (A \uparrow B)) \uparrow (B \uparrow (A \uparrow B))"),
        (r"A \downarrow B", r"((A \uparrow A) \uparrow (B \uparrow B)) \uparrow ((A \uparrow A) \uparrow (B \uparrow B))"),
        ("1", r"A \uparrow (A \uparrow A)"),
    ];
    let nor = [
        (r"\lnot A", r"A \downarrow A"),
        (r"A \lor B", r"(A \downarrow B) \downarrow (A \downarrow B)"),
        (r"A \land B", r"(A \downarrow A) \downarrow (B \downarrow B)"),
        (r"A \odot B", r"(A \downarrow (A \downarrow B)) \downarrow (B \downarrow (A \downarrow B))"),
        (r"A \uparrow B", r"((A \downarrow A) \downarrow (B \downarrow B)) \downarrow ((A \downarrow A) \downarrow (B \downarrow B))"),
        ("0", r"A \downarrow (A \downarrow A)"),
    ];
    for (operator, built) in nand.iter().chain(&nor) {
        assert!(equivalent(operator, built), "{operator} = {built}");
    }
}

const GATES: [GateType; 8] =
    [GateType::And, GateType::Or, GateType::Not, GateType::Nand, GateType::Nor, GateType::Xor, GateType::Xnor, GateType::Buffer];

/// What gate `gate` gives for the input values `v`, as the textbooks define it.
fn gate_reference(gate: GateType, v: &[bool]) -> bool {
    match gate {
        GateType::And => v.iter().all(|b| *b),
        GateType::Or => v.iter().any(|b| *b),
        GateType::Not => !v[0],
        GateType::Nand => !v.iter().all(|b| *b),
        GateType::Nor => !v.iter().any(|b| *b),
        GateType::Xor => odd(v),
        GateType::Xnor => !odd(v),
        GateType::Buffer => v[0],
    }
}

/// One gate with `n` inputs, switched by the inputs A, B, … on nets 1 to n, its output f on net 100.
fn one_gate(gate: GateType, n: usize) -> Netlist {
    let mut elements: Vec<Element> = (0..n).map(|k| {
        let name = ((b'A' + k as u8) as char).to_string();
        Element::input(&name, &name, k as u32 + 1)
    }).collect();
    let nets: Vec<u32> = (1..=n as u32).collect();
    elements.push(Element::gate("G1", gate, &nets, 100));
    elements.push(Element::output("f", "f", 100));
    Netlist { elements }
}

#[test]
fn each_gate_has_its_input_counts() {
    let counts: Vec<(GateType, (usize, usize))> = GATES.iter().map(|g| (*g, g.inputs())).collect();
    assert_eq!(counts, [
        (GateType::And, (2, 8)), (GateType::Or, (2, 8)), (GateType::Not, (1, 1)), (GateType::Nand, (2, 8)),
        (GateType::Nor, (2, 8)), (GateType::Xor, (2, 8)), (GateType::Xnor, (2, 8)), (GateType::Buffer, (1, 1)),
    ]);
    let names: Vec<&str> = GATES.iter().map(|g| g.name()).collect();
    assert_eq!(names, ["AND", "OR", "NOT", "NAND", "NOR", "XOR", "XNOR", "Buffer"]);
}

#[test]
fn each_gate_evaluates_every_row_of_every_input_count() {
    for gate in GATES {
        let (low, high) = gate.inputs();
        for n in low..=high {
            for row in 0..1 << n {
                let v = bits(row, n);
                assert_eq!(gate.eval(&v), gate_reference(gate, &v), "{} {v:?}", gate.name());
            }
        }
    }
}

#[test]
fn each_gate_in_a_circuit_gives_its_table() {
    for gate in GATES {
        let (low, high) = gate.inputs();
        for n in low..=high {
            let circuit = one_gate(gate, n).check().unwrap_or_else(|e| panic!("{} of {n}: {e:?}", gate.name()));
            for row in 0..1 << n {
                assert_eq!(circuit.output_values(row), [gate_reference(gate, &bits(row, n))], "{} of {n}, row {row}", gate.name());
            }
        }
    }
}

#[test]
fn each_gate_traced_back_is_its_operator() {
    let (a, b, c) = (|| Expr::var("A"), || Expr::var("B"), || Expr::var("C"));
    let traced = |gate: GateType, n: usize| one_gate(gate, n).check().unwrap().expr(0);
    assert_eq!(traced(GateType::Buffer, 1), a());
    assert_eq!(traced(GateType::Not, 1), Expr::negation(a()));
    assert_eq!(traced(GateType::And, 3), Expr::And(vec![a(), b(), c()]));
    assert_eq!(traced(GateType::Or, 3), Expr::Or(vec![a(), b(), c()]));
    assert_eq!(traced(GateType::Xor, 3), Expr::Xor(vec![a(), b(), c()]));
    assert_eq!(traced(GateType::Xnor, 3), Expr::Xnor(vec![a(), b(), c()]));
    assert_eq!(traced(GateType::Nand, 2), Expr::Nand(Box::new(a()), Box::new(b())));
    assert_eq!(traced(GateType::Nor, 2), Expr::Nor(Box::new(a()), Box::new(b())));
    // NAND and NOR of more than two are not chains: they become the negated AND and OR.
    assert_eq!(traced(GateType::Nand, 3), Expr::negation(Expr::And(vec![a(), b(), c()])));
    assert_eq!(traced(GateType::Nor, 3), Expr::negation(Expr::Or(vec![a(), b(), c()])));
    // Every traced expression has the gate's table, and so does its LaTeX read back.
    for gate in GATES {
        let (low, high) = gate.inputs();
        for n in low..=high {
            let vars: Vec<String> = (0..n).map(|k| ((b'A' + k as u8) as char).to_string()).collect();
            let expr = traced(gate, n);
            let back = parse_expr(&expr.latex(Notation::Logic)).unwrap();
            for row in 0..1 << n {
                let expected = gate_reference(gate, &bits(row, n));
                assert_eq!(expr.eval_row(&vars, row), expected, "{} of {n}, row {row}", gate.name());
                assert_eq!(back.eval_row(&vars, row), expected, "{} of {n} read back, row {row}", gate.name());
            }
        }
    }
}

#[test]
fn a_gate_with_too_few_or_too_many_inputs_is_an_error() {
    for gate in GATES {
        let (low, high) = gate.inputs();
        for n in [low - 1, high + 1] {
            let issues = one_gate(gate, n).check().unwrap_err();
            let expected = if low == high {
                format!("{} has {low} inputs, not {n}.", gate.name())
            } else {
                format!("{} has {low} to {high} inputs, not {n}.", gate.name())
            };
            assert!(issues.iter().any(|i| i.message == expected && i.elements == ["G1"]), "{} of {n}: {issues:?}", gate.name());
        }
    }
}

#[test]
fn a_gate_on_one_net_twice_or_on_constants_works_as_its_table_says() {
    // A NAND with both inputs on A is a NOT; a NOR too.
    for gate in [GateType::Nand, GateType::Nor] {
        let netlist = Netlist { elements: vec![
            Element::input("A", "A", 1),
            Element::gate("G1", gate, &[1, 1], 2),
            Element::output("f", "f", 2),
        ] };
        let circuit = netlist.check().unwrap();
        assert_eq!((circuit.output_values(0), circuit.output_values(1)), (vec![true], vec![false]), "{}", gate.name());
    }
    // An XOR with a constant 1 is a NOT, an XNOR with a 1 a buffer.
    for (gate, inverts) in [(GateType::Xor, true), (GateType::Xnor, false)] {
        let netlist = Netlist { elements: vec![
            Element::input("A", "A", 1),
            Element::constant("K", true, 2),
            Element::gate("G1", gate, &[1, 2], 3),
            Element::output("f", "f", 3),
        ] };
        let circuit = netlist.check().unwrap();
        assert_eq!(circuit.output_values(0), [inverts], "{}", gate.name());
        assert_eq!(circuit.output_values(1), [!inverts], "{}", gate.name());
    }
}

/// The response of `api::logic` to a scene given as JSON.
fn logic_api(scene: serde_json::Value) -> serde_json::Value {
    let request: quantus_core::api::LogicRequest = serde_json::from_value(serde_json::json!({ "scene": scene, "task": null })).unwrap();
    let response = quantus_core::api::logic(&quantus_core::settings::Settings::default(), &request).unwrap();
    serde_json::to_value(&response).unwrap()
}

#[test]
fn the_api_gives_the_table_of_each_operator_typed() {
    let typed = [
        (r"f = \lnot A", vec!["A"], vec!["1", "0"]),
        (r"f = A \land B", vec!["A", "B"], vec!["0", "0", "0", "1"]),
        (r"f = A \lor B", vec!["A", "B"], vec!["0", "1", "1", "1"]),
        (r"f = A \oplus B", vec!["A", "B"], vec!["0", "1", "1", "0"]),
        (r"f = A \odot B", vec!["A", "B"], vec!["1", "0", "0", "1"]),
        (r"f = A \uparrow B", vec!["A", "B"], vec!["1", "1", "1", "0"]),
        (r"f = A \downarrow B", vec!["A", "B"], vec!["1", "0", "0", "0"]),
    ];
    for (latex, inputs, table) in typed {
        let response = logic_api(serde_json::json!({ "outputs": [{ "source": { "kind": "expression", "latex": latex } }] }));
        assert_eq!(response["errors"], serde_json::json!([]), "{latex}");
        assert_eq!(response["inputs"], serde_json::json!(inputs), "{latex}");
        assert_eq!(response["outputs"][0]["table"], serde_json::json!(table), "{latex}");
    }
}

#[test]
fn the_api_gives_the_table_of_each_gate_drawn() {
    for (gate, n) in [("and", 2), ("or", 2), ("not", 1), ("nand", 2), ("nor", 2), ("xor", 3), ("xnor", 3), ("buffer", 1)] {
        let mut elements: Vec<serde_json::Value> = (0..n).map(|k| {
            let name = ((b'A' + k as u8) as char).to_string();
            serde_json::json!({ "id": format!("S{k}"), "kind": "input", "name": name, "output": k + 1 })
        }).collect();
        elements.push(serde_json::json!({ "id": "G1", "kind": "gate", "gate": gate, "inputs": (1..=n).collect::<Vec<_>>(), "output": 100 }));
        elements.push(serde_json::json!({ "id": "L1", "kind": "output", "name": "f", "inputs": [100] }));
        let response = logic_api(serde_json::json!({ "outputs": [], "circuit": { "elements": elements } }));
        assert_eq!(response["errors"], serde_json::json!([]), "{gate}");
        let gate_type: GateType = serde_json::from_value(serde_json::json!(gate)).unwrap();
        let table: Vec<&str> = (0..1 << n).map(|row| if gate_reference(gate_type, &bits(row, n)) { "1" } else { "0" }).collect();
        assert_eq!(response["outputs"][0]["table"], serde_json::json!(table), "{gate}");
    }
}
