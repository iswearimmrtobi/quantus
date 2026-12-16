//! Floating-point arithmetic for the frequency response and the transient: a complex number
//! [`C64`] and a dense linear solver [`solve_dense`] over `f64` or `C64`. The phasor analysis is
//! exact; a sweep over hundreds of frequencies uses this instead.

use std::ops::{Add, Div, Mul, Neg, Sub};

use crate::error::{QuantusError, Result};
use crate::num::Value;

/// A complex number `re + im·i` in `f64`.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct C64 {
    pub re: f64,
    pub im: f64,
}

impl C64 {
    pub const ZERO: C64 = C64 { re: 0.0, im: 0.0 };
    pub const ONE: C64 = C64 { re: 1.0, im: 0.0 };
    pub const I: C64 = C64 { re: 0.0, im: 1.0 };

    pub fn new(re: f64, im: f64) -> C64 {
        C64 { re, im }
    }

    /// An exact value `a + b·i` rounded to the nearest `f64` in each part, through 17 digits.
    pub fn from_value(value: &Value) -> Result<C64> {
        let (re, im) = value.re_im().ok_or_else(|| QuantusError::other(format!("not a + b·i: {value}")))?;
        let part = |v: &Value| -> Result<f64> {
            let text = v.decimal(17)?.to_string();
            text.parse().map_err(|_| QuantusError::other(format!("not a float: {text}")))
        };
        Ok(C64::new(part(&re)?, part(&im)?))
    }

    /// The complex conjugate `re − im·i`.
    pub fn conj(self) -> C64 {
        C64::new(self.re, -self.im)
    }

    /// The modulus |z|, without overflow for large parts.
    pub fn abs(self) -> f64 {
        self.re.hypot(self.im)
    }

    /// The argument in radians, in (−π, π]; 0 for 0.
    pub fn arg(self) -> f64 {
        self.im.atan2(self.re)
    }
}

impl From<f64> for C64 {
    fn from(re: f64) -> C64 {
        C64::new(re, 0.0)
    }
}

impl Add for C64 {
    type Output = C64;
    fn add(self, other: C64) -> C64 {
        C64::new(self.re + other.re, self.im + other.im)
    }
}

impl Sub for C64 {
    type Output = C64;
    fn sub(self, other: C64) -> C64 {
        C64::new(self.re - other.re, self.im - other.im)
    }
}

impl Mul for C64 {
    type Output = C64;
    fn mul(self, other: C64) -> C64 {
        C64::new(self.re * other.re - self.im * other.im, self.re * other.im + self.im * other.re)
    }
}

impl Div for C64 {
    type Output = C64;
    /// Smith's algorithm: scales by the larger part of the divisor, so |other|² cannot overflow.
    fn div(self, other: C64) -> C64 {
        if other.re.abs() >= other.im.abs() {
            let r = other.im / other.re;
            let d = other.re + other.im * r;
            C64::new((self.re + self.im * r) / d, (self.im - self.re * r) / d)
        } else {
            let r = other.re / other.im;
            let d = other.re * r + other.im;
            C64::new((self.re * r + self.im) / d, (self.im * r - self.re) / d)
        }
    }
}

impl Neg for C64 {
    type Output = C64;
    fn neg(self) -> C64 {
        C64::new(-self.re, -self.im)
    }
}

/// A number [`solve_dense`] works with: `f64` (real, for the transient) or [`C64`] (phasors).
pub trait FloatScalar: Copy + Add<Output = Self> + Sub<Output = Self> + Mul<Output = Self> + Div<Output = Self> + Neg<Output = Self> {
    const ZERO: Self;
    const ONE: Self;
    /// The size used to pick a pivot.
    fn magnitude(self) -> f64;
}

impl FloatScalar for f64 {
    const ZERO: f64 = 0.0;
    const ONE: f64 = 1.0;
    fn magnitude(self) -> f64 {
        self.abs()
    }
}

impl FloatScalar for C64 {
    const ZERO: C64 = C64::ZERO;
    const ONE: C64 = C64::ONE;
    fn magnitude(self) -> f64 {
        self.abs()
    }
}

/// A pivot below this fraction of the largest entry in its column counts as zero.
const SINGULAR: f64 = 1e-13;

