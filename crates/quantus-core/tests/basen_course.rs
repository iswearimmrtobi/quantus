//! Basis-N for a first course: any base 2–36, any width 1–64, the working.

use quantus_core::api;
use quantus_core::basen::arithmetic::Operation::{Add, Subtract};
use quantus_core::basen::course::{self, NumberFormat, NumberRequest, NumberTask};
use quantus_core::basen::signed::Representation::{self, Bcd, Gray, OnesComplement, SignMagnitude, TwosComplement, Unsigned};
use quantus_core::settings::{Settings, StepDetail};

fn answer(task: NumberTask) -> course::NumberResponse {
    let settings = Settings { step_detail: StepDetail::Detailed, ..Settings::default() };
    api::base_n_task(&settings, &NumberRequest { task }).unwrap()
}

fn error(task: NumberTask) -> String {
    api::base_n_task(&Settings::default(), &NumberRequest { task }).unwrap_err().error
}

#[test]
fn a_number_is_written_in_any_base_by_repeated_division() {
    let r = answer(NumberTask::Write { value: "237".into(), format: NumberFormat::new(16, None) });
    assert_eq!((r.digits.as_str(), r.latex.as_str(), r.value.as_str()), ("ED", r"\mathrm{ED}_{16}", "237"));
    let lines: Vec<&str> = r.worked.steps.iter().map(|s| s.latex.as_str()).collect();
    assert!(lines.iter().any(|l| l.contains(r"237 &= 14 \cdot 16 + 13")), "{lines:?}");
    assert_eq!(answer(NumberTask::Write { value: "38".into(), format: NumberFormat::new(5, None) }).digits, "123");
    assert_eq!(answer(NumberTask::Write { value: "35".into(), format: NumberFormat::new(36, None) }).digits, "Z");
    assert_eq!(answer(NumberTask::Write { value: "0".into(), format: NumberFormat::new(3, None) }).digits, "0");
}

#[test]
fn digits_are_read_by_their_place_values() {
    let r = answer(NumberTask::Read { digits: "123".into(), format: NumberFormat::new(5, None) });
    assert_eq!(r.value, "38");
    assert!(r.worked.steps.iter().any(|s| s.latex.contains(r"1 \cdot 5^{2} + 2 \cdot 5^{1} + 3 \cdot 5^{0}")));
    // Typed with LaTeX, an index, a prefix, lower case and thin spaces.
    for typed in [r"\mathrm{ff}", "FF_{16}", "0xFF", r"F\,F"] {
        assert_eq!(answer(NumberTask::Read { digits: typed.into(), format: NumberFormat::new(16, None) }).value, "255", "{typed}");
    }
}

#[test]
fn a_word_of_any_width_holds_its_range_and_fills_its_digits() {
    let five = NumberFormat::new(2, Some(5));
    assert_eq!(answer(NumberTask::Write { value: "6".into(), format: five }).digits, "00110");
    assert_eq!(answer(NumberTask::Write { value: "31".into(), format: five }).bits, "11111");
    assert!(error(NumberTask::Write { value: "32".into(), format: five }).contains("31"));
    let twelve = NumberFormat::new(16, Some(12));
    assert_eq!(answer(NumberTask::Write { value: "10".into(), format: twelve }).digits, "00A");
    let wide = NumberFormat::new(16, Some(64));
    assert_eq!(answer(NumberTask::Read { digits: "FFFFFFFFFFFFFFFF".into(), format: wide }).value, u64::MAX.to_string());
    let one = NumberFormat::new(2, Some(1));
    assert_eq!(answer(NumberTask::Read { digits: "1".into(), format: one }).value, "1");
}

#[test]
fn wrong_digits_bases_and_widths_are_named() {
    assert!(error(NumberTask::Read { digits: "129".into(), format: NumberFormat::new(8, None) }).contains("9"));
    assert!(error(NumberTask::Read { digits: "11_{8}".into(), format: NumberFormat::new(2, None) }).contains("8"));
    assert!(error(NumberTask::Read { digits: "1".into(), format: NumberFormat::new(37, None) }).contains("37"));
    assert!(error(NumberTask::Read { digits: "1".into(), format: NumberFormat::new(2, Some(65)) }).contains("65"));
}

