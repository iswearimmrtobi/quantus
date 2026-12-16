//! Two drawings compared as circuits: whether a learner's drawing is the circuit a reference
//! describes, however it is laid out.
//!
//! Wires join points into electrical nodes, as in the Kirchhoff mode. Two circuits are the same
//! when their parts can be paired, each with one of the same kind and value, so that the nodes
//! pair up too: a resistor may be turned round, a source keeps its `+` terminal. Then the answer
//! is that pairing; else the first difference: a part missing, one too many, one with another
//! value, or a part connected elsewhere. Parts in series may come in any order: each chain of them
//! is put in one order before the circuits are compared.
//!
//! A part of the reference may be open: the task does not give its value, so it may be drawn
//! with any value or none (the learner's own working, checked elsewhere).

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::eval::LatexCalculator;
use crate::settings::{Mode, Settings};
use crate::text::Scope;
use crate::Result;

use super::branches::{Kind, Part};
use super::graph::{Edge, Joined, Point};
use super::interface::{part_of, KirchhoffElement};

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CompareRequest {
    /// The circuit as it should be.
    pub reference: Vec<KirchhoffElement>,
    /// The circuit drawn.
    pub learner: Vec<KirchhoffElement>,
    /// Points of the reference, in grid steps, to find in the drawing.
    pub points: Vec<Point>,
    /// IDs of reference parts that may be drawn without a value.
    pub open: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompareResponse {
    /// The reference part each part drawn is, by ID, when the circuits are the same.
    pub mapping: Option<BTreeMap<String, String>>,
    /// The first difference otherwise.
    pub difference: Option<Difference>,
    /// With the pairing: for each of the request's points, a point of the drawing on the node it is
    /// paired with; none for a point on no node (or between parts in series, which may come in any
    /// order).
    #[serde(default)]
    pub points: Vec<Option<Point>>,
}

/// What keeps the drawing from being the reference circuit; `part` is the reference's for a part
/// missing, else the drawing's.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Difference {
    /// A part of the reference has none in the drawing.
    Missing { part: String },
    /// A part drawn has none in the reference.
    Extra { part: String },
    /// A part drawn has the kind of `reference` but another value.
    Value { part: String, reference: String },
    /// The parts are the right ones, but this one is connected elsewhere (or a source turned round).
    Connection { part: String },
}

/// The search gives up after this many steps; a drawing a learner makes is far smaller.
const BUDGET: usize = 200_000;

/// A part as compared: `blank` if drawn without a value, or open in the reference and drawn
/// with any value; then its value does not count.
#[derive(Clone, Debug)]
struct Item {
    part: Part,
    blank: bool,
}

impl std::ops::Deref for Item {
    type Target = Part;
    fn deref(&self) -> &Part {
        &self.part
    }
}

/// A drawing as parts between nodes.
#[derive(Clone)]
struct Circuit {
    parts: Vec<Item>,
    /// The nodes of each part's terminals `a` and `b`.
    ends: Vec<(usize, usize)>,
    nodes: usize,
    /// The grid points of each node.
    places: Vec<Vec<Point>>,
}

/// The part a resistor or a source drawn without any value would be, else none.
fn blank_part(element: &KirchhoffElement) -> Option<Part> {
    let e = &element.element;
    let empty = |text: &Option<String>| text.as_deref().is_none_or(|t| t.trim().is_empty());
    let kind = match e.kind.as_str() {
        "resistor" if empty(&e.r) && empty(&e.rated_u) && empty(&e.rated_p) => Kind::Resistor,
        "voltageSource" if empty(&e.u) => Kind::VoltageSource,
        "currentSource" if empty(&e.i) => Kind::CurrentSource,
        _ => return None,
    };
    Some(Part { id: e.id.clone(), kind, value: crate::num::Value::zero(), internal: None, reversed: element.reversed })
}

