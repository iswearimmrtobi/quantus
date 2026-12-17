//! A small expression dialect for lessons written as data (Quantus Learning's `is:`, `when:`,
//! `require:` …): numbers and names, `+ - * / ^`, comparisons, `and`/`or`/`not`, a fixed list of
//! functions, and words compared with `==` and `!=`. Nothing else: no assignment, no loops, no
//! user functions.
//!
//! Numbers are exact ([`Value`]): `100 * 0.07 * 3` is the whole number 21, so a condition like
//! `round(x) == x` means what it says. A flag is 1 when true, 0 when false.
//!
//! The values an expression reads come as JSON: a number (or a string holding one, `"8/7"`), a
//! word (any other string), a map of fields (`material.rho`; a map with an `id` stands for that
//! word), or a list (`sum(i)`; `devices.p` is the list of the items' `p`).

use dashu::integer::{IBig, UBig};
use dashu::rational::RBig;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json};

use crate::error::Span;
use crate::eval::calculator::fraction_node;
use crate::latex::{exact, serializer};
use crate::num::{Decimal, MathFunction, Value};
use crate::text::msg;
use crate::{QuantusError, Result};

/// Significant digits of a result's `number` unless the request asks for others.
const DEFAULT_DIGITS: usize = 20;
/// Digits an irrational value is worked out to where it is compared or rounded.
const COMPARE_DIGITS: usize = 60;
/// The most decimals `round(x, d)` takes either way.
const MAX_ROUND_DIGITS: i64 = 100;

/// An expression to read, and optionally the values to evaluate it with.
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ExpressionRequest {
    pub expression: String,
    /// The values by name. Without them the expression is only parsed.
    pub values: Option<Map<String, Json>>,
    /// Names that hold a word, for parsing without values: next to one, a bare name is a word.
    pub words: Vec<String>,
    /// Significant digits of a number in the answer; default 20.
    pub precision: Option<usize>,
}

/// What an expression reads and, with values, what it comes to.
#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExpressionResponse {
    /// The names the expression reads, each once, in order: `u`, `material.rho`.
    pub names: Vec<String>,
    /// The words it compares a name with: `asks == r` gives `{ name: asks, word: r }`.
    pub words: Vec<WordUse>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value: Option<ExpressionValue>,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
pub struct WordUse {
    pub name: String,
    pub word: String,
}

/// A result: a number (exact where it can be), a word, or a list of either.
#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ExpressionValue {
    Number {
        /// The decimal, to the precision asked for.
        number: String,
        /// A rational result exactly, `8/7`; it may be passed back as a value.
        #[serde(skip_serializing_if = "Option::is_none")]
        exact: Option<String>,
        /// The exact result as LaTeX Quantus reads (`\frac{8}{7}`, `2\sqrt{3}`), where there is one.
        #[serde(skip_serializing_if = "Option::is_none")]
        latex: Option<String>,
    },
    Word { word: String },
    List { items: Vec<ExpressionValue> },
}

/// Parses `request.expression`; with values, evaluates it too.
pub fn expression(request: &ExpressionRequest) -> Result<ExpressionResponse> {
    let source = &request.expression;
    let parsed = parse(source)?;
    let precision = request.precision.unwrap_or(DEFAULT_DIGITS);
    let empty = Map::new();
    let values = request.values.as_ref().unwrap_or(&empty);
    let scope = Scope { values, words: &request.words };
    let mut names = Vec::new();
    let mut words = Vec::new();
    uses(&parsed, &scope, &mut names, &mut words);
    let value = match &request.values {
        Some(_) => {
            let evaluation = Evaluation { scope: &scope, source };
            Some(evaluation.answer(&evaluation.evaluate(&parsed)?, precision)?)
        }
        None => None,
    };
    Ok(ExpressionResponse { names, words, value })
}

// ---------------------------------------------------------------------------------------
// The tree
// ---------------------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq)]
enum Node {
    Number(RBig, Span),
    /// A value's name, maybe dotted: `u`, `material.rho`.
    Name(String, Span),
    /// A word in quotes: `'rear-window'`.
    Quoted(String, Span),
    Negate(Box<Node>, Span),
    Not(Box<Node>, Span),
    Binary(Operator, Box<Node>, Box<Node>, Span),
    Call(Function, Vec<Node>, Span),
}

