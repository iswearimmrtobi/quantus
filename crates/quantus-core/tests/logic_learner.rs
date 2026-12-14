//! The checks of a learner's expression, terms and Quine–McCluskey table (§6.8).

use serde_json::{json, Value};

fn task(latex: &str, task: Value) -> Value {
    let request: quantus_core::api::LogicRequest = serde_json::from_value(json!({
        "scene": { "inputs": ["a", "b", "c"], "outputs": [{ "name": "f", "source": { "kind": "expression", "latex": latex } }] },
        "task": task,
    }))
    .unwrap();
    let response = serde_json::to_value(quantus_core::api::logic(&quantus_core::settings::Settings::default(), &request).unwrap()).unwrap();
    let task = response["task"].clone();
    assert_eq!(task["error"], Value::Null, "{task}");
    task
}

const F: &str = r"a \land b \lor \lnot a \land c";

fn expression(typed: &str, form: &str) -> Value {
    task(F, json!({ "kind": "checkExpression", "output": "f", "latex": typed, "form": form }))
}

fn holds(typed: &str, form: &str) -> (bool, bool) {
    let r = expression(typed, form);
    (r["equal"].as_bool().unwrap(), r["formOk"].as_bool().unwrap())
}

#[test]
fn an_expression_is_checked_for_the_function_and_the_form_asked() {
    assert_eq!(holds(F, "any"), (true, true));
    assert_eq!(holds(F, "dnf"), (true, true));
    assert_eq!(holds(F, "minimalDnf"), (true, true));
    assert_eq!(holds(F, "canonicalDnf"), (true, false));
    assert_eq!(holds(F, "knf"), (true, false));
    assert_eq!(holds(F, "nandOnly"), (true, false));
    let canonical = r"\lnot a \land \lnot b \land c \lor \lnot a \land b \land c \lor a \land b \land \lnot c \lor a \land b \land c";
    assert_eq!(holds(canonical, "canonicalDnf"), (true, true));
    assert_eq!(holds(canonical, "minimalDnf"), (true, false));
    assert_eq!(holds(r"\sum m(1, 3, 6, 7)", "canonicalDnf"), (true, true));
    assert_eq!(holds(r"\prod M(0, 2, 4, 5)", "canonicalKnf"), (true, true));
    assert_eq!(holds(r"\prod M(0, 2, 4, 5)", "canonicalDnf"), (true, false));
    let knf = r"(a \lor c) \land (\lnot a \lor b)";
    assert_eq!(holds(knf, "minimalKnf"), (true, true));
    assert_eq!(holds(knf, "canonicalKnf"), (true, false));
    let nand = r"\overline{\overline{a \land b} \land \overline{\overline{a} \land c}}";
    assert_eq!(holds(nand, "nandOnly"), (true, true));
    assert_eq!(holds(nand, "norOnly"), (true, false));
    let nor = r"\overline{\overline{a \lor c} \lor \overline{\overline{a} \lor b}}";
    assert_eq!(holds(nor, "norOnly"), (true, true));
    // Wrong: the rows where it differs.
    let wrong = expression(r"a \land b", "dnf");
    assert_eq!(wrong["equal"], json!(false));
    assert_eq!(wrong["rows"], json!([1, 3]));
    assert!(expression(canonical, "minimalDnf")["formNote"].as_str().unwrap().contains("not minimal"));
}

#[test]
fn an_implication_arrow_is_in_no_form_but_any() {
    // a → b is read as ¬a ∨ b, a DNF; written with the arrow it is none.
    let arrow = r"a \rightarrow b";
    let without = r"\lnot a \lor b";
    let g = |typed: &str, form: &str| task(without, json!({ "kind": "checkExpression", "output": "f", "latex": typed, "form": form }));
    assert_eq!((g(arrow, "any")["equal"].clone(), g(arrow, "any")["formOk"].clone()), (json!(true), json!(true)));
    assert_eq!(g(without, "dnf")["formOk"], json!(true));
    let refused = g(arrow, "dnf");
    assert_eq!((refused["equal"].clone(), refused["formOk"].clone()), (json!(true), json!(false)));
    assert!(refused["formNote"].as_str().unwrap().contains("implication"), "{refused}");
}

#[test]
fn an_expression_has_its_cost_in_gates() {
    let cost = &expression(F, "any")["cost"];
    assert_eq!(cost, &json!({ "gates": 3, "gateInputs": 6, "inverters": 1, "levels": 2, "levelsWithInverters": 3 }));
    let nand = &expression(r"\overline{\overline{a \land b} \land \overline{\overline{a} \land c}}", "any")["cost"];
    assert_eq!((nand["gates"].as_u64(), nand["gateInputs"].as_u64(), nand["inverters"].as_u64()), (Some(3), Some(6), Some(1)));
}

fn terms(latex: &str, asked: &str, form: &str, given: &[&str]) -> Value {
    task(latex, json!({ "kind": "checkTerms", "output": "f", "form": form, "asked": asked, "terms": given }))
}

