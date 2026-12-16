//! Standard values (IEC 60063): the E12, E24 and E96 series, and the standard value nearest to a
//! given one. Exact: the tables are integers and every comparison is on [`Value`].

use crate::error::Result;
use crate::num::Value;

/// A series of preferred numbers. Each has its values per decade, from 1 up to under 10.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Series {
    E12,
    E24,
    E96,
}

const E12: [u16; 12] = [10, 12, 15, 18, 22, 27, 33, 39, 47, 56, 68, 82];

const E24: [u16; 24] = [10, 11, 12, 13, 15, 16, 18, 20, 22, 24, 27, 30, 33, 36, 39, 43, 47, 51, 56, 62, 68, 75, 82, 91];

const E96: [u16; 96] = [
    100, 102, 105, 107, 110, 113, 115, 118, 121, 124, 127, 130, 133, 137, 140, 143, 147, 150, 154, 158, 162, 165, 169, 174,
    178, 182, 187, 191, 196, 200, 205, 210, 215, 221, 226, 232, 237, 243, 249, 255, 261, 267, 274, 280, 287, 294, 301, 309,
    316, 324, 332, 340, 348, 357, 365, 374, 383, 392, 402, 412, 422, 432, 442, 453, 464, 475, 487, 499, 511, 523, 536, 549,
    562, 576, 590, 604, 619, 634, 649, 665, 681, 698, 715, 732, 750, 768, 787, 806, 825, 845, 866, 887, 909, 931, 953, 976,
];

impl Series {
    pub const ALL: [Series; 3] = [Series::E12, Series::E24, Series::E96];

    /// The values of one decade as integers, and the power of ten they are scaled by: E12's 47
    /// is 4.7, E96's 475 is 4.75.
    fn table(self) -> (&'static [u16], i64) {
        match self {
            Series::E12 => (&E12, 1),
            Series::E24 => (&E24, 1),
            Series::E96 => (&E96, 2),
        }
    }
}

/// The standard value of `series` nearest to `value`, across decades, and its deviation from
/// `value` as a fraction: standard / value − 1. Nearness is by ratio, as the series are spaced:
/// between two neighbours a and b, the boundary is √(a·b), and a value on it goes up. `None` for
/// a value that is not a positive real number.
pub fn nearest(value: &Value, series: Series) -> Result<Option<(Value, Value)>> {
    if value.contains_imaginary() || value.is_zero() || value.is_negative()? {
        return Ok(None);
    }
    let below = |a: &Value, b: &Value| a.sub(b).is_negative();
    let ten = Value::int(10);
    // The decade from the decimal expansion, then made exact: 1 ≤ mantissa < 10.
    let decimal = value.decimal(20)?.normalized();
    let digits = decimal.unscaled().to_string().len() as i64;
    let mut exponent = digits - 1 - decimal.scale();
    let mut mantissa = value.div(&ten.pow(&Value::int(exponent))?)?;
    while below(&mantissa, &Value::one())? {
        exponent -= 1;
        mantissa = mantissa.mul(&ten);
    }
    while !below(&mantissa, &ten)? {
        exponent += 1;
        mantissa = mantissa.div(&ten)?;
    }
    let (table, scale) = series.table();
    let unit = ten.pow(&Value::int(scale))?;
    let entry = |n: u16| Value::int(n.into()).div(&unit);
    // The neighbours a ≤ mantissa < b; past the last entry, b is the next decade's 1, which is 10.
    let mut a = entry(table[0])?;
    let mut b = ten.clone();
    for &n in &table[1..] {
        let candidate = entry(n)?;
        if below(&mantissa, &candidate)? {
            b = candidate;
            break;
        }
        a = candidate;
    }
    let chosen = if below(&mantissa.mul(&mantissa), &a.mul(&b))? { a } else { b };
    let standard = chosen.mul(&ten.pow(&Value::int(exponent))?);
    let deviation = standard.div(value)?.sub(&Value::one());
    Ok(Some((standard, deviation)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::num::Decimal;

    fn number(text: &str) -> Value {
        Value::from_decimal(&Decimal::parse(text).unwrap())
    }

    fn standard(text: &str, series: Series) -> Value {
        nearest(&number(text), series).unwrap().unwrap().0
    }

    #[test]
    fn the_tables_have_their_length_and_rise() {
        for series in Series::ALL {
            let (table, scale) = series.table();
            assert_eq!(table.len(), [12, 24, 96][series as usize]);
            assert!(table.windows(2).all(|w| w[0] < w[1]));
            assert_eq!(table[0], 10u16.pow(scale as u32));
            assert!(*table.last().unwrap() < 10u16.pow(scale as u32 + 1));
        }
    }

    #[test]
    fn a_value_near_a_decade_boundary_goes_to_the_next_decade() {
        assert_eq!(standard("9.9", Series::E12), Value::int(10));
        assert_eq!(standard("0.97", Series::E12), Value::one());
        assert_eq!(standard("9.8", Series::E96), number("9.76"));
        assert_eq!(standard("9.9", Series::E96), Value::int(10));
    }

    #[test]
    fn a_value_just_above_a_decade_stays_in_it() {
        assert_eq!(standard("1.04", Series::E12), Value::one());
        assert_eq!(standard("10.4", Series::E12), Value::int(10));
        assert_eq!(standard("1.009", Series::E96), Value::one());
        assert_eq!(standard("1.01", Series::E96), number("1.02"));
    }

    #[test]
    fn nearness_is_by_ratio() {
        // Between 8.2 and 10 the boundary is √82 ≈ 9.055, not 9.1.
        assert_eq!(standard("9.05", Series::E12), number("8.2"));
        assert_eq!(standard("9.06", Series::E12), Value::int(10));
    }

    #[test]
    fn a_value_on_the_boundary_goes_up() {
        // √(1.2 · 1.5) lies exactly between 1.2 and 1.5 of E12.
        let middle = number("1.8").pow(&Value::ratio(1, 2)).unwrap();
        assert_eq!(nearest(&middle, Series::E12).unwrap().unwrap().0, number("1.5"));
    }

    #[test]
    fn the_standard_value_keeps_its_decade() {
        assert_eq!(standard("4800", Series::E24), Value::int(4700));
        assert_eq!(standard("0.000000105", Series::E12), number("0.0000001"));
        assert_eq!(standard("221000", Series::E96), Value::int(221000));
    }

    #[test]
    fn the_deviation_is_standard_over_value_minus_one() {
        let (value, deviation) = nearest(&Value::int(4800), Series::E24).unwrap().unwrap();
        assert_eq!(value, Value::int(4700));
        assert_eq!(deviation, Value::ratio(-1, 48));
        let (_, deviation) = nearest(&Value::int(470), Series::E12).unwrap().unwrap();
        assert!(deviation.is_zero());
    }

    #[test]
    fn a_symbolic_value_is_compared_exactly() {
        // 1000·π ≈ 3141.6 lies between 3000 and 3300 in E24, nearer to 3000 by ratio.
        let value = Value::Pi.mul(&Value::int(1000));
        assert_eq!(nearest(&value, Series::E24).unwrap().unwrap().0, Value::int(3000));
    }

    #[test]
    fn only_a_positive_real_value_has_a_standard_value() {
        assert_eq!(nearest(&Value::zero(), Series::E12).unwrap(), None);
        assert_eq!(nearest(&Value::int(-47), Series::E12).unwrap(), None);
        assert_eq!(nearest(&Value::I.mul(&Value::int(47)), Series::E12).unwrap(), None);
    }
}