impl Node {
    fn span(&self) -> Span {
        match self {
            Node::Number(_, s)
            | Node::Name(_, s)
            | Node::Quoted(_, s)
            | Node::Negate(_, s)
            | Node::Not(_, s)
            | Node::Binary(_, _, _, s)
            | Node::Call(_, _, s) => *s,
        }
    }

    /// The node with its stretch widened to `span`: a bracketed part with its brackets.
    fn spanning(mut self, span: Span) -> Node {
        match &mut self {
            Node::Number(_, s)
            | Node::Name(_, s)
            | Node::Quoted(_, s)
            | Node::Negate(_, s)
            | Node::Not(_, s)
            | Node::Binary(_, _, _, s)
            | Node::Call(_, _, s) => *s = span,
        }
        self
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Operator {
    Add,
    Subtract,
    Multiply,
    Divide,
    Power,
    Less,
    LessEqual,
    Greater,
    GreaterEqual,
    Equal,
    NotEqual,
    And,
    Or,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Function {
    Sqrt,
    Abs,
    Min,
    Max,
    Round,
    Floor,
    Ceil,
    Log,
    Exp,
    Sin,
    Cos,
    Sum,
    Count,
}

impl Function {
    const ALL: [(&'static str, Function); 13] = [
        ("sqrt", Function::Sqrt),
        ("abs", Function::Abs),
        ("min", Function::Min),
        ("max", Function::Max),
        ("round", Function::Round),
        ("floor", Function::Floor),
        ("ceil", Function::Ceil),
        ("log", Function::Log),
        ("exp", Function::Exp),
        ("sin", Function::Sin),
        ("cos", Function::Cos),
        ("sum", Function::Sum),
        ("count", Function::Count),
    ];

    fn named(name: &str) -> Option<Function> {
        Function::ALL.iter().find(|(n, _)| *n == name).map(|(_, f)| *f)
    }

    fn name(self) -> &'static str {
        Function::ALL.iter().find(|(_, f)| *f == self).map(|(n, _)| *n).unwrap_or("?")
    }

    /// The fewest and the most arguments.
    fn arity(self) -> (usize, usize) {
        match self {
            Function::Min | Function::Max | Function::Sum => (1, usize::MAX),
            Function::Round => (1, 2),
            _ => (1, 1),
        }
    }
}

// ---------------------------------------------------------------------------------------
// Lexer
// ---------------------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq)]
enum Token {
    Number(Decimal),
    Name(String),
    Quoted(String),
    Symbol(&'static str),
}

const SYMBOLS: [&str; 15] = ["<=", ">=", "==", "!=", "<", ">", "+", "-", "*", "/", "^", "(", ")", ",", "."];

fn located(message: String, start: usize, end: usize) -> QuantusError {
    QuantusError::other(message).at(Span { start, end })
}

fn tokens(source: &str) -> Result<Vec<(Token, Span)>> {
    let chars: Vec<char> = source.chars().collect();
    let mut out = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        let start = i;
        if c.is_whitespace() {
            i += 1;
            continue;
        }
        if c.is_ascii_digit() || (c == '.' && chars.get(i + 1).is_some_and(char::is_ascii_digit)) {
            while i < chars.len() && (chars[i].is_ascii_digit() || chars[i] == '.') {
                i += 1;
            }
            // An exponent only where digits follow: `4.7e3`, `1e-6`.
            if i < chars.len() && (chars[i] == 'e' || chars[i] == 'E') {
                let mut j = i + 1;
                if j < chars.len() && (chars[j] == '+' || chars[j] == '-') {
                    j += 1;
                }
                if j < chars.len() && chars[j].is_ascii_digit() {
                    i = j;
                    while i < chars.len() && chars[i].is_ascii_digit() {
                        i += 1;
                    }
                }
            }
            let text: String = chars[start..i].iter().collect();
            let number = Decimal::parse(&text)
                .ok_or_else(|| located(msg!("core.expression.bad_number", text), start, i))?;
            out.push((Token::Number(number), Span { start, end: i }));
        } else if c.is_ascii_alphabetic() || c == '_' {
            while i < chars.len() && (chars[i].is_ascii_alphanumeric() || chars[i] == '_') {
                i += 1;
            }
            out.push((Token::Name(chars[start..i].iter().collect()), Span { start, end: i }));
        } else if c == '\'' {
            i += 1;
            while i < chars.len() && chars[i] != '\'' {
                i += 1;
            }
            if i == chars.len() {
                return Err(located(msg!("core.expression.unclosed_quote"), start, i));
            }
            i += 1;
            out.push((Token::Quoted(chars[start + 1..i - 1].iter().collect()), Span { start, end: i }));
        } else {
            let rest: String = chars[i..chars.len().min(i + 2)].iter().collect();
            let Some(symbol) = SYMBOLS.iter().find(|s| rest.starts_with(**s)) else {
                return Err(located(msg!("core.expression.unexpected", c), start, start + 1));
            };
            i += symbol.chars().count();
            out.push((Token::Symbol(symbol), Span { start, end: i }));
        }
    }
    Ok(out)
}

// ---------------------------------------------------------------------------------------
// Parser
// ---------------------------------------------------------------------------------------

fn parse(source: &str) -> Result<Node> {
    let mut parser = Parser { tokens: tokens(source)?, at: 0, length: source.chars().count() };
    let node = parser.or()?;
    match parser.tokens.get(parser.at) {
        None => Ok(node),
        Some((Token::Symbol(")"), span)) => Err(located(msg!("core.expression.unopened_bracket"), span.start, span.end)),
        Some((_, span)) => Err(parser.unexpected(*span)),
    }
}

struct Parser {
    tokens: Vec<(Token, Span)>,
    at: usize,
    length: usize,
}

fn joined(a: Span, b: Span) -> Span {
    Span { start: a.start, end: b.end }
}

impl Parser {
    fn peek(&self) -> Option<&Token> {
        self.tokens.get(self.at).map(|(t, _)| t)
    }

    fn is_symbol(&self, symbol: &str) -> bool {
        matches!(self.peek(), Some(Token::Symbol(s)) if *s == symbol)
    }

    fn is_word(&self, word: &str) -> bool {
        matches!(self.peek(), Some(Token::Name(n)) if n == word)
    }

    fn next(&mut self) -> Result<(Token, Span)> {
        match self.tokens.get(self.at) {
            Some(token) => {
                self.at += 1;
                Ok(token.clone())
            }
            None => Err(located(msg!("core.expression.ends_early"), self.length, self.length)),
        }
    }

    fn unexpected(&self, span: Span) -> QuantusError {
        let text = match &self.tokens[self.at].0 {
            Token::Number(n) => n.to_string(),
            Token::Name(n) => n.clone(),
            Token::Quoted(w) => format!("'{w}'"),
            Token::Symbol(s) => s.to_string(),
        };
        located(msg!("core.expression.unexpected", text), span.start, span.end)
    }

    fn binary(op: Operator, left: Node, right: Node) -> Node {
        let span = joined(left.span(), right.span());
        Node::Binary(op, Box::new(left), Box::new(right), span)
    }

    fn or(&mut self) -> Result<Node> {
        let mut node = self.and()?;
        while self.is_word("or") {
            self.at += 1;
            node = Parser::binary(Operator::Or, node, self.and()?);
        }
        Ok(node)
    }

    fn and(&mut self) -> Result<Node> {
        let mut node = self.not()?;
        while self.is_word("and") {
            self.at += 1;
            node = Parser::binary(Operator::And, node, self.not()?);
        }
        Ok(node)
    }

    fn not(&mut self) -> Result<Node> {
        if self.is_word("not") {
            let (_, span) = self.next()?;
            let operand = self.not()?;
            let span = joined(span, operand.span());
            return Ok(Node::Not(Box::new(operand), span));
        }
        self.comparison()
    }

    fn comparison_operator(&self) -> Option<Operator> {
        Some(match self.peek()? {
            Token::Symbol("<") => Operator::Less,
            Token::Symbol("<=") => Operator::LessEqual,
            Token::Symbol(">") => Operator::Greater,
            Token::Symbol(">=") => Operator::GreaterEqual,
            Token::Symbol("==") => Operator::Equal,
            Token::Symbol("!=") => Operator::NotEqual,
            _ => return None,
        })
    }

    fn comparison(&mut self) -> Result<Node> {
        let left = self.sum()?;
        let Some(op) = self.comparison_operator() else {
            return Ok(left);
        };
        self.at += 1;
        let node = Parser::binary(op, left, self.sum()?);
        if self.comparison_operator().is_some() {
            let span = self.tokens[self.at].1;
            return Err(located(msg!("core.expression.chained_comparison"), span.start, span.end));
        }
        Ok(node)
    }

    fn sum(&mut self) -> Result<Node> {
        let mut node = self.term()?;
        loop {
            let op = if self.is_symbol("+") {
                Operator::Add
            } else if self.is_symbol("-") {
                Operator::Subtract
            } else {
                return Ok(node);
            };
            self.at += 1;
            node = Parser::binary(op, node, self.term()?);
        }
    }

    fn term(&mut self) -> Result<Node> {
        let mut node = self.unary()?;
        loop {
            let op = if self.is_symbol("*") {
                Operator::Multiply
            } else if self.is_symbol("/") {
                Operator::Divide
            } else {
                return Ok(node);
            };
            self.at += 1;
            node = Parser::binary(op, node, self.unary()?);
        }
    }

    /// `-2^2` is `-(2^2)`.
    fn unary(&mut self) -> Result<Node> {
        if self.is_symbol("-") {
            let (_, span) = self.next()?;
            let operand = self.unary()?;
            let span = joined(span, operand.span());
            return Ok(Node::Negate(Box::new(operand), span));
        }
        self.power()
    }

    /// `^` binds to the right: `2^3^2` is `2^9`; its exponent may be negative, `10^-3`.
    fn power(&mut self) -> Result<Node> {
        let base = self.atom()?;
        if self.is_symbol("^") {
            self.at += 1;
            return Ok(Parser::binary(Operator::Power, base, self.unary()?));
        }
        Ok(base)
    }

    fn atom(&mut self) -> Result<Node> {
        let (token, span) = self.next()?;
        match token {
            Token::Number(n) => Ok(Node::Number(n.to_rational(), span)),
            Token::Quoted(word) => Ok(Node::Quoted(word, span)),
            Token::Symbol("(") => {
                let node = self.or()?;
                let close = self.close(span)?;
                Ok(node.spanning(joined(span, close)))
            }
            Token::Name(first) if !matches!(first.as_str(), "and" | "or" | "not") => {
                let mut name = first;
                let mut end = span.end;
                while self.is_symbol(".") {
                    self.at += 1;
                    match self.next()? {
                        (Token::Name(field), field_span) => {
                            name = format!("{name}.{field}");
                            end = field_span.end;
                        }
                        (_, field_span) => {
                            self.at -= 1;
                            return Err(self.unexpected(field_span));
                        }
                    }
                }
                let span = Span { start: span.start, end };
                if self.is_symbol("(") {
                    return self.call(name, span);
                }
                Ok(Node::Name(name, span))
            }
            _ => {
                self.at -= 1;
                Err(self.unexpected(span))
            }
        }
    }

    fn close(&mut self, open: Span) -> Result<Span> {
        match self.tokens.get(self.at) {
            Some((Token::Symbol(")"), span)) => {
                let span = *span;
                self.at += 1;
                Ok(span)
            }
            Some((_, span)) => Err(self.unexpected(*span)),
            None => Err(located(msg!("core.expression.unclosed_bracket"), open.start, open.end)),
        }
    }

    fn call(&mut self, name: String, name_span: Span) -> Result<Node> {
        let Some(function) = Function::named(&name) else {
            let all: Vec<&str> = Function::ALL.iter().map(|(n, _)| *n).collect();
            return Err(located(msg!("core.expression.unknown_function", name, all.join(", ")), name_span.start, name_span.end));
        };
        let (_, open) = self.next()?;
        let mut arguments = Vec::new();
        if !self.is_symbol(")") {
            arguments.push(self.or()?);
            while self.is_symbol(",") {
                self.at += 1;
                arguments.push(self.or()?);
            }
        }
        let close = self.close(open)?;
        let span = joined(name_span, close);
        let (fewest, most) = function.arity();
        if arguments.len() < fewest || arguments.len() > most {
            let takes = match (fewest, most) {
                (1, 1) => msg!("core.expression.takes_one"),
                (1, 2) => msg!("core.expression.takes_one_or_two"),
                _ => msg!("core.expression.takes_some"),
            };
            return Err(located(msg!("core.expression.arguments", function.name(), takes), span.start, span.end));
        }
        Ok(Node::Call(function, arguments, span))
    }
}

// ---------------------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------------------

/// What a name or a part of an expression holds while it is evaluated.
#[derive(Clone, Debug)]
enum Datum {
    Number(Value),
    Word(String),
    List(Vec<Datum>),
    /// A map of fields; with an `id`, it also stands for that word.
    Record(Map<String, Json>),
}

impl Datum {
    fn of(json: &Json) -> Option<Datum> {
        Some(match json {
            Json::Bool(flag) => Datum::Number(Value::int(i64::from(*flag))),
            Json::Number(n) => Datum::Number(Value::from_decimal(&Decimal::parse(&n.to_string())?)),
            Json::String(s) => match number_text(s) {
                Some(n) => Datum::Number(n),
                None => Datum::Word(s.clone()),
            },
            Json::Array(items) => Datum::List(items.iter().map(Datum::of).collect::<Option<_>>()?),
            Json::Object(fields) => Datum::Record(fields.clone()),
            Json::Null => return None,
        })
    }

    fn word(&self) -> Option<&str> {
        match self {
            Datum::Word(w) => Some(w),
            Datum::Record(fields) => fields.get("id").and_then(Json::as_str),
            _ => None,
        }
    }
}

/// A number written as text: `0.5`, `-4.7e3`, `8/7`.
fn number_text(text: &str) -> Option<Value> {
    let (numerator, denominator) = match text.split_once('/') {
        Some((n, d)) => (n, Some(d)),
        None => (text, None),
    };
    let first = numerator.trim_start_matches('-').chars().next()?;
    if !(first.is_ascii_digit() || first == '.') {
        return None;
    }
    let mut value = Value::from_decimal(&Decimal::parse(numerator)?);
    if let Some(d) = denominator {
        value = value.div(&Value::from_decimal(&Decimal::parse(d)?)).ok()?;
    }
    Some(value)
}

fn field_of(datum: &Datum, field: &str) -> Option<Datum> {
    match datum {
        Datum::Record(fields) => Datum::of(fields.get(field)?),
        // `devices.p`: the field of every item.
        Datum::List(items) => Some(Datum::List(items.iter().map(|item| field_of(item, field)).collect::<Option<_>>()?)),
        _ => None,
    }
}

/// The two sides of a comparison of words: the one whose word is looked up, and the one read as
/// a word where it is a bare name (`asks == i`: `i` is the word, even if a value `i` exists).
fn word_sides<'n>(scope: &Scope, left: &'n Node, right: &'n Node) -> Option<(&'n Node, &'n Node)> {
    let holds = |node: &Node| matches!(node, Node::Name(name, _) if scope.holds_word(name));
    let quoted = |node: &Node| matches!(node, Node::Quoted(..));
    if holds(left) {
        Some((left, right))
    } else if holds(right) {
        Some((right, left))
    } else if quoted(left) {
        Some((left, right))
    } else if quoted(right) {
        Some((right, left))
    } else {
        None
    }
}

struct Scope<'a> {
    values: &'a Map<String, Json>,
    /// Names the request says hold a word.
    words: &'a [String],
}

impl Scope<'_> {
    fn lookup(&self, name: &str) -> Option<Datum> {
        let mut fields = name.split('.');
        let mut datum = Datum::of(self.values.get(fields.next()?)?)?;
        for field in fields {
            datum = field_of(&datum, field)?;
        }
        Some(datum)
    }