/// Solves the augmented system `[A | b]` (`size` rows of `size + 1` entries) by Gaussian
/// elimination with partial pivoting by magnitude. `None` if A is singular: a pivot is below
/// [`SINGULAR`] of the largest entry of its column in A, or a result is not finite.
pub fn solve_dense<T: FloatScalar>(mut matrix: Vec<Vec<T>>, size: usize) -> Option<Vec<T>> {
    let scale: Vec<f64> = (0..size).map(|c| matrix.iter().map(|row| row[c].magnitude()).fold(0.0, f64::max)).collect();
    for col in 0..size {
        let pivot = (col..size).max_by(|&a, &b| matrix[a][col].magnitude().total_cmp(&matrix[b][col].magnitude()))?;
        let size_of_pivot = matrix[pivot][col].magnitude();
        if size_of_pivot.is_nan() || size_of_pivot <= SINGULAR * scale[col] {
            return None;
        }
        matrix.swap(col, pivot);
        let p = matrix[col][col];
        for row in col + 1..size {
            let factor = matrix[row][col] / p;
            if factor.magnitude() == 0.0 {
                continue;
            }
            let (top, bottom) = matrix.split_at_mut(row);
            for (target, &source) in bottom[0][col..].iter_mut().zip(&top[col][col..]) {
                *target = *target - factor * source;
            }
        }
    }
    let mut x = vec![T::ZERO; size];
    for row in (0..size).rev() {
        let mut sum = matrix[row][size];
        for k in row + 1..size {
            sum = sum - matrix[row][k] * x[k];
        }
        x[row] = sum / matrix[row][row];
    }
    x.iter().all(|v| v.magnitude().is_finite()).then_some(x)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn close(a: C64, b: C64) -> bool {
        (a - b).abs() <= 1e-15 * b.abs().max(1.0)
    }

    #[test]
    fn the_four_operations_follow_the_complex_rules() {
        let (a, b) = (C64::new(3.0, 4.0), C64::new(1.0, -2.0));
        assert_eq!(a + b, C64::new(4.0, 2.0));
        assert_eq!(a - b, C64::new(2.0, 6.0));
        assert_eq!(a * b, C64::new(11.0, -2.0));
        assert!(close(a / b, C64::new(-1.0, 2.0)));
        assert!(close((a / b) * b, a));
        assert_eq!(-a, C64::new(-3.0, -4.0));
        assert_eq!(C64::I * C64::I, -C64::ONE);
    }

    #[test]
    fn division_by_a_mostly_imaginary_number() {
        // 1/(i·10³⁰⁰) would overflow through |z|² = 10⁶⁰⁰.
        let z = C64::ONE / C64::new(0.0, 1e300);
        assert!(close(z, C64::new(0.0, -1e-300)));
        assert!(close(C64::new(2.0, 2.0) / C64::new(1.0, 1.0), C64::new(2.0, 0.0)));
    }

    #[test]
    fn modulus_argument_and_conjugate() {
        let z = C64::new(3.0, 4.0);
        assert_eq!(z.abs(), 5.0);
        assert_eq!(z.conj(), C64::new(3.0, -4.0));
        assert!((C64::new(1.0, 1.0).arg() - std::f64::consts::FRAC_PI_4).abs() < 1e-15);
        assert_eq!(C64::new(-1.0, 0.0).arg(), std::f64::consts::PI);
        assert_eq!(C64::ZERO.arg(), 0.0);
        assert!(C64::new(1e300, 1e300).abs().is_finite());
    }

    #[test]
    fn a_real_system_is_solved_with_pivoting() {
        // The first pivot is 0, so the rows must be swapped: x = 1, y = 2, z = 3.
        let m = vec![vec![0.0, 2.0, 1.0, 7.0], vec![1.0, 1.0, 1.0, 6.0], vec![2.0, 1.0, -1.0, 1.0]];
        let x = solve_dense(m, 3).unwrap();
        for (got, want) in x.iter().zip([1.0, 2.0, 3.0]) {
            assert!((got - want).abs() < 1e-14);
        }
    }

    #[test]
    fn a_complex_system_is_solved() {
        // (1 + i)·x + y = 3 + i, x − i·y = 1 − 2i: x = 1, y = 2.
        let i = C64::I;
        let m = vec![vec![C64::ONE + i, C64::ONE, C64::new(3.0, 1.0)], vec![C64::ONE, -i, C64::new(1.0, -2.0)]];
        let x = solve_dense(m, 2).unwrap();
        assert!(close(x[0], C64::ONE));
        assert!(close(x[1], C64::new(2.0, 0.0)));
    }

    #[test]
    fn a_singular_matrix_gives_none() {
        // The second row is twice the first, with rounding left over after elimination.
        let m = vec![vec![0.1, 0.3, 1.0], vec![0.2, 0.6, 2.0]];
        assert_eq!(solve_dense(m, 2), None);
        let m = vec![vec![C64::ONE, C64::I, C64::ONE], vec![C64::I, -C64::ONE, C64::I]];
        assert_eq!(solve_dense(m, 2), None);
        assert_eq!(solve_dense(vec![vec![0.0, 1.0]], 1), None);
    }
}
