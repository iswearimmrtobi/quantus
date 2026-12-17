//! The expression dialect of lessons written as data: parsing, the names read, and evaluation.

use quantus_core::api::{self, ExpressionRequest, ExpressionResponse, ExpressionValue, WordUse};
use quantus_core::settings::Settings;
use serde_json::{json, Map, Value as Json};

fn values(values: Json) -> Option<Map<String, Json>> {
    Some(values.as_object().expect("an object").clone())
}

fn run(expression: &str, given: Json) -> Result<ExpressionResponse, api::ApiError> {
    let request = ExpressionRequest { expression: expression.into(), values: values(given), ..Default::default() };
    api::expression(&Settings::default(), &request)
}

fn value(expression: &str, given: Json) -> ExpressionValue {
    run(expression, given).unwrap_or_else(|e| panic!("{expression}: {e}")).value.expect("a value")
}

/// The exact result, `8/7`.
fn exact(expression: &str, given: Json) -> String {
    match value(expression, given) {
        ExpressionValue::Number { exact: Some(exact), .. } => exact,
        other => panic!("{expression}: not an exact number: {other:?}"),
    }
}

fn number(expression: &str, given: Json) -> String {
    match value(expression, given) {
        ExpressionValue::Number { number, .. } => number,
        other => panic!("{expression}: not a number: {other:?}"),
    }
}

fn error(expression: &str, given: Json) -> api::ApiError {
    match run(expression, given) {
        Ok(response) => panic!("{expression}: no error, but {response:?}"),
        Err(error) => error,
    }
}

fn parsed(expression: &str, words: &[&str]) -> ExpressionResponse {
    let request = ExpressionRequest {
        expression: expression.into(),
        words: words.iter().map(|w| w.to_string()).collect(),
        ..Default::default()
    };
    api::expression(&Settings::default(), &request).unwrap_or_else(|e| panic!("{expression}: {e}"))
}

#[test]
fn arithmetic_is_exact() {
    assert_eq!(exact("12 / 10.5", json!({})), "8/7");
    assert_eq!(exact("100 * 0.07 * 3", json!({})), "21");
    assert_eq!(exact("0.1 + 0.2 == 0.3", json!({})), "1");
    assert_eq!(exact("4.7e3 + 1e-3", json!({})), "4700001/1000");
    assert_eq!(exact("u / i * 1000", json!({ "u": 12, "i": 250 })), "48");
}

#[test]
fn precedence_and_brackets() {
    assert_eq!(exact("1 + 2 * 3", json!({})), "7");
    assert_eq!(exact("(1 + 2) * 3", json!({})), "9");
    assert_eq!(exact("-2^2", json!({})), "-4");
    assert_eq!(exact("2^3^2", json!({})), "512");
    assert_eq!(exact("10^-3", json!({})), "1/1000");
    assert_eq!(exact("8 / 4 / 2", json!({})), "1");
    assert_eq!(exact("1 - 2 - 3", json!({})), "-4");
}

#[test]
fn comparisons_and_logic_give_flags() {
    assert_eq!(exact("1 < 2", json!({})), "1");
    assert_eq!(exact("2 <= 1", json!({})), "0");
    assert_eq!(exact("u > 5 and u < 50", json!({ "u": 12 })), "1");
    assert_eq!(exact("u > 50 or u == 12", json!({ "u": 12 })), "1");
    assert_eq!(exact("not u != 12", json!({ "u": 12 })), "1");
    assert_eq!(exact("1 + 1 == 2 and not 0", json!({})), "1");
    assert_eq!(exact("flag + 1", json!({ "flag": true })), "2");
    // `and` stops at a false left side, so the right one may divide by zero there.
    assert_eq!(exact("x != 0 and 1 / x > 2", json!({ "x": 0 })), "0");
}

#[test]
fn the_functions() {
    assert_eq!(exact("sqrt(16)", json!({})), "4");
    assert_eq!(exact("abs(-2.5)", json!({})), "5/2");
    assert_eq!(exact("min(3, 1, 2)", json!({})), "1");
    assert_eq!(exact("max(3, 1, 2)", json!({})), "3");
    assert_eq!(exact("round(2.5)", json!({})), "3");
    assert_eq!(exact("round(-2.5)", json!({})), "-3");
    assert_eq!(exact("round(3.14159, 2)", json!({})), "157/50");
    assert_eq!(exact("round(1234, -2)", json!({})), "1200");
    assert_eq!(exact("floor(-1.5)", json!({})), "-2");
    assert_eq!(exact("ceil(1.2)", json!({})), "2");
    assert_eq!(exact("log(1)", json!({})), "0");
    assert_eq!(exact("exp(0)", json!({})), "1");
    assert_eq!(exact("sin(0) + cos(0)", json!({})), "1");
    assert_eq!(number("log(10)", json!({})), "2.302585092994045684");
    assert_eq!(number("sqrt(2)", json!({})), "1.4142135623730950488");
    assert_eq!(exact("floor(sqrt(2) * 100)", json!({})), "141");
    assert_eq!(exact("sqrt(2)^2 == 2", json!({})), "1");
    assert_eq!(exact("sqrt(2) < 1.415", json!({})), "1");
}

#[test]
fn an_irrational_result_keeps_its_root_in_latex() {
    match value("sqrt(12)", json!({})) {
        ExpressionValue::Number { exact, latex, .. } => {
            assert_eq!(exact, None);
            assert_eq!(latex.as_deref(), Some("2\\sqrt{3}"));
        }
        other => panic!("{other:?}"),
    }
    match value("12 / 10.5", json!({})) {
        ExpressionValue::Number { latex, .. } => assert_eq!(latex.as_deref(), Some("\\frac{8}{7}")),
        other => panic!("{other:?}"),
    }
}

