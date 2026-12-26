# Steps for equations, and an honest equation check

**Status:** built on 26 December 2026, on `dev`, not pushed. Planned against `c756dbb`.

**Different from the plan below:**

- Each side is read by `equation_steps.rs` itself, not by the algebra pipeline, so that the
  lines keep the typed order and brackets.
- Fewer commits: linear equations (with brackets, Detailed, solving for a letter and the German
  texts), quadratic equations, the check.
- **Not done:** the handheld wasn't built, so its growth isn't known. Nothing was tried in the
  desktop app's window.

**Why.** Folyo shows a calculation line by line (its step 2.13) and wants to suggest the next
line and to check a typed one. Terms already have working; equations have none:
`2x + 4 = 10` gives the input and `x = 3`. The desktop app and the handheld gain the same.

## What changes

| Part | Change |
| --- | --- |
| A | Lines for linear equations with one unknown |
| B | Lines for quadratic equations |
| C | The equation check can say that it can't tell |

No field of the API changes. A and B only put more entries into `steps`. C adds one verdict.

## A. Linear equations

```
2x + 4 = 10        3(x - 2) = x + 4        x/3 + 1 = 5        5 = 2x + 1
2x = 6             3x - 6 = x + 4          x + 3 = 15         4 = 2x
x = 3              2x - 6 = 4              x = 12             2 = x
                   2x = 10                                    x = 2
                   x = 5
```

### The moves, in this order

| # | Move | Rule | Shown from |
| --- | --- | --- | --- |
| 1 | Multiply by the common denominator of the number fractions | `CLEAR_DENOMINATORS` | Standard |
| 2 | Expand brackets on both sides | `EXPAND_BRACKETS` | Standard |
| 3 | Combine like terms on each side | `COLLECT_LIKE_TERMS` | Standard |
| 4 | Bring the unknown to one side: the side with the larger coefficient, so it stays positive where possible | `SUBTRACT_FROM_BOTH_SIDES`, `ADD_TO_BOTH_SIDES` | Brief |
| 5 | Bring the numbers to the other side | the same | Brief |
| 6 | Divide by the coefficient (multiply by -1 for `-x = 3`) | `DIVIDE_BOTH_SIDES`, `MULTIPLY_BOTH_SIDES` | Brief |
| 7 | Swap the sides if the unknown is on the right | `SWAP_SIDES` | Standard |

- **Detailed** also shows moves 4 to 6 written out: `2x + 4 - 4 = 10 - 4`, then `2x = 6`.
- **Maximal** adds nothing more.
- A move that changes nothing is left out.
- Every step is `kind: "algebraic"` with `before`, `after`, `rule` and `explanation`
  ("Subtract 4 from both sides"). `after` is only the new equation, without a `| -4` note,
  so that a reader can use it as the next line.
- Lines are written with `serializer::algebraic_expression` (`2x`, not `2 \cdot x`).
- The last line is exact (`x = \frac{3}{2}`). The `result` step keeps the number format of the
  settings (`x = 1{,}5`).

### When there are no lines

Then the output is exactly as today:

- a side that isn't a polynomial of degree 1 in the unknown after simplifying (`x` in a
  denominator, under a root, in `\sin` ...),
