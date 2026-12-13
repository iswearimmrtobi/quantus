//! Adding and subtracting two words column by column, as written on paper: the carry (or borrow)
//! row, the result, the carry or borrow out of the top column (the flag c) and the two's
//! complement overflow (the flag v).

use serde::{Deserialize, Serialize};

use crate::logic::working::Working;
use crate::settings::StepDetail::{Brief, Standard};
use crate::text::msg;

/// Addition or subtraction.
#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Operation {
    #[default]
    Add,
    Subtract,
}

/// The sum or difference of two words of `width` bits, column by column.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BitSum {
    pub width: u32,
    pub operation: Operation,
    pub a: u128,
    pub b: u128,
    /// The result, wrapped to the word.
    pub result: u128,
    /// The carry (borrow) into each column, bit 0 first; into bit 0 there is none.
    pub carries: Vec<bool>,
    /// The carry (borrow) out of the top column: the flag c.
    pub carry: bool,
    /// The result does not fit a two's complement word: the flag v.
    pub overflow: bool,
}

fn bit(value: u128, k: u32) -> u8 {
    (value >> k & 1) as u8
}

impl BitSum {
    pub fn of(a: u128, b: u128, width: u32, operation: Operation) -> BitSum {
        let mut carries = vec![false];
        let mut result = 0;
        let mut carry = 0u8;
        for k in 0..width {
            let (x, y) = (bit(a, k), bit(b, k));
            let (out, next) = match operation {
                Operation::Add => {
                    let sum = x + y + carry;
                    (sum & 1, sum >> 1)
                }
                Operation::Subtract => {
                    let difference = i16::from(x) - i16::from(y) - i16::from(carry);
                    ((difference.rem_euclid(2)) as u8, u8::from(difference < 0))
                }
            };
            result |= u128::from(out) << k;
            carry = next;
            if k + 1 < width {
                carries.push(carry == 1);
            }
        }
        let top = width - 1;
        let (sa, sb, sr) = (bit(a, top), bit(b, top), bit(result, top));
        let overflow = match operation {
            Operation::Add => sa == sb && sr != sa,
            Operation::Subtract => sa != sb && sr != sa,
        };
        BitSum { width, operation, a, b, result, carries, carry: carry == 1, overflow }
    }

    /// The carry row, most significant column first, as `0` and `1`.
    pub fn carry_row(&self) -> String {
        self.carries.iter().rev().map(|c| if *c { '1' } else { '0' }).collect()
    }

    /// The working: the columns with their carries, then the flag c, and the flag v when the
    /// words are two's complement.
    pub fn working(&self, twos_complement: bool) -> Working {
        let mut working = Working::default();
        let w = self.width;
        let cells = |value: u128| (0..w).rev().map(|k| bit(value, k).to_string()).collect::<Vec<_>>();
        let small = |c: bool| if c { "\\scriptstyle 1".to_string() } else { String::new() };
        let line = |first: &str, out: String, bits: Vec<String>| {
            let mut row = vec![first.to_string(), out];
            row.extend(bits);
            row.join(" & ") + " \\\\"
        };
        let sign = if self.operation == Operation::Add { "+" } else { "-" };
        let table = format!(
            "\\begin{{array}}{{c{}}}\n{}\n{}\n{}\n\\hline\n{}\n\\end{{array}}",
            "c".repeat(w as usize + 1),
            line("", String::new(), cells(self.a)),
            line(sign, String::new(), cells(self.b)),
            line("", small(self.carry), self.carries.iter().rev().map(|c| small(*c)).collect()),
            line("", String::new(), cells(self.result)),
        );
        let (columns_text, carry_text) = match self.operation {
            Operation::Add => (msg!("core.basen.course.step.add_columns"), msg!("core.basen.course.step.carry_out")),
            Operation::Subtract => (msg!("core.basen.course.step.subtract_columns"), msg!("core.basen.course.step.borrow_out")),
        };
        working.add(Standard, columns_text, table);
        working.add(Brief, carry_text, format!("c = {}", u8::from(self.carry)));
        if twos_complement {
            let overflow_text = match self.operation {
                Operation::Add => msg!("core.basen.course.step.overflow_add"),
                Operation::Subtract => msg!("core.basen.course.step.overflow_subtract"),
            };
            working.add(Brief, overflow_text, format!("v = {}", u8::from(self.overflow)));
        }
        working
    }
}
