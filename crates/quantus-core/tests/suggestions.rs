//! Lines and other forms a presentation can suggest.

use quantus_core::api::{other_forms, rearrange, StepResponse, SuggestRequest};
use quantus_core::settings::{Language, Settings};

type Call = fn(&Settings, &SuggestRequest) -> Result<Vec<StepResponse>, quantus_core::api::ApiError>;

fn lines(call: Call, latex: &str, variable: Option<&str>, settings: &Settings) -> Vec<String> {
    let request = SuggestRequest { latex: latex.into(), variable: variable.map(Into::into) };
    let steps = call(settings, &request).unwrap();
    for pair in steps.windows(2) {
        if pair[1].rule.as_deref() != Some("SPLIT_LOG") {
            assert_eq!(pair[1].before, pair[0].after, "{latex}");
        }
    }
    steps.into_iter().map(|step| step.latex).collect()
}

fn solved(latex: &str, variable: Option<&str>) -> Vec<String> {
    lines(rearrange, latex, variable, &Settings::default())
}

#[test]
fn a_linear_equation_is_solved_for_the_first_or_a_named_letter() {
    assert_eq!(solved("a+b=c", None), ["a = c - b"]);
    assert_eq!(solved(r"\frac{a}{b}=c", None), [r"a = b \cdot c"]);
    assert_eq!(solved(r"\frac{a}{b}=c", Some("b")).last().unwrap(), r"b = \frac{a}{c}");
    assert_eq!(solved("U = R I", Some("I")), [r"I \cdot R = U", r"I = \frac{U}{R}"]);
    let factored = solved("a x + b = c x", Some("x"));
    assert_eq!(factored[2..], ["x(a - c) = -b", r"x = \frac{-b}{a - c}"]);
}

#[test]
fn a_quadratic_equation_takes_the_root_or_the_formula() {
    assert_eq!(solved("x^2 = a", None), [r"x = -\sqrt{a} \lor x = \sqrt{a}"]);
    assert_eq!(solved("x^2+px+q=0", None), [r"x = \frac{-p \pm \sqrt{p^{2} - 4 \cdot 1 \cdot q}}{2 \cdot 1}"]);
    let german = Settings { language: Language::De, ..Settings::default() };
    assert_eq!(
        lines(rearrange, "x^2+px+q=0", None, &german),
        [r"x = -\frac{p}{2} \pm \sqrt{\left(\frac{p}{2}\right)^{2} - q}"]
    );
    assert_eq!(
        solved(r"s = \frac{1}{2} a t^2", Some("t")).last().unwrap(),
        r"t = -\sqrt{\frac{2s}{a}} \lor t = \sqrt{\frac{2s}{a}}"
    );
}

#[test]
fn there_are_no_lines_for_other_equations() {
    for (latex, variable) in [("a^3 = b", None), (r"\sin a = b", None), ("a + b = c", Some("z"))] {
        assert!(solved(latex, variable).is_empty(), "{latex}");
    }
}

#[test]
fn a_common_factor_and_a_logarithm() {
    let forms = |latex: &str| lines(other_forms, latex, None, &Settings::default());
    assert_eq!(forms("ab+ac"), ["a(b + c)"]);
    assert_eq!(forms("2x^2+4x"), ["2x(x + 2)"]);
    assert_eq!(forms(r"\log(ab)"), [r"\log(a) + \log(b)"]);
    assert_eq!(forms(r"\ln\frac{a}{b}"), [r"\ln(a) - \ln(b)"]);
    assert_eq!(forms(r"\ln(a^2 b)"), [r"2 \cdot \ln(a) + \ln(b)"]);
    assert!(forms("x+1").is_empty());
}

#[test]
fn a_system_of_two_is_solved_by_elimination() {
    assert_eq!(solved("x+y=3; x-y=1", None), ["2x = 4", "x = 2", "2 + y = 3", "y = 1", r"x = 2 \land y = 1"]);
    assert_eq!(
        solved("2x+3y=12; 3x+2y=13", None),
        ["4x + 6y = 24", "9x + 6y = 39", "-5x = -15", "x = 3", "6 + 3y = 12", "y = 2", r"x = 3 \land y = 2"]
    );
    assert_eq!(solved("x=2; x+y=5", None), ["2 + y = 5", "y = 3", r"x = 2 \land y = 3"]);
    assert!(solved("x+y=1; x+y=2", None).is_empty());
}