- coefficients that aren't rational numbers (`\pi x = 3`, `\sqrt{2} x = 4`),
- units or physical constants,
- no solution or every number a solution (the solver's answer stays as it is),
- **the safety net:** each line is evaluated at the solver's solution. If one doesn't hold
  there, all lines are dropped. Wrong working is worse than none.

### Code

- New `crates/quantus-core/src/eval/equation_steps.rs`:
  `lines(equation, unknown, settings) -> Vec<AlgebraStep>`. It reads each side with
  `algebra::pipeline::simplify_node_with` and `Poly::from_node` (exact `RBig` coefficients).
- It builds `AlgebraStep`s with levels and passes them through `filter_steps`, so hidden lines
  merge and `before` still follows from the last `after`.
- `eval/calculator.rs`: the `Node::Equation` arm of the calculation and `solve_for` put these
  lines between the `symbolic` or `substituted` step and the `result`. `solve_for` also covers
  `2a + b = 10` for `a` with `b` given: the lines start at the substituted equation.
- The solver (`eval/solver.rs`) stays as it is. It still finds the result.
- `locales/en.json`, `locales/de.json`: a text for each move, `core.eval.equation_steps.*`.

### Tests

- New `crates/quantus-core/tests/equation_steps.rs`: the four examples above at every level,
  the written-out lines, fractions and negative coefficients, the unknown on both sides,
  each case without lines, `solve_for` with a given letter.
- For every case: each `before` is the previous `after`, and every line holds at the result.
- `tests/german_steps.rs`: the German texts.
- The golden files and `run_cases` must stay as they are, apart from added steps.

## B. Quadratic equations

After A, with the same module, safety net and levels.

```
x^2 - 5x + 6 = 0          x^2 = 9                  x^2 - 2x - 1 = 0
(x - 2)(x - 3) = 0        x = -3 ∨ x = 3           x = (2 ± √(4 + 4)) / 2
x = 2 ∨ x = 3                                      x = 1 - √2 ∨ x = 1 + √2
```

1. Brackets and fractions as in A, then everything to one side, `= 0`.
2. No `x` term: `x^2 = 9`, then take the root on both sides.
3. No number: factor out `x`.
4. Rational roots: the factored form, with the existing `FACTOR_POLYNOMIAL` rule.
5. Otherwise the formula with the numbers put in. The setting `quadratic_formula` chooses
   pq or abc, as it already does elsewhere.
6. A negative discriminant in algebra mode: no lines.

Polynomials of degree 3 and higher get no lines.

## C. The equation check

`check_equation` calls `\sqrt{x} = 3` → `x = 9` wrong, although it is right: it compares
both equations at rational sample points, and `\sqrt{x}` can't be worked out exactly there.

- New `Verdict::CannotTell`: fewer than 3 sample points could be worked out for the typed or
  for every expected equation. Then neither `right` nor `wrong` is claimed, and the slips
  (`sign`, `extra`, `missing`) aren't searched.
- Code: `equation_check.rs` (`Checker::same` answers yes, no or unknown), `desktop/src/api.ts`
  (`'cannotTell'`) and every place that shows a verdict, with texts in both languages.
- Tests in `tests/equation_check.rs`: roots, logarithms and `\sin` give `cannotTell`; all
  existing cases keep their verdicts.
- Unchanged on purpose: `x^2 = 4` → `x = 2` stays `wrong`, because a solution is lost.

## Also

- `CHANGELOG.md` under `[Unreleased]`, both languages in `locales/`, the docs pages that list
  the steps or verdicts, `design/step-detail.md` gets a section for equations.
- The handheld uses the same engine: build it and note how much the firmware grows.
- Before each commit: `cargo test --workspace`, `cargo clippy --workspace --all-targets`,
  and for C also `npm run typecheck` and `npm test` in `desktop/`.

## Order of commits

On `dev`, each one passing the checks.

1. Linear equations: subtract, add, divide
2. Linear equations: brackets, fractions, the unknown on both sides
3. Linear equations: written out at Detailed
4. Solving for a letter shows the same lines
5. German texts, changelog, docs
6. Quadratic equations: root and factoring
7. Quadratic equations: the formula
8. The check says when it can't tell

## Not planned

- **Inequalities** line by line (`2x < 6` → `x < 3`). They keep their sign chart.
- **Systems, roots, fractions with `x` below, exponential equations.**
- **Checking terms** (`(a+b)^2` → `a^2 + 2ab + b^2`). A caller can evaluate both and compare.

## Afterwards in Folyo

Not part of this plan's commits. It needs `dev` of Quantus to be pushed, because Folyo pins a
commit from GitHub: then `Cargo.toml` gets the new `rev` for `quantus-themes`, `quantus-core`
comes in with the same one, and the plan's "Quantus isn't changed for stage 2" is updated.