fn faults(r: &Value) -> Vec<Value> {
    r["termChecks"].as_array().unwrap().iter().map(|t| t["fault"].clone()).collect()
}

#[test]
fn a_set_of_terms_is_checked_as_asked() {
    // The primes of f: ¬a c, b c, a b; essential ¬a c and a b.
    let r = terms(F, "primes", "dnf", &[r"\lnot a \land c", "-11", r"a \land b"]);
    assert_eq!((r["equal"].as_bool(), faults(&r)), (Some(true), vec![Value::Null; 3]));
    let r = terms(F, "primes", "dnf", &[r"a \land b \land c", r"a", r"a \land b", "11-"]);
    assert_eq!(faults(&r), vec![json!("notPrime"), json!("notImplicant"), Value::Null, json!("duplicate")]);
    let missing: Vec<&str> = r["terms"].as_array().unwrap().iter().map(|t| t["pattern"].as_str().unwrap()).collect();
    assert_eq!(missing, ["0-1", "-11"]);
    assert_eq!(terms(F, "essentials", "dnf", &["0-1", "11-"])["equal"], json!(true));
    assert_eq!(faults(&terms(F, "essentials", "dnf", &["-11"])), vec![json!("notEssential")]);
    assert_eq!(terms(F, "implicants", "dnf", &["011", "11-"])["equal"], json!(true));
    // A cover: right and minimal, right with a term too many, or leaving a 1 open.
    let r = terms(F, "cover", "dnf", &["0-1", "11-"]);
    assert_eq!((r["equal"].as_bool(), r["minimal"].as_bool()), (Some(true), Some(true)));
    let r = terms(F, "cover", "dnf", &["0-1", "-11", "11-"]);
    assert_eq!((r["equal"].as_bool(), r["minimal"].as_bool()), (Some(true), Some(false)));
    assert_eq!(terms(F, "cover", "dnf", &["0-1"])["uncovered"], json!([6, 7]));
    // The KNF's sums over the 0s: the primes a ∨ c, b ∨ c, ¬a ∨ b; the first and last a cover.
    assert_eq!(terms(F, "primes", "knf", &[r"a \lor c", r"b \lor c", r"\lnot a \lor b"])["equal"], json!(true));
    let r = terms(F, "cover", "knf", &[r"a \lor c", r"\lnot a \lor b"]);
    assert_eq!((r["equal"].as_bool(), r["minimal"].as_bool()), (Some(true), Some(true)));
}

#[test]
fn a_cyclic_function_has_no_essentials() {
    let cyclic = r"\sum m(0, 1, 2, 5, 6, 7)";
    assert_eq!(terms(cyclic, "essentials", "dnf", &[])["equal"], json!(true));
    assert_eq!(terms(cyclic, "primes", "dnf", &["00-", "0-0", "-01", "-10", "1-1", "11-"])["equal"], json!(true));
}

#[test]
fn a_quine_mccluskey_table_is_checked_round_by_round() {
    // f = Σ m(1, 3, 6, 7): round 1 the minterms 1 | 3, 6 | 7, all ticked; round 2 0-1, -11, 11-.
    let right = json!([
        [{ "pattern": "001", "group": 1, "combined": true }, { "pattern": "011", "group": 2, "combined": true }, { "pattern": "110", "group": 2, "combined": true }, { "pattern": "111", "group": 3, "combined": true }],
        [{ "pattern": "0-1", "group": 1, "combined": false }, { "pattern": "-11", "group": 2, "combined": false }, { "pattern": "11-", "group": 2, "combined": false }],
    ]);
    let r = task(F, json!({ "kind": "checkTable", "output": "f", "rounds": right }));
    assert_eq!(r["equal"], json!(true), "{r}");
    let wrong = json!([
        [{ "pattern": "001", "group": 1, "combined": false }, { "pattern": "011", "group": 1, "combined": true }, { "pattern": "111", "group": 3, "combined": true }, { "pattern": "101", "combined": true }],
    ]);
    let r = task(F, json!({ "kind": "checkTable", "output": "f", "rounds": wrong }));
    assert_eq!(r["equal"], json!(false));
    let first = &r["rounds"][0];
    assert_eq!((&first["ticks"], &first["groups"], &first["missing"], &first["extra"]), (&json!(["001"]), &json!(["011"]), &json!(["110"]), &json!(["101"])));
    assert_eq!(r["rounds"][1]["missing"], json!(["0-1", "-11", "11-"]));
}

#[test]
fn minimal_forms_carry_their_gate_cost() {
    let request: quantus_core::api::LogicRequest = serde_json::from_value(json!({ "scene": { "outputs": [{ "source": { "kind": "expression", "latex": F } }] } })).unwrap();
    let response = serde_json::to_value(quantus_core::api::logic(&quantus_core::settings::Settings::default(), &request).unwrap()).unwrap();
    assert_eq!(response["outputs"][0]["minimal"]["dnf"][0]["gates"]["gateInputs"], json!(6));
}