    /// Does the name hold a word (and so read a bare name next to it as a word)?
    fn holds_word(&self, name: &str) -> bool {
        self.words.iter().any(|w| w == name) || self.lookup(name).is_some_and(|d| d.word().is_some())
    }
}

struct Evaluation<'a> {
    scope: &'a Scope<'a>,
    source: &'a str,
}

impl Evaluation<'_> {
    fn text(&self, span: Span) -> String {
        self.source.chars().skip(span.start).take(span.end - span.start).collect()
    }

    fn fail(&self, message: String, span: Span) -> QuantusError {
        QuantusError::other(message).at(span)
    }

    fn resolve(&self, name: &str, span: Span) -> Result<Datum> {
        if let Some(datum) = self.scope.lookup(name) {
            return Ok(datum);
        }
        // Say which part of a dotted name is missing.
        let mut known = String::new();
        for field in name.split('.') {
            let path = if known.is_empty() { field.to_string() } else { format!("{known}.{field}") };
            if self.scope.lookup(&path).is_none() {
                let message = if known.is_empty() {
                    msg!("core.expression.unknown_name", field)
                } else {
                    msg!("core.expression.no_field", known, field)
                };
                return Err(self.fail(message, span));
            }
            known = path;
        }
        Err(self.fail(msg!("core.expression.unknown_name", name), span))
    }

    /// A datum where a number must stand.
    fn number_of(&self, datum: Datum, span: Span) -> Result<Value> {
        match datum {
            Datum::Number(v) => Ok(v),
            Datum::List(_) => Err(self.fail(msg!("core.expression.list_here", self.text(span)), span)),
            other if other.word().is_some() => Err(self.fail(msg!("core.expression.word_here", self.text(span)), span)),
            _ => Err(self.fail(msg!("core.expression.not_a_number", self.text(span)), span)),
        }
    }

    fn number(&self, node: &Node) -> Result<Value> {
        let datum = self.evaluate(node)?;
        self.number_of(datum, node.span())
    }

    fn truth(&self, node: &Node) -> Result<bool> {
        Ok(order(&self.number(node)?, &Value::zero(), node.span())?.is_ne())
    }

    fn real(&self, value: Value, span: Span) -> Result<Value> {
        if value.contains_imaginary() {
            Err(self.fail(msg!("core.expression.not_real", self.text(span)), span))
        } else {
            Ok(value)
        }
    }

    fn evaluate(&self, node: &Node) -> Result<Datum> {
        Ok(Datum::Number(match node {
            Node::Number(n, _) => Value::Rat(n.clone()),
            Node::Name(name, span) => return self.resolve(name, *span),
            Node::Quoted(_, span) => return Err(self.fail(msg!("core.expression.quoted_here"), *span)),
            Node::Negate(operand, _) => self.number(operand)?.neg(),
            Node::Not(operand, _) => flag(!self.truth(operand)?),
            Node::Binary(Operator::And, left, right, _) => flag(self.truth(left)? && self.truth(right)?),
            Node::Binary(Operator::Or, left, right, _) => flag(self.truth(left)? || self.truth(right)?),
            Node::Binary(op @ (Operator::Equal | Operator::NotEqual), left, right, _)
                if word_sides(self.scope, left, right).is_some() =>
            {
                let (subject, other) = word_sides(self.scope, left, right).expect("checked by the guard");
                let same = self.word(subject, other, false)? == self.word(other, subject, true)?;
                flag(same == (*op == Operator::Equal))
            }
            Node::Binary(op, left, right, span) => {
                let (a, b) = (self.number(left)?, self.number(right)?);
                let span = *span;
                match op {
                    Operator::Add => a.add(&b),
                    Operator::Subtract => a.sub(&b),
                    Operator::Multiply => a.mul(&b),
                    Operator::Divide => a.div(&b).map_err(|e| e.at(span))?,
                    Operator::Power => self.real(a.pow(&b).map_err(|e| e.at(span))?, span)?,
                    Operator::Less => flag(order(&a, &b, span)?.is_lt()),
                    Operator::LessEqual => flag(order(&a, &b, span)?.is_le()),
                    Operator::Greater => flag(order(&a, &b, span)?.is_gt()),
                    Operator::GreaterEqual => flag(order(&a, &b, span)?.is_ge()),
                    Operator::Equal => flag(order(&a, &b, span)?.is_eq()),
                    Operator::NotEqual => flag(order(&a, &b, span)?.is_ne()),
                    Operator::And | Operator::Or => unreachable!("handled above"),
                }
            }
            Node::Call(function, arguments, span) => self.call(*function, arguments, *span)?,
        }))
    }

    /// The word one side of a comparison of words stands for. `bare` reads a bare name as the
    /// word it spells.
    fn word(&self, node: &Node, other: &Node, bare: bool) -> Result<String> {
        let word = match node {
            Node::Quoted(word, _) => Some(word.clone()),
            Node::Name(name, _) if bare && !name.contains('.') => Some(name.clone()),
            Node::Name(name, span) => self.resolve(name, *span)?.word().map(str::to_string),
            _ => None,
        };
        word.ok_or_else(|| {
            self.fail(msg!("core.expression.word_only", self.text(other.span()), self.text(node.span())), node.span())
        })
    }

    fn call(&self, function: Function, arguments: &[Node], span: Span) -> Result<Value> {
        let data = arguments.iter().map(|a| self.evaluate(a)).collect::<Result<Vec<_>>>()?;
        if function == Function::Count {
            return match &data[0] {
                Datum::List(items) => Ok(Value::int(items.len() as i64)),
                _ => Err(self.fail(msg!("core.expression.count_list", self.text(arguments[0].span())), span)),
            };
        }
        // The numbers of the arguments; `sum`, `min` and `max` open lists up.
        let lists = matches!(function, Function::Sum | Function::Min | Function::Max);
        let mut numbers = Vec::new();
        for (datum, argument) in data.into_iter().zip(arguments) {
            match datum {
                Datum::List(items) if lists => {
                    for item in items {
                        numbers.push(self.number_of(item, argument.span())?);
                    }
                }
                datum => numbers.push(self.number_of(datum, argument.span())?),
            }
        }
        if numbers.is_empty() && function != Function::Sum {
            return Err(self.fail(msg!("core.expression.empty_list", function.name()), span));
        }
        let x = numbers.first().cloned().unwrap_or_else(Value::zero);
        let apply = |f: MathFunction| x.apply(f).map_err(|e| e.at(span));
        Ok(match function {
            Function::Sqrt => {
                if x.is_negative()? {
                    return Err(self.fail(msg!("core.expression.not_real", self.text(span)), span));
                }
                x.pow(&Value::ratio(1, 2)).map_err(|e| e.at(span))?
            }
            Function::Abs if x.is_negative()? => x.neg(),
            Function::Abs => x,
            Function::Sum => numbers.iter().fold(Value::zero(), |total, v| total.add(v)),
            Function::Min | Function::Max => {
                let mut best = x;
                for v in &numbers[1..] {
                    let o = order(v, &best, span)?;
                    if (function == Function::Min && o.is_lt()) || (function == Function::Max && o.is_gt()) {
                        best = v.clone();
                    }
                }
                best
            }
            Function::Round => {
                let digits = match numbers.get(1) {
                    None => 0,
                    Some(d) => d
                        .to_i64()
                        .filter(|d| d.abs() <= MAX_ROUND_DIGITS)
                        .ok_or_else(|| self.fail(msg!("core.expression.round_digits"), arguments[1].span()))?,
                };
                let scale = if digits >= 0 {
                    RBig::from(IBig::from(10).pow(digits as usize))
                } else {
                    RBig::from_parts(IBig::ONE, UBig::from(10u8).pow(digits.unsigned_abs() as usize))
                };
                let scaled = rational(&x, span)? * &scale;
                Value::Rat(RBig::from(scaled.round()) / scale)
            }
            Function::Floor => Value::Rat(RBig::from(rational(&x, span)?.floor())),
            Function::Ceil => Value::Rat(RBig::from(rational(&x, span)?.ceil())),
            Function::Log => apply(MathFunction::Ln)?,
            Function::Exp => apply(MathFunction::Exp)?,
            Function::Sin => apply(MathFunction::Sin)?,
            Function::Cos => apply(MathFunction::Cos)?,
            Function::Count => unreachable!("handled above"),
        })
    }

    fn answer(&self, datum: &Datum, precision: usize) -> Result<ExpressionValue> {
        Ok(match datum {
            Datum::Number(value) => {
                let number = value.decimal(precision)?.to_plain_string();
                let (exact, latex) = match value.as_rational() {
                    Some(r) => {
                        let exact = if *r.denominator() == UBig::ONE {
                            r.numerator().to_string()
                        } else {
                            format!("{}/{}", r.numerator(), r.denominator())
                        };
                        (Some(exact), Some(serializer::expression(&fraction_node(r))))
                    }
                    None => (None, exact::format(value)),
                };
                ExpressionValue::Number { number, exact, latex }
            }
            Datum::List(items) => {
                ExpressionValue::List { items: items.iter().map(|i| self.answer(i, precision)).collect::<Result<_>>()? }
            }
            other => match other.word() {
                Some(word) => ExpressionValue::Word { word: word.to_string() },
                None => return Err(QuantusError::other(msg!("core.expression.not_a_number", self.source))),
            },
        })
    }
}

