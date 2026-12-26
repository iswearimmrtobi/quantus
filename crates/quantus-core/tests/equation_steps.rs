//! The lines between an equation and its solution.

use quantus_core::eval::{LatexCalculator, Step, Variables};
use quantus_core::settings::{Language, Mode, QuadraticFormula, Settings, StepDetail};

fn settings(detail: StepDetail) -> Settings {
    Settings { mode: Mode::Algebra, step_detail: detail, ..Settings::default() }
}

/// The working's steps, checked to chain: each starts where the one before ended.
fn working(steps: &[Step]) -> Vec<String> {
    let working: Vec<&Step> = steps.iter().filter(|step| step.explanation.is_some()).collect();
    for pair in working.windows(2) {
        assert_eq!(pair[1].before, pair[0].after);
    }
    working.iter().map(|step| step.latex.clone()).collect()
}

fn with(latex: &str, settings: Settings) -> Vec<String> {
    let calculation = LatexCalculator::default().with_settings(settings).evaluate(latex, &Variables::new()).unwrap();
    working(&calculation.steps)
}

fn lines(latex: &str) -> Vec<String> {
    with(latex, settings(StepDetail::Standard))
}

#[test]
fn a_linear_equation_is_solved_line_by_line() {
    assert_eq!(lines("2x+4=10"), ["2x = 6", "x = 3"]);
    assert_eq!(lines("3(x-2)=x+4"), ["3x - 6 = x + 4", "2x - 6 = 4", "2x = 10", "x = 5"]);
    assert_eq!(lines(r"\frac{x}{3}+1=5"), ["x + 3 = 15", "x = 12"]);
    assert_eq!(lines("5=2x+1"), ["4 = 2x", "2 = x", "x = 2"]);
}

#[test]
fn brackets_fractions_and_signs() {
    assert_eq!(
        lines(r"\frac{x+1}{2}+\frac{x}{3}=1"),
        ["3(x + 1) + 2x = 6", "3x + 3 + 2x = 6", "5x + 3 = 6", "5x = 3", r"x = \frac{3}{5}"]
    );
    assert_eq!(lines("4-x=1"), ["-x = -3", "x = 3"]);
    assert_eq!(lines("2x=3"), [r"x = \frac{3}{2}"]);
    assert_eq!(lines("0{,}5x=2"), ["x = 4"]);
    assert_eq!(lines("(x+1)^2=x^2+5").last().unwrap(), "x = 2");
}

#[test]
fn detailed_writes_each_move_out() {
    assert_eq!(
        with("2x+4=10", settings(StepDetail::Detailed)),
        ["2x + 4 - 4 = 10 - 4", "2x = 6", r"\frac{2x}{2} = \frac{6}{2}", "x = 3"]
    );
}

#[test]
fn brief_merges_the_hidden_lines() {
    assert_eq!(with("3(x-2)=x+4", settings(StepDetail::Brief)), ["2x - 6 = 4", "2x = 10", "x = 5"]);
    assert_eq!(with("5=2x+1", settings(StepDetail::Brief)), ["4 = 2x", "x = 2"]);
}

#[test]
fn a_quadratic_equation_takes_the_root_or_factors() {
    assert_eq!(lines("x^2=9"), [r"x = -3 \lor x = 3"]);
    assert_eq!(lines("x^2=2"), [r"x = -\sqrt{2} \lor x = \sqrt{2}"]);
    assert_eq!(lines("x^2-5x+6=0"), ["(x - 2)(x - 3) = 0", r"x = 2 \lor x = 3"]);
    assert_eq!(lines("2x^2-3x+1=0"), ["(2x - 1)(x - 1) = 0", r"x = \frac{1}{2} \lor x = 1"]);
    assert_eq!(lines("x^2-3x=0"), ["x(x - 3) = 0", r"x = 0 \lor x = 3"]);
    assert_eq!(lines("x^2-6x+9=0"), ["(x - 3)^{2} = 0", "x = 3"]);
}

