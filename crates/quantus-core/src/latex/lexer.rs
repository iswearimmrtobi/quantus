//! Turns LaTeX source into tokens.
//!
//! Two things happen here that later stages rely on:
//! - **Numbers keep their decimal form as text.** `9{,}81`, `9,81` and `9.81` all become the
//!   token text `9.81`, so the value never passes through a float.
//! - **Purely visual markup disappears.** Spacing (`\,`, `\quad`) and the delimiter commands
//!   `\left`/`\right` are dropped, so the parser only ever sees structure.

use crate::{QuantusError, Result};
use crate::text::msg;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TokenType {
    Number,
    /// A run of letters (`kg`) or a Greek-letter command (`\omega`).
    Identifier,
    /// Any other backslash command (`\frac`, `\cdot`, `\sqrt`, …), text including the backslash.
    Command,
    Plus,
    Minus,
    Times,
    Divide,
    Caret,
    Underscore,
    Equals,
    /// `|`, `\vert`, `\lvert`, `\rvert`: opens or closes an absolute value.
    Pipe,
    /// `&`, between the cells of a matrix row.
    Ampersand,
    /// `\\`, between the rows of a matrix.
    RowBreak,
    LBrace,
    RBrace,
    LParen,
    RParen,
    LBracket,
    RBracket,
    /// `,` (with a space after it, else it is a decimal comma) or `;`, between arguments.
    Comma,
    /// `!`, the factorial.
    Bang,
    /// `'` or `′`, the minutes of an angle; `″` lexes as two of them.
    Prime,
    /// A comparison, its text one of `<`, `>`, `\le`, `\ge`, `\neq`.
    Relation,
    End,
}

#[derive(Clone, Debug)]
pub struct Token {
    pub kind: TokenType,
    pub text: String,
    /// 0-based character index into the source.
    pub position: usize,
    /// The character index after the token's source text (`9{,}81` ends after the `1`).
    pub end: usize,
}

const DEGREE: char = '°';

/// `\,` `\;` `\:` `\!` and friends: horizontal spacing, no meaning.
const SPACING_SYMBOLS: [char; 5] = [',', ';', ':', '!', ' '];

const IGNORED_COMMANDS: [&str; 7] =
    ["\\left", "\\right", "\\quad", "\\qquad", "\\displaystyle", "\\textstyle", "\\limits"];

const PIPE_COMMANDS: [&str; 3] = ["\\vert", "\\lvert", "\\rvert"];

/// Greek letters are identifiers: variable names (`\omega_0`) or constants (`\pi`).
const GREEK_COMMANDS: [&str; 38] = [
    "\\alpha", "\\beta", "\\gamma", "\\delta", "\\epsilon", "\\varepsilon", "\\zeta", "\\eta",
    "\\theta", "\\vartheta", "\\iota", "\\kappa", "\\lambda", "\\mu", "\\nu", "\\xi", "\\pi",
    "\\rho", "\\sigma", "\\tau", "\\upsilon", "\\phi", "\\varphi", "\\chi", "\\psi", "\\omega",
    "\\Gamma", "\\Delta", "\\Theta", "\\Lambda", "\\Xi", "\\Pi", "\\Sigma", "\\Upsilon",
    "\\Phi", "\\Psi", "\\Omega", "\\hbar",
];

/// Greek letters typed as characters read as their commands (`π` as `\\pi`). µ, μ and Ω are
/// left out: they are units (`µm`, `kΩ`) and read as identifiers.
const GREEK_LETTERS: [(char, &str); 32] = [
    ('α', "\\alpha"), ('β', "\\beta"), ('γ', "\\gamma"), ('δ', "\\delta"), ('ε', "\\epsilon"),
    ('ϵ', "\\epsilon"), ('ζ', "\\zeta"), ('η', "\\eta"), ('θ', "\\theta"), ('ϑ', "\\vartheta"),
    ('ι', "\\iota"), ('κ', "\\kappa"), ('λ', "\\lambda"), ('ν', "\\nu"), ('ξ', "\\xi"), ('π', "\\pi"),
    ('ρ', "\\rho"), ('σ', "\\sigma"), ('τ', "\\tau"), ('υ', "\\upsilon"), ('φ', "\\varphi"), ('ϕ', "\\phi"),
    ('χ', "\\chi"), ('ψ', "\\psi"), ('ω', "\\omega"), ('Γ', "\\Gamma"), ('Δ', "\\Delta"), ('Θ', "\\Theta"),
    ('Λ', "\\Lambda"), ('Π', "\\Pi"), ('Σ', "\\Sigma"), ('Φ', "\\Phi"),
];

pub fn tokenize(source: &str) -> Result<Vec<Token>> {
    Lexer { source, chars: source.chars().collect(), index: 0 }.tokenize()
}

