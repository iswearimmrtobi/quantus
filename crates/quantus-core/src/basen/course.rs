//! Basis-N for a first course in digital technology: whole numbers written in any base from 2 to
//! 36, in a word of any width from 1 to 64 bit, with the working a student writes down.
//!
//! - Writing a number in a base: divide by the base again and again; the remainders, read from
//!   the last, are the digits.
//! - Reading digits: each digit times its place value, added up.
//! - Between the bases 2, 8 and 16: the bits grouped in threes or fours from the right, or each
//!   digit split into its bits.
//!
//! The Basis-N mode of the calculator ([`crate::basen`]) stays as it is; this is what tasks and
//! their checks ask of it. Stateless, like the logic mode.

use serde::{Deserialize, Serialize};

use crate::logic::working::Working;
use super::arithmetic::{BitSum, Operation};
use super::signed::{self, Representation};
use crate::settings::StepDetail::{Brief, Detailed, Standard};
use crate::text::msg;
use crate::{QuantusError, Result};

/// How a number is written: its base (2–36), the width of its word in bits if it has one, and
/// how the word's bits stand for a number. A signed word is written as its pattern in the base,
/// except in base 10, where it is the number with its sign.
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct NumberFormat {
    pub base: u32,
    /// The word's width in bits, 1–64; none for a number of any size.
    pub width: Option<u32>,
    pub representation: Representation,
}

impl Default for NumberFormat {
    fn default() -> Self {
        NumberFormat { base: 10, width: None, representation: Representation::Unsigned }
    }
}

impl NumberFormat {
    pub fn new(base: u32, width: Option<u32>) -> NumberFormat {
        NumberFormat { base, width, representation: Representation::Unsigned }
    }

    pub fn signed(base: u32, width: u32, representation: Representation) -> NumberFormat {
        NumberFormat { base, width: Some(width), representation }
    }

    /// The format, if its base and width can be.
    pub fn checked(self) -> Result<NumberFormat> {
        if !(2..=36).contains(&self.base) {
            return Err(QuantusError::other(msg!("core.basen.course.base_range", self.base)));
        }
        if let Some(width) = self.width {
            if !(1..=64).contains(&width) {
                return Err(QuantusError::other(msg!("core.basen.course.width_range", width)));
            }
        }
        if !self.representation.plain() && self.width.is_none() {
            return Err(QuantusError::other(msg!("core.basen.course.needs_width")));
        }
        Ok(self)
    }

    /// The largest number the word holds, unsigned.
    pub fn max(self) -> u128 {
        match self.width {
            Some(width) => (1u128 << width) - 1,
            None => u128::from(u64::MAX),
        }
    }

    /// How many digits the word fills in a base that is a power of two: 8 bit are 2 hex digits.
    pub fn digit_count(self) -> Option<usize> {
        let bits = bits_per_digit(self.base)?;
        self.width.map(|width| width.div_ceil(bits) as usize)
    }
}

/// The bits one digit of `base` stands for, if the base is a power of two.
pub fn bits_per_digit(base: u32) -> Option<u32> {
    base.is_power_of_two().then(|| base.trailing_zeros())
}

const DIGITS: &[u8; 36] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/// The digit of `value` (below 36).
pub fn digit_char(value: u32) -> char {
    char::from(DIGITS[value as usize])
}

/// `value` in `base`, digits upper case, without leading zeros.
pub fn digits(value: u128, base: u32) -> String {
    if value == 0 {
        return "0".into();
    }
    let mut out = Vec::new();
    let mut rest = value;
    while rest > 0 {
        out.push(DIGITS[(rest % u128::from(base)) as usize]);
        rest /= u128::from(base);
    }
    out.reverse();
    String::from_utf8(out).expect("ASCII digits")
}

/// `value` in the format: in a base that is a power of two filled to the word's digits with
/// leading zeros (`0F` in 8 bit), else without them.
pub fn write(value: u128, format: NumberFormat) -> String {
    let plain = digits(value, format.base);
    match format.digit_count() {
        Some(count) if plain.len() < count => format!("{}{plain}", "0".repeat(count - plain.len())),
        _ => plain,
    }
}

