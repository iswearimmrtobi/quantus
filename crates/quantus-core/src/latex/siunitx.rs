//! siunitx's unit macros, `\qty{9.81}{\metre\per\second\squared}`, written as the units the
//! parser reads. A source is only rewritten where a unit argument uses a macro named here.

use std::borrow::Cow;

const UNITS: &[(&str, &str)] = &[
    ("metre", "m"), ("meter", "m"), ("second", "s"), ("gram", "g"), ("kilogram", "kg"), ("ampere", "A"),
    ("kelvin", "K"), ("mole", "mol"), ("candela", "cd"), ("newton", "N"), ("joule", "J"), ("watt", "W"),
    ("pascal", "Pa"), ("hertz", "Hz"), ("coulomb", "C"), ("volt", "V"), ("ohm", "\\Omega "), ("farad", "F"),
    ("henry", "H"), ("tesla", "T"), ("weber", "Wb"), ("siemens", "S"), ("litre", "l"), ("liter", "l"),
    ("hour", "h"), ("minute", "min"), ("day", "d"), ("tonne", "t"), ("electronvolt", "eV"), ("bar", "bar"),
];

const PREFIXES: &[(&str, &str)] = &[
    ("pico", "p"), ("nano", "n"), ("micro", "\\mu "), ("milli", "m"), ("centi", "c"), ("deci", "d"),
    ("deca", "da"), ("hecto", "h"), ("kilo", "k"), ("mega", "M"), ("giga", "G"), ("tera", "T"),
];

/// The content of the braces that start at `from`, and where they end.
fn braced(source: &str, from: usize) -> Option<(&str, usize)> {
    let rest = source.get(from..)?.strip_prefix('{')?;
    let mut depth = 1;
    for (index, c) in rest.char_indices() {
        match c {
            '{' => depth += 1,
            '}' => depth -= 1,
            _ => {}
        }
        if depth == 0 {
            return Some((&rest[..index], from + index + 2));
        }
    }
    None
}

/// A unit argument made of macros only, as `kg \cdot m \cdot s^{-2}`.
fn translated(unit: &str) -> Option<String> {
    let mut rest = unit.trim();
    let mut factors: Vec<(String, i32)> = Vec::new();
    let (mut prefix, mut per, mut power) = (String::new(), false, 1);
    while !rest.is_empty() {
        let after = rest.strip_prefix('\\')?;
        let end = after.find(|c: char| !c.is_ascii_alphabetic()).unwrap_or(after.len());
        let name = &after[..end];
        rest = after[end..].trim_start_matches([' ', '.', '~']);
        if let Some((_, symbol)) = PREFIXES.iter().find(|(n, _)| *n == name) {
            prefix.push_str(symbol);
        } else if let Some((_, symbol)) = UNITS.iter().find(|(n, _)| *n == name) {
            factors.push((format!("{prefix}{symbol}"), if per { -power } else { power }));
            (prefix, per, power) = (String::new(), false, 1);
        } else {
            match name {
                "per" => per = true,
                "square" => power = 2,
                "cubic" => power = 3,
                "squared" => factors.last_mut()?.1 *= 2,
                "cubed" => factors.last_mut()?.1 *= 3,
                "tothe" => {
                    let (exponent, used) = braced(rest, 0)?;
                    factors.last_mut()?.1 *= exponent.parse::<i32>().ok()?;
                    rest = rest[used..].trim_start();
                }
                _ => return None,
            }
        }
    }
    if factors.is_empty() || !prefix.is_empty() {
        return None;
    }
    let written: Vec<String> = factors
        .into_iter()
        .map(|(symbol, power)| if power == 1 { symbol } else { format!("{symbol}^{{{power}}}") })
        .collect();
    Some(written.join(" \\cdot "))
}

/// `source` with the unit macros of `\qty`, `\SI`, `\si` and `\unit` translated.
pub(super) fn expand(source: &str) -> Cow<'_, str> {
    let mut out = String::new();
    let mut copied = 0;
    for (at, _) in source.match_indices('\\') {
        let after = &source[at + 1..];
        let end = after.find(|c: char| !c.is_ascii_alphabetic()).unwrap_or(after.len());
        let mut from = at + 1 + end;
        match &after[..end] {
            "qty" | "SI" => match braced(source, from) {
                Some((_, value_end)) => from = value_end,
                None => continue,
            },
            "si" | "unit" => {}
            _ => continue,
        }
        let Some((unit, unit_end)) = braced(source, from) else { continue };
        if let Some(written) = translated(unit) {
            out.push_str(&source[copied..=from]);
            out.push_str(&written);
            copied = unit_end - 1;
        }
    }
    if copied == 0 {
        return Cow::Borrowed(source);
    }
    out.push_str(&source[copied..]);
    Cow::Owned(out)
}