#[test]
fn exact_values_pass_back_in() {
    assert_eq!(exact("r * 7", json!({ "r": "8/7" })), "8");
    assert_eq!(exact("r + 1", json!({ "r": "-0.5" })), "1/2");
}

#[test]
fn fields_and_item_lists() {
    let given = json!({
        "u": 230,
        "material": { "rho": 0.0178, "alpha": 0.0039 },
        "devices": [{ "id": "kettle", "p": 2000 }, { "id": "radio", "p": 20 }],
        "i": [2, 0.5, 0.25],
        "item": { "id": "kettle", "p": 2000 },
    });
    assert_eq!(exact("material.rho * 1000", given.clone()), "89/5");
    assert_eq!(exact("sum(i)", given.clone()), "11/4");
    assert_eq!(exact("count(i)", given.clone()), "3");
    assert_eq!(exact("sum(devices.p) / u", given.clone()), "202/23");
    assert_eq!(exact("max(devices.p)", given.clone()), "2000");
    assert_eq!(exact("item.p / u", given.clone()), "200/23");
    assert_eq!(
        value("devices.p", given),
        ExpressionValue::List {
            items: vec![
                ExpressionValue::Number { number: "2000".into(), exact: Some("2000".into()), latex: Some("2000".into()) },
                ExpressionValue::Number { number: "20".into(), exact: Some("20".into()), latex: Some("20".into()) },
            ]
        }
    );
}

#[test]
fn words_are_compared_with_words() {
    let given = json!({ "asks": "r", "i": 0.5, "scenario": { "id": "rear-window", "load": { "resistance": 4.7 } } });
    assert_eq!(exact("asks == r", given.clone()), "1");
    // Next to a word, a bare name is a word, even where a value of that name exists.
    assert_eq!(exact("asks == i", given.clone()), "0");
    assert_eq!(exact("asks != i", given.clone()), "1");
    assert_eq!(exact("i == asks", given.clone()), "0");
    assert_eq!(exact("scenario == 'rear-window'", given.clone()), "1");
    assert_eq!(exact("'rear-window' == scenario", given.clone()), "1");
    assert_eq!(exact("scenario.load.resistance * 10", given.clone()), "47");
    assert_eq!(value("scenario", given.clone()), ExpressionValue::Word { word: "rear-window".into() });
    assert_eq!(value("asks", given), ExpressionValue::Word { word: "r".into() });
}

#[test]
fn parsing_names_what_is_read() {
    let response = parsed("sum(p) / u + material.rho * 2 > 3 and asks == r", &["asks"]);
    assert_eq!(response.names, ["p", "u", "material.rho", "asks"]);
    assert_eq!(response.words, [WordUse { name: "asks".into(), word: "r".into() }]);
    assert_eq!(response.value, None);

    let response = parsed("scenario == 'rear-window' or scenario == short", &[]);
    assert_eq!(response.names, ["scenario", "short"]);
    assert_eq!(response.words, [WordUse { name: "scenario".into(), word: "rear-window".into() }]);

    let response = parsed("scenario == short", &["scenario"]);
    assert_eq!(response.names, ["scenario"]);
    assert_eq!(response.words, [WordUse { name: "scenario".into(), word: "short".into() }]);
}

#[test]
fn errors_point_at_their_place() {
    let cases: [(&str, Json, &str, (usize, usize)); 16] = [
        ("u +", json!({}), "ends too early", (3, 3)),
        ("(u + 1", json!({}), "not closed", (0, 1)),
        ("u + 1)", json!({ "u": 1 }), "closes none", (5, 6)),
        ("u $ 1", json!({}), "'$' does not belong here", (2, 3)),
        ("1 < u < 3", json!({}), "cannot be chained", (6, 7)),
        ("tan(1)", json!({}), "no function 'tan'", (0, 3)),
        ("sqrt(1, 2)", json!({}), "sqrt takes one argument", (0, 10)),
        ("u * 2", json!({}), "no value 'u'", (0, 1)),
        ("material.mu", json!({ "material": { "rho": 1 } }), "'material' has no field 'mu'", (0, 11)),
        ("1 / (u - 2)", json!({ "u": 2 }), "Division by zero", (0, 11)),
        ("sqrt(-4)", json!({}), "not a real number", (0, 8)),
        ("i * 2", json!({ "i": [1, 2] }), "'i' is a list", (0, 1)),
        ("asks + 1", json!({ "asks": "r" }), "'asks' is a word", (0, 4)),
        ("'a' + 1", json!({}), "in quotes", (0, 3)),
        ("asks == 3", json!({ "asks": "r" }), "'3' must be a word", (8, 9)),
        ("round(1.5, 0.5)", json!({}), "whole number of decimals", (11, 14)),
    ];
    for (expression, given, message, (start, end)) in cases {
        let error = error(expression, given);
        assert!(error.error.contains(message), "{expression}: {}", error.error);
        let span = error.span.unwrap_or_else(|| panic!("{expression}: no span"));
        assert_eq!((span.start, span.end), (start, end), "{expression}");
    }
}

#[test]
fn only_the_dialect() {
    for expression in ["u = 3", "a; b", "x => 1", "[1, 2]", "f(x)", "u.(1)", "and", "\"word\""] {
        assert!(run(expression, json!({ "u": 1, "x": 1 })).is_err(), "{expression} was read");
    }
}

#[test]
fn errors_come_in_german() {
    let settings = Settings { language: quantus_core::settings::Language::De, ..Default::default() };
    let request = ExpressionRequest { expression: "u * 2".into(), values: values(json!({})), ..Default::default() };
    let error = api::expression(&settings, &request).unwrap_err();
    assert_eq!(error.error, "Es gibt keinen Wert „u“.");
}