/// Digits as LaTeX with the base as an index: `\mathrm{1F}_{16}`, `237` in base 10.
pub fn latex(digits: &str, base: u32) -> String {
    let body = if digits.chars().any(|c| c.is_ascii_alphabetic()) { format!("\\mathrm{{{digits}}}") } else { digits.to_string() };
    if base == 10 { body } else { format!("{body}_{{{base}}}") }
}

/// The digits a learner typed, as plain upper-case digits: LaTeX wrappers, spaces and thin
/// spaces taken out, a prefix `0x`, `0o` or `0b` that fits the base and an index `_{16}` naming it
/// read; an index naming another base is an error.
pub fn clean(typed: &str, base: u32) -> Result<String> {
    let mut text = typed.trim().to_string();
    for wrapper in ["\\mathrm", "\\mathtt", "\\text", "\\texttt", "\\operatorname"] {
        text = text.replace(wrapper, "");
    }
    for space in ["\\,", "\\;", "\\:", "\\ ", "\\!", "~", " ", "\u{2009}", "\u{202F}"] {
        text = text.replace(space, "");
    }
    // An index naming the base: `_{16}`, `_16`, `_{(16)}`.
    if let Some(at) = text.find('_') {
        let index: String = text[at + 1..].chars().filter(char::is_ascii_digit).collect();
        if index.parse::<u32>().ok() != Some(base) {
            return Err(QuantusError::other(msg!("core.basen.course.other_base", index, base)));
        }
        text.truncate(at);
    }
    text.retain(|c| c != '{' && c != '}');
    let lower = text.to_ascii_lowercase();
    for (prefix, of) in [("0x", 16), ("0o", 8), ("0b", 2)] {
        if base == of && lower.starts_with(prefix) && text.len() > 2 {
            text = text[2..].to_string();
        }
    }
    if text.is_empty() {
        return Err(QuantusError::other(msg!("core.basen.type_number")));
    }
    Ok(text.to_ascii_uppercase())
}

/// The value of `typed` digits in `format`; a digit the base has not, or more than the word
/// holds, is an error.
pub fn read(typed: &str, format: NumberFormat) -> Result<u128> {
    let format = format.checked()?;
    let text = clean(typed, format.base)?;
    let mut value: u128 = 0;
    for c in text.chars() {
        let digit = c.to_digit(36).filter(|d| *d < format.base).ok_or_else(|| QuantusError::other(msg!("core.basen.course.not_digit", c, format.base)))?;
        value = value
            .checked_mul(u128::from(format.base))
            .and_then(|v| v.checked_add(u128::from(digit)))
            .filter(|v| *v <= format.max())
            .ok_or_else(|| too_big(&text, format))?;
    }
    Ok(value)
}

fn too_big(text: &str, format: NumberFormat) -> QuantusError {
    QuantusError::other(msg!("core.basen.literal_too_big", text, format.width.unwrap_or(64)))
}

/// The working of `value` written in `base` by repeated division:
/// `237 = 14 \cdot 16 + 13`, …, then the remainders read from the last.
pub fn division_working(value: u128, base: u32) -> Working {
    let mut working = Working::default();
    let b = u128::from(base);
    working.add(Standard, msg!("core.basen.course.step.divide", base), String::new());
    let mut rest = value;
    let mut lines = Vec::new();
    loop {
        let (quotient, remainder) = (rest / b, rest % b);
        let shown = if remainder >= 10 { format!("\\quad({})", digit_char(remainder as u32)) } else { String::new() };
        lines.push(format!("{rest} = {quotient} \\cdot {base} + {remainder}{shown}"));
        if quotient == 0 {
            break;
        }
        rest = quotient;
    }
    working.add(Detailed, String::new(), format!("\\begin{{aligned}}{}\\end{{aligned}}", lines.iter().map(|l| l.replacen(" = ", " &= ", 1)).collect::<Vec<_>>().join(" \\\\ ")));
    working.add(Brief, msg!("core.basen.course.step.read_up"), format!("{value} = {}", latex(&digits(value, base), base)));
    working
}