#[test]
fn between_two_eight_and_sixteen_the_bits_are_grouped() {
    let r = answer(NumberTask::Convert { digits: "1011110".into(), from: NumberFormat::new(2, None), to: NumberFormat::new(16, None) });
    assert_eq!(r.digits, "5E");
    assert!(r.worked.steps.iter().any(|s| s.latex.contains(r"0101\,1110")), "{:?}", r.worked.steps);
    let r = answer(NumberTask::Convert { digits: "754".into(), from: NumberFormat::new(8, None), to: NumberFormat::new(2, None) });
    assert_eq!(r.digits, "111101100");
    assert!(r.worked.steps.iter().any(|s| s.latex.contains(r"111\,101\,100")));
    let r = answer(NumberTask::Convert { digits: "754".into(), from: NumberFormat::new(8, None), to: NumberFormat::new(16, None) });
    assert_eq!(r.digits, "1EC");
    // Other bases go through the decimal value.
    let r = answer(NumberTask::Convert { digits: "123".into(), from: NumberFormat::new(5, None), to: NumberFormat::new(3, None) });
    assert_eq!(r.digits, "1102");
}

#[test]
fn every_base_and_value_writes_and_reads_back() {
    for base in 2..=36 {
        for value in [0u128, 1, 7, 35, 36, 255, 1000, 65535, u128::from(u64::MAX)] {
            let format = NumberFormat::new(base, None);
            let digits = course::write(value, format);
            assert_eq!(course::read(&digits, format).unwrap(), value, "{value} in base {base}");
        }
    }
}

fn word(representation: Representation, width: u32) -> NumberFormat {
    NumberFormat::signed(2, width, representation)
}

#[test]
fn a_negative_number_is_written_in_each_representation() {
    for (representation, bits) in [(SignMagnitude, "10000101"), (OnesComplement, "11111010"), (TwosComplement, "11111011")] {
        let r = answer(NumberTask::Write { value: "-5".into(), format: word(representation, 8) });
        assert_eq!((r.digits.as_str(), r.value.as_str()), (bits, "-5"), "{representation:?}");
    }
    let r = answer(NumberTask::Write { value: "-5".into(), format: word(TwosComplement, 8) });
    let lines: Vec<&str> = r.worked.steps.iter().map(|s| s.latex.as_str()).collect();
    assert!(lines.contains(&r"1111\,1010_{2} + 1"), "{lines:?}");
    // A positive number is the same in all of them.
    for representation in [SignMagnitude, OnesComplement, TwosComplement] {
        assert_eq!(answer(NumberTask::Write { value: "5".into(), format: word(representation, 4) }).digits, "0101");
    }
    // In hex, the pattern; in base 10, the number with its sign.
    assert_eq!(answer(NumberTask::Write { value: "-1".into(), format: NumberFormat::signed(16, 8, TwosComplement) }).digits, "FF");
    assert_eq!(answer(NumberTask::Read { digits: "FF".into(), format: NumberFormat::signed(16, 8, TwosComplement) }).value, "-1");
    assert_eq!(answer(NumberTask::Read { digits: "-7".into(), format: NumberFormat::signed(10, 4, OnesComplement) }).bits, "1000");
}

#[test]
fn reading_a_pattern_gives_its_number_and_the_negative_zero() {
    assert_eq!(answer(NumberTask::Read { digits: "1000".into(), format: word(TwosComplement, 4) }).value, "-8");
    assert_eq!(answer(NumberTask::Read { digits: "1000".into(), format: word(SignMagnitude, 4) }).value, "0");
    assert_eq!(answer(NumberTask::Read { digits: "1111".into(), format: word(OnesComplement, 4) }).value, "0");
    assert_eq!(answer(NumberTask::Read { digits: "1111".into(), format: word(Unsigned, 4) }).value, "15");
    let r = answer(NumberTask::Read { digits: "1000".into(), format: word(SignMagnitude, 4) });
    assert_eq!(r.worked.steps.len(), 3, "{:?}", r.worked.steps);
}

