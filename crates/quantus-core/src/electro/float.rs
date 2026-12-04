//! Floating-point arithmetic for the frequency response: a complex number [`C64`]. The phasor
//! analysis is exact; a sweep over hundreds of frequencies uses this instead.

use std::ops::{Add, Div, Mul, Neg, Sub};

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
}