/// The working of the digits `text` read in `base`: each digit times its place value.
pub fn weights_working(text: &str, base: u32) -> Working {
    let mut working = Working::default();
    let count = text.len();
    let terms: Vec<String> = text
        .chars()
        .enumerate()
        .map(|(k, c)| format!("{} \\cdot {base}^{{{}}}", c.to_digit(36).unwrap_or(0), count - 1 - k))
        .collect();
    let values: Vec<String> = text
        .chars()
        .enumerate()
        .map(|(k, c)| (u128::from(c.to_digit(36).unwrap_or(0)) * u128::from(base).pow((count - 1 - k) as u32)).to_string())
        .collect();
    let value: u128 = values.iter().map(|v| v.parse::<u128>().unwrap_or(0)).sum();
    working.add(Standard, msg!("core.basen.course.step.weights", base), format!("{} = {}", latex(text, base), terms.join(" + ")));
    working.add(Detailed, String::new(), format!("= {}", values.join(" + ")));
    working.add(Brief, String::new(), format!("{} = {value}", latex(text, base)));
    working
}

/// The working between two of the bases 2, 8 and 16: the bits grouped from the right (to 8 or
/// 16), or each digit split into its bits (from 8 or 16); between 8 and 16 through the bits.
pub fn grouping_working(value: u128, from: NumberFormat, to: NumberFormat) -> Option<Working> {
    let (from_bits, to_bits) = (bits_per_digit(from.base)?, bits_per_digit(to.base)?);
    if ![1, 3, 4].contains(&from_bits) || ![1, 3, 4].contains(&to_bits) || from_bits == to_bits {
        return None;
    }
    let mut working = Working::default();
    let width = from.width.or(to.width);
    let binary = NumberFormat::new(2, width);
    let bits = write(value, binary);
    if from_bits > 1 {
        let source = write(value, from);
        let pieces: Vec<String> = source
            .chars()
            .map(|c| format!("{:0w$b}", c.to_digit(36).unwrap_or(0), w = from_bits as usize))
            .collect();
        working.add(Standard, msg!("core.basen.course.step.split", from.base, from_bits), format!("{} = {}", latex(&source, from.base), latex(&pieces.join("\\,"), 2)));
    }
    if to_bits > 1 {
        let n = to_bits as usize;
        let padded = format!("{}{bits}", "0".repeat((n - bits.len() % n) % n));
        let groups: Vec<&str> = padded.as_bytes().chunks(n).map(|g| std::str::from_utf8(g).unwrap_or_default()).collect();
        let target: String = groups.iter().map(|g| digit_char(u32::from_str_radix(g, 2).unwrap_or(0))).collect();
        working.add(Standard, msg!("core.basen.course.step.group", to_bits, to.base), format!("{} = {}", latex(&groups.join("\\,"), 2), latex(&target, to.base)));
    }
    working.add(Brief, String::new(), format!("{} = {}", latex(&write(value, from), from.base), latex(&write(value, to), to.base)));
    Some(working)
}

/// The working from `from` to `to`: grouping between 2, 8 and 16, else the value through base 10.
pub fn conversion_working(value: u128, from: NumberFormat, to: NumberFormat) -> Working {
    if let Some(working) = grouping_working(value, from, to) {
        return working;
    }
    let mut working = Working::default();
    if from.base != 10 {
        working.notes.extend(weights_working(&write(value, from), from.base).notes);
    }
    if to.base != 10 {
        working.notes.extend(division_working(value, to.base).notes);
    }
    working
}

// ---------------------------------------------------------------------------------------------
// The request and the response.

