//! Signed numbers in a word of `width` bits, as a first course writes them: sign and magnitude
//! (Vorzeichen und Betrag, VB), ones' complement (Einerkomplement, 1K) and two's complement
//! (Zweierkomplement, 2K), beside the unsigned word. Their ranges, their two zeros, and the
//! working of writing and reading.

use serde::{Deserialize, Serialize};

use crate::logic::working::Working;
use crate::settings::StepDetail::{Brief, Standard};
use crate::text::msg;

use super::course::latex;

/// How a word's bits stand for a number.
#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "camelCase")]
pub enum Representation {
    #[default]
    Unsigned,
    /// Vorzeichen und Betrag: the top bit the sign, the others the magnitude.
    SignMagnitude,
    /// Einerkomplement: a negative number is its magnitude with every bit inverted.
    OnesComplement,
    /// Zweierkomplement: a negative number is its ones' complement plus 1.
    TwosComplement,
    /// The Gray code of a number without a sign (§ [`super::codes`]).
    Gray,
    /// BCD: each decimal digit of a number without a sign in four bits.
    Bcd,
}

impl Representation {
    /// Whether the word holds negative numbers.
    pub fn signed(self) -> bool {
        matches!(self, Representation::SignMagnitude | Representation::OnesComplement | Representation::TwosComplement)
    }

    /// Whether the bits are a plain unsigned number.
    pub fn plain(self) -> bool {
        self == Representation::Unsigned
    }
}

fn mask(width: u32) -> u128 {
    (1u128 << width) - 1
}

/// The smallest and the largest number of the word.
pub fn range(representation: Representation, width: u32) -> (i128, i128) {
    let half = 1i128 << (width - 1);
    match representation {
        Representation::Unsigned | Representation::Gray => (0, (1i128 << width) - 1),
        Representation::Bcd => (0, super::codes::bcd_max(width) as i128),
        Representation::SignMagnitude | Representation::OnesComplement => (-(half - 1), half - 1),
        Representation::TwosComplement => (-half, half - 1),
    }
}

/// The patterns that stand for 0: two in VB and 1K, one otherwise.
pub fn zeros(representation: Representation, width: u32) -> Vec<u128> {
    match representation {
        Representation::SignMagnitude if width > 1 => vec![0, 1 << (width - 1)],
        Representation::OnesComplement => vec![0, mask(width)],
        _ => vec![0],
    }
}

/// The pattern of `value`, if the word holds it.
pub fn encode(value: i128, representation: Representation, width: u32) -> Option<u128> {
    let (min, max) = range(representation, width);
    if value < min || value > max {
        return None;
    }
    let magnitude = value.unsigned_abs();
    match representation {
        Representation::Gray => return Some(super::codes::gray(magnitude)),
        Representation::Bcd => return Some(super::codes::bcd(magnitude)),
        _ => {}
    }
    Some(if value >= 0 {
        magnitude
    } else {
        match representation {
            Representation::Unsigned | Representation::Gray | Representation::Bcd => unreachable!("in range"),
            Representation::SignMagnitude => 1 << (width - 1) | magnitude,
            Representation::OnesComplement => !magnitude & mask(width),
            Representation::TwosComplement => magnitude.wrapping_neg() & mask(width),
        }
    })
}

/// The number `pattern` stands for; a BCD pattern with a pseudo-tetrad is read digit by digit
/// as it stands (check it with [`super::codes::from_bcd`] first).
pub fn decode(pattern: u128, representation: Representation, width: u32) -> i128 {
    let pattern = pattern & mask(width);
    match representation {
        Representation::Gray => return super::codes::from_gray(pattern) as i128,
        Representation::Bcd => return (0..width.div_ceil(4)).rev().fold(0, |v, k| v * 10 + (pattern >> (4 * k) & 0xF) as i128),
        _ => {}
    }
    let negative = representation.signed() && pattern >> (width - 1) & 1 == 1;
    if !negative {
        return pattern as i128;
    }
    match representation {
        Representation::Unsigned | Representation::Gray | Representation::Bcd => unreachable!("not negative"),
        Representation::SignMagnitude => -((pattern & mask(width - 1)) as i128),
        Representation::OnesComplement => -((!pattern & mask(width)) as i128),
        Representation::TwosComplement => pattern as i128 - (1i128 << width),
    }
}