/// The parts of `elements`; those named in `open` blank, and with `open` empty, a part drawn
/// without a value blank too.
fn circuit_of(calculator: &LatexCalculator, elements: &[KirchhoffElement], open: Option<&[String]>) -> Result<Circuit> {
    let mut edges = Vec::new();
    let mut parts = Vec::new();
    for element in elements {
        let item = match (open, blank_part(element)) {
            (None, Some(part)) => Some(Item { part, blank: true }),
            _ => part_of(calculator, element)?.map(|part| Item { blank: open.is_some_and(|o| o.contains(&part.id)), part }),
        };
        if let Some(item) = item {
            edges.push(Edge { id: item.id.clone(), a: element.pa, b: element.pb, wire: item.kind == Kind::Wire });
            parts.push(item);
        }
    }
    if parts.iter().all(|p| p.kind == Kind::Wire) {
        return Ok(Circuit { parts: Vec::new(), ends: Vec::new(), nodes: 0, places: Vec::new() });
    }
    // Joined into nodes without the checks of a circuit to solve: a drawing may have open ends.
    let joined = Joined::of(&edges);
    let ends = joined.links.iter().map(|link| (link.a, link.b)).collect();
    let parts = joined
        .links
        .iter()
        .map(|link| parts.iter().find(|p| p.id == joined.edges[link.edge].id).expect("a link is a part").clone())
        .collect();
    let places = joined.nodes.iter().map(|node| node.points.clone()).collect();
    Ok(Circuit { parts, ends, nodes: joined.nodes.len(), places })
}

fn same_value(a: &Option<crate::num::Value>, b: &Option<crate::num::Value>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(a), Some(b)) => a.sub(b).is_zero(),
        _ => false,
    }
}

/// The same kind and the same value (with the same internal resistance for a source); two blank
/// parts by their kind alone.
fn same(a: &Part, b: &Part) -> bool {
    a.kind == b.kind && a.value.sub(&b.value).is_zero() && same_value(&a.internal, &b.internal)
}

fn alike(a: &Item, b: &Item) -> bool {
    match (a.blank, b.blank) {
        (true, true) => a.kind == b.kind,
        (false, false) => same(a, b),
        _ => false,
    }
}

/// At most this many readings of a drawing beside open parts are tried.
const READINGS: usize = 64;

/// The ways to read the learner's parts beside the reference's open parts. A part with a value no
/// part of the reference given a value has is made blank where the reference has an open part of
/// its kind: the value is the learner's own working (rounded, or carried from an earlier wrong
/// result), and it pairs as one drawn without a value does. A part with the value of a given one is
/// that one; but where the drawing has more parts of that value than the reference gives (an open
/// part worked out to the value of a given one, as in a balanced bridge), each choice of which of
/// them are the learner's working is a reading of its own.
fn open_readings(learner: Circuit, reference: &Circuit) -> Vec<Circuit> {
    let mut base = learner;
    let open = |item: &Item| reference.parts.iter().any(|r| r.blank && r.kind == item.kind);
    let given = |item: &Item| reference.parts.iter().filter(|r| !r.blank && same(r, item)).count();
    for item in base.parts.iter_mut().filter(|i| !i.blank) {
        if open(item) && given(item) == 0 {
            item.blank = true;
        }
    }
    // The parts drawn with a given value, by value, and how many more there are than given.
    let mut groups: Vec<(Vec<usize>, usize)> = Vec::new();
    for l in 0..base.parts.len() {
        let item = &base.parts[l];
        if item.blank || !open(item) || groups.iter().any(|(members, _)| same(&base.parts[members[0]], item)) {
            continue;
        }
        let members: Vec<usize> = (l..base.parts.len()).filter(|&o| !base.parts[o].blank && same(&base.parts[o], item)).collect();
        let excess = members.len().saturating_sub(given(item));
        if excess > 0 {
            groups.push((members, excess));
        }
    }
    let mut readings = vec![base];
    for (members, excess) in groups {
        let mut next = Vec::new();
        for reading in &readings {
            for chosen in choices(&members, excess) {
                let mut reading = reading.clone();
                for l in chosen {
                    reading.parts[l].blank = true;
                }
                next.push(reading);
            }
        }
        next.truncate(READINGS);
        readings = next;
    }
    readings
}

/// Every choice of `k` of `items`, in order.
fn choices(items: &[usize], k: usize) -> Vec<Vec<usize>> {
    if k == 0 {
        return vec![Vec::new()];
    }
    if items.len() < k {
        return Vec::new();
    }
    let mut with: Vec<Vec<usize>> = choices(&items[1..], k - 1).into_iter().map(|mut rest| {
        rest.insert(0, items[0]);
        rest
    }).collect();
    with.extend(choices(&items[1..], k));
    with
}