fn flag(value: bool) -> Value {
    Value::int(i64::from(value))
}

/// The value as a rational: exactly if it is one, else from enough digits.
fn rational(value: &Value, span: Span) -> Result<RBig> {
    match value.as_rational() {
        Some(r) => Ok(r.clone()),
        None => Ok(value.decimal(COMPARE_DIGITS).map_err(|e| e.at(span))?.to_rational()),
    }
}

/// How `a` compares with `b`: exactly for rationals and for values that cancel, else by digits.
fn order(a: &Value, b: &Value, span: Span) -> Result<std::cmp::Ordering> {
    let difference = a.sub(b);
    if let Some(d) = difference.as_rational() {
        return Ok(d.cmp(&RBig::ZERO));
    }
    let d = difference.decimal(COMPARE_DIGITS).map_err(|e| e.at(span))?;
    Ok(if d.is_zero() {
        std::cmp::Ordering::Equal
    } else if d.is_negative() {
        std::cmp::Ordering::Less
    } else {
        std::cmp::Ordering::Greater
    })
}

// ---------------------------------------------------------------------------------------
// What an expression reads
// ---------------------------------------------------------------------------------------

fn add_name(names: &mut Vec<String>, name: &str) {
    if !names.iter().any(|known| known == name) {
        names.push(name.to_string());
    }
}