/// What is asked of a number.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum NumberTask {
    /// The decimal number `value` (with a sign) written in `format`.
    Write { value: String, format: NumberFormat },
    /// The digits `digits` read in `format`.
    Read { digits: String, format: NumberFormat },
    /// The digits `digits` of `from` written in `to`.
    Convert { digits: String, from: NumberFormat, to: NumberFormat },
    /// The range of the word of `format` and its zeros.
    Range { format: NumberFormat },
    /// `a` plus or minus `b`, both digits in `format` (an unsigned or two's complement word),
    /// column by column.
    Arithmetic { a: String, b: String, operation: Operation, format: NumberFormat },
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NumberRequest {
    pub task: NumberTask,
}

/// The answer: the number's digits in the format asked, its value, its bits and the working.
#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NumberResponse {
    /// The digits, plain and upper case: `0F`, `-5` for a signed word in base 10.
    pub digits: String,
    /// The digits with the base as an index, LaTeX.
    pub latex: String,
    /// The value in decimal, with its sign.
    pub value: String,
    /// The bits of the word, most significant first; as many as needed when it has no width.
    pub bits: String,
    /// The smallest and largest number of the word, in decimal; none without a width.
    pub min: Option<String>,
    pub max: Option<String>,
    /// The patterns of 0 in the word, as bits: two in sign and magnitude and ones' complement.
    pub zeros: Vec<String>,
    /// For arithmetic: the carry (borrow) into each column, most significant first, `0` and `1`
    /// (into the lowest column there is none: `0`), the flag c (carry or borrow out of the top
    /// column) and the flag v (two's complement overflow).
    pub carries: Option<String>,
    pub carry: Option<bool>,
    pub overflow: Option<bool>,
    pub worked: crate::logic::interface::Worked,
}

/// A decimal whole number as typed: digits with an optional sign, thin spaces allowed.
fn decimal(typed: &str) -> Result<i128> {
    let trimmed = typed.trim();
    let negative = trimmed.starts_with('-');
    let text = clean(trimmed.trim_start_matches(['+', '-']), 10)?;
    if !text.chars().all(|c| c.is_ascii_digit()) {
        return Err(QuantusError::other(msg!("core.basen.not_decimal", typed)));
    }
    let magnitude: i128 = text.parse().map_err(|_| QuantusError::other(msg!("core.basen.not_decimal", typed)))?;
    Ok(if negative { -magnitude } else { magnitude })
}

/// The smallest and largest number of the format.
pub fn bounds(format: NumberFormat) -> (i128, i128) {
    match format.width {
        Some(width) => signed::range(format.representation, width),
        None => (0, i128::from(u64::MAX)),
    }
}

/// The pattern of `value` in the format; outside its range an error.
pub fn encode(value: i128, format: NumberFormat) -> Result<u128> {
    let (min, max) = bounds(format);
    let outside = || QuantusError::other(msg!("core.basen.course.out_of_range", value, min, max));
    match format.width {
        Some(width) => signed::encode(value, format.representation, width).ok_or_else(outside),
        None => u128::try_from(value).ok().filter(|v| *v <= format.max()).ok_or_else(outside),
    }
}

/// The number the pattern stands for in the format.
pub fn decode(pattern: u128, format: NumberFormat) -> i128 {
    match format.width {
        Some(width) => signed::decode(pattern, format.representation, width),
        None => pattern as i128,
    }
}

/// The pattern as the format writes it: its digits, or a signed word's number in base 10.
pub fn write_pattern(pattern: u128, format: NumberFormat) -> String {
    if format.base == 10 && !format.representation.plain() { decode(pattern, format).to_string() } else { write(pattern, format) }
}

/// The pattern of the typed digits in the format.
pub fn read_pattern(typed: &str, format: NumberFormat) -> Result<u128> {
    let format = format.checked()?;
    if format.base == 10 && !format.representation.plain() {
        return encode(decimal(typed)?, format);
    }
    let pattern = read(typed, format)?;
    if let (Representation::Bcd, Some(width)) = (format.representation, format.width) {
        super::codes::from_bcd(pattern, width)?;
    }
    Ok(pattern)
}