/// Whether the learner's circuit `learner` is the reference circuit `reference`.
pub fn compare_circuits(settings: &Settings, request: &CompareRequest) -> Result<CompareResponse> {
    let _language = Scope::new(settings.language);
    let settings = Settings { mode: Mode::Kirchhoff, ..settings.clone() };
    let calculator = LatexCalculator::new(settings.precision).with_settings(settings);
    let reference = circuit_of(&calculator, &request.reference, Some(&request.open))?;
    let learner = circuit_of(&calculator, &request.learner, None)?;
    // The first reading that pairs; else the difference of the first.
    let mut first = None;
    for learner in open_readings(learner, &reference) {
        let answer = paired(&reference, learner, &request.points);
        if answer.difference.is_none() {
            return Ok(answer);
        }
        first.get_or_insert(answer);
    }
    Ok(first.expect("a drawing has one reading at least"))
}

/// The pairing of the learner's parts with the reference's, or the first difference.
fn paired(reference: &Circuit, learner: Circuit, points: &[Point]) -> CompareResponse {
    let mut classes = Vec::new();
    let difference = |difference| CompareResponse { mapping: None, difference: Some(difference), points: Vec::new() };

    // Each part of the reference paired with one alike, in order; what is left over differs.
    let mut free: Vec<bool> = vec![true; learner.parts.len()];
    let mut unmatched = Vec::new();
    for (r, part) in reference.parts.iter().enumerate() {
        match (0..learner.parts.len()).find(|&l| free[l] && alike(&learner.parts[l], part)) {
            Some(l) => free[l] = false,
            None => unmatched.push(r),
        }
    }
    let left: Vec<usize> = (0..learner.parts.len()).filter(|&l| free[l]).collect();
    for &r in &unmatched {
        let part = &reference.parts[r];
        if let Some(&l) = left.iter().find(|&&l| learner.parts[l].kind == part.kind) {
            return difference(Difference::Value { part: learner.parts[l].id.clone(), reference: part.id.clone() });
        }
    }
    if let Some(&r) = unmatched.first() {
        return difference(Difference::Missing { part: reference.parts[r].id.clone() });
    }
    if let Some(&l) = left.first() {
        return difference(Difference::Extra { part: learner.parts[l].id.clone() });
    }

    // As drawn first, so the nodes pair as they are; else with the series parts in one order.
    let mut search = Search::new(reference, &learner);
    if search.place(0) {
        let mapping = (0..learner.parts.len()).map(|l| (learner.parts[l].id.clone(), reference.parts[search.pairs[l]].id.clone())).collect();
        let points = points
            .iter()
            .map(|p| {
                let node = reference.places.iter().position(|places| places.contains(p))?;
                Some(learner.places[search.from[node]?][0])
            })
            .collect();
        return CompareResponse { mapping: Some(mapping), difference: None, points };
    }
    let (reference, learner) = (in_order(reference.clone(), &mut classes), in_order(learner, &mut classes));
    let mut search = Search::new(&reference, &learner);
    if search.place(0) {
        let mapping = (0..learner.parts.len()).map(|l| (learner.parts[l].id.clone(), reference.parts[search.pairs[l]].id.clone())).collect();
        // The nodes between series parts in another order are not the same: no points.
        let points = points.iter().map(|_| None).collect();
        return CompareResponse { mapping: Some(mapping), difference: None, points };
    }
    let part = learner.parts[search.deepest.min(learner.parts.len() - 1)].id.clone();
    difference(Difference::Connection { part })
}

/// The index of the parts alike `part` in `classes`, a new one if none is yet.
fn class(part: &Item, classes: &mut Vec<Item>) -> usize {
    classes.iter().position(|c| alike(c, part)).unwrap_or_else(|| {
        classes.push(part.clone());
        classes.len() - 1
    })
}

