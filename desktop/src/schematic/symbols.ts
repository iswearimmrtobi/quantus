/**
 * Unit names and Greek letters written as words, turned into their symbols: `10Ohm` is `10Ω`,
 * `10uF` is `10µF`, `30deg` is `30°`, `2pi` is `2π`. The value fields of the circuit editors do
 * it as one types (`typedSymbols`), and the canvas shows the values with the symbols set in LaTeX
 * (`shownLatex`), files written before included. The engine reads the characters as it reads the
 * words: Ω and µ as units, the Greek letters as their commands.
 */

/** Greek letters by name. Names that turn up inside ordinary words (eta, nu, xi, chi) are left out. */
const GREEK: Record<string, string> = {
  alpha: 'α',
  beta: 'β',
  gamma: 'γ',
  delta: 'δ',
  epsilon: 'ε',
  varepsilon: 'ε',
  theta: 'θ',
  lambda: 'λ',
  mu: 'µ',
  pi: 'π',
  rho: 'ρ',
  sigma: 'σ',
  tau: 'τ',
  phi: 'φ',
  varphi: 'φ',
  omega: 'ω',
  Delta: 'Δ',
  Phi: 'Φ',
  Sigma: 'Σ',
  Omega: 'Ω',
};

/** The LaTeX of each symbol, for KaTeX. */
const LATEX: Record<string, string> = {
  '\u03a9': '\\Omega',
  // The ohm sign.
  '\u2126': '\\Omega',
  µ: '\\mu',
  μ: '\\mu',
  α: '\\alpha',
  β: '\\beta',
  γ: '\\gamma',
  δ: '\\delta',
  ε: '\\varepsilon',
  θ: '\\theta',
  λ: '\\lambda',
  π: '\\pi',
  ρ: '\\rho',
  σ: '\\sigma',
  τ: '\\tau',
  φ: '\\varphi',
  ω: '\\omega',
  Δ: '\\Delta',
  Φ: '\\Phi',
  Σ: '\\Sigma',
};

const NAMES = Object.keys(GREEK)
  .sort((a, b) => b.length - a.length)
  .join('|');

/** A number's end, with the spacing that may follow it: `10`, `4{,}7 `, `5\,`. */
const NUMBER = String.raw`(\d\}?\s*(?:\\[,;:!]\s*)?)`;

interface Rule {
  pattern: RegExp;
  replace(match: RegExpExecArray): string;
  /** A word that may still go on: not turned while the caret stands right after it. */
  word?: boolean;
}

const RULES: Rule[] = [
  // `\Omega` as a command, and `Ohm` after a number, with a prefix or without.
  { pattern: /\\Omega(?![A-Za-z])/g, replace: () => 'Ω' },
  {
    pattern: new RegExp(`${NUMBER}(k|M|G|T|m|n|p|u|µ|mu|\\\\mu\\s*)?[Oo]hm(?![a-z])`, 'g'),
    replace: (m) => `${m[1]}${micro(m[2] ?? '')}Ω`,
  },
  // `u`, `mu` and `\mu` as the prefix micro, between a number and a unit: `10uF`, `3\mu H`.
  { pattern: new RegExp(`${NUMBER}(u|mu|\\\\mu\\s*)(?=[A-Za-zΩ])`, 'g'), replace: (m) => `${m[1]}µ` },
  // `deg` after a number.
  { pattern: new RegExp(`${NUMBER}deg(?![a-z])`, 'g'), replace: (m) => `${m[1]}°` },
  // Greek letters as commands, and as words standing alone.
  { pattern: new RegExp(`\\\\(${NAMES})(?![A-Za-z])\\s?`, 'g'), replace: (m) => GREEK[m[1]] },
  { pattern: new RegExp(`(^|[^A-Za-z\\\\])(${NAMES})(?![A-Za-z])`, 'g'), replace: (m) => `${m[1]}${GREEK[m[2]]}`, word: true },
];

/** A prefix as typed, micro as `µ`. */
const micro = (prefix: string) => (/^(u|mu|\\mu\s*)$/.test(prefix) ? 'µ' : prefix);

/**
 * `text` with its unit names and Greek words turned into symbols, and where the caret is then. A
 * Greek word right before the `caret` is left as it is, as it may still be the start of another
 * word (`pi` of `pint`); it turns once something else follows, or when the caret is left out.
 */
export function typedSymbols(text: string, caret?: number): { text: string; caret: number } {
  let at = caret ?? text.length;
  for (const rule of RULES) {
    let out = '';
    let last = 0;
    rule.pattern.lastIndex = 0;
    for (let m = rule.pattern.exec(text); m; m = rule.pattern.exec(text)) {
      const end = m.index + m[0].length;
      if (rule.word && caret !== undefined && end === caret) continue;
      const replaced = rule.replace(m);
      out += text.slice(last, m.index) + replaced;
      last = end;
      // Only what changed moves the caret: a match starts with what it keeps (the number).
      let kept = 0;
      while (kept < replaced.length && replaced[kept] === m[0][kept]) kept += 1;
      const start = m.index + kept;
      if (end <= at) at += replaced.length - m[0].length;
      else if (start < at) at = m.index + replaced.length;
    }
    text = out + text.slice(last);
  }
  return { text, caret: at };
}

/** A value as typed, with its symbols in LaTeX, for KaTeX: `10Ohm` is `10\Omega{}`. */
export function shownLatex(latex: string): string {
  const { text } = typedSymbols(latex);
  return text
    .replace(/°/g, '^\\circ{}')
    .replace(/[\u03a9\u2126µμαβγδεθλπρστφωΔΦΣ]/g, (c) => `${LATEX[c]}{}`);
}
