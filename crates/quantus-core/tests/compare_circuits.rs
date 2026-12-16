//! Two drawings compared as circuits: the same circuit in another layout, and each difference.

use quantus_core::api::{compare_circuits, CompareRequest, CompareResponse, Difference};
use quantus_core::settings::Settings;
use serde_json::{json, Value};

/// A part by ID, the kind from its first letter, with its value and its terminals in grid steps.
fn part(id: &str, value: &str, a: (i64, i64), b: (i64, i64)) -> Value {
    let (kind, key) = match &id[..1] {
        "V" => ("voltageSource", "u"),
        "W" => ("wire", ""),
        _ => ("resistor", "r"),
    };
    let mut part = json!({ "id": id, "kind": kind, "pa": { "x": a.0, "y": a.1 }, "pb": { "x": b.0, "y": b.1 } });
    if !key.is_empty() {
        part[key] = json!(value);
    }
    part
}

fn compare(reference: Vec<Value>, learner: Vec<Value>) -> CompareResponse {
    compare_at(reference, learner, json!([]))
}

fn compare_at(reference: Vec<Value>, learner: Vec<Value>, points: Value) -> CompareResponse {
    let request: CompareRequest = serde_json::from_value(json!({ "reference": reference, "learner": learner, "points": points })).unwrap();
    compare_circuits(&Settings::default(), &request).unwrap()
}

/// A 12 V source with 1 Ω and 5 Ω in series, in a square loop.
fn reference() -> Vec<Value> {
    vec![
        part("V1", "12V", (0, 0), (0, 4)),
        part("R1", "1\\Omega", (0, 0), (4, 0)),
        part("R2", "5\\Omega", (4, 0), (4, 4)),
        part("W1", "", (4, 4), (0, 4)),
    ]
}

#[test]
fn the_same_circuit_reshuffled_and_renamed_is_the_same() {
    // The resistors swapped round the loop, one turned, other names, wires of their own.
    let learner = vec![
        part("Vq", "12000mV", (10, 10), (10, 18)),
        part("Ra", "5\\Omega", (14, 14), (14, 10)),
        part("Rb", "1000m\\Omega", (14, 18), (14, 14)),
        part("W7", "", (10, 10), (14, 10)),
        part("W8", "", (10, 18), (14, 18)),
    ];
    let answer = compare(reference(), learner);
    assert_eq!(answer.difference, None);
    let mapping = answer.mapping.unwrap();
    assert_eq!(mapping["Vq"], "V1");
    assert_eq!(mapping["Ra"], "R2");
    assert_eq!(mapping["Rb"], "R1");
}

#[test]
fn names_a_part_missing_an_extra_one_and_another_value() {
    let mut fewer = reference();
    fewer.remove(2);
    fewer.push(part("W2", "", (4, 0), (4, 4)));
    assert_eq!(compare(reference(), fewer).difference, Some(Difference::Missing { part: "R2".into() }));

    let mut more = reference();
    more.push(part("R3", "2\\Omega", (0, 0), (4, 4)));
    assert_eq!(compare(reference(), more).difference, Some(Difference::Extra { part: "R3".into() }));

    let mut other = reference();
    other[2] = part("R2", "6\\Omega", (4, 0), (4, 4));
    assert_eq!(compare(reference(), other).difference, Some(Difference::Value { part: "R2".into(), reference: "R2".into() }));
}

#[test]
fn names_a_wrong_connection_and_a_source_turned_round() {
    // The two resistors in parallel instead of in series.
    let parallel = vec![
        part("V1", "12V", (0, 0), (0, 4)),
        part("R1", "1\\Omega", (4, 0), (4, 4)),
        part("R2", "5\\Omega", (8, 0), (8, 4)),
        part("W1", "", (0, 0), (8, 0)),
        part("W2", "", (0, 4), (8, 4)),
    ];
    assert!(matches!(compare(reference(), parallel).difference, Some(Difference::Connection { .. })));

    // Two sources in one loop: turning one makes them work against each other.
    let two = |u2: ((i64, i64), (i64, i64))| {
        vec![
            part("V1", "12V", (0, 0), (0, 4)),
            part("V2", "5V", u2.0, u2.1),
            part("R1", "1\\Omega", (0, 4), (4, 4)),
        ]
    };
    let aiding = two(((4, 4), (0, 0)));
    let opposing = two(((0, 0), (4, 4)));
    assert_eq!(compare(aiding.clone(), aiding.clone()).difference, None);
    assert!(matches!(compare(aiding, opposing).difference, Some(Difference::Connection { .. })));
}