/// The circuit with each chain of parts in series (joined by nodes no other part touches) put in
/// one order: by `classes`, a source by the way it points along the chain, the chain walked the way
/// that gives the smaller order. Series parts drawn in another order then give the same circuit.
fn in_order(mut circuit: Circuit, classes: &mut Vec<Item>) -> Circuit {
    let mut degree = vec![0usize; circuit.nodes];
    for &(a, b) in &circuit.ends {
        degree[a] += 1;
        degree[b] += 1;
    }
    let keys: Vec<usize> = circuit.parts.iter().map(|p| class(p, classes)).collect();
    let source = |n: usize| circuit.parts[n].kind != Kind::Resistor;
    let mut done = vec![false; circuit.parts.len()];
    // Chains from the nodes where they end, then the rings left over.
    let starts: Vec<usize> = (0..circuit.nodes).filter(|&n| degree[n] != 2).chain(0..circuit.nodes).collect();
    for start in starts {
        while let Some(first) = (0..circuit.parts.len()).find(|&p| !done[p] && (circuit.ends[p].0 == start || circuit.ends[p].1 == start)) {
            // Walk the chain: the parts, whether each is passed from `a` to `b`, the nodes passed.
            let mut chain = Vec::new();
            let mut nodes = vec![start];
            let (mut part, mut at) = (first, start);
            loop {
                done[part] = true;
                let (a, b) = circuit.ends[part];
                let forward = a == at;
                at = if forward { b } else { a };
                chain.push((part, forward));
                nodes.push(at);
                if degree[at] != 2 || at == start {
                    break;
                }
                match (0..circuit.parts.len()).find(|&p| !done[p] && (circuit.ends[p].0 == at || circuit.ends[p].1 == at)) {
                    Some(next) => part = next,
                    None => break,
                }
            }
            // Its order either way round; a resistor's direction does not count.
            let order = |reversed: bool| {
                let mut order: Vec<(usize, bool, usize)> =
                    chain.iter().map(|&(p, forward)| (keys[p], source(p) && forward != reversed, p)).collect();
                order.sort();
                order
            };
            let (ahead, back) = (order(false), order(true));
            let key = |o: &[(usize, bool, usize)]| o.iter().map(|&(k, f, _)| (k, f)).collect::<Vec<_>>();
            let (order, nodes) = if key(&back) < key(&ahead) { (back, nodes.into_iter().rev().collect::<Vec<_>>()) } else { (ahead, nodes) };
            for (k, &(_, forward, p)) in order.iter().enumerate() {
                let (from, to) = (nodes[k], nodes[k + 1]);
                circuit.ends[p] = if forward || !source(p) { (from, to) } else { (to, from) };
            }
        }
    }
    circuit
}

/// Pairs the learner's parts one by one with reference parts alike, keeping the node pairing
/// one-to-one.
struct Search<'a> {
    reference: &'a Circuit,
    learner: &'a Circuit,
    /// The reference node of each learner node, and back.
    to: Vec<Option<usize>>,
    from: Vec<Option<usize>>,
    used: Vec<bool>,
    pairs: Vec<usize>,
    /// The first learner part no pairing could place, for the difference.
    deepest: usize,
    steps: usize,
}

impl<'a> Search<'a> {
    fn new(reference: &'a Circuit, learner: &'a Circuit) -> Self {
        Search {
            reference,
            learner,
            to: vec![None; learner.nodes],
            from: vec![None; reference.nodes],
            used: vec![false; reference.parts.len()],
            pairs: vec![0; learner.parts.len()],
            deepest: 0,
            steps: 0,
        }
    }

    fn place(&mut self, l: usize) -> bool {
        if l == self.learner.parts.len() {
            return true;
        }
        self.deepest = self.deepest.max(l);
        let (la, lb) = self.learner.ends[l];
        let part = &self.learner.parts[l];
        // A resistor may be drawn either way round; a source keeps its polarity.
        let turnable = part.kind == Kind::Resistor;
        for r in 0..self.reference.parts.len() {
            if self.used[r] || !alike(part, &self.reference.parts[r]) {
                continue;
            }
            let (ra, rb) = self.reference.ends[r];
            let ways: &[(usize, usize)] = if turnable { &[(ra, rb), (rb, ra)] } else { &[(ra, rb)] };
            for &(ta, tb) in ways {
                self.steps += 1;
                if self.steps > BUDGET {
                    return false;
                }
                let mut joined = Vec::new();
                if self.join(la, ta, &mut joined) && self.join(lb, tb, &mut joined) {
                    self.used[r] = true;
                    self.pairs[l] = r;
                    if self.place(l + 1) {
                        return true;
                    }
                    self.used[r] = false;
                }
                for node in joined {
                    if let Some(t) = self.to[node].take() {
                        self.from[t] = None;
                    }
                }
            }
        }
        false
    }

    /// Pairs the learner node `l` with the reference node `r`, if neither is paired otherwise;
    /// a new pairing is noted in `joined`.
    fn join(&mut self, l: usize, r: usize, joined: &mut Vec<usize>) -> bool {
        match (self.to[l], self.from[r]) {
            (Some(t), _) => t == r,
            (None, Some(_)) => false,
            (None, None) => {
                self.to[l] = Some(r);
                self.from[r] = Some(l);
                joined.push(l);
                true
            }
        }
    }
}