#[test]
fn irrational_roots_go_through_the_chosen_formula() {
    let result = r"x = 1 - \sqrt{2} \lor x = 1 + \sqrt{2}";
    assert_eq!(
        lines("x^2-2x-1=0"),
        [r"x = \frac{-(-2) \pm \sqrt{(-2)^{2} - 4 \cdot 1 \cdot (-1)}}{2 \cdot 1}", result]
    );
    let pq = Settings { quadratic_formula: QuadraticFormula::Pq, ..settings(StepDetail::Standard) };
    assert_eq!(with("x^2-2x-1=0", pq), [r"x = -\frac{-2}{2} \pm \sqrt{\left(\frac{-2}{2}\right)^{2} - (-1)}", result]);
    assert_eq!(lines("-x^2+2x+1=0")[0], "x^{2} - 2x - 1 = 0");
}

#[test]
fn there_are_no_lines_where_they_could_be_wrong_or_are_not_worked_out() {
    for latex in [r"\pi x = 3", r"\sin x = 0", "x^3=8", r"\sqrt{x}+\sqrt{x+1}=3"] {
        assert!(lines(latex).is_empty(), "{latex}");
    }
}

#[test]
fn solving_for_a_letter_puts_the_others_in_first() {
    let mut variables = Variables::new();
    let calculator = LatexCalculator::default().with_settings(Settings::default());
    let b = calculator.evaluate("b_1 = 4", &variables).unwrap();
    variables.insert("b_1".to_string(), b.quantity);
    let solved = calculator.solve_for("2a + b_1 = 10", &variables, "a", None).unwrap();
    assert_eq!(working(&solved.steps), ["2a = 6", "a = 3"]);
}

#[test]
fn the_texts_are_german_in_german() {
    let german = Settings { language: Language::De, ..settings(StepDetail::Standard) };
    let calculation = LatexCalculator::default().with_settings(german).evaluate("2x+4=10", &Variables::new()).unwrap();
    let texts: Vec<String> = calculation.steps.into_iter().filter_map(|step| step.explanation).collect();
    assert_eq!(texts, ["Auf beiden Seiten 4 subtrahieren", "Beide Seiten durch 2 teilen"]);
}

#[test]
fn a_linear_inequality_is_solved_line_by_line() {
    assert_eq!(lines("2x<6"), ["x < 3"]);
    assert_eq!(lines(r"3-2x\le 7"), [r"-2x \le 4", r"x \ge -2"]);
    assert_eq!(lines("5>2x+1"), ["4 > 2x", "2 > x", "x < 2"]);
    assert_eq!(lines(r"2(x+1)\ge x"), [r"2x + 2 \ge x", r"x + 2 \ge 0", r"x \ge -2"]);
}

#[test]
fn a_denominator_with_the_unknown_goes_first() {
    assert_eq!(lines(r"\frac{6}{x}=2"), ["6 = 2x", "3 = x", "x = 3"]);
    assert_eq!(lines(r"\frac{x+1}{x-2}=3")[..2], ["x + 1 = 3(x - 2)", "x + 1 = 3x - 6"]);
    assert_eq!(lines(r"\frac{1}{x}=\frac{2}{x+1}"), ["x + 1 = 2x", "1 = x", "x = 1"]);
    // 1 would divide by zero.
    assert_eq!(lines(r"\frac{x^2-1}{x-1}=3").last().unwrap(), "x = 2");
}

#[test]
fn a_square_root_is_isolated_and_squared_away() {
    assert_eq!(lines(r"\sqrt{x}=3"), ["x = 3^{2}", "x = 9"]);
    assert_eq!(lines(r"\sqrt{2x}+1=5"), [r"\sqrt{2x} = 4", "2x = 4^{2}", "2x = 16", "x = 8"]);
    let both = lines(r"\sqrt{x+3}=x-3");
    assert_eq!(both[0], "x + 3 = (x - 3)^{2}");
    // Squaring brings in 1.
    assert_eq!(both[both.len() - 2..], [r"x = 1 \lor x = 6", "x = 6"]);
}