/// `pattern` in groups of four from the right, as LaTeX: `1111\,1011`.
pub fn grouped_bits(pattern: u128, width: u32) -> String {
    let bits = format!("{:0w$b}", pattern & mask(width), w = width as usize);
    let first = bits.len() % 4;
    let mut groups = Vec::new();
    if first > 0 {
        groups.push(&bits[..first]);
    }
    groups.extend(bits.as_bytes()[first..].chunks(4).map(|g| std::str::from_utf8(g).unwrap_or_default()));
    groups.join("\\,")
}

/// The working of writing `value` in the word.
pub fn encode_working(value: i128, representation: Representation, width: u32) -> Working {
    match representation {
        Representation::Gray => return super::codes::gray_working(value.unsigned_abs(), width),
        Representation::Bcd => return super::codes::bcd_working(value.unsigned_abs(), width),
        _ => {}
    }
    let mut working = Working::default();
    let bits = |p: u128| latex(&grouped_bits(p, width), 2);
    let magnitude = value.unsigned_abs();
    if value >= 0 || !representation.signed() {
        if representation.signed() {
            working.add(Standard, msg!("core.basen.course.step.positive"), String::new());
        }
        working.add(Brief, String::new(), format!("{value} = {}", bits(magnitude)));
        return working;
    }
    let Some(pattern) = encode(value, representation, width) else { return working };
    match representation {
        Representation::SignMagnitude => {
            working.add(Standard, msg!("core.basen.course.step.sign_magnitude_write"), format!("|{value}| = {magnitude} = {}", latex(&grouped_bits(magnitude, width - 1), 2)));
        }
        Representation::OnesComplement => {
            working.add(Standard, msg!("core.basen.course.step.ones_write"), format!("|{value}| = {}", bits(magnitude)));
        }
        Representation::TwosComplement => {
            let ones = !magnitude & mask(width);
            working.add(Standard, msg!("core.basen.course.step.twos_write"), format!("|{value}| = {}", bits(magnitude)));
            working.add(Standard, String::new(), format!("{} + 1", bits(ones)));
        }
        Representation::Unsigned | Representation::Gray | Representation::Bcd => {}
    }
    working.add(Brief, String::new(), format!("{value} = {}", bits(pattern)));
    working
}

/// The working of reading `pattern` in the word.
pub fn decode_working(pattern: u128, representation: Representation, width: u32) -> Working {
    match representation {
        Representation::Gray => return super::codes::gray_decode_working(pattern, width),
        Representation::Bcd => return super::codes::bcd_decode_working(pattern, width),
        _ => {}
    }
    let mut working = Working::default();
    let bits = |p: u128| latex(&grouped_bits(p, width), 2);
    let value = decode(pattern, representation, width);
    let negative = representation.signed() && pattern >> (width - 1) & 1 == 1;
    if negative {
        let key = match representation {
            Representation::SignMagnitude => msg!("core.basen.course.step.sign_magnitude_read"),
            Representation::OnesComplement => msg!("core.basen.course.step.ones_read"),
            _ => msg!("core.basen.course.step.twos_read"),
        };
        let magnitude = value.unsigned_abs();
        working.add(Standard, key, format!("|x| = {}", latex(&grouped_bits(magnitude, width), 2)));
        if value == 0 {
            working.add(Standard, msg!("core.basen.course.step.negative_zero"), String::new());
        }
    } else if representation.signed() {
        working.add(Standard, msg!("core.basen.course.step.sign_positive"), String::new());
    }
    working.add(Brief, String::new(), format!("{} = {value}", bits(pattern)));
    working
}
