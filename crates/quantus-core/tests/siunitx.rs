//! siunitx's unit macros.

use quantus_core::eval::{LatexCalculator, Variables};

fn result(latex: &str) -> String {
    LatexCalculator::default().evaluate(latex, &Variables::new()).map_or_else(|e| e.to_string(), |c| c.result)
}

#[test]
fn unit_macros_read_like_the_units() {
    for (macros, units) in [
        (r"\qty{3}{\metre}", r"\qty{3}{m}"),
        (r"\qty{9.81}{\metre\per\second\squared}", r"\qty{9.81}{\frac{m}{s^2}}"),
        (r"\SI{5}{\kilo\gram}", r"\qty{5}{kg}"),
        (r"\qty{2}{\square\metre}", r"\qty{2}{m^2}"),
        (r"\qty{4}{\kilo\ohm}", r"\qty{4}{k\Omega}"),
        (r"2 \cdot \unit{\newton\metre}", r"2 \cdot \unit{N \cdot m}"),
    ] {
        assert_eq!(result(macros), result(units), "{macros}");
    }
    assert!(result(r"\qty{3}{\furlong}").contains("furlong"));
}