#[test]
fn takes_series_parts_of_a_branch_in_any_order() {
    // A source feeding two branches: 1 Ω then 2 Ω, and 3 Ω.
    let branches = |first: &str, second: &str| {
        vec![
            part("V1", "12V", (0, 0), (0, 8)),
            part("Ra", first, (4, 0), (4, 4)),
            part("Rb", second, (4, 4), (4, 8)),
            part("R3", "3\\Omega", (8, 0), (8, 8)),
            part("W1", "", (0, 0), (8, 0)),
            part("W2", "", (0, 8), (8, 8)),
        ]
    };
    let answer = compare(branches("1\\Omega", "2\\Omega"), branches("2\\Omega", "1\\Omega"));
    assert_eq!(answer.difference, None);
    assert_eq!(answer.mapping.unwrap()["Ra"], "Rb");
}

#[test]
fn compares_a_drawing_with_open_ends() {
    // R2 not yet drawn: its wire ends in the air.
    let mut open = reference();
    open.remove(2);
    assert_eq!(compare(reference(), open).difference, Some(Difference::Missing { part: "R2".into() }));
}

#[test]
fn finds_the_points_of_the_reference_in_the_drawing() {
    let moved: Vec<Value> = reference()
        .into_iter()
        .map(|mut p| {
            for end in ["pa", "pb"] {
                p[end]["x"] = json!(p[end]["x"].as_i64().unwrap() + 10);
            }
            p
        })
        .collect();
    // The point between R1 and R2, and one on no node.
    let answer = compare_at(reference(), moved, json!([{ "x": 4, "y": 0 }, { "x": 9, "y": 9 }]));
    assert_eq!(answer.points, vec![Some(quantus_core::kirchhoff::Point::new(14, 0)), None]);
}

#[test]
fn a_resistor_by_its_rating_is_its_resistance() {
    // 6 V at 7.2 W is 5 Ω: the rating and the resistance are the same part.
    let mut rated = reference();
    rated[2] = json!({ "id": "R2", "kind": "resistor", "ratedU": "6V", "ratedP": "7.2W", "pa": { "x": 4, "y": 0 }, "pb": { "x": 4, "y": 4 } });
    assert_eq!(compare(reference(), rated.clone()).difference, None);
    assert_eq!(compare(rated, reference()).difference, None);

    let mut wrong = reference();
    wrong[2] = json!({ "id": "R2", "kind": "resistor", "ratedU": "6V", "ratedP": "6W", "pa": { "x": 4, "y": 0 }, "pb": { "x": 4, "y": 4 } });
    assert_eq!(compare(reference(), wrong).difference, Some(Difference::Value { part: "R2".into(), reference: "R2".into() }));
}

fn compare_open(reference: Vec<Value>, learner: Vec<Value>, open: &[&str]) -> CompareResponse {
    let request: CompareRequest = serde_json::from_value(json!({ "reference": reference, "learner": learner, "open": open })).unwrap();
    compare_circuits(&Settings::default(), &request).unwrap()
}