fn uses(node: &Node, scope: &Scope, names: &mut Vec<String>, words: &mut Vec<WordUse>) {
    match node {
        Node::Number(..) | Node::Quoted(..) => {}
        Node::Name(n, _) => add_name(names, n),
        Node::Negate(operand, _) | Node::Not(operand, _) => uses(operand, scope, names, words),
        Node::Binary(Operator::Equal | Operator::NotEqual, left, right, _)
            if word_sides(scope, left, right).is_some() =>
        {
            let (subject, other) = word_sides(scope, left, right).expect("checked by the guard");
            let literal = match other {
                Node::Quoted(w, _) => Some(w),
                Node::Name(w, _) if !w.contains('.') => Some(w),
                _ => None,
            };
            match (subject, other, literal) {
                (Node::Name(name, _), _, Some(word)) | (Node::Quoted(word, _), Node::Name(name, _), _) => {
                    add_name(names, name);
                    let found = WordUse { name: name.clone(), word: word.clone() };
                    if !words.contains(&found) {
                        words.push(found);
                    }
                }
                _ => {
                    uses(subject, scope, names, words);
                    uses(other, scope, names, words);
                }
            }
        }
        Node::Binary(_, left, right, _) => {
            uses(left, scope, names, words);
            uses(right, scope, names, words);
        }
        Node::Call(_, arguments, _) => {
            for argument in arguments {
                uses(argument, scope, names, words);
            }
        }
    }
}
