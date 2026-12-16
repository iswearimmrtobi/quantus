//! Codes of a first course: the Gray code, in which neighbouring numbers differ in one bit, and
//! BCD, each decimal digit in four bits. Encoding and decoding with the steps; a BCD group above
//! 1001 is a pseudo-tetrad and no digit.

use crate::logic::working::Working;
use crate::settings::StepDetail::{Brief, Standard};
use crate::text::msg;
use crate::{QuantusError, Result};

use super::course::latex;
use super::signed::grouped_bits;

/// The Gray code of `value`: each bit the XOR of its bit and the next higher one.
pub fn gray(value: u128) -> u128 {
    value ^ (value >> 1)
}

/// The number of a Gray code: from the top, each bit the XOR of the bit above and the code's bit.
pub fn from_gray(code: u128) -> u128 {
    let mut value = code;
    let mut shift = code >> 1;
    while shift > 0 {
        value ^= shift;
        shift >>= 1;
    }
    value
}

/// The largest number BCD holds in `width` bits: as many nines as there are whole groups of four.
pub fn bcd_max(width: u32) -> u128 {
    10u128.pow(width / 4) - 1
}

/// The BCD pattern of `value`: each decimal digit in its own group of four bits.
pub fn bcd(value: u128) -> u128 {
    let mut pattern = 0;
    for (k, digit) in value.to_string().bytes().rev().enumerate() {
        pattern |= u128::from(digit - b'0') << (4 * k);
    }
    pattern
}

/// The number of a BCD pattern of `width` bits; a group above 1001 is an error.
pub fn from_bcd(pattern: u128, width: u32) -> Result<u128> {
    let mut value = 0;
    for k in (0..width.div_ceil(4)).rev() {
        let digit = pattern >> (4 * k) & 0xF;
        if digit > 9 {
            return Err(QuantusError::other(msg!("core.basen.course.pseudo_tetrad", format!("{digit:04b}"))));
        }
        value = value * 10 + digit;
    }
    Ok(value)
}

fn bits(pattern: u128, width: u32) -> String {
    latex(&grouped_bits(pattern, width), 2)
}

/// A row of single bits, most significant first, for the Gray workings.
fn bit_row(value: u128, width: u32) -> String {
    (0..width).rev().map(|k| (value >> k & 1).to_string()).collect::<Vec<_>>().join(" & ")
}

/// The working of the Gray code of `value` in `width` bits.
pub fn gray_working(value: u128, width: u32) -> Working {
    let mut working = Working::default();
    let code = gray(value);
    let table = format!(
        "\\begin{{array}}{{r{}}}\nb & {} \\\\\n\\oplus\\ b \\gg 1 & {} \\\\\n\\hline\ng & {}\n\\end{{array}}",
        "c".repeat(width as usize),
        bit_row(value, width),
        bit_row(value >> 1, width),
        bit_row(code, width)
    );
    working.add(Standard, msg!("core.basen.course.step.gray_write"), table);
    working.add(Brief, String::new(), format!("{value} = {} \\to g = {}", bits(value, width), bits(code, width)));
    working
}

/// The working of the number of the Gray code `code` in `width` bits.
pub fn gray_decode_working(code: u128, width: u32) -> Working {
    let mut working = Working::default();
    let value = from_gray(code);
    let table = format!("\\begin{{array}}{{r{}}}\ng & {} \\\\\nb & {}\n\\end{{array}}", "c".repeat(width as usize), bit_row(code, width), bit_row(value, width));
    working.add(Standard, msg!("core.basen.course.step.gray_read"), table);
    working.add(Brief, String::new(), format!("g = {} \\to {} = {value}", bits(code, width), bits(value, width)));
    working
}

/// The working of the BCD pattern of `value` in `width` bits.
pub fn bcd_working(value: u128, width: u32) -> Working {
    let mut working = Working::default();
    let digits: Vec<String> = format!("{value:0w$}", w = (width / 4) as usize).chars().map(String::from).collect();
    let groups: Vec<String> = digits.iter().map(|d| format!("{:04b}", d.parse::<u8>().unwrap_or(0))).collect();
    working.add(Standard, msg!("core.basen.course.step.bcd_write"), format!("\\begin{{array}}{{{}}}\n{} \\\\\n{}\n\\end{{array}}", "c".repeat(digits.len()), digits.join(" & "), groups.join(" & ")));
    working.add(Brief, String::new(), format!("{value} = {}", bits(bcd(value), width)));
    working
}

/// The working of the number of the BCD pattern `pattern` in `width` bits.
pub fn bcd_decode_working(pattern: u128, width: u32) -> Working {
    let mut working = Working::default();
    let groups: Vec<u128> = (0..width.div_ceil(4)).rev().map(|k| pattern >> (4 * k) & 0xF).collect();
    let row = |f: &dyn Fn(u128) -> String| groups.iter().map(|g| f(*g)).collect::<Vec<_>>().join(" & ");
    working.add(
        Standard,
        msg!("core.basen.course.step.bcd_read"),
        format!("\\begin{{array}}{{{}}}\n{} \\\\\n{}\n\\end{{array}}", "c".repeat(groups.len()), row(&|g| format!("{g:04b}")), row(&|g| g.to_string())),
    );
    if let Ok(value) = from_bcd(pattern, width) {
        working.add(Brief, String::new(), format!("{} = {value}", bits(pattern, width)));
    }
    working
}