#[test]
fn an_open_part_may_be_drawn_with_any_value_or_none() {
    let mut empty = reference();
    empty[2] = part("R2", "", (4, 0), (4, 4));
    let answer = compare_open(reference(), empty.clone(), &["R2"]);
    assert_eq!(answer.difference, None);
    assert_eq!(answer.mapping.unwrap()["R2"], "R2");
    // With the series parts drawn in the other order too.
    let mut swapped = vec![part("V1", "12V", (0, 0), (0, 4)), part("R2", "", (0, 0), (4, 0)), part("R1", "1\\Omega", (4, 0), (4, 4)), part("W1", "", (4, 4), (0, 4))];
    assert_eq!(compare_open(reference(), swapped.clone(), &["R2"]).difference, None);
    swapped[2] = part("R1", "5\\Omega", (4, 0), (4, 4));
    swapped[1] = part("R2", "1\\Omega", (0, 0), (4, 0));
    assert_eq!(compare_open(reference(), swapped, &["R2"]).difference, None);

    assert_eq!(compare_open(reference(), reference(), &["R2"]).difference, None);

    // A value of the learner's own working, rounded or wrong, counts as none.
    let mut rounded = reference();
    rounded[2] = part("R2", "4.98\\Omega", (4, 0), (4, 4));
    let answer = compare_open(reference(), rounded, &["R2"]);
    assert_eq!(answer.difference, None);
    assert_eq!(answer.mapping.unwrap()["R2"], "R2");
}

#[test]
fn a_part_given_still_needs_its_value_beside_an_open_one() {
    let mut wrong = reference();
    wrong[1] = part("R1", "2\\Omega", (0, 0), (4, 0));
    assert_eq!(compare_open(reference(), wrong, &["R2"]).difference.map(|d| matches!(d, Difference::Value { .. })), Some(true));
}

#[test]
fn a_part_not_open_drawn_without_a_value_has_another_value() {
    let mut empty = reference();
    empty[2] = part("R2", "", (4, 0), (4, 4));
    assert_eq!(compare(reference(), empty.clone()).difference, Some(Difference::Value { part: "R2".into(), reference: "R2".into() }));
    assert_eq!(compare_open(reference(), empty, &["R1"]).difference, Some(Difference::Value { part: "R2".into(), reference: "R2".into() }));
}

#[test]
fn an_open_line_with_a_resistance_may_be_drawn_as_a_resistor() {
    let line = json!({ "id": "L1", "kind": "wire", "material": "copper", "length": "10m", "area": "1.5mm^2", "pa": { "x": 4, "y": 0 }, "pb": { "x": 4, "y": 4 } });
    let mut reference = reference();
    reference[2] = line.clone();
    let mut drawn = reference.clone();
    drawn[2] = part("R2", "", (4, 0), (4, 4));
    let answer = compare_open(reference.clone(), drawn, &["L1"]);
    assert_eq!(answer.difference, None);
    assert_eq!(answer.mapping.unwrap()["R2"], "L1");
    assert_eq!(compare_open(reference.clone(), reference, &["L1"]).difference, None);
}

#[test]
fn an_open_part_drawn_with_the_value_of_a_given_one_is_still_the_open_one() {
    // A balanced bridge: the open R4 comes out as the given R2. Drawn with that value, it is R4.
    let bridge = |r4: &str| {
        vec![
            part("V1", "6V", (0, 4), (0, 0)),
            part("W1", "", (0, 0), (4, 0)),
            part("W2", "", (4, 0), (8, 0)),
            part("R1", "1k\\Omega", (4, 0), (4, 4)),
            part("R3", "1k\\Omega", (4, 4), (4, 8)),
            part("R2", "1.2k\\Omega", (8, 0), (8, 4)),
            part("R4", r4, (8, 4), (8, 8)),
            part("W3", "", (0, 8), (4, 8)),
            part("W4", "", (4, 8), (8, 8)),
            part("W5", "", (0, 4), (0, 8)),
        ]
    };
    let answer = compare_open(bridge("1.2k\\Omega"), bridge("1.2k\\Omega"), &["R4"]);
    assert_eq!(answer.difference, None);
    // R2 and R4 are in series with the same value: either way round is the same circuit.
    let mapping = answer.mapping.unwrap();
    let mut right = vec![mapping["R2"].as_str(), mapping["R4"].as_str()];
    right.sort();
    assert_eq!(right, ["R2", "R4"]);
    assert_eq!(compare_open(bridge("1.2k\\Omega"), bridge(""), &["R4"]).difference, None);
    // The given parts still need their values.
    let mut wrong = bridge("1.2k\\Omega");
    wrong[3] = part("R1", "1.5k\\Omega", (4, 0), (4, 4));
    assert!(compare_open(bridge("1.2k\\Omega"), wrong, &["R4"]).difference.is_some());
}