fn response(pattern: u128, format: NumberFormat, working: &Working, detail: crate::settings::StepDetail) -> NumberResponse {
    let written = write_pattern(pattern, format);
    let (min, max) = bounds(format);
    let width = format.width;
    NumberResponse {
        latex: latex(&written, format.base),
        digits: written,
        value: decode(pattern, format).to_string(),
        bits: write(pattern, NumberFormat::new(2, width)),
        min: width.map(|_| min.to_string()),
        max: width.map(|_| max.to_string()),
        zeros: width.map(|w| signed::zeros(format.representation, w).into_iter().map(|z| write(z, NumberFormat::new(2, width))).collect()).unwrap_or_default(),
        carries: None,
        carry: None,
        overflow: None,
        worked: crate::logic::interface::worked(working, detail),
    }
}

/// The working of writing `value` in the format: its pattern, then that in the base.
fn write_working(value: i128, pattern: u128, format: NumberFormat) -> Working {
    match format.width {
        Some(width) if !format.representation.plain() => {
            let mut working = signed::encode_working(value, format.representation, width);
            if format.base != 2 && format.base != 10 {
                working.notes.extend(conversion_working(pattern, NumberFormat::new(2, Some(width)), format).notes);
            }
            working
        }
        _ => division_working(pattern, format.base),
    }
}

/// The working of reading the pattern in the format.
fn read_working(pattern: u128, format: NumberFormat) -> Working {
    match format.width {
        Some(width) if !format.representation.plain() => {
            let mut working = Working::default();
            if format.base != 2 && format.base != 10 {
                working.notes.extend(conversion_working(pattern, format, NumberFormat::new(2, Some(width))).notes);
            }
            working.notes.extend(signed::decode_working(pattern, format.representation, width).notes);
            working
        }
        _ => weights_working(&write(pattern, format), format.base),
    }
}

/// Answers `request`, the working at the detail of `settings`.
pub fn answer(settings: &crate::settings::Settings, request: &NumberRequest) -> Result<NumberResponse> {
    let _language = crate::text::Scope::new(settings.language);
    let detail = settings.step_detail;
    match &request.task {
        NumberTask::Write { value, format } => {
            let format = format.checked()?;
            let value = decimal(value)?;
            let pattern = encode(value, format)?;
            Ok(response(pattern, format, &write_working(value, pattern, format), detail))
        }
        NumberTask::Read { digits, format } => {
            let pattern = read_pattern(digits, *format)?;
            Ok(response(pattern, *format, &read_working(pattern, *format), detail))
        }
        NumberTask::Convert { digits, from, to } => {
            let from = from.checked()?;
            let to = to.checked()?;
            let pattern = read_pattern(digits, from)?;
            let value = decode(pattern, from);
            if from.representation == to.representation && from.width == to.width {
                return Ok(response(pattern, to, &conversion_working(pattern, from, to), detail));
            }
            let target = encode(value, to)?;
            let mut working = read_working(pattern, from);
            working.notes.extend(write_working(value, target, to).notes);
            Ok(response(target, to, &working, detail))
        }
        NumberTask::Range { format } => {
            let format = format.checked()?;
            Ok(response(0, format, &Working::default(), detail))
        }
        NumberTask::Arithmetic { a, b, operation, format } => {
            let format = format.checked()?;
            let width = match (format.width, format.representation) {
                (Some(width), Representation::Unsigned | Representation::TwosComplement) => width,
                (None, _) => return Err(QuantusError::other(msg!("core.basen.course.needs_width"))),
                _ => return Err(QuantusError::other(msg!("core.basen.course.arithmetic_representation"))),
            };
            let (a, b) = (read_pattern(a, format)?, read_pattern(b, format)?);
            let sum = BitSum::of(a, b, width, *operation);
            let mut working = sum.working(format.representation == Representation::TwosComplement);
            working.notes.extend(read_working(sum.result, format).notes);
            let mut answer = response(sum.result, format, &working, detail);
            answer.carries = Some(sum.carry_row());
            answer.carry = Some(sum.carry);
            answer.overflow = Some(sum.overflow);
            Ok(answer)
        }
    }
}
