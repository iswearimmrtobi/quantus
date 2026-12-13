//! Tison's method: the prime implicants of a function from any DNF of it, by consensus. One round
//! per variable, the first first: every pair of terms in which the variable stands once plain and
//! once negated gives their consensus, the product of their other literals, unless the two clash
//! in another variable. A new term is kept unless a term there already covers it, and a term the
//! new one covers is absorbed. After the round of the last variable the terms left are exactly
//! the prime implicants.

use super::check::{literal, normal_terms};
use super::expr::{Expr, Notation};
use super::minimise::{first_row, Form};
use super::text::msg;
use super::working::Working;
use super::Pattern;
use crate::settings::StepDetail::{Brief, Detailed, Standard};

/// A consensus formed in a round: the two terms and the new one.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Consensus {
    pub first: Pattern,
    pub second: Pattern,
    pub term: Pattern,
}

/// The round of one variable: the consensus terms kept, and the terms they absorbed.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TisonRound {
    /// The variable by index, the first the most significant.
    pub variable: usize,
    pub consensus: Vec<Consensus>,
    pub absorbed: Vec<Pattern>,
    /// The terms after the round.
    pub terms: Vec<Pattern>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Tison {
    pub arity: usize,
    /// The DNF's terms as given, and as left after absorption among themselves.
    pub given: Vec<Pattern>,
    pub start: Vec<Pattern>,
    pub rounds: Vec<TisonRound>,
    /// The prime implicants in the order of their first row, then the fewest literals.
    pub primes: Vec<Pattern>,
}

/// Whether `general` covers `special`: every literal of `general` is one of `special`.
pub fn covers(general: Pattern, special: Pattern) -> bool {
    special.mask & !general.mask == 0 && (general.value ^ special.value) & !general.mask == 0
}

/// The consensus of two terms over the variable bit `bit`, if it stands plain in one and negated
/// in the other and they clash nowhere else.
pub fn consensus(a: Pattern, b: Pattern, bit: u8) -> Option<Pattern> {
    let both = !a.mask & !b.mask;
    let clash = (a.value ^ b.value) & both;
    (both & bit != 0 && clash == bit).then(|| {
        let mask = (a.mask & b.mask) | bit;
        Pattern { value: (a.value | b.value) & !mask, mask }
    })
}

/// The terms with every term another covers taken out, and the ones taken out; of equal terms one stays.
fn absorb(terms: &[Pattern]) -> (Vec<Pattern>, Vec<Pattern>) {
    let mut kept: Vec<Pattern> = Vec::new();
    let mut absorbed = Vec::new();
    for (i, t) in terms.iter().enumerate() {
        let covered = terms.iter().enumerate().any(|(j, s)| j != i && covers(*s, *t) && (s != t || j < i));
        if covered { absorbed.push(*t) } else { kept.push(*t) }
    }
    (kept, absorbed)
}

fn sorted(arity: usize, mut terms: Vec<Pattern>) -> Vec<Pattern> {
    terms.sort_by_key(|p| (first_row(*p), p.literals(arity), p.value, p.mask));
    terms
}

impl Tison {
    /// The prime implicants from the terms `given` of a DNF among `arity` variables.
    pub fn of(arity: usize, given: &[Pattern]) -> Tison {
        let (start, _) = absorb(given);
        let mut terms = start.clone();
        let mut rounds = Vec::new();
        for variable in 0..arity {
            let bit = 1u8 << (arity - 1 - variable);
            let mut formed = Vec::new();
            let mut absorbed = Vec::new();
            let snapshot = terms.clone();
            for (i, a) in snapshot.iter().enumerate() {
                for b in &snapshot[i + 1..] {
                    let Some(term) = self::consensus(*a, *b, bit) else { continue };
                    if terms.iter().any(|t| covers(*t, term)) {
                        continue;
                    }
                    let (gone, stay): (Vec<Pattern>, Vec<Pattern>) = terms.iter().partition(|t| covers(term, **t));
                    absorbed.extend(gone);
                    terms = stay;
                    terms.push(term);
                    formed.push(Consensus { first: *a, second: *b, term });
                }
            }
            rounds.push(TisonRound { variable, consensus: formed, absorbed, terms: terms.clone() });
        }
        Tison { arity, given: given.to_vec(), start, rounds, primes: sorted(arity, terms) }
    }

    /// The working: the DNF, each variable's round, the prime implicants.
    pub fn working(&self, names: &[String], notation: Notation) -> Working {
        let mut working = Working::default();
        let product = |p: &Pattern| p.product(names).latex(notation);
        let sum = |terms: &[Pattern]| if terms.is_empty() { "0".to_string() } else { terms.iter().map(product).collect::<Vec<_>>().join(" \\lor ") };
        working.add(Standard, msg!("core.logic.tison.start"), sum(&self.start));
        for round in &self.rounds {
            let name = super::expr::variable_latex(&names[round.variable]);
            if round.consensus.is_empty() {
                working.add(Standard, msg!("core.logic.tison.round_none", name), String::new());
                continue;
            }
            let lines: Vec<String> = round.consensus.iter().map(|c| format!("{},\\ {} &\\Rightarrow {}", product(&c.first), product(&c.second), product(&c.term))).collect();
            working.add(Standard, msg!("core.logic.tison.round", name), format!("\\begin{{aligned}}{}\\end{{aligned}}", lines.join(" \\\\ ")));
            if !round.absorbed.is_empty() {
                working.add(Detailed, msg!("core.logic.tison.absorbed"), round.absorbed.iter().map(product).collect::<Vec<_>>().join(",\\ "));
            }
            working.add(Detailed, String::new(), sum(&round.terms));
        }
        working.add(Brief, msg!("core.logic.tison.primes"), self.primes.iter().map(product).collect::<Vec<_>>().join(",\\ "));
        working
    }
}

/// The terms of `expr` as patterns over `names`, if it is a DNF of literals of them; a product
/// with a variable both plain and negated is 0 and left out.
pub fn dnf_patterns(expr: &Expr, names: &[String]) -> Option<Vec<Pattern>> {
    let n = names.len();
    let terms = normal_terms(expr, Form::Dnf)?;
    let mut patterns = Vec::new();
    'terms: for term in terms {
        let (mut value, mut fixed) = (0u8, 0u8);
        for l in &term {
            let (name, plain) = literal(l)?;
            let k = names.iter().position(|x| x == name)?;
            let bit = 1u8 << (n - 1 - k);
            if fixed & bit != 0 && (value & bit != 0) != plain {
                continue 'terms;
            }
            fixed |= bit;
            if plain {
                value |= bit;
            }
        }
        let mask = !fixed & ((1u16 << n) - 1) as u8;
        patterns.push(Pattern { value, mask });
    }
    Some(patterns)
}