struct Lexer<'a> {
    source: &'a str,
    chars: Vec<char>,
    index: usize,
}

impl Lexer<'_> {
    fn tokenize(mut self) -> Result<Vec<Token>> {
        let mut tokens = Vec::new();
        loop {
            self.skip_whitespace();
            let first = tokens.len();
            self.next_tokens(&mut tokens)?;
            let end = self.index;
            for token in &mut tokens[first..] {
                token.end = end;
            }
            if tokens.last().is_some_and(|t: &Token| t.kind == TokenType::End) {
                return Ok(tokens);
            }
        }
    }

    /// Reads the tokens of one piece of source: usually one, two for `°` and `″`, none for
    /// spacing.
    fn next_tokens(&mut self, tokens: &mut Vec<Token>) -> Result<()> {
        let Some(&c) = self.chars.get(self.index) else {
            tokens.push(Token { kind: TokenType::End, text: String::new(), position: self.index, end: 0 });
            return Ok(());
        };
        if c.is_ascii_digit() {
            tokens.push(self.number());
        } else if c == DEGREE && !self.at(1).is_some_and(char::is_alphabetic) {
            // A lone `°` is the degree sign, as `^\circ`.
            tokens.push(Token { kind: TokenType::Caret, text: "^".to_string(), position: self.index, end: 0 });
            tokens.push(Token { kind: TokenType::Command, text: "\\circ".to_string(), position: self.index, end: 0 });
            self.index += 1;
        } else if c == '\u{2033}' {
            for _ in 0..2 {
                tokens.push(Token { kind: TokenType::Prime, text: "'".to_string(), position: self.index, end: 0 });
            }
            self.index += 1;
        } else if let Some((_, command)) = GREEK_LETTERS.iter().find(|(letter, _)| *letter == c) {
            tokens.push(Token { kind: TokenType::Identifier, text: command.to_string(), position: self.index, end: 0 });
            self.index += 1;
        } else if c.is_alphabetic() || c == DEGREE {
            tokens.push(self.identifier());
        } else if c == '%' {
            tokens.push(Token { kind: TokenType::Identifier, text: "%".to_string(), position: self.index, end: 0 });
            self.index += 1;
        } else if c == '\u{25b6}' || c == '\u{25ba}' {
            // `▶`, the conversion arrow.
            tokens.push(Token { kind: TokenType::Command, text: "\\blacktriangleright".to_string(), position: self.index, end: 0 });
            self.index += 1;
        } else if c == '\u{2192}' {
            // `→` reads like `\to`.
            tokens.push(Token { kind: TokenType::Command, text: "\\to".to_string(), position: self.index, end: 0 });
            self.index += 1;
        } else if c == '\u{221e}' {
            // `∞` reads like `\infty`.
            tokens.push(Token { kind: TokenType::Command, text: "\\infty".to_string(), position: self.index, end: 0 });
            self.index += 1;
        } else if c == '\u{2109}' {
            tokens.push(Token { kind: TokenType::Identifier, text: "°F".to_string(), position: self.index, end: 0 });
            self.index += 1;
        } else if c == '\u{2103}' {
            // The one-character degree Celsius sign reads like `°C`.
            tokens.push(Token { kind: TokenType::Identifier, text: "°C".to_string(), position: self.index, end: 0 });
            self.index += 1;
        } else if c == '\\' {
            tokens.extend(self.command()?);
        } else {
            tokens.push(self.symbol()?);
        }
        Ok(())
    }

    fn error(&self, reason: String, position: usize) -> QuantusError {
        QuantusError::parse(reason, position, self.source)
    }

    fn at(&self, offset: usize) -> Option<char> {
        self.chars.get(self.index + offset).copied()
    }

    fn skip_whitespace(&mut self) {
        while self.at(0).is_some_and(|c| c.is_whitespace() || c == '~') {
            self.index += 1;
        }
    }

    fn digits(&mut self) -> String {
        let start = self.index;
        while self.at(0).is_some_and(|c| c.is_ascii_digit()) {
            self.index += 1;
        }
        self.chars[start..self.index].iter().collect()
    }

    fn number(&mut self) -> Token {
        let start = self.index;
        let mut text = self.digits();
        if let Some(fraction) = self.fractional_part() {
            text.push('.');
            text.push_str(&fraction);
        }
        Token { kind: TokenType::Number, text, position: start, end: 0 }
    }

    /// Accepts `,5`, `.5` and the LaTeX-typeset German form `{,}5`.
    fn fractional_part(&mut self) -> Option<String> {
        let start = self.index;
        if matches!(self.at(0), Some(',' | '.')) {
            self.index += 1;
        } else if self.at(0) == Some('{') && matches!(self.at(1), Some(',' | '.')) && self.at(2) == Some('}') {
            self.index += 3;
        } else {
            return None;
        }
        if !self.at(0).is_some_and(|c| c.is_ascii_digit()) {
            // `0{,}\overline{3}`: the period follows the separator at once.
            if self.chars[self.index..].starts_with(&['\\', 'o', 'v', 'e', 'r', 'l', 'i', 'n', 'e']) {
                return Some(String::new());
            }
            self.index = start; // a lone separator is not part of the number
            return None;
        }
        Some(self.digits())
    }

    fn identifier(&mut self) -> Token {
        let start = self.index;
        if self.at(0) == Some(DEGREE) {
            self.index += 1;
        }
        while self.at(0).is_some_and(char::is_alphabetic) {
            self.index += 1;
        }
        Token { kind: TokenType::Identifier, text: self.chars[start..self.index].iter().collect(), position: start, end: 0 }
    }

    /// Returns `None` for commands that carry no meaning for us (spacing, delimiters).
    fn command(&mut self) -> Result<Option<Token>> {
        let start = self.index;
        self.index += 1; // the backslash
        let Some(first) = self.at(0) else {
            return Err(self.error(msg!("core.latex.lexer.lone_backslash"), start));
        };

        if first == '\\' {
            self.index += 1;
            return Ok(Some(Token { kind: TokenType::RowBreak, text: "\\\\".to_string(), position: start, end: 0 }));
        }
        if !first.is_alphabetic() {
            self.index += 1;
            // `\{ … \}` are brackets like `( … )`.
            if first == '%' {
                return Ok(Some(Token { kind: TokenType::Identifier, text: "%".to_string(), position: start, end: 0 }));
            }
            if first == '{' {
                return Ok(Some(Token { kind: TokenType::LParen, text: "\\{".to_string(), position: start, end: 0 }));
            }
            if first == '}' {
                return Ok(Some(Token { kind: TokenType::RParen, text: "\\}".to_string(), position: start, end: 0 }));
            }
            if SPACING_SYMBOLS.contains(&first) {
                return Ok(None);
            }
            return Err(self.error(msg!("core.latex.lexer.unknown_command"), start));
        }

        while self.at(0).is_some_and(char::is_alphabetic) {
            self.index += 1;
        }
        let text: String = self.chars[start..self.index].iter().collect();
        // `\left.` and `\right.` are the invisible delimiter.
        if matches!(text.as_str(), "\\left" | "\\right") && self.at(0) == Some('.') {
            self.index += 1;
        }
        // `\left|` and `\right|` are bars that open and close: the Geometry mode tells them from
        // the bars that separate coordinates, `(1|\left|-2\right||3)`.
        if matches!(text.as_str(), "\\left" | "\\right") && self.at(0) == Some('|') {
            self.index += 1;
            return Ok(Some(Token { kind: TokenType::Pipe, text: format!("{text}|"), position: start, end: 0 }));
        }
        let relation = match text.as_str() {
            "\\lt" => Some("<"),
            "\\gt" => Some(">"),
            "\\le" | "\\leq" | "\\leqslant" => Some("\\le"),
            "\\ge" | "\\geq" | "\\geqslant" => Some("\\ge"),
            "\\neq" | "\\ne" => Some("\\neq"),
            _ => None,
        };
        Ok(if let Some(relation) = relation {
            Some(Token { kind: TokenType::Relation, text: relation.to_string(), position: start, end: 0 })
        } else if IGNORED_COMMANDS.contains(&text.as_str()) {
            None
        } else if PIPE_COMMANDS.contains(&text.as_str()) {
            let text = match text.as_str() {
                "\\lvert" => "\\left|",
                "\\rvert" => "\\right|",
                _ => "|",
            };
            Some(Token { kind: TokenType::Pipe, text: text.to_string(), position: start, end: 0 })
        } else if text == "\\infin" {
            // MathLive's other spelling of infinity.
            Some(Token { kind: TokenType::Command, text: "\\infty".to_string(), position: start, end: 0 })
        } else if text == "\\AA" {
            Some(Token { kind: TokenType::Identifier, text: "\u{c5}".to_string(), position: start, end: 0 })
        } else if GREEK_COMMANDS.contains(&text.as_str()) {
            Some(Token { kind: TokenType::Identifier, text, position: start, end: 0 })
        } else {
            Some(Token { kind: TokenType::Command, text, position: start, end: 0 })
        })
    }

    fn symbol(&mut self) -> Result<Token> {
        let start = self.index;
        let c = self.chars[self.index];
        self.index += 1;
        if c == '-' && self.at(0) == Some('>') {
            // `->`, the conversion arrow (or the arrow of a limit) as typed.
            self.index += 1;
            return Ok(Token { kind: TokenType::Command, text: "\\to".into(), position: start, end: 0 });
        }
        let kind = match c {
            '+' => TokenType::Plus,
            // Pasted text often has the typographic minus and the other multiplication dots.
            '-' | '\u{2212}' | '\u{2013}' => TokenType::Minus,
            '*' | '·' | '×' | '\u{22c5}' | '\u{2219}' => TokenType::Times,
            '/' | '÷' => TokenType::Divide,
            '^' => TokenType::Caret,
            '_' => TokenType::Underscore,
            '=' => TokenType::Equals,
            '|' => TokenType::Pipe,
            '&' => TokenType::Ampersand,
            '{' => TokenType::LBrace,
            '}' => TokenType::RBrace,
            '(' => TokenType::LParen,
            ')' => TokenType::RParen,
            '[' => TokenType::LBracket,
            ']' => TokenType::RBracket,
            ',' | ';' => TokenType::Comma,
            '!' => TokenType::Bang,
            '\'' | '\u{2032}' => TokenType::Prime,
            '<' | '>' => TokenType::Relation,
            '\u{2264}' => return Ok(Token { kind: TokenType::Relation, text: "\\le".into(), position: start, end: 0 }),
            '\u{2265}' => return Ok(Token { kind: TokenType::Relation, text: "\\ge".into(), position: start, end: 0 }),
            '\u{2260}' => return Ok(Token { kind: TokenType::Relation, text: "\\neq".into(), position: start, end: 0 }),
            _ => return Err(self.error(msg!("core.latex.lexer.unexpected_character"), start)),
        };
        Ok(Token { kind, text: c.to_string(), position: start, end: 0 })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn texts(source: &str) -> Vec<(TokenType, String)> {
        tokenize(source).unwrap().into_iter().map(|t| (t.kind, t.text)).collect()
    }

    #[test]
    fn decimal_separators_all_become_a_point() {
        for source in ["9{,}81", "9,81", "9.81"] {
            assert_eq!(texts(source)[0], (TokenType::Number, "9.81".to_string()), "{source}");
        }
    }

    #[test]
    fn a_lone_separator_is_not_part_of_the_number() {
        let error = tokenize("9.").unwrap_err();
        assert_eq!(error.position(), Some(1), "the number ends at 9, the point is unexpected");
    }

    #[test]
    fn spacing_and_delimiters_vanish() {
        let kinds: Vec<_> = texts("2\\,\\left(3\\right)\\quad~4").into_iter().map(|t| t.0).collect();
        use TokenType::*;
        assert_eq!(kinds, [Number, LParen, Number, RParen, Number, End]);
    }

    #[test]
    fn greek_commands_are_identifiers_and_others_commands() {
        let tokens = texts("\\omega\\frac");
        assert_eq!(tokens[0], (TokenType::Identifier, "\\omega".to_string()));
        assert_eq!(tokens[1], (TokenType::Command, "\\frac".to_string()));
    }

    #[test]
    fn greek_characters_read_as_their_commands_but_units_stay() {
        assert_eq!(texts("2π")[1], (TokenType::Identifier, "\\pi".to_string()));
        assert_eq!(texts("φ_1")[0], (TokenType::Identifier, "\\varphi".to_string()));
        assert_eq!(texts("5kΩ")[1], (TokenType::Identifier, "kΩ".to_string()));
        assert_eq!(texts("3µF")[1], (TokenType::Identifier, "µF".to_string()));
    }

    #[test]
    fn infinity_has_one_spelling() {
        for source in ["\\infty", "\\infin", "\u{221e}"] {
            assert_eq!(texts(source)[0], (TokenType::Command, "\\infty".to_string()), "{source}");
        }
    }

    #[test]
    fn pipes_are_tokens_in_every_spelling() {
        let kinds: Vec<_> = texts("|x|\\left|x\\right|\\lvert x\\rvert").into_iter().map(|t| t.0).collect();
        assert_eq!(kinds.iter().filter(|k| **k == TokenType::Pipe).count(), 6);
    }

    #[test]
    fn degree_sign_starts_an_identifier() {
        assert_eq!(texts("°C")[0], (TokenType::Identifier, "°C".to_string()));
    }

    #[test]
    fn positions_are_character_indices() {
        let tokens = tokenize("µm + 2").unwrap();
        assert_eq!(tokens.iter().map(|t| t.position).collect::<Vec<_>>(), [0, 3, 5, 6]);
    }

    #[test]
    fn errors_point_at_the_offending_character() {
        let error = tokenize("2 # 3").unwrap_err();
        assert_eq!(error.position(), Some(2));
        assert_eq!(error.to_string(), "Unexpected character '#'. (at position 3: '# 3')");
        assert_eq!(tokenize("2\\").unwrap_err().position(), Some(1));
        assert!(tokenize("\\#").unwrap_err().to_string().starts_with("Unknown command '\\#'."));
    }
}
