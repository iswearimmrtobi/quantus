# Step detail

Many steps jump too far. `x^2 - 6x + 3` becomes `(x - 3)^2 - 6` in a single step, although the
explanation already says "add and subtract 9": the line with `+ 9 - 9` is what makes the step
understandable. This document lists, with one worked example each, every place where the engine
could show an in-between step, and assigns each in-between step a **detail level**, so the amount
of working can be chosen in the settings.

The "Now" rows are real output of the engine (default settings), after the fixes listed in
[Fixed along the way](#fixed-along-the-way). The
"Proposed" rows are worked by hand; each row follows from the one before it.

**Status:** built, in the order of [Order of work](#order-of-work). The tables are the
specification; the tests in `tests/algebra_milestone5.rs`, `tests/analysis.rs`,
`tests/geometry.rs`, `tests/logic.rs` and `tests/settings.rs` check their rows. Where the engine shows a row differently or not at all, the
section says so under **Built**. Rows not built: the Maximal $+(-2) = -2$ of the tangent, the
merged family $x^2 = k\pi$ of the inverse functions, a Standard block per summand that needs the
product or chain rule inside a sum, factoring out $e^{2x}$ after the product rule (the algebra
pipeline only simplifies rational parts), and the calculator's numbers and units written apart and
its rearranged equation.

## Detail levels

A new setting with a drop-down, from no working at all to every intermediate line:

| Level | What is shown | `x^2 - 6x + 3` |
|---|---|---|
| **None** | Only the result, the step list is hidden. | $(x - 3)^2 - 6$ |
| **Brief** | Today's steps, one per rule. | $x^2 - 6x + 3 \to (x - 3)^2 - 6$ |
| **Standard** | What a student writes in their notebook: the line that shows the idea of the rule. | $x^2 - 6x + 9 - 9 + 3 \to (x - 3)^2 - 9 + 3 \to (x - 3)^2 - 6$ |
| **Detailed** | Every intermediate expression of a rule: term-by-term distribution, the formula with the values put in, the factor written out before it is cancelled. | adds $x^2 - 2 \cdot x \cdot 3 + 3^2 - 9 + 3$ |
| **Maximal** | Also the bookkeeping: sign normalization, reordering terms, domain restrictions of cancelled factors. | (nothing more here) |

The default is **Standard**. Each level contains all steps of the levels before it. In the tables below, the *Level* column is
the lowest level at which that row appears. Rows marked **Brief** are what the engine shows today.

Plain number arithmetic (`3 · 8 → 24`) stays inside the step that needs it at every level except
in the calculator, where it is the whole working (see [Calculator](#calculator)).

## How it could be built

- **Setting.** `StepDetail { None, Brief, Standard, Detailed, Maximal }` in
  `crates/quantus-core/src/settings.rs`, next to `DenominatorForm` and `QuadraticFormula`, field
  `step_detail` in `Settings`. Drop-down in `desktop/src/components/SettingsPanel.tsx`, labels in
  `desktop/src/i18n`. `None` only hides the list in the UI; the engine still computes the steps.
  Default `Standard`.
- **Cancel marks.** A second setting `cancel_marks: bool` (default on) decides how the Detailed
  "mark the common factor" rows look: struck through with `\cancel{…}` (built into KaTeX 0.16, no
  extension needed), or, when off, the factor shown in colour (`\textcolor`). The engine writes
  the mark only into that step's LaTeX; the expression tree is unchanged.
- **Algebra.** A rule returns a list of sub-steps instead of one `AlgebraStep`, each with a
  `level`. `run_stage` (`algebra/pipeline.rs:417`) keeps working on the rule's *final* state, so
  cycle detection, rollback and the rewrite budget are unchanged: sub-steps are presentation
  only, and their intermediate states are not fingerprinted.
- **Filtering.** At the end, steps above the chosen level are merged into the next visible step
  (its `before` becomes the hidden step's `before`; a trailing hidden step merges into the
  previous one). That keeps the chain invariant the tests check — each step starts where the
  previous ended (`tests/algebra_milestone5.rs:37`, `tests/algebra_reference_integration.rs:48`) —
  at every level.
- **Notes.** Domain restrictions do not change the expression, but `algebra_milestone5.rs:38`
  forbids steps without a visible change. They need a step kind for notes (`before == after`
  allowed), shown only at Maximal.
- **Analysis.** `analysis::rules::step(rule, text, latex)` gets a level argument; all new texts go
  through `msg!` with English and German, like the existing ones.
- **Calculator.** `eval::calculator::Step` already has `kind`, `before` and `after`; it gets a
  level, and the evaluator records sub-results.

---

## Algebra mode

Code in `crates/quantus-core/src/algebra/`. The order follows the pipeline stages
(`pipeline.rs:1-27`).

### Normalize notation (`NORMALIZE_EXPRESSION`, stage 2)

One combined step today rewrites negative exponents, removes double negations and turns `/` into
fractions, with one generic text for all three.

Input `x^{-2}`, now: $x^{-2} \to \frac{1}{x^2}$ "Rewrite negative exponents as fractions and normalize signs".
Input `-(-x)`, now: $-(-x) \to x$, same text.

| Level | Step | Expression |
|---|---|---|
| Brief | Negative exponent: $a^{-n} = \frac{1}{a^n}$ | $\frac{1}{x^2}$ |
| Maximal | Two minus signs cancel: $-(-a) = a$ | $x$ |

One step per kind of rewrite, each with its own text. The sign normalization is a Maximal step
on its own; below Maximal it merges into the neighbouring step as today.

Code: `normalize_notation`, `Pipeline::new` (`pipeline.rs:310`, `612`) — apply the three rewrites
as separate passes and record each that changes something.

### Reciprocal rule (`APPLY_RECIPROCAL_RULE`)

Input `\frac{\frac{1}{x}}{\frac{2}{x^2}}`, now:
1. $\frac{x^2}{x \cdot 2}$ "Apply the reciprocal rule: divide fractions by multiplying by the reciprocal"
2. $\frac{x}{2}$ "Cancel common factor x"
3. $\frac{1}{2} x$ "Write the division by 2 as a coefficient"

| Level | Step | Expression |
|---|---|---|
| Standard | Dividing by $\frac{2}{x^2}$ is multiplying by its reciprocal $\frac{x^2}{2}$ | $\frac{1}{x} \cdot \frac{x^2}{2}$ |
| Brief | Multiply numerators and denominators | $\frac{1 \cdot x^2}{x \cdot 2} = \frac{x^2}{x \cdot 2}$ |
| Detailed | Write $x^2$ as $x \cdot x$ | $\frac{x \cdot x}{x \cdot 2}$ |
| Brief | Cancel $x$ | $\frac{x}{2}$ |
| Brief | Write as a coefficient times $x$ | $\frac{1}{2} x$ |

Input `\frac{1}{1+\frac{1}{x}}`, now: one step to $\frac{x}{x + 1}$.

| Level | Step | Expression |
|---|---|---|
| Standard | Write $1$ over the denominator $x$ | $\frac{1}{\frac{x}{x} + \frac{1}{x}}$ |
| Standard | Combine the inner fractions | $\frac{1}{\frac{x + 1}{x}}$ |
| Standard | Multiply by the reciprocal | $1 \cdot \frac{x}{x + 1}$ |
| Brief | | $\frac{x}{x + 1}$ |
| Maximal | Note: $x \neq 0$ and $x \neq -1$, from the denominators of the input | (unchanged) |

Domain notes appear for both kinds of restriction: those already visible in the input (as here)
and those of a cancelled factor, which the result no longer shows. The note on the input comes
first, before the working, since it is about the input; the note of a cancelled factor follows
the cancel.

Code: `simplify_next_nested_fraction` in `nested.rs:300-340`.

### Multiply fractions, power of a fraction (stage 5)

Input `\frac{a}{b} \cdot \frac{c}{d}`, now: one step to $\frac{a \cdot c}{b \cdot d}$. Fine as it is.

Input `\left(\frac{x}{2}\right)^3`:

| Level | Step | Expression |
|---|---|---|
| Brief | Raise numerator and denominator to the power | $\frac{x^3}{2^3}$ |
| Detailed | Evaluate the power | $\frac{x^3}{8}$ |

Code: `normalize_product_at` (`pipeline.rs:650`).

### Factor the denominators (`FACTOR_DENOMINATORS`)

Input `\frac{2x^2+4x}{x^2-4}`, now:
1. $\frac{2x^2 + 4x}{(x - 2)(x + 2)}$ "Factor polynomial denominator to find common factors"
2. $\frac{2x(x + 2)}{(x - 2)(x + 2)}$ "Factor numerator to identify common factors: 2x(x + 2)"
3. $\frac{2x}{x - 2}$ "Cancel common factor x + 2"

| Level | Step | Expression |
|---|---|---|
| Detailed | Write $4$ as $2^2$ | $\frac{2x^2 + 4x}{x^2 - 2^2}$ |
| Brief | Difference of squares: $a^2 - b^2 = (a - b)(a + b)$ | $\frac{2x^2 + 4x}{(x - 2)(x + 2)}$ |
| Detailed | Find the common factor $2x$ of both terms | $\frac{2x \cdot x + 2x \cdot 2}{(x - 2)(x + 2)}$ |
| Brief | Factor out $2x$ | $\frac{2x(x + 2)}{(x - 2)(x + 2)}$ |
| Detailed | Mark the common factor | $\frac{2x \cancel{(x + 2)}}{(x - 2) \cancel{(x + 2)}}$ |
| Brief | Cancel $x + 2$ | $\frac{2x}{x - 2}$ |
| Maximal | Note: $x \neq -2$ — the cancelled factor was zero there, so the input is undefined at $-2$ | (unchanged) |

The denominator step should also name the identity it used, like the numerator step already
does ("Factor using binomial identity: Difference of squares …").

Code: `factor_denominators_in_node` (`combine.rs:123`), `factor.rs:290-305`,
`reduce_next_rational` (`reduce.rs:122`, `147`).

### Common denominator (`FIND_COMMON_DENOMINATOR`, `COMBINE_FRACTIONS`)

Input `\frac{3}{x-3}+\frac{x}{x+3}`, now:
1. $\frac{3(x + 3)}{(x - 3)(x + 3)} + \frac{x(x - 3)}{(x - 3)(x + 3)}$ "Rewrite every fraction over the least common denominator (x - 3)(x + 3)"
2. $\frac{3(x + 3) + x(x - 3)}{(x - 3)(x + 3)}$ "… combine fractions into a single fraction"
3. $\frac{3x + 9 + x(x - 3)}{(x - 3)(x + 3)}$ "Distribute 3 across (x + 3)"
4. $\frac{3x + 9 + x^2 - 3x}{(x - 3)(x + 3)}$ "Distribute x across (x - 3)"
5. $\frac{x^2 + 9}{(x - 3)(x + 3)}$ "Combine like terms"

Step 1 is the jump: where the missing factors come from is not shown.

| Level | Step | Expression |
|---|---|---|
| Standard | Extend each fraction by the factor its denominator is missing from the LCD $(x - 3)(x + 3)$ | $\frac{3}{x - 3} \cdot \frac{x + 3}{x + 3} + \frac{x}{x + 3} \cdot \frac{x - 3}{x - 3}$ |
| Brief | | $\frac{3(x + 3)}{(x - 3)(x + 3)} + \frac{x(x - 3)}{(x - 3)(x + 3)}$ |
| Brief | Add the numerators | $\frac{3(x + 3) + x(x - 3)}{(x - 3)(x + 3)}$ |
| Brief | Distribute (steps 3–4 as today) | $\frac{3x + 9 + x^2 - 3x}{(x - 3)(x + 3)}$ |
| Maximal | Order by degree | $\frac{x^2 + 3x - 3x + 9}{(x - 3)(x + 3)}$ |
| Detailed | $3x - 3x = 0$ | $\frac{x^2 + 0 + 9}{(x - 3)(x + 3)}$ |
| Brief | | $\frac{x^2 + 9}{(x - 3)(x + 3)}$ |

The COMBINE text "Find common denominator and combine fractions into a single fraction" should
just say "Add the numerators over the common denominator"; the denominator was found the step
before.

Input `\frac{x}{x+1}-\frac{1}{x}`, now:
1. $\frac{x \cdot x}{x(x + 1)} - \frac{x + 1}{x(x + 1)}$
2. $\frac{x \cdot x - (x + 1)}{x(x + 1)}$
3. $\frac{x^2 - x - 1}{x(x + 1)}$ "Combine like terms"

Step 3 hides the most common mistake: the minus sign in front of the bracket.

| Level | Step | Expression |
|---|---|---|
| Standard | A minus sign in front of a bracket flips every sign inside: $-(x + 1) = -x - 1$ | $\frac{x \cdot x - x - 1}{x(x + 1)}$ |
| Brief | $x \cdot x = x^2$ | $\frac{x^2 - x - 1}{x(x + 1)}$ |

Code: `common_denominator_at` (`pipeline.rs:728`), `combine_next_fractions` (`combine.rs:285`),
`collect_like_terms_step` (`expand.rs:290`).

### Expand a product (`EXPAND_POLYNOMIAL`)

A monomial times a sum is already shown one factor at a time ("Distribute 3 across (x + 3)").
A product of two sums is not:

Input `(x+2)(x-5)`, now: one step to $x^2 - 3x - 10$.

| Level | Step | Expression |
|---|---|---|
| Detailed | Multiply every term of the first bracket by every term of the second | $x \cdot x + x \cdot (-5) + 2 \cdot x + 2 \cdot (-5)$ |
| Standard | | $x^2 - 5x + 2x - 10$ |
| Brief | Combine like terms: $-5x + 2x = -3x$ | $x^2 - 3x - 10$ |

Code: `expand_polynomial_products_step` (`expand.rs:128`) — emit the term-by-term product and
the uncollected sum as sub-steps; the last row is a separate `COLLECT_LIKE_TERMS` step.

### Expand a binomial power (`EXPAND_BINOMIAL`)

Input `(x-3)^2`, now: one step to $x^2 - 6x + 9$, text names the formula.

| Level | Step | Expression |
|---|---|---|
| Standard | $(a - b)^2 = a^2 - 2ab + b^2$ with $a = x$, $b = 3$ | $x^2 - 2 \cdot x \cdot 3 + 3^2$ |
| Brief | | $x^2 - 6x + 9$ |

Same for the cube: `(a+b)^3` → $a^3 + 3 \cdot a^2 \cdot b + 3 \cdot a \cdot b^2 + b^3$ is already the
formula itself, so the Standard row only appears when $a$ or $b$ is not a single symbol, e.g.
`(2x+1)^3` → $(2x)^3 + 3(2x)^2 \cdot 1 + 3 \cdot 2x \cdot 1^2 + 1^3$.

Code: `expand_binomial_node` (`binomial.rs:684`).

### Collect like terms (`COLLECT_LIKE_TERMS`)

Input `3x^2 - 18x + 24 + x - 102` (from the reference case in `algebra_milestone5.rs:77`), now:
one step to $3x^2 - 17x - 78$.

| Level | Step | Expression |
|---|---|---|
| Detailed | Put like terms next to each other | $3x^2 + (-18x + x) + (24 - 102)$ |
| Brief | Add the coefficients | $3x^2 - 17x - 78$ |

Code: `collect_like_terms_step` (`expand.rs:290`).

### Reorder terms (Maximal)

Input `3+x^2-2x`, now:
1. $x^2 - 2x + 3$ "Order the terms by descending powers"
2. $(x - 1)^2 + 2$ "Complete the square"

A pure reordering already has its own text (`is_term_reordering` in `expand.rs`, used by
collecting like terms and by the canonical form). With levels it becomes a Maximal step; below
that it merges into the next step.

Code: `collect_like_terms_step` (`expand.rs`), `canonicalize_step` (`pipeline.rs`).

### Factor a polynomial (`FACTOR_POLYNOMIAL`, `APPLY_BINOMIAL_IDENTITY`)

Input `\frac{x^2-9}{x-3}`, now:
1. $\frac{(x - 3)(x + 3)}{x - 3}$ "Factor numerator to identify common factors"
2. $x + 3$ "Cancel common factor x - 3"

| Level | Step | Expression |
|---|---|---|
| Detailed | Write $9$ as $3^2$ | $\frac{x^2 - 3^2}{x - 3}$ |
| Brief | Difference of squares: $a^2 - b^2 = (a - b)(a + b)$ | $\frac{(x - 3)(x + 3)}{x - 3}$ |
| Detailed | Mark the common factor | $\frac{\cancel{(x - 3)}(x + 3)}{\cancel{x - 3}}$ |
| Brief | Cancel $x - 3$ | $x + 3$ |
| Maximal | Note: $x \neq 3$, the result is only equal to the input where the input is defined | (unchanged) |

Factoring via rational roots (higher degree), e.g. a numerator $x^2 - 5x + 6$:

| Level | Step | Expression |
|---|---|---|
| Standard | Try the divisors of $6$: $p(2) = 4 - 10 + 6 = 0$, so $x - 2$ is a factor | (unchanged) |
| Detailed | Divide: $(x^2 - 5x + 6) : (x - 2) = x - 3$ | (unchanged) |
| Brief | | $(x - 2)(x - 3)$ |

When a common factor is pulled out first ("Factor out common factors and factor polynomial"),
that is two steps: the common factor first, then the remaining polynomial.

Code: `factor.rs:290-305`, `rational_roots.rs`, `reduce.rs:122`, `147`. The polynomial division
steps of analysis mode (`analysis/polydiv.rs`) can be reused for the Detailed row.

### Cancel (`CANCEL_COMMON_FACTORS`)

Covered in the two sections above: Detailed marks the factor with `\cancel`, Maximal adds the
domain note. Powers:

Input `\frac{x^5}{x^2}`, now: one step to $x^3$ "Cancel common factor x²".

| Level | Step | Expression |
|---|---|---|
| Standard | Divide powers of the same base: subtract the exponents | $x^{5 - 2}$ |
| Brief | | $x^3$ |
| Maximal | Note: $x \neq 0$ | (unchanged) |

Code: `reduce.rs:147`.

### Leading sign of the denominator (stage 13)

Input `\frac{1}{1-x}`, now: one step to $\frac{-1}{x - 1}$ "Multiply numerator and denominator by
-1, so the denominator starts with a positive term".

| Level | Step | Expression |
|---|---|---|
| Standard | Multiply numerator and denominator by $-1$ | $\frac{1 \cdot (-1)}{(1 - x) \cdot (-1)}$ |
| Brief | | $\frac{-1}{x - 1}$ |

Code: `canonical_fraction`, `canonical_explanation` (`pipeline.rs`).

### Complete the square (`COMPLETE_SQUARE`, stage 14)

Input `x^2-6x+3`, now: one step to $(x - 3)^2 - 6$ "Complete the square: add and subtract 9, then
apply the binomial formula".

| Level | Step | Expression |
|---|---|---|
| Standard | Half of the coefficient of $x$ is $-3$, its square is $9$: add and subtract $9$ | $x^2 - 6x + 9 - 9 + 3$ |
| Detailed | Group the square | $(x^2 - 6x + 9) - 9 + 3$ |
| Standard | Second binomial formula: $a^2 - 2ab + b^2 = (a - b)^2$ | $(x - 3)^2 - 9 + 3$ |
| Brief | Add the constants | $(x - 3)^2 - 6$ |

With a spelled-out double product (`x^2 + 2 \cdot x \cdot 4 + 11`), the Standard row reads
"$2 \cdot x \cdot 4$ is $2ab$ with $a = x$, $b = 4$: add and subtract $b^2 = 16$".

Code: `binomial_form_step` (`pipeline.rs:920`), `complete_square` (`binomial.rs`).

### Write as a binomial (`APPLY_BINOMIAL_IDENTITY`, stage 14)

Input `x^2+6x+9` (shown as binomial by default):

| Level | Step | Expression |
|---|---|---|
| Detailed | Recognise $a^2 + 2ab + b^2$ with $a = x$, $b = 3$ | $x^2 + 2 \cdot x \cdot 3 + 3^2$ |
| Brief | | $(x + 3)^2$ |

Code: `compress_binomial` (`binomial.rs`), `binomial_form_step` (`pipeline.rs:920`).

### Powers (`MERGE_POWERS`, `NEST_POWERS`, `MERGE_BASES`, `RATIONAL_EXPONENT`)

Polynomial power products are handled by the canonical form:

Input `x^2 \cdot x^3`, now: $x^5$ "Same base: add the exponents" (`MERGE_POWERS`).
Input `(x^2)^3`, now: $x^6$ "Power of a power: multiply the exponents" (`NEST_POWERS`).

| Level | Step | Expression |
|---|---|---|
| Standard | Same base: add the exponents | $x^{2 + 3}$ |
| Brief | | $x^5$ |

| Level | Step | Expression |
|---|---|---|
| Standard | Power of a power: multiply the exponents | $x^{2 \cdot 3}$ |
| Brief | | $x^6$ |

The non-polynomial versions (`MERGE_POWERS` etc. in `powers.rs`) already state the rule and the
result in the text ("Add the exponents: …"); they get the same Standard row with the exponent sum
or product written out.

Code: `powers.rs:182`, `241`, `266`, `306`; `canonical_explanation` (`pipeline.rs`).

### Roots (`EXTRACT_ROOTS`, `MULTIPLY_ROOTS`, `NEST_ROOTS`, `RATIONALIZE_DENOMINATOR`)

Input `\sqrt{12}`, now: one step to $2\sqrt{3}$.

| Level | Step | Expression |
|---|---|---|
| Standard | Split off the largest square factor | $\sqrt{4 \cdot 3}$ |
| Detailed | $\sqrt{ab} = \sqrt{a} \cdot \sqrt{b}$ | $\sqrt{4} \cdot \sqrt{3}$ |
| Brief | | $2\sqrt{3}$ |

Input `\sqrt{2}\cdot\sqrt{8}`, now:
1. $\sqrt{2} \cdot 2 \cdot \sqrt{2}$ "Take powers out of the root: √8 = 2√2"
2. $4$ "Multiply the roots: √2 · √2 = 2"

| Level | Step | Expression |
|---|---|---|
| Detailed | | $\sqrt{2} \cdot \sqrt{4 \cdot 2}$ |
| Brief | | $\sqrt{2} \cdot 2 \cdot \sqrt{2}$ |
| Standard | $\sqrt{2} \cdot \sqrt{2} = 2$ | $2 \cdot 2$ |
| Brief | | $4$ |

Input `\sqrt{\sqrt{x}}`, now: one step to $\sqrt[4]{x}$.

| Level | Step | Expression |
|---|---|---|
| Detailed | Write the roots as powers | $\left(x^{\frac{1}{2}}\right)^{\frac{1}{2}}$ |
| Detailed | Multiply the exponents | $x^{\frac{1}{4}}$ |
| Brief | | $\sqrt[4]{x}$ |

Input `\frac{1}{\sqrt{2}}`, now: one step to $\frac{\sqrt{2}}{2}$, then to $\frac{1}{2}\sqrt{2}$.

| Level | Step | Expression |
|---|---|---|
| Standard | Extend by $\sqrt{2}$ | $\frac{1}{\sqrt{2}} \cdot \frac{\sqrt{2}}{\sqrt{2}}$ |
| Brief | $\sqrt{2} \cdot \sqrt{2} = 2$ | $\frac{\sqrt{2}}{2}$ |

Input `\frac{1}{\sqrt{3}-1}`, now:
1. $\frac{\sqrt{3} + 1}{2}$ "Rationalize the denominator: multiply by the conjugate √3 + 1"
2. $\frac{1}{2}\sqrt{3} + \frac{1}{2}$ "Write the division by 2 as a coefficient"

| Level | Step | Expression |
|---|---|---|
| Standard | Extend by the conjugate $\sqrt{3} + 1$ | $\frac{1}{\sqrt{3} - 1} \cdot \frac{\sqrt{3} + 1}{\sqrt{3} + 1}$ |
| Detailed | Third binomial formula in the denominator | $\frac{\sqrt{3} + 1}{(\sqrt{3})^2 - 1^2}$ |
| Brief | | $\frac{\sqrt{3} + 1}{2}$ |
| Maximal | Split the fraction | $\frac{1}{2}\sqrt{3} + \frac{1}{2}$ |

Code: `radicals.rs:65`, `225`, `280`, `339`, `438`.

### Logarithms and exponentials (`LOG_VALUE`, `MERGE_LOGS`, `EXP_VALUE`)

Input `\log_2(8)`, now: one step $\log_2 8 \to 3$ "Divide the logarithms: 8 = 2³, so log₂ 8 = 3".
The parser still reads `\log_b a` as $\frac{\ln a}{\ln b}$; the serializer writes such a quotient
with a number as the base back as $\log_b a$.

| Level | Step | Expression |
|---|---|---|
| Standard | Write $8$ as a power of the base | $\log_2\left(2^3\right)$ |
| Brief | $\log_b\left(b^n\right) = n$ | $3$ |

Input `\ln(e^2)`, now: one step to $2$.

| Level | Step | Expression |
|---|---|---|
| Detailed | $\ln\left(a^n\right) = n \ln a$ | $2 \ln e$ |
| Detailed | $\ln e = 1$ | $2 \cdot 1$ |
| Brief | | $2$ |

Code: `logs.rs:108`, `148`, `216`, `275`; the base rewrite in `atoms.rs`.

### Trigonometry (`DOUBLE_ANGLE`, `PYTHAGOREAN`, `TRIG_QUOTIENT`, `TRIG_SYMMETRY`)

Input `2\sin(x)\cos(x)`, now: one step to $\sin(2x)$, text "$2 \sin x \cos x = \sin(2x)$".

| Level | Step | Expression |
|---|---|---|
| Detailed | $\sin x \cos x = \frac{1}{2}\sin(2x)$ | $2 \cdot \frac{1}{2}\sin(2x)$ |
| Brief | | $\sin(2x)$ |

The Pythagorean identity, the quotient as tangent and the symmetries ($\sin(-x) = -\sin x$) are one
identity each and already show it in their text; no extra step.

Code: `trig.rs:80`, `147`, `191`, `251`, `283`, `326`.

### Absolute values (`ABS_VALUE`, `MERGE_ABS`)

`|x| \cdot |y| → |x y|` shows the identity in the text; no extra step. Values like $\lvert -3 \rvert$
get a Detailed row "$-3 < 0$, so $\lvert -3 \rvert = 3$".

Code: `abs.rs:67`, `119`, `151`.

### Substituted atoms (`atoms.rs`)

Expressions with functions, roots or logs run the rational pipeline on a version where these
are replaced by placeholders. Sub-steps of the inner run must be passed through with the atoms put
back, so the levels work the same there.

---

## Analysis mode

Code in `crates/quantus-core/src/analysis/`. All examples from the curve sketching of the given
function.

### Derivatives: sum and power rule (`derive.rs`)

Input `x^3-3x^2+2`, now:
1. $f'(x) = 3x^2 - 6x + 0$ "Sum and constant factor rule: differentiate term by term"
2. $f'(x) = 3x^2 - 6x$ "Simplify"

| Level | Step | Expression |
|---|---|---|
| Standard | Term by term | $f'(x) = (x^3)' - 3(x^2)' + (2)'$ |
| Detailed | Power rule $(x^n)' = n x^{n - 1}$ | $f'(x) = 3x^{3 - 1} - 3 \cdot 2x^{2 - 1} + 0$ |
| Brief | | $f'(x) = 3x^2 - 6x + 0$ |
| Brief | | $f'(x) = 3x^2 - 6x$ |

When a summand needs the product or chain rule (`\sin(x^2)`, $f'''$: one Brief line
$-8x\sin(x^2) - 8x^3\cos(x^2) - 4x\sin(x^2)$), each summand gets its own Standard block with the
rule it uses.

Code: `derive`, `explain` (`derive.rs:39`, `91`).

### Derivatives: product rule

Input `x \cdot e^{2x}`, now:
1. $u = x, v = e^{2x}, u' = 1, v' = 2e^{2x}$ "Product rule with"
2. $f'(x) = u'v + uv' = e^{2x} + 2xe^{2x}$
3. $f'(x) = (2x + 1)e^{2x}$ "Simplify"

$v' = 2e^{2x}$ needs the chain rule, which is not shown; "Simplify" hides the factoring.

| Level | Step | Expression |
|---|---|---|
| Standard | $v'$ by the chain rule: outer $e^u$, inner $u = 2x$, $u' = 2$ | $v' = e^{2x} \cdot 2$ |
| Brief | | $u = x, v = e^{2x}, u' = 1, v' = 2e^{2x}$ |
| Detailed | Put in | $f'(x) = 1 \cdot e^{2x} + x \cdot 2e^{2x}$ |
| Brief | | $f'(x) = e^{2x} + 2xe^{2x}$ |
| Standard | Factor out $e^{2x}$ | $f'(x) = e^{2x}(1 + 2x)$ |
| Maximal | Reorder | $f'(x) = (2x + 1)e^{2x}$ |

A constant factor in front is pulled out silently today (`\sin(x^2)`, $f''$: $u = x$ for
$2x\cos(x^2)$, result $2(\ldots)$). Standard row: "Constant factor rule: $2$ stays in front".

### Derivatives: quotient rule

Input `\frac{x^2+1}{x-1}`, now for $f'$:
1. $u = x^2 + 1, v = x - 1, u' = 2x, v' = 1$
2. $f'(x) = \frac{2x(x - 1) - (x^2 + 1)}{(x - 1)^2}$
3. $f'(x) = \frac{x^2 - 2x - 1}{(x - 1)^2}$ "Simplify"

| Level | Step | Expression |
|---|---|---|
| Standard | Expand the numerator; the minus flips the bracket | $\frac{2x^2 - 2x - x^2 - 1}{(x - 1)^2}$ |
| Brief | Combine like terms | $\frac{x^2 - 2x - 1}{(x - 1)^2}$ |

For $f''$ the jump is much larger: from
$\frac{(2x - 2)(x - 1)^2 - 2(x^2 - 2x - 1)(x - 1)}{(x - 1)^4}$ straight to $\frac{4}{(x - 1)^3}$.

| Level | Step | Expression |
|---|---|---|
| Standard | Factor out $x - 1$ in the numerator | $\frac{(x - 1)\left[(2x - 2)(x - 1) - 2(x^2 - 2x - 1)\right]}{(x - 1)^4}$ |
| Standard | Cancel $x - 1$ | $\frac{(2x - 2)(x - 1) - 2(x^2 - 2x - 1)}{(x - 1)^3}$ |
| Detailed | Expand | $\frac{2x^2 - 4x + 2 - 2x^2 + 4x + 2}{(x - 1)^3}$ |
| Brief | Combine like terms | $\frac{4}{(x - 1)^3}$ |

"Simplify" in analysis mode should reuse the algebra sub-steps (expand, collect, factor, cancel)
instead of being one step.

Code: `derive.rs:56-63` (the "Simplify" line), `analysis/simplify.rs`.

### Derivatives: chain rule

Input $f''(x) = \frac{4}{(x - 1)^3}$ → $f'''$, now:
1. $u = x - 1, u' = 1$ "Inner function"
2. $f'''(x) = -\frac{12}{(x - 1)^4}$

| Level | Step | Expression |
|---|---|---|
| Standard | Write as a power | $f''(x) = 4(x - 1)^{-3}$ |
| Brief | Inner function | $u = x - 1, u' = 1$ |
| Standard | Outer derivative times inner derivative | $f'''(x) = 4 \cdot (-3)(x - 1)^{-4} \cdot 1$ |
| Brief | | $f'''(x) = -\frac{12}{(x - 1)^4}$ |

Code: `inner_function`, `explain` (`derive.rs`).

### Symmetry and y-intercept (`discussion.rs`)

Input `x^3-3x^2+2`, now:
1. $f(-x) = -x^3 - 3x^2 + 2$ "Replace x by -x"
2. $f(-x) \neq \pm f(x)$ "No simple symmetry"

| Level | Step | Expression |
|---|---|---|
| Standard | Replace $x$ by $-x$ | $f(-x) = (-x)^3 - 3(-x)^2 + 2$ |
| Brief | | $f(-x) = -x^3 - 3x^2 + 2$ |
| Standard | Compare with $f(x) = x^3 - 3x^2 + 2$ and $-f(x) = -x^3 + 3x^2 - 2$ | $f(-x) \neq f(x),\ f(-x) \neq -f(x)$ |

y-intercept, now $f(0) = 2$. Standard: $f(0) = 0^3 - 3 \cdot 0^2 + 2 = 2$.

Code: `discussion.rs:479-495`, `y_intercept`.

### Solving: quadratic formula (`solve.rs`)

Input $x^2 - 2x - 2 = 0$ (zeros of `x^3-3x^2+2` after the division), now:
1. $x_{1,2} = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a} = \frac{2 \pm \sqrt{12}}{2} = \frac{2 \pm 2\sqrt{3}}{2}$
2. $x_1 = 1 - \sqrt{3},\ x_2 = 1 + \sqrt{3}$

| Level | Step | Expression |
|---|---|---|
| Standard | Discriminant | $b^2 - 4ac = (-2)^2 - 4 \cdot 1 \cdot (-2) = 4 + 8 = 12$ |
| Brief | | $x_{1,2} = \frac{2 \pm \sqrt{12}}{2}$ |
| Detailed | $\sqrt{12} = \sqrt{4 \cdot 3} = 2\sqrt{3}$ | $x_{1,2} = \frac{2 \pm 2\sqrt{3}}{2}$ |
| Standard | Divide by $2$ | $x_{1,2} = 1 \pm \sqrt{3}$ |
| Brief | | $x_1 = 1 - \sqrt{3},\ x_2 = 1 + \sqrt{3}$ |

With the pq formula: a Standard step "divide by $a$" before it when $a \neq 1$, and the radicand
$\left(\frac{p}{2}\right)^2 - q$ computed the same way.

Code: `solve.rs:440-505`.

### Solving: factoring out and the zero product

Input $3x^2 - 6x = 0$ (extrema of `x^3-3x^2+2`), now:
1. $x(3x - 6) = 0$ "Factor out x"
2. $x = 0 \lor 3x - 6 = 0$ "A product is zero where one of its factors is zero"
3. $x = 2$ "Solve the linear equation"

| Level | Step | Expression |
|---|---|---|
| Detailed | Add $6$ | $3x = 6$ |
| Brief | Divide by $3$ | $x = 2$ |

Code: `solve.rs:200-250`, `310`.

### Solving: inverse functions

Input $\sin(x^2) = 0$, now: $x^2 = k \cdot 2\pi$ "Apply the inverse function", then a list of
numeric values.

| Level | Step | Expression |
|---|---|---|
| Standard | $\sin u = 0$ where $u = k\pi$ | $x^2 = k\pi,\ k \in \mathbb{Z}$ |
| Standard | $x^2 \geq 0$, so $k \geq 0$; take the root | $x = \pm\sqrt{k\pi},\ k \in \mathbb{N}_0$ |

Built: the second row, once for each of the two families $k \cdot 2\pi$ and $\pi + k \cdot 2\pi$.
Merging them into $k\pi$ first would change how the solver keeps its families, so the first row is
not shown.

Code: `solve.rs:661`, `808`.

### Polynomial division (`polydiv.rs`)

Already one line per partial quotient. Detailed adds the multiplication before each subtraction:
"$x^2 \cdot (x - 1) = x^3 - x^2$".

### Second derivative test (`discussion.rs`)

Now: $f''(0) = -6 < 0$. Standard: $f''(0) = 6 \cdot 0 - 6 = -6 < 0$. Same for $f'''$ at inflection
points and for $f(x_0)$ when the $y$-value of a point is computed.

### Limits (`limits.rs`)

Input `x^3-3x^2+2`, now: $\lim_{x \to \infty} f(x) = \infty$ "The term with the highest power decides".

| Level | Step | Expression |
|---|---|---|
| Standard | Factor out the highest power | $x^3\left(1 - \frac{3}{x} + \frac{2}{x^3}\right)$ |
| Standard | The bracket tends to $1$ | $\lim_{x \to \infty} x^3 \cdot 1 = \infty$ |

Pole of `\frac{x^2+1}{x-1}` at $1$, now: "$\lim_{x \to 1^-} f(x) = -\infty,\ \lim_{x \to 1^+} f(x) = \infty$ — Pole with a sign change".

| Level | Step | Expression |
|---|---|---|
| Standard | The numerator at $1$ | $1^2 + 1 = 2 > 0$ |
| Standard | Sign of the denominator | $x \to 1^-: x - 1 \to 0^-,\quad x \to 1^+: x - 1 \to 0^+$ |
| Brief | | $\lim_{x \to 1^-} f(x) = -\infty,\ \lim_{x \to 1^+} f(x) = \infty$ |

Rational functions with equal degrees: Standard row "divide numerator and denominator by $x^n$".

Code: `limits.rs:151-210`.

### Antiderivatives (`integrate.rs`)

Input `x^3-3x^2+2`, now: one step $F(x) = \frac{1}{4}x^4 - x^3 + 2x + C$ "Power rule, term by term".

| Level | Step | Expression |
|---|---|---|
| Detailed | $\int x^n\,dx = \frac{x^{n + 1}}{n + 1}$ | $F(x) = \frac{x^{4}}{4} - 3 \cdot \frac{x^{3}}{3} + 2x + C$ |
| Brief | | $F(x) = \frac{1}{4}x^4 - x^3 + 2x + C$ |

Integration by parts, input `x e^{2x}`, now: $u, v', u', v$, then directly
$F(x) = \left(\frac{1}{2}x - \frac{1}{4}\right)e^{2x} + C$.

| Level | Step | Expression |
|---|---|---|
| Standard | Put into $uv - \int u'v\,dx$ | $F(x) = \frac{1}{2}xe^{2x} - \int \frac{1}{2}e^{2x}\,dx$ |
| Standard | Remaining integral | $F(x) = \frac{1}{2}xe^{2x} - \frac{1}{4}e^{2x} + C$ |
| Brief | Factor out $e^{2x}$ | $F(x) = \left(\frac{1}{2}x - \frac{1}{4}\right)e^{2x} + C$ |

Partial fractions: a remainder that is already one partial fraction (`\frac{x^2+1}{x-1}` after
the division) gets no decomposition step. When there is a real decomposition, Standard shows the ansatz
$\frac{A}{x - a} + \frac{B}{x - b}$ and Detailed the coefficient comparison.

Substitution: Standard shows $u = \ldots$, $du = u'\,dx$ and the integral in $u$ before
integrating.

Code: `integrate.rs:89-167`, `352`.

### Tangent and normal (`tasks.rs`)

Input `x^2-3x` at $x_0 = 1$, now:
1. $f(1) = -2$
2. $f'(x) = 2x - 3,\ m = f'(1) = -1$
3. $t(x) = -1 \cdot (x - 1) + (-2)$
4. $t(x) = -x - 1$ "Simplify"
5. $n(x) = -\frac{1}{-1}(x - 1) + (-2) = x - 3$

| Level | Step | Expression |
|---|---|---|
| Standard | Put in $x_0$ | $f(1) = 1^2 - 3 \cdot 1 = -2$ |
| Standard | | $m = f'(1) = 2 \cdot 1 - 3 = -1$ |
| Brief | | $t(x) = -1 \cdot (x - 1) + (-2)$ |
| Maximal | $+(-2) = -2$ | $t(x) = -1 \cdot (x - 1) - 2$ |
| Standard | Multiply out | $t(x) = -x + 1 - 2$ |
| Brief | | $t(x) = -x - 1$ |
| Standard | Slope of the normal | $-\frac{1}{m} = -\frac{1}{-1} = 1$ |
| Standard | | $n(x) = 1 \cdot (x - 1) - 2$ |
| Brief | | $n(x) = x - 3$ |

Code: `tasks.rs:120-155`.

### Area (`tasks.rs`)

Input `x^2-1` from $0$ to $2$, now: $A_1 = \left[F(x)\right]_0^1 = -\frac{2}{3}$.

| Level | Step | Expression |
|---|---|---|
| Standard | Upper minus lower bound | $A_1 = F(1) - F(0) = \left(\frac{1}{3} - 1\right) - 0$ |
| Brief | | $A_1 = -\frac{2}{3}$ |

Code: `tasks.rs:212-250`.

### Domain (`domain.rs`)

Already shows the condition and its solution ("$x - 1 \neq 0 \Rightarrow x \neq 1$"). For
conditions that need solving (a radicand $x^2 - 4 \geq 0$), Standard shows the solving steps of
`solve.rs` before the resulting set.

---

## Calculator

Code in `crates/quantus-core/src/eval/calculator.rs`. Steps today: the symbolic input, the input
with variable values put in (only when variables are used), and the result (`calculator.rs:311-326`).

Input `3 \cdot (4+5)^2 - \frac{6}{4}`, now: the input, then $241{,}5$.

| Level | Step | Expression |
|---|---|---|
| Maximal | Brackets first | $3 \cdot 9^2 - \frac{6}{4}$ |
| Maximal | Powers | $3 \cdot 81 - \frac{6}{4}$ |
| Maximal | Multiplication and division | $243 - 1{,}5$ |
| Brief | | $241{,}5$ |

Only Maximal, like number arithmetic everywhere else.

Input `5\,\mathrm{km} + 300\,\mathrm{m}`, now: the input, then $5{,}3\,\mathrm{km}$.

| Level | Step | Expression |
|---|---|---|
| Standard | Convert to a common unit | $5\,\mathrm{km} + 0{,}3\,\mathrm{km}$ |
| Brief | | $5{,}3\,\mathrm{km}$ |

Input `\frac{1}{2} \cdot 3\,\mathrm{kg} \cdot (4\,\mathrm{m/s})^2`, now: the input, then $24\,\mathrm{J}$.

| Level | Step | Expression |
|---|---|---|
| Detailed | Numbers and units separately | $\frac{1}{2} \cdot 3 \cdot 16\ \mathrm{kg} \cdot \frac{\mathrm{m}^2}{\mathrm{s}^2}$ |
| Standard | | $24\,\frac{\mathrm{kg}\,\mathrm{m}^2}{\mathrm{s}^2}$ |
| Standard | $1\,\mathrm{J} = 1\,\frac{\mathrm{kg}\,\mathrm{m}^2}{\mathrm{s}^2}$ | $24\,\mathrm{J}$ |

When the calculator solves an equation for the unknown (`eval/solver.rs`), Standard shows the
equation rearranged for the unknown before the values are put in, e.g. $E = \frac{1}{2}mv^2
\Rightarrow v = \sqrt{\frac{2E}{m}}$.

Built: the order of operations (Maximal), the conversion to a common unit and the product of the
numbers and units before the unit is named (Standard). Not built: the Detailed row that writes the
numbers and the units apart, and the rearranged equation, since `eval/solver.rs` solves
numerically and has no symbolic form to show.

Code: `LatexCalculator::steps` (`calculator.rs:311`), `eval/evaluator.rs`, `eval/solver.rs`.

## Linear systems

Code in `crates/quantus-core/src/linear.rs` (`gauss`, `eliminate`), `eval/system.rs` (the
outcome and back-substitution) and `eval/system_steps.rs` (the steps). The setting `elimination`
picks **Gauss** (default; school method: triangle form without fractions, then back-substitution)
or **Gauss–Jordan** (every pivot divided to 1, the solution read off). The levels apply to both.

How a matrix looks from Standard on:
- The rows are named by Roman numerals to the left of the matrix. Each change adds a mark
  ($\text{II} \to \text{II}' \to \text{II}''$), and a swap takes the names along.
- The operation stands to the right of the row it changes, in the matrix *before* the change, as
  on paper. It names the rows as they are at that moment ($\text{III}' - \text{II}'$).
- The pivot is orange. The rows the step before changed are blue. KaTeX has no row background
  inside `array` (no `\rowcolor`, and `\colorbox` takes text only), so it is coloured text.

Input `2x + 3y + z = 11; 3x + 2y - z = 4; 4x - y + 2z = 8`, solution $x = 1, y = 2, z = 3$.

**Brief:** the start matrix, the triangle form, the result.

| Step | Expression |
|---|---|
| Write the system as an augmented matrix | $\left(\begin{array}{ccc\|c} 2 & 3 & 1 & 11 \\ 3 & 2 & -1 & 4 \\ 4 & -1 & 2 & 8 \end{array}\right)$ |
| Bring it to triangle form | $\left(\begin{array}{ccc\|c} 2 & 3 & 1 & 11 \\ 0 & -1 & -1 & -5 \\ 0 & 0 & 1 & 3 \end{array}\right)$ |
| | $x = 1 \land y = 2 \land z = 3$ |

**Standard:** every matrix with its operations. A division by the common factor of a row joins
the operation that made it ($(2 \cdot \text{II} - 3 \cdot \text{I}) : 5$). Then the
back-substitution as equations.

| Step | Expression |
|---|---|
| Eliminate x from II and III, then divide out the common factor | $\left(\begin{array}{ccc\|c\|l} \color{orange}2 & 3 & 1 & 11 & \\ 3 & 2 & -1 & 4 & (2 \cdot \text{II} - 3 \cdot \text{I}) : 5 \\ 4 & -1 & 2 & 8 & (\text{III} - 2 \cdot \text{I}) : 7 \end{array}\right)$ |
| Eliminate y from III′ | $\left(\begin{array}{ccc\|c\|l} 2 & 3 & 1 & 11 & \\ 0 & \color{orange}-1 & -1 & -5 & \\ 0 & -1 & 0 & -2 & \text{III}' - \text{II}' \end{array}\right)$ |
| The matrix is in triangle form | $\left(\begin{array}{ccc\|c} 2 & 3 & 1 & 11 \\ 0 & -1 & -1 & -5 \\ 0 & 0 & 1 & 3 \end{array}\right)$ (rows $\text{I}, \text{II}', \text{III}''$) |
| Solve III″ for z | $z = 3$ |
| Put z into II′ and solve for y | $-y - 3 = -5 \Rightarrow y = 2$ |
| Put y and z into I and solve for x | $2x + 3 \cdot 2 + 3 = 11 \Rightarrow x = 1$ |

**Detailed:** also each changed row worked out entry by entry, and the division by the common
factor as a step of its own (so $\text{II}$ ends as $\text{II}''$).

| Step | Expression |
|---|---|
| Eliminate x from II and III | the start matrix with $2 \cdot \text{II} - 3 \cdot \text{I}$ and $\text{III} - 2 \cdot \text{I}$ |
| Work out II′ entry by entry | $\text{II}': \; 2 \cdot 3 - 3 \cdot 2 = 0, \quad 2 \cdot 2 - 3 \cdot 3 = -5, \quad 2 \cdot (-1) - 3 \cdot 1 = -5, \quad 2 \cdot 4 - 3 \cdot 11 = -25$ |
| Work out III′ entry by entry | $\text{III}': \; 4 - 2 \cdot 2 = 0, \quad -1 - 2 \cdot 3 = -7, \quad 2 - 2 \cdot 1 = 0, \quad 8 - 2 \cdot 11 = -14$ |
| Divide out the common factor of the row | the matrix with $\text{II}' : 5$ and $\text{III}' : 7$ |
| Eliminate y from III″ | the matrix with $\text{III}'' - \text{II}''$ |
| Work out III‴ entry by entry | $\text{III}''': \; -1 - (-1) = 0, \quad 0 - (-1) = 1, \quad -2 - (-5) = 3$ |
| … | the triangle form and the back-substitution as at Standard |

**Maximal:** also why the pivot was chosen, and the check of the solution in each equation.

| Step | Expression |
|---|---|
| Eliminate x from II and III with the pivot of I, the first non-zero entry of the column | as at Detailed |
| … | |
| Check: put the solution into I | $\text{I}: \; 2 \cdot 1 + 3 \cdot 2 + 3 = 11 \; \checkmark$ |
| Check: put the solution into II | $\text{II}: \; 3 \cdot 1 + 2 \cdot 2 - 3 = 4 \; \checkmark$ |
| Check: put the solution into III | $\text{III}: \; 4 \cdot 1 - 2 + 2 \cdot 3 = 8 \; \checkmark$ |

A zero in the pivot's place is swapped away with the first row below that has a non-zero entry
($\text{I} \leftrightarrow \text{II}$). Standard says "Swap I and II to get a non-zero pivot",
and Maximal says why: "The entry of x in I is zero, so swap I with II, …".

**No solution.** The final matrix shows the row $0 = c$ in orange, followed by
$\text{II}': \; 0 = 1$ with "Row II′ reads 0 = 1, a contradiction: the system has no solution". The
result is "no solution". This is not an error, so the steps that lead to it stay visible. At Brief
the row is named without marks, because no named matrix is shown there.

**Infinitely many.** Gauss sets the free unknowns to $\lambda, \mu, \nu, \dots$ ("z is free: set it
to a parameter", $z = \lambda$), skipping a letter the system uses as an unknown, and
back-substitutes: $x = 3 - \frac{1}{2} \lambda \land y = 3 - \frac{1}{2} \lambda \land z = \lambda
\land \lambda \in \mathbb{R}$. Gauss–Jordan keeps the free unknown: $x = 3 - \frac{1}{2} z \land
\dots \land z \in \mathbb{R}$.

**Gauss–Jordan** shows the same marks and colours. Its stages are "Divide I by its pivot" and
"Eliminate x from II and III" (above and below the pivot), ending in "The matrix is in reduced row
echelon form", with no back-substitution.

Symbolic entries stay exact in the matrix ($\pi \cdot \text{II} - \text{I}$, $-1 + \pi^2$); rows
with them skip the gcd. An entry with no exact form is a six-digit decimal.

Built: all of the above. Tests: `tests/linear_systems.rs` with `tests/golden/systems.json` (this
example at every level, plus one inconsistent and one infinite system with both methods), and the
unit tests in `eval/calculator.rs`, `eval/system.rs` and `linear.rs`.

---

## Geometry mode

Code in `crates/quantus-core/src/geometry/`. Every operation returns its result with a `Working`:
a list of notes, each a text (through `msg!`, English and German), a formula and the lowest level
it shows at. Degenerate cases (parallel, identical, skew, a point off a line) are results with
their own working, not errors. The levels mean:

- **Brief:** the result lines only: the point, the equation, the angle, the distance, the relation.
- **Standard:** the school method: the equation that is set up, the vector that is computed, the
  values that come out, the check of a third row.
- **Detailed:** the formula with the values put in: the system of equations written out, the
  cross product component by component, the discriminant, the foot of a perpendicular as a point.
- **Maximal:** the checks of a result (the intersection point in the other object, the other
  points of a sphere through four) and the dot products row by row.

A plane in another form is put into the coordinate form first, and that conversion is part of the
working. Points and vectors of 2D inputs are written without z. Exact values stay exact
(fractions, roots, `π`); an angle without a closed form is written as its `\arccos` or `\arcsin`
with a six-digit decimal.

### Two lines (`line.rs`, `relation`)

$g: \vec{x} = (1|0|0) + \lambda (1, 1, 0)$ and $h: \vec{x} = (0|3|0) + \mu (1, 0, 0)$, angle in degrees.

| Level | Step | Expression |
|---|---|---|
| Standard | The vectors are not multiples of each other | $\begin{pmatrix} 1 \\ 1 \\ 0 \end{pmatrix} \neq k \cdot \begin{pmatrix} 1 \\ 0 \\ 0 \end{pmatrix}$ |
| Standard | Set the line equations equal | $\begin{pmatrix} 1 \\ 0 \\ 0 \end{pmatrix} + \lambda \begin{pmatrix} 1 \\ 1 \\ 0 \end{pmatrix} = \begin{pmatrix} 0 \\ 3 \\ 0 \end{pmatrix} + \mu \begin{pmatrix} 1 \\ 0 \\ 0 \end{pmatrix}$ |
| Detailed | As a system of equations | $\begin{aligned} \lambda - \mu = -1 \\ \lambda = 3 \\ 0 = 0 \end{aligned}$ |
| Standard | Rows 1 and 2 give | $\lambda = 3, \quad \mu = 4$ |
| Standard | Check in row 3 | $0 \cdot 3 + 0 \cdot 4 = 0 = 0$ |
| Brief | The lines intersect in the point | $S = (4\|3\|0)$ |
| Maximal | Check: μ in the second line gives the same point | $\begin{pmatrix} 0 \\ 3 \\ 0 \end{pmatrix} + 4 \cdot \begin{pmatrix} 1 \\ 0 \\ 0 \end{pmatrix} = \begin{pmatrix} 4 \\ 3 \\ 0 \end{pmatrix}$ |
| Standard | The angle between the directions | $\cos\varphi = \frac{\left\|\vec{u} \cdot \vec{v}\right\|}{\left\|\vec{u}\right\| \cdot \left\|\vec{v}\right\|} = \frac{1}{\sqrt{2} \cdot 1} = \frac{\sqrt{2}}{2}$ |
| Brief | The angle | $\varphi = 45^\circ$ |

Parallel lines show the point test of $h$'s support on $g$ and then the distance through the foot
of the perpendicular; skew lines show the failing check, $\vec{n} = \vec{u} \times \vec{v}$ and
$d = \frac{|\overrightarrow{PQ} \cdot \vec{n}|}{|\vec{n}|}$, then the angle.

### A plane from parameter to coordinate form (`plane.rs`, `convert`)

$E: \vec{x} = (1|1|1) + \lambda (1, 2, 3) + \mu (-2, 0, 4)$.

| Level | Step | Expression |
|---|---|---|
| Standard | A normal is the cross product of the directions | $\vec{n} = \begin{pmatrix} 1 \\ 2 \\ 3 \end{pmatrix} \times \begin{pmatrix} -2 \\ 0 \\ 4 \end{pmatrix} = \begin{pmatrix} 8 \\ -10 \\ 4 \end{pmatrix}$ |
| Detailed | Component by component | $\vec{n} = \begin{pmatrix} 2 \cdot 4 - 3 \cdot 0 \\ 3 \cdot (-2) - 1 \cdot 4 \\ 1 \cdot 0 - 2 \cdot (-2) \end{pmatrix}$ |
| Standard | Shortened | $\vec{n} = \frac{1}{2} \cdot \begin{pmatrix} 8 \\ -10 \\ 4 \end{pmatrix} = \begin{pmatrix} 4 \\ -5 \\ 2 \end{pmatrix}$ |
| Standard | The constant is the normal times the support | $d = 4 \cdot 1 + (-5) \cdot 1 + 2 \cdot 1 = 1$ |
| Brief | The coordinate form | $4x - 5y + 2z = 1$ |

The way back (coordinate to parameter form) reads the normal off, picks the point on the first
axis the plane is not parallel to, and two directions perpendicular to the normal; Detailed adds
their check $\vec{n} \cdot \vec{u} = 0$.

### A line and a plane (`relations.rs`, `meet_line`)

$E: 2x - y + 3z = 4$ and $g: \vec{x} = (1|2|0) + \lambda (1, 0, -1)$.

| Level | Step | Expression |
|---|---|---|
| Standard | Put the line into the coordinate form | $2 (1 + \lambda) - 2 + 3 (-\lambda) = 4$ |
| Detailed | Solve for λ | $-\lambda = 4 \Rightarrow \lambda = -4$ |
| Standard | Put λ into the line | $\vec{s} = \begin{pmatrix} 1 \\ 2 \\ 0 \end{pmatrix} + (-4) \cdot \begin{pmatrix} 1 \\ 0 \\ -1 \end{pmatrix}$ |
| Brief | The line meets the plane in the point | $S = (-3\|2\|4)$ |
| Maximal | Check: S lies in the plane | $2 \cdot (-3) + (-1) \cdot 2 + 3 \cdot 4 = 4$ |
| Standard | The angle between line and plane | $\sin\varphi = \frac{\|\vec{n} \cdot \vec{u}\|}{\|\vec{n}\| \cdot \|\vec{u}\|} = \frac{1}{\sqrt{14} \cdot \sqrt{2}} = \frac{\sqrt{7}}{14}$ |
| Brief | The angle | $\varphi = \arcsin\left(\frac{\sqrt{7}}{14}\right) \approx 10.8934^\circ$ |

When λ drops out, Standard shows the remaining equation with "(true)" (the line lies in the plane)
or "(false)" (parallel, followed by the Hesse distance of the support).

### A sphere and a plane (`sphere.rs`, `meet_plane`)

$K: (x - 1)^2 + (y - 2)^2 + (z - 3)^2 = 25$ and $E: z = 6$.

| Level | Step | Expression |
|---|---|---|
| Standard | Put the point into the Hesse normal form | $d = \frac{\|1 \cdot 3 - 6\|}{\sqrt{0^2 + 0^2 + 1^2}} = 3$ |
| Brief | The distance | $d = 3$ |
| Standard | d < r: the plane cuts the sphere in a circle | $3 < r = 5$ |
| Standard | The perpendicular through the point along the normal | $\vec{x} = \begin{pmatrix} 1 \\ 2 \\ 3 \end{pmatrix} + \lambda \begin{pmatrix} 0 \\ 0 \\ 1 \end{pmatrix}$ |
| Standard | Put it into the coordinate form and solve for λ | $3 + \lambda = 6 \Rightarrow \lambda = 3$ |
| Detailed | The foot of the perpendicular | $F = (1\|2\|6)$ |
| Standard | The radius of the circle, by Pythagoras | $\rho = \sqrt{r^2 - d^2} = \sqrt{25 - 9} = 4$ |
| Brief | The circle of intersection | $M' = (1\|2\|6), \quad \rho = 4$ |

Two spheres build on this: the difference of their equations is the Potenzebene (Brief), and the
circle or the touching point is where it cuts the first sphere. A circle and a line or plane work
in the plane of the circle with the sphere of the same centre and radius.

Built: all of the above. Tests: `tests/geometry.rs`, with every operation checked at every level
(each has a Brief line, Standard adds to it) and in both languages.

## Kirchhoff mode: resistance between A and B

Code in `crates/quantus-core/src/kirchhoff/equivalent.rs`. Each merge of resistors is one line
whose explanation names the rule (in parallel: between the same two nodes; in series: nothing
branches off between them). The line grows with the level; the shorter one gives way to it:

| Level | Line of a merge | Example |
|---|---|---|
| Brief | The rule by name and the result | $R_{23} = R_2 \parallel R_3 = \frac{6}{5}\,\Omega$ |
| Standard | The formula and the result | $R_{23} = \frac{R_2 \cdot R_3}{R_2 + R_3} = \frac{6}{5}\,\Omega$ |
| Detailed, Maximal | Also the values put in | $R_{23} = \frac{R_2 \cdot R_3}{R_2 + R_3} = \frac{2\,\Omega \cdot 3\,\Omega}{2\,\Omega + 3\,\Omega} = \frac{6}{5}\,\Omega$ |

The last line is the result, $R_{AB} = R_{123} = \frac{11}{5}\,\Omega$. A network that does not
reduce gets the node equations (with names, then with values), the Gauss steps of the
Kirchhoff mode's systems, and $R_{AB} = \varphi_A / I$.

Built: all of the above. Tests: `tests/kirchhoff.rs` (both languages, Brief and Detailed) and
the unit tests in `equivalent.rs`.

## Logic mode

Code in `crates/quantus-core/src/logic/`, the lines in `working.rs` (`Working`, `Note` as in
geometry): each a text through `msg!`, a formula and the lowest level it shows at. The levels
mean ([digital-logic.md § 8](digital-logic.md#8-steps)):

- **Brief:** the results: the table, the canonical forms, the minimal form, the NAND or NOR form
  with its gates and levels.
- **Standard:** the school method: $\sum m$ and $\prod M$, the KV diagram and its blocks, the
  prime implicants, the essential ones and the covers, double negation and De Morgan.
- **Detailed:** each block's variables that change and stay, each minterm from its row, the
  grouping tables and the chart, the inverters and the 2-input split, every gate with its level.
- **Maximal:** the bookkeeping: an example row evaluated, the prime implicants not used, the pairs
  that did not combine, Petrick multiplied out.

The rows below are the engine's output (default settings, logic notation), each working in the
order it shows. A row's level is the lowest at which it appears.

### The majority of three (`table.rs`, `kmap.rs`, `minimise.rs`)

`f = \sum m(3, 5, 6, 7)`. The canonical forms:

| Level | Step | Expression |
|---|---|---|
| Standard | The rows that are 1 give the minterms of f | $f = \sum m(3, 5, 6, 7)$ |
| Detailed | Each row with 1 gives a minterm: the AND of every variable, negated where the row has a 0 | $m_3 = \lnot A \land B \land C$, $m_5 = A \land \lnot B \land C$, … (a table of the rows) |
| Brief | The canonical DNF, the OR of the minterms | $f = \lnot A \land B \land C \lor A \land \lnot B \land C \lor A \land B \land \lnot C \lor A \land B \land C$ |
| Standard | The rows that are 0 give the maxterms of f | $f = \prod M(0, 1, 2, 4)$ |
| Detailed | Each row with 0 gives a maxterm | $M_0 = A \lor B \lor C$, … |
| Brief | The canonical KNF, the AND of the maxterms | $f = (A \lor B \lor C) \land (A \lor B \lor \lnot C) \land (A \lor \lnot B \lor C) \land (\lnot A \lor B \lor C)$ |

The KV path:

| Level | Step | Expression |
|---|---|---|
| Standard | The KV diagram of f | $\begin{array}{c\|cccc} C \backslash AB & 00 & 01 & 11 & 10 \\ \hline 0 & 0 & 0 & 1 & 0 \\ 1 & 0 & 1 & 1 & 1 \end{array}$ |
| Standard | The blocks of 1s, each a term of the minimal DNF | $P_1$ `-11` $B \land C$ (3, 7); $P_2$ `1-1` $A \land C$ (5, 7); $P_3$ `11-` $A \land B$ (6, 7) |
| Detailed | Over the cells 3, 7, changing and dropped: A; unchanged: B = 1, C = 1, giving the term | $P_1 = B \land C$ (and so for $P_2$, $P_3$) |
| Brief | The minimal DNF | $f = B \land C \lor A \land C \lor A \land B$ |

Every prime implicant is used, so Maximal adds nothing. The Quine–McCluskey working of the same
function:

| Level | Step | Expression |
|---|---|---|
| Detailed | The rows that are 1 or don't care, grouped by their number of 1s; ✓ marks a term that combines | 2: 3 `011` ✓, 5 `101` ✓, 6 `110` ✓; 3: 7 `111` ✓ |
| Detailed | Round 2: the combined terms | 3, 7 `-11`; 5, 7 `1-1`; 6, 7 `11-` |
| Standard | The prime implicants, the terms that never combined | $P_1 = B \land C$, $P_2 = A \land C$, $P_3 = A \land B$ |
| Detailed | The prime implicant chart | × in the columns 3, 7 / 5, 7 / 6, 7 |
| Standard | The essential prime implicants, each the only one that covers some row | $P_1 = B \land C,\ P_2 = A \land C,\ P_3 = A \land B$ |
| Detailed | The only prime implicant left over a column is taken | $m_3\colon\ P_1 = B \land C$ (and $m_5$, $m_6$) |
| Standard | The minimal covers, 3 terms with 6 literals | $\{P_1, P_2, P_3\}$ |
| Brief | The minimal DNF | $f = B \land C \lor A \land C \lor A \land B$ |

The NAND form (`nand.rs`), with only 2-input gates:

| Level | Step | Expression |
|---|---|---|
| Standard | Double negation, then De Morgan: the OR of the products becomes a NAND of the products' NANDs | $f = \overline{\overline{B \land C \lor A \land C \lor A \land B}} = \overline{\overline{B \land C} \land \overline{A \land C} \land \overline{A \land B}}$ |
| Detailed | With only 2-input gates, a NAND of 3 inputs becomes a balanced tree of 3 gates | $\overline{x_1 \land x_2 \land x_3} = \overline{\overline{\overline{x_1 \land x_2}} \land x_3}$ |
| Detailed | The gates, each over the inputs and the earlier gates, with its level | $G_1 = \overline{B \land C}$ (1), $G_2 = \overline{A \land C}$ (1), $G_3 = \overline{A \land B}$ (1), $G_4 = \overline{G_1 \land G_2}$ (2), $G_5 = \overline{G_4 \land G_4}$ (3), $G_6 = \overline{G_5 \land G_3}$ (4), $f = G_6$ |
| Brief | The NAND form (gates: 6, gate inputs: 12, levels: 4) | $f = \overline{\overline{\overline{\overline{B \land C} \land \overline{A \land C}}} \land \overline{A \land B}}$ |

Without the 2-input split the NAND form is $\overline{\overline{B \land C} \land \overline{A \land C}
\land \overline{A \land B}}$: 4 gates, 9 gate inputs, 2 levels.

### Segment *a* of a BCD 7-segment decoder, with don't cares

`a(D, C, B, A) = \sum m(0, 2, 3, 5, 6, 7, 8, 9) + d(10, 11, 12, 13, 14, 15)`.

| Level | Step | Expression |
|---|---|---|
| Standard | The don't cares (–) are left out of both forms | $d(10, 11, 12, 13, 14, 15)$ |
| Standard | The rows that are 1 give the minterms of a | $a = \sum m(0, 2, 3, 5, 6, 7, 8, 9) + d(10, 11, 12, 13, 14, 15)$ |
| Standard | The rows that are 0 give the maxterms of a | $a = \prod M(1, 4) \cdot d(10, 11, 12, 13, 14, 15)$ |
| Brief | The canonical KNF | $a = (D \lor C \lor B \lor \lnot A) \land (D \lor \lnot C \lor B \lor A)$ |
| Standard | The KV diagram of a | columns $DC$, rows $BA$, the 6 don't cares as – |
| Standard | The blocks of 1s | $P_1$ `-0-0` $\lnot C \land \lnot A$ (0, 2, 8, 10); $P_2$ `--1-` $B$ (2, 3, 6, 7, 10, 11, 14, 15); $P_3$ `-1-1` $C \land A$ (5, 7, 13, 15); $P_4$ `1---` $D$ (8 … 15) |
| Detailed | Over the cells 0, 2, 8, 10, changing and dropped: D, B; unchanged: C = 0, A = 0, giving the term | $P_1 = \lnot C \land \lnot A$ (and so for the others) |
| Brief | The minimal DNF | $a = \lnot C \land \lnot A \lor B \lor C \land A \lor D$ |
| Standard | The blocks of 0s, each a sum of the minimal KNF by De Morgan | $P_1$ `0001` $D \lor C \lor B \lor \lnot A$ (1); $P_2$ `-100` $\lnot C \lor B \lor A$ (4, 12) |
| Detailed | The block of the single cell 1 keeps every variable | $P_1 = D \lor C \lor B \lor \lnot A$ |
| Maximal | The prime implicants not used, blocks that could be drawn but are not needed | $P_3 = \lnot D \lor \lnot B,\ P_4 = \lnot D \lor \lnot C$ |
| Brief | The minimal KNF | $a = (D \lor C \lor B \lor \lnot A) \land (\lnot C \lor B \lor A)$ |

The don't cares grow the blocks: without them $B$ would be $\lnot D \land B$ and $D$ would be
$D \land \lnot C \land \lnot B$. The Quine–McCluskey working takes four rounds; at Maximal each
round lists the pairs of neighbouring groups that did not combine (`0010 / 0101`, …).

### The NAND form of an XOR (`nand.rs`)

`f = A \oplus B`: once from the minimal DNF, once gate by gate (*NAND gate by gate*).

| Level | Step | Expression |
|---|---|---|
| Brief | The minimal DNF | $f = \lnot A \land B \lor A \land \lnot B$ |
| Standard | Double negation, then De Morgan | $f = \overline{\overline{\lnot A \land B \lor A \land \lnot B}} = \overline{\overline{\lnot A \land B} \land \overline{A \land \lnot B}}$ |
| Detailed | Each negated variable from a NAND with both inputs tied, one per variable | $\lnot A = \overline{A \land A},\ \lnot B = \overline{B \land B}$ |
| Detailed | The gates with their levels | $G_1 = \overline{A \land A}$ (1), $G_2 = \overline{G_1 \land B}$ (2), $G_3 = \overline{B \land B}$ (1), $G_4 = \overline{A \land G_3}$ (2), $G_5 = \overline{G_2 \land G_4}$ (3) |
| Brief | The NAND form (gates: 5, gate inputs: 10, levels: 3) | $f = \overline{\overline{\lnot A \land B} \land \overline{A \land \lnot B}}$ |
| Standard | Gate by gate: each NOT an inverter, each AND a NAND and an inverter, each OR a NAND of the inverted inputs, each XOR four NANDs | $f = A \oplus B$ |
| Detailed | The gates with their levels | $G_1 = \overline{A \land B}$ (1), $G_2 = \overline{A \land G_1}$ (2), $G_3 = \overline{B \land G_1}$ (2), $G_4 = \overline{G_2 \land G_3}$ (3) |
| Brief | The NAND form gate by gate (gates: 4, gate inputs: 8, levels: 3) | $f = \overline{\overline{A \land \overline{A \land B}} \land \overline{B \land \overline{A \land B}}}$ |

The four-NAND XOR shares $\overline{A \land B}$ between both halves, so it beats the NAND–NAND form
of the minimal DNF by one gate. No inverter pair cancels here, so Maximal adds nothing; in an
expression such as $\overline{A \land B} \lor C$ it shows
$\overline{\overline{\overline{A \land B}}} = \overline{A \land B}$.

Built: all of the above. Tests: `tests/logic.rs` (the working at every level, both languages).

### Two outputs minimised together (`joint.rs`)

$f = \sum m(1, 3, 7)$ and $g = \sum m(2, 6, 7)$ over $A, B, C$, the joint minimal DNF (§6.4.1 of
`digital-logic.md`).

| Level | Step | Expression |
|---|---|---|
| Standard | The outputs minimised together: a product may serve several outputs and is built once | |
| Detailed | The rows with 1 or – in some output, each with the outputs where it is 1 or – | `001` $f$ ✓, `010` $g$ ✓, `011` $f$ ✓, `110` $g$ ✓, `111` $f, g$ |
| Detailed | Round 2: terms combined where their outputs overlap; ✓ only with the same outputs | `0-1` $f$, `-10` $g$, `-11` $f$, `11-` $g$ |
| Standard | The prime implicants with the outputs each is an implicant of | $P_1 = \lnot A \land C$ ($f$), $P_2 = B \land \lnot C$ ($g$), $P_3 = B \land C$ ($f$), $P_4 = A \land B$ ($g$), $P_5 = A \land B \land C$ ($f, g$) |
| Detailed | The chart: a column per 1 of each output | columns $1^{(f)}, 3^{(f)}, 7^{(f)}, 2^{(g)}, 6^{(g)}, 7^{(g)}$ |
| Standard | The essential prime implicants | $P_1 = \lnot A \land C,\ P_2 = B \land \lnot C$ |
| Detailed | Petrick's method | $(P_3 \lor P_5)(P_4 \lor P_5)$ |
| Maximal | Multiplied out, with absorption | $= P_5 \lor P_3 P_4$ |
| Standard | The joint minimal covers, 3 terms with 7 literals | $\{P_1, P_2, P_5\}$ |
| Standard | Together 3 products, 7 literals, 4 inputs to the ORs; each output alone 4 products, 8 literals | |
| Brief | The joint minimal DNF of each output | $f = \lnot A \land C \lor A \land B \land C$, $g = B \land \lnot C \lor A \land B \land C$ |

`111` is not ✓ in the first round: it combines with `011` and `110`, but only into terms of one
output. So $A \land B \land C$ stays a prime implicant of $f$ and $g$ together, and Petrick's
method picks it once for both instead of $B \land C$ and $A \land B$.

Built: all of the above. Tests: `tests/logic.rs` (`the_joint_working_names_the_shared_primes_and_the_saving`).

---

## Equations

Code in `crates/quantus-core/src/eval/equation_steps.rs`. **Built** for linear and quadratic
equations with one unknown, rational coefficients and no units; every other equation has no
lines. Before any line is shown, each side's reading is compared with the evaluator at three
points and the last line's solutions with the solver's.

| Level | `2x + 4 = 10` |
|---|---|
| **Brief** | $2x = 6$, $x = 3$ |
| **Standard** | also the lines that multiply out, combine or swap sides, where there are any |
| **Detailed** | $2x + 4 - 4 = 10 - 4$, $2x = 6$, $\frac{2x}{2} = \frac{6}{2}$, $x = 3$ |
| **Maximal** | nothing more |

With several letters, `rearrange.rs` solves for one of them when asked (`api::rearrange`); those
lines have no levels.

A linear inequality has the same lines; a negative factor turns its relation. `x` in a
denominator is multiplied out, one square root is isolated and squared away, and a value that
this brings in is left out in a last line. Two linear equations are eliminated by
`api::rearrange`.

Not built: exponential equations, two square roots, quadratic inequalities line by line.

## Fixed along the way

Problems in the Brief steps that were fixed while writing this document (tests in
`tests/algebra_milestone5.rs` and `tests/analysis.rs`):

- `x^2 \cdot x^3`, `(x^2)^3`: labelled "canonical form"; now "Same base: add the exponents" and
  "Power of a power: multiply the exponents".
- `3+x^2-2x`: a pure reordering was labelled "Combine like terms"; now "Order the terms by
  descending powers".
- `\frac{x}{2} → \frac{1}{2}x` and `\frac{1}{1-x} → \frac{-1}{x-1}` used the canonical-form text;
  now each says what it does.
- `\log_2(8)`: the first step started at $\frac{\ln 8}{\ln 2}$; now at $\log_2 8$, with the reason
  $8 = 2^3$ in the text.
- `\frac{1}{\sqrt{3}-1}`: was extended by $-\sqrt{3} - 1$; now by the conjugate $\sqrt{3} + 1$.
- `2\sin x\cos x`: the identity in the text now includes the constant factor.
- Extrema of `x^3-3x^2+2`: the zero-product step $x = 0 \lor 3x - 6 = 0$ is now shown.
- Extrema of `x e^{2x}`: "Factor out" no longer repeats the equation.
- Antiderivative of `\frac{x^2+1}{x-1}`: the step "$\frac{2}{x-1} = \frac{2}{x-1}$" is gone.
- Quotient rule: $((x - 1)^2)^2$ is now $(x - 1)^4$.
- Zeros of `\sin(x^2)`: "$x^2 = 0 + k \cdot 2\pi$" is now "$x^2 = k \cdot 2\pi$".

## Order of work

Biggest gain first (all done):

1. The setting, sub-step list and merging (no visible change at Brief).
2. Complete the square, common denominator, minus before a bracket.
3. Cancelling (`\cancel`, domain notes) and factoring.
4. Expand and collect.
5. Analysis "Simplify" via the algebra sub-steps; quadratic formula; zero product.
6. Roots, powers, logs, trig.
7. Tangent, area, limits, integrals.
8. Calculator.

## Decisions

- Default level: **Standard**.
- Calculator arithmetic: **Maximal** only.
- Domain notes at Maximal: **both** the restrictions visible in the input and those of cancelled
  factors.
- `\cancel`: used, behind the `cancel_marks` toggle (see [How it could be built](#how-it-could-be-built)).