#[test]
fn each_representation_has_its_range_and_zeros() {
    let range = |representation| {
        let r = answer(NumberTask::Range { format: word(representation, 8) });
        (r.min.unwrap(), r.max.unwrap(), r.zeros)
    };
    assert_eq!(range(Unsigned), ("0".into(), "255".into(), vec!["00000000".to_string()]));
    assert_eq!(range(SignMagnitude), ("-127".into(), "127".into(), vec!["00000000".to_string(), "10000000".into()]));
    assert_eq!(range(OnesComplement), ("-127".into(), "127".into(), vec!["00000000".to_string(), "11111111".into()]));
    assert_eq!(range(TwosComplement), ("-128".into(), "127".into(), vec!["00000000".to_string()]));
    assert!(error(NumberTask::Write { value: "-128".into(), format: word(OnesComplement, 8) }).contains("-127"));
    assert!(error(NumberTask::Range { format: NumberFormat { representation: TwosComplement, ..NumberFormat::new(2, None) } }).len() > 0);
}

#[test]
fn every_pattern_of_small_words_reads_and_writes_back() {
    for representation in [Unsigned, SignMagnitude, OnesComplement, TwosComplement] {
        for width in 1..=6 {
            let format = word(representation, width);
            let (min, max) = course::bounds(format);
            for value in min..=max {
                let pattern = course::encode(value, format).unwrap();
                assert_eq!(course::decode(pattern, format), value, "{value} in {width} bit {representation:?}");
            }
        }
    }
}

#[test]
fn a_number_is_converted_between_representations() {
    let r = answer(NumberTask::Convert { digits: "11111011".into(), from: word(TwosComplement, 8), to: word(SignMagnitude, 8) });
    assert_eq!(r.digits, "10000101");
}

fn sum(a: &str, b: &str, operation: quantus_core::basen::arithmetic::Operation, format: NumberFormat) -> course::NumberResponse {
    answer(NumberTask::Arithmetic { a: a.into(), b: b.into(), operation, format })
}

#[test]
fn addition_gives_the_carry_row_and_the_flags() {
    // 0110 + 0111 = 1101: carries into bits 3, 2, 1, 0 are 1, 1, 0, 0; no carry out; in 2K +6 + 7 overflows.
    let r = sum("0110", "0111", Add, word(TwosComplement, 4));
    assert_eq!((r.digits.as_str(), r.carries.as_deref(), r.carry, r.overflow), ("1101", Some("1100"), Some(false), Some(true)));
    assert_eq!(r.value, "-3");
    let r = sum("1111", "0001", Add, word(Unsigned, 4));
    assert_eq!((r.digits.as_str(), r.carries.as_deref(), r.carry, r.overflow), ("0000", Some("1110"), Some(true), Some(false)));
    // An 8-bit counter wrapping, typed in decimal two's complement.
    let r = sum("-1", "-1", Add, NumberFormat::signed(10, 8, TwosComplement));
    assert_eq!((r.value.as_str(), r.carry, r.overflow), ("-2", Some(true), Some(false)));
    let lines: Vec<&str> = r.worked.steps.iter().map(|s| s.latex.as_str()).collect();
    assert!(lines.iter().any(|l| l.starts_with(r"\begin{array}")), "{lines:?}");
    assert!(lines.contains(&"v = 0"));
    // Unsigned words show no v.
    assert!(!sum("1", "1", Add, word(Unsigned, 4)).worked.steps.iter().any(|s| s.latex.starts_with("v =")));
}

