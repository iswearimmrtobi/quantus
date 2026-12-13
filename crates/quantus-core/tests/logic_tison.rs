//! Tison's method: the prime implicants by consensus, against Quine–McCluskey.

use quantus_core::logic::minimise::QuineMcCluskey;
use quantus_core::logic::tison::{consensus, covers, Tison};
use quantus_core::logic::{rows_of, set_bit, Bits, Pattern};

fn p(text: &str) -> Pattern {
    let n = text.len();
    let (mut value, mut mask) = (0u8, 0u8);
    for (k, c) in text.chars().enumerate() {
        let bit = 1u8 << (n - 1 - k);
        match c {
            '1' => value |= bit,
            '-' => mask |= bit,
            _ => {}
        }
    }
    Pattern { value, mask }
}

fn texts(patterns: &[Pattern], arity: usize) -> Vec<String> {
    patterns.iter().map(|t| t.text(arity)).collect()
}

#[test]
fn the_consensus_of_two_terms_is_the_product_of_their_other_literals() {
    // a b, ¬a c over a gives b c.
    assert_eq!(consensus(p("11-"), p("0-1"), 0b100), Some(p("-11")));
    // A second clash: no consensus.
    assert_eq!(consensus(p("11-"), p("00-"), 0b100), None);
    // The variable in only one of them: none.
    assert_eq!(consensus(p("1--"), p("-1-"), 0b100), None);
    assert!(covers(p("1--"), p("1-0")));
    assert!(!covers(p("1-0"), p("1--")));
}

#[test]
fn tison_finds_the_prime_implicants_round_by_round() {
    // a b ¬c + a c + ¬a b: one round per variable, the primes as Quine–McCluskey finds them.
    let start = [p("110"), p("1-1"), p("01-")];
    let tison = Tison::of(3, &start);
    assert_eq!(tison.rounds.len(), 3);
    let mut ones: Bits = [0; 4];
    for t in &start {
        for row in t.rows(3) {
            set_bit(&mut ones, row, true);
        }
    }
    let qmc = QuineMcCluskey::of(3, &ones, &[0; 4]);
    assert_eq!(texts(&tison.primes, 3), texts(&qmc.primes, 3));
}

fn function_rows(code: usize) -> (Bits, Bits) {
    // Each of the 8 rows 0, 1 or – by the base-3 digits of `code`.
    let (mut ones, mut dont_cares) = ([0u64; 4], [0u64; 4]);
    let mut rest = code;
    for row in 0..8 {
        match rest % 3 {
            1 => set_bit(&mut ones, row, true),
            2 => set_bit(&mut dont_cares, row, true),
            _ => {}
        }
        rest /= 3;
    }
    (ones, dont_cares)
}

#[test]
fn tison_agrees_with_quine_mccluskey_on_every_function_of_three_inputs() {
    for code in 0..3usize.pow(8) {
        let (ones, dont_cares) = function_rows(code);
        let qmc = QuineMcCluskey::of(3, &ones, &dont_cares);
        // From the canonical DNF with the don't cares.
        let minterms: Vec<Pattern> = rows_of(&ones).chain(rows_of(&dont_cares)).map(Pattern::minterm).collect();
        assert_eq!(texts(&Tison::of(3, &minterms).primes, 3), texts(&qmc.primes, 3), "function {code} from its minterms");
        // From the prime implicants themselves, and from any DNF of them with the minterms in
        // another order: the same primes.
        assert_eq!(texts(&Tison::of(3, &qmc.primes).primes, 3), texts(&qmc.primes, 3), "function {code} from its primes");
        let mut reversed = minterms.clone();
        reversed.reverse();
        assert_eq!(texts(&Tison::of(3, &reversed).primes, 3), texts(&qmc.primes, 3), "function {code} reversed");
    }
}

#[test]
fn tison_agrees_with_quine_mccluskey_on_four_inputs_from_a_dnf_of_pairs() {
    // Every function of 4 inputs given as the DNF of the pairs QMC's first round combines.
    for code in (0..1usize << 16).step_by(97) {
        let mut ones: Bits = [0; 4];
        for row in 0..16 {
            set_bit(&mut ones, row, code >> row & 1 == 1);
        }
        let qmc = QuineMcCluskey::of(4, &ones, &[0; 4]);
        let start: Vec<Pattern> = qmc.rounds.get(1).map(|r| r.terms().map(|t| t.pattern).collect()).unwrap_or_default();
        let start: Vec<Pattern> = if start.is_empty() { rows_of(&ones).map(Pattern::minterm).collect() } else {
            // The pairs, and the minterms no pair covers.
            let mut all = start.clone();
            all.extend(rows_of(&ones).filter(|row| !start.iter().any(|t| t.covers(*row))).map(Pattern::minterm));
            all
        };
        assert_eq!(texts(&Tison::of(4, &start).primes, 4), texts(&qmc.primes, 4), "function {code:016b}");
    }
}

#[test]
fn the_api_gives_tisons_primes_and_the_working() {
    let request: quantus_core::api::LogicRequest = serde_json::from_value(serde_json::json!({
        "scene": { "inputs": ["a", "b", "c"], "outputs": [{ "name": "f", "source": { "kind": "expression", "latex": r"a \land b \lor \lnot a \land c" } }] },
        "task": { "kind": "tison", "output": "f" },
    }))
    .unwrap();
    let response = serde_json::to_value(quantus_core::api::logic(&quantus_core::settings::Settings::default(), &request).unwrap()).unwrap();
    let task = &response["task"];
    assert_eq!(task["error"], serde_json::Value::Null);
    let patterns: Vec<&str> = task["terms"].as_array().unwrap().iter().map(|t| t["pattern"].as_str().unwrap()).collect();
    assert_eq!(patterns, ["0-1", "-11", "11-"]);
    let texts: Vec<&str> = task["worked"]["steps"].as_array().unwrap().iter().filter_map(|s| s["explanation"].as_str()).collect();
    assert!(texts.iter().any(|t| t.starts_with("Consensus over")), "{texts:?}");
}