#[test]
fn subtraction_gives_the_borrow_row_and_the_flags() {
    // 1000 - 0001 = 0111: borrows into bits 3, 2, 1 from the right; in 2K -8 - 1 overflows.
    let r = sum("1000", "0001", Subtract, word(TwosComplement, 4));
    assert_eq!((r.digits.as_str(), r.carries.as_deref(), r.carry, r.overflow), ("0111", Some("1110"), Some(false), Some(true)));
    let r = sum("0011", "0101", Subtract, word(Unsigned, 4));
    assert_eq!((r.digits.as_str(), r.carry), ("1110", Some(true)));
}

#[test]
fn the_flags_agree_with_the_values_for_every_pair_of_small_words() {
    for width in 1..=5u32 {
        let format = word(TwosComplement, width);
        let (min, max) = course::bounds(format);
        let modulus = 1i128 << width;
        for a in min..=max {
            for b in min..=max {
                for (operation, exact) in [(Add, a + b), (Subtract, a - b)] {
                    let s = quantus_core::basen::arithmetic::BitSum::of(course::encode(a, format).unwrap(), course::encode(b, format).unwrap(), width, operation);
                    assert_eq!(s.overflow, exact < min || exact > max, "{a} {operation:?} {b} in {width} bit");
                    assert_eq!(course::decode(s.result, format), (exact - min).rem_euclid(modulus) + min);
                    let (ua, ub) = (a.rem_euclid(modulus), b.rem_euclid(modulus));
                    let unsigned = if operation == Add { ua + ub >= modulus } else { ua < ub };
                    assert_eq!(s.carry, unsigned, "c of {a} {operation:?} {b} in {width} bit");
                }
            }
        }
    }
}

#[test]
fn arithmetic_needs_an_unsigned_or_twos_complement_word() {
    assert!(!error(NumberTask::Arithmetic { a: "1".into(), b: "1".into(), operation: Add, format: word(SignMagnitude, 4) }).is_empty());
}

#[test]
fn the_gray_code_is_written_and_read_with_its_steps() {
    let r = answer(NumberTask::Write { value: "6".into(), format: word(Gray, 4) });
    assert_eq!(r.digits, "0101");
    assert!(r.worked.steps.iter().any(|s| s.latex.contains(r"\oplus")), "{:?}", r.worked.steps);
    assert_eq!(answer(NumberTask::Read { digits: "0101".into(), format: word(Gray, 4) }).value, "6");
    // Neighbours differ in one bit, 15 and 0 too.
    for width in 1..=8u32 {
        let format = word(Gray, width);
        let max = (1i128 << width) - 1;
        for value in 0..=max {
            let here = course::encode(value, format).unwrap();
            let next = course::encode((value + 1) % (max + 1), format).unwrap();
            assert_eq!((here ^ next).count_ones(), 1, "{value} in {width} bit");
            assert_eq!(course::decode(here, format), value);
        }
    }
}

#[test]
fn bcd_writes_each_digit_in_four_bits_and_refuses_pseudo_tetrads() {
    let r = answer(NumberTask::Write { value: "73".into(), format: word(Bcd, 8) });
    assert_eq!(r.digits, "01110011");
    assert_eq!(r.max.as_deref(), Some("99"));
    assert_eq!(answer(NumberTask::Write { value: "5".into(), format: word(Bcd, 8) }).digits, "00000101");
    assert_eq!(answer(NumberTask::Read { digits: "1001 0100".into(), format: word(Bcd, 8) }).value, "94");
    assert!(error(NumberTask::Read { digits: "00011100".into(), format: word(Bcd, 8) }).contains("1100"));
    assert!(error(NumberTask::Write { value: "100".into(), format: word(Bcd, 8) }).contains("99"));
    // In hex the groups are the digits.
    assert_eq!(answer(NumberTask::Write { value: "59".into(), format: NumberFormat::signed(16, 8, Bcd) }).digits, "59");
    // From BCD to binary through the value.
    let r = answer(NumberTask::Convert { digits: "00100101".into(), from: word(Bcd, 8), to: word(Unsigned, 8) });
    assert_eq!(r.digits, "00011001");
}
