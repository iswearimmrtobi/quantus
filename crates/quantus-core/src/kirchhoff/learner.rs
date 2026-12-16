//! The learner's own conventions: reference arrows for currents and voltages, and loops with a
//! turn of their choosing. The circuit is solved as usual; this writes the junction and loop rules
//! again in the learner's arrows, says which loops are independent and whether they are enough, and
//! gives each arrow its value.
//!
//! A current arrow on a part gives its branch a direction. One on an ideal wire does too, if the
//! wire carries one branch's current; a wire between two forks carries a sum and takes no arrow.
//! A voltage arrow lies on a part, from terminal `a` to `b` or back, or between two grid points of
//! the drawing. A loop is the set of parts it passes (wires may be named too; they are skipped)
//! and its turn on the screen.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::electro::interface::{known, ValueResponse};
use crate::eval::LatexCalculator;
use crate::num::Value;
use crate::quantity::PhysicalQuantity;
use crate::text::msg;
use crate::units::find;
use crate::Result;

use super::branches::{Kind, Network, Part};
use super::equations::{index, Current, Equations};
use super::graph::{split_wires, Basis, Edge, Graph, Point, Step, UnionFind};
use super::interface::MemberResponse;

#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct LearnerRequest {
    /// Current arrows, on parts or ideal wires.
    pub currents: Vec<LearnerArrow>,
    /// Voltage arrows on parts.
    pub voltages: Vec<LearnerArrow>,
    /// Voltage arrows between two points of the drawing, such as the terminals of a frame.
    pub spans: Vec<Span>,
    pub loops: Vec<LearnerLoop>,
}

/// An arrow beside a part or wire; `forward` if it points from terminal `a` to `b`.
#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct LearnerArrow {
    pub id: String,
    pub forward: bool,
}

/// A voltage arrow from one grid point to another, with the name it goes by: `U_{AB}`.
#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Span {
    pub from: Point,
    pub to: Point,
    pub name: String,
}

/// A loop as the parts around it and its turn on the screen.
#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct LearnerLoop {
    pub members: Vec<String>,
    pub clockwise: bool,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LearnerResponse {
    /// The branches in the order of the response's, each in the learner's direction.
    pub branches: Vec<LearnerBranch>,
    /// One per current arrow of the request, in its order.
    pub currents: Vec<ArrowResponse>,
    /// One per voltage arrow of the request.
    pub voltages: Vec<ArrowResponse>,
    /// One per span of the request.
    pub spans: Vec<ArrowResponse>,
    /// The junction rules in the learner's current arrows, in the order of the response's.
    pub junctions: Vec<LearnerJunction>,
    /// One per loop of the request.
    pub loops: Vec<LearnerLoopResponse>,
    /// How many independent loops the circuit has: branches − junctions + 1 per connected part.
    pub needed: usize,
    /// Every loop of the request is independent of the ones before it.
    pub independent: bool,
    /// As many independent loops as needed.
    pub enough: bool,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LearnerBranch {
    /// `I_{1}`, or a current source's `I_{q,2}`, which keeps the source's direction.
    pub current: String,
    /// Its parts, `forward` if the learner's current runs through them from `a` to `b`;
    /// internal resistances left out.
    pub members: Vec<MemberResponse>,
    /// The current arrows on it, by their index in the request.
    pub arrows: Vec<usize>,
    /// Two of its arrows point against each other.
    pub conflict: bool,
    /// Its current in the learner's direction; `None` without a solution.
    pub value: Option<ValueResponse>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ArrowResponse {
    /// The quantity the arrow stands for: `I_{2}`, `U_{R1}`, or a span's own name.
    pub name: String,
    /// For a current arrow, the branch it lies on.
    pub branch: Option<usize>,
    /// In the arrow's direction; `None` without a solution or for an arrow that is not taken.
    pub value: Option<ValueResponse>,
    /// Why the arrow is not taken.
    pub error: Option<String>,
}

/// A term of a rule: `+U_{R1}`, `-I_{2}`. `id` is the part for a loop term, the branch's current
/// for a junction term.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Term {
    pub latex: String,
    pub minus: bool,
    pub id: String,
    /// For a loop term: the learner drew a voltage arrow on the part. Without one, a resistor's
    /// runs with the learner's current and a source's from `+` to `−`.
    pub arrow: bool,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LearnerJunction {
    pub name: String,
    pub anchor: Point,
    /// Every grid point of the node, so a tap anywhere on it finds it.
    pub points: Vec<Point>,
    /// Currents flowing in count `+`, flowing out `−`.
    pub terms: Vec<Term>,
    /// `I_{1} - I_{2} - I_{3} = 0`.
    pub latex: String,
    /// Follows from the other junctions of its connected part.
    pub dropped: bool,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LearnerLoopResponse {
    /// The parts in the order the loop passes them, `forward` if from `a` to `b`.
    pub members: Vec<MemberResponse>,
    /// The voltages around it, `+` where an arrow points along the loop.
    pub terms: Vec<Term>,
    /// `U_{V1} - U_{R1} - U_{R2} = 0`.
    pub latex: String,
    /// The same with Ohm's law, the source voltages on the right: `R_{1} I_{1} + R_{2} I_{1} = U_{1}`.
    pub currents: String,
    /// Follows from none of the loops before it (and is a loop at all).
    pub independent: bool,
    pub error: Option<String>,
}

/// What the learner response is made from: the solved network of `interface::kirchhoff`.
pub(super) struct Solved<'a> {
    pub graph: &'a Graph,
    pub network: &'a Network,
    pub equations: &'a Equations,
    pub parts: &'a [Part],
    pub edges: &'a [Edge],
    pub calculator: &'a LatexCalculator,
    /// Each branch's current in its direction, and each part's voltage from `a` to `b`;
    /// `None` without a single solution.
    pub values: Option<(Vec<Value>, Vec<Value>)>,
}

/// Signed terms of one side of a rule.
type Terms = Vec<(bool, String)>;

/// `U_{R1}`; an ID that is not letters and digits is written upright.
fn voltage_name(id: &str) -> String {
    if id.chars().all(|c| c.is_ascii_alphanumeric()) {
        format!("U_{{{id}}}")
    } else {
        format!("U_{{\\mathrm{{{id}}}}}")
    }
}

/// `a - b + c = 0`.
fn written(terms: &[(bool, String)], right: &[(bool, String)]) -> String {
    let side = |terms: &[(bool, String)]| {
        let mut out = String::new();
        for (minus, term) in terms {
            out = match (out.is_empty(), minus) {
                (true, false) => term.clone(),
                (true, true) => format!("-{term}"),
                (false, false) => format!("{out} + {term}"),
                (false, true) => format!("{out} - {term}"),
            };
        }
        if out.is_empty() {
            "0".into()
        } else {
            out
        }
    };
    format!("{} = {}", side(terms), side(right))
}

impl Solved<'_> {
    fn value(&self, value: &Value, symbol: &str) -> Result<ValueResponse> {
        known(self.calculator, &PhysicalQuantity::new(value.clone(), find(symbol).expect("unit is registered")))
    }

    fn part_of(&self, id: &str) -> Option<usize> {
        self.parts.iter().position(|p| p.id == id)
    }

    fn node_of(&self, point: Point) -> Option<usize> {
        self.graph.nodes.iter().position(|n| n.points.contains(&point))
    }

    pub fn respond(&self, request: &LearnerRequest) -> Result<LearnerResponse> {
        let network = self.network;
        // Each current arrow on a branch, with whether it runs with the branch's direction.
        let mut on_branch: Vec<Vec<(usize, bool)>> = vec![Vec::new(); network.branches.len()];
        let mut currents = Vec::new();
        for (n, arrow) in request.currents.iter().enumerate() {
            match self.branch_of(arrow) {
                Ok((branch, along)) => {
                    on_branch[branch].push((n, along));
                    currents.push((Some((branch, along)), None));
                }
                Err(error) => currents.push((None, Some(error))),
            }
        }

        // The learner's direction per branch: their first arrow's; a current source keeps its own.
        let along: Vec<bool> = (0..network.branches.len())
            .map(|b| match &self.equations.currents[b] {
                Current::Known { symbol, .. } => !symbol.starts_with('-'),
                Current::Unknown(_) => on_branch[b].first().is_none_or(|&(_, along)| along),
            })
            .collect();
        let branch_value = |b: usize| -> Option<Value> {
            let (values, _) = self.values.as_ref()?;
            Some(if along[b] { values[b].clone() } else { values[b].neg() })
        };
        let branch_name = |b: usize| match &self.equations.currents[b] {
            Current::Unknown(_) => self.equations.names[b].clone(),
            Current::Known { symbol, .. } => symbol.trim_start_matches('-').to_string(),
        };

        let mut branches = Vec::new();
        for (b, branch) in network.branches.iter().enumerate() {
            let members = branch
                .members
                .iter()
                .filter(|m| !m.internal)
                .map(|m| MemberResponse { id: self.parts[m.part].id.clone(), internal: false, forward: m.forward == along[b] })
                .collect();
            let arrows = &on_branch[b];
            branches.push(LearnerBranch {
                current: branch_name(b),
                members,
                arrows: arrows.iter().map(|&(n, _)| n).collect(),
                conflict: arrows.iter().any(|&(_, a)| a != along[b]),
                value: branch_value(b).map(|v| self.value(&v, "A")).transpose()?,
            });
        }
        let currents = currents
            .into_iter()
            .zip(&request.currents)
            .map(|((place, error), _)| -> Result<ArrowResponse> {
                Ok(match place {
                    Some((b, with)) => {
                        let value = branch_value(b).map(|v| if with == along[b] { v } else { v.neg() });
                        let name = if with == along[b] { branch_name(b) } else { format!("-{}", branch_name(b)) };
                        ArrowResponse { name, branch: Some(b), value: value.map(|v| self.value(&v, "A")).transpose()?, error: None }
                    }
                    None => ArrowResponse { name: String::new(), branch: None, value: None, error },
                })
            })
            .collect::<Result<_>>()?;

        // A voltage arrow on each part, by the learner or else the usual one.
        let mut arrow_of: HashMap<usize, bool> = HashMap::new();
        let mut voltages = Vec::new();
        for arrow in &request.voltages {
            let name = voltage_name(&arrow.id);
            let response = match self.part_of(&arrow.id) {
                None => {
                    let id = &arrow.id;
                    ArrowResponse { name, branch: None, value: None, error: Some(msg!("core.kirchhoff.learner.unknown_part")) }
                }
                Some(n) if self.parts[n].kind == Kind::Wire => {
                    let id = &arrow.id;
                    ArrowResponse { name, branch: None, value: None, error: Some(msg!("core.kirchhoff.learner.wire_voltage")) }
                }
                Some(n) => {
                    arrow_of.entry(n).or_insert(arrow.forward);
                    let value = self.values.as_ref().map(|(_, u)| if arrow.forward { u[n].clone() } else { u[n].neg() });
                    ArrowResponse { name, branch: None, value: value.map(|v| self.value(&v, "V")).transpose()?, error: None }
                }
            };
            voltages.push(response);
        }
        let potentials = self.potentials();
        let spans = request
            .spans
            .iter()
            .map(|span| -> Result<ArrowResponse> {
                let name = span.name.clone();
                let (from, to) = match (self.node_of(span.from), self.node_of(span.to)) {
                    (Some(from), Some(to)) => (from, to),
                    _ => return Ok(ArrowResponse { name, branch: None, value: None, error: Some(msg!("core.kirchhoff.learner.not_on_circuit")) }),
                };
                if self.graph.nodes[from].part != self.graph.nodes[to].part {
                    return Ok(ArrowResponse { name, branch: None, value: None, error: Some(msg!("core.kirchhoff.learner.not_connected")) });
                }
                let value = potentials.as_ref().map(|v| v[from].sub(&v[to]));
                Ok(ArrowResponse { name, branch: None, value: value.map(|v| self.value(&v, "V")).transpose()?, error: None })
            })
            .collect::<Result<_>>()?;

        let junctions = network
            .junctions
            .iter()
            .zip(&self.equations.junctions)
            .enumerate()
            .map(|(k, (&node, rule))| {
                let mut terms = Vec::new();
                for (b, branch) in network.branches.iter().enumerate().filter(|(_, b)| b.from != b.to) {
                    let into = if branch.to == node {
                        true
                    } else if branch.from == node {
                        false
                    } else {
                        continue;
                    };
                    let name = branch_name(b);
                    terms.push(Term { latex: name.clone(), minus: into != along[b], id: name, arrow: !on_branch[b].is_empty() });
                }
                let latex = written(&terms.iter().map(|t| (t.minus, t.latex.clone())).collect::<Vec<_>>(), &[]);
                LearnerJunction {
                    name: msg!("core.kirchhoff.interface.node_label", k + 1),
                    anchor: self.graph.nodes[node].points[0],
                    points: self.graph.nodes[node].points.clone(),
                    terms,
                    latex,
                    dropped: rule.dropped,
                }
            })
            .collect();

        let mut basis = Basis::default();
        let mut rank = 0;
        let mut loops = Vec::new();
        for learner in &request.loops {
            let response = match self.walk(learner) {
                Ok(steps) => {
                    let independent = basis.insert(&steps, self.graph.links.len());
                    rank += usize::from(independent);
                    self.loop_response(&steps, &arrow_of, &along, independent)
                }
                Err(error) => LearnerLoopResponse {
                    members: Vec::new(),
                    terms: Vec::new(),
                    latex: String::new(),
                    currents: String::new(),
                    independent: false,
                    error: Some(error),
                },
            };
            loops.push(response);
        }
        let needed = self.graph.loops.len();
        Ok(LearnerResponse {
            branches,
            currents,
            voltages,
            spans,
            junctions,
            independent: loops.iter().all(|l| l.independent),
            loops,
            needed,
            enough: rank == needed,
        })
    }

    /// The branch a current arrow lies on, and whether it points with the branch's direction.
    fn branch_of(&self, arrow: &LearnerArrow) -> std::result::Result<(usize, bool), String> {
        let id = &arrow.id;
        let Some(n) = self.part_of(id) else { return Err(msg!("core.kirchhoff.learner.unknown_part")) };
        if self.parts[n].kind != Kind::Wire {
            for (b, branch) in self.network.branches.iter().enumerate() {
                if let Some(m) = branch.members.iter().find(|m| m.part == n && !m.internal) {
                    return Ok((b, m.forward == arrow.forward));
                }
            }
            return Err(msg!("core.kirchhoff.learner.no_current_here"));
        }
        // Each piece of the wire must carry the same current.
        let pieces: Vec<Edge> = split_wires(self.edges, &[]).into_iter().filter(|e| e.wire && &e.id == id && e.a != e.b).collect();
        let mut found: Option<(usize, bool)> = None;
        for piece in &pieces {
            let place = self.wire_current(piece).ok_or_else(|| msg!("core.kirchhoff.learner.no_current_here"))?;
            // The piece runs from `a` to `b` of the wire, as split.
            let place = (place.0, place.1 == arrow.forward);
            if found.is_some_and(|f| f != place) {
                return Err(msg!("core.kirchhoff.learner.no_current_here"));
            }
            found = Some(place);
        }
        found.ok_or_else(|| msg!("core.kirchhoff.learner.no_current_here"))
    }

    /// The branch whose current flows through a wire from its `a` to `b`, and `true` if in the
    /// branch's direction; `None` if the wire carries a sum of currents or none.
    fn wire_current(&self, wire: &Edge) -> Option<(usize, bool)> {
        let node = self.node_of(wire.a)?;
        let points = &self.graph.nodes[node].points;
        let at = |p: Point| points.iter().position(|&q| q == p);
        // The node's points joined by the other wires: the two sides of this one.
        let mut sides = UnionFind::new(points.len());
        for other in split_wires(self.edges, &[]).iter().filter(|e| e.wire) {
            if (other.a, other.b) == (wire.a, wire.b) || (other.a, other.b) == (wire.b, wire.a) {
                continue;
            }
            if let (Some(p), Some(q)) = (at(other.a), at(other.b)) {
                sides.union(p, q);
            }
        }
        let (start, end) = (sides.find(at(wire.a)?), sides.find(at(wire.b)?));
        let side_of: Vec<usize> = (0..points.len()).map(|p| sides.find(p)).collect();
        if start == end {
            return None;
        }
        // What flows from the node into the parts on each side: +I where a branch enters a part
        // there, −I where it leaves one. The wire carries what the far side takes, which is what
        // the near side gives; either may name a single branch.
        let flow = |side: usize| {
            let mut sum: Vec<i64> = vec![0; self.network.branches.len()];
            for (b, branch) in self.network.branches.iter().enumerate() {
                for member in &branch.members {
                    let edge = &self.edges[member.part];
                    let (entry, exit) = if member.forward { (edge.a, edge.b) } else { (edge.b, edge.a) };
                    if at(entry).is_some_and(|p| side_of[p] == side) {
                        sum[b] += 1;
                    }
                    if at(exit).is_some_and(|p| side_of[p] == side) {
                        sum[b] -= 1;
                    }
                }
            }
            sum
        };
        let single = |sum: Vec<i64>| {
            let nonzero: Vec<(usize, i64)> = sum.into_iter().enumerate().filter(|&(_, s)| s != 0).collect();
            match nonzero.as_slice() {
                [(b, s)] if s.abs() == 1 => Some((*b, *s == 1)),
                _ => None,
            }
        };
        let far = flow(end);
        let near = flow(start);
        single(far).or_else(|| single(near).map(|(b, with)| (b, !with)))
    }

    /// Each node's potential against the first node of its connected part.
    fn potentials(&self) -> Option<Vec<Value>> {
        let (_, voltages) = self.values.as_ref()?;
        Some(potentials(self.graph, voltages))
    }

    /// The loop's links in the order it passes them, turned as the learner asked.
    fn walk(&self, learner: &LearnerLoop) -> std::result::Result<Vec<Step>, String> {
        let not_a_loop = || msg!("core.kirchhoff.learner.not_a_loop");
        let mut links = Vec::new();
        for id in &learner.members {
            let Some(n) = self.part_of(id) else { return Err(msg!("core.kirchhoff.learner.unknown_part")) };
            if self.parts[n].kind == Kind::Wire {
                continue;
            }
            let link = self.graph.links.iter().position(|l| l.edge == n).ok_or_else(not_a_loop)?;
            if !links.contains(&link) {
                links.push(link);
            }
        }
        let Some(&first) = links.first() else { return Err(not_a_loop()) };
        // Every node it touches has two of its links, and one walk passes them all.
        let mut degree: HashMap<usize, usize> = HashMap::new();
        for &l in &links {
            *degree.entry(self.graph.links[l].a).or_default() += 1;
            *degree.entry(self.graph.links[l].b).or_default() += 1;
        }
        if degree.values().any(|&d| d != 2) {
            return Err(not_a_loop());
        }
        let mut steps = vec![Step { link: first, forward: true }];
        let mut node = self.graph.links[first].b;
        let start = self.graph.links[first].a;
        while node != start || steps.len() < links.len() {
            let used = |l: usize| steps.iter().any(|s| s.link == l);
            let next = links.iter().copied().find(|&l| !used(l) && (self.graph.links[l].a == node || self.graph.links[l].b == node));
            let Some(next) = next else { return Err(not_a_loop()) };
            let forward = self.graph.links[next].a == node;
            node = if forward { self.graph.links[next].b } else { self.graph.links[next].a };
            steps.push(Step { link: next, forward });
        }
        if steps.len() != links.len() {
            return Err(not_a_loop());
        }
        if self.clockwise(&steps) != learner.clockwise {
            steps.reverse();
            for step in &mut steps {
                step.forward = !step.forward;
            }
        }
        Ok(steps)
    }

    /// Whether the walk turns clockwise on the screen (y points down): the outline through the
    /// parts' terminals and the wires between them.
    fn clockwise(&self, steps: &[Step]) -> bool {
        let ends = |s: &Step| {
            let edge = &self.edges[self.graph.links[s.link].edge];
            if s.forward {
                (edge.a, edge.b)
            } else {
                (edge.b, edge.a)
            }
        };
        let mut outline = Vec::new();
        for (k, step) in steps.iter().enumerate() {
            let (entry, exit) = ends(step);
            outline.push(entry);
            outline.push(exit);
            let (next, _) = ends(&steps[(k + 1) % steps.len()]);
            outline.extend(self.wire_path(exit, next));
        }
        let twice_area: i64 = (0..outline.len())
            .map(|k| {
                let (p, q) = (outline[k], outline[(k + 1) % outline.len()]);
                p.x * q.y - q.x * p.y
            })
            .sum();
        twice_area > 0
    }

    /// The points between `from` and `to` along ideal wires, both left out.
    fn wire_path(&self, from: Point, to: Point) -> Vec<Point> {
        let wires: Vec<Edge> = split_wires(self.edges, &[]).into_iter().filter(|e| e.wire).collect();
        let mut previous: HashMap<Point, Point> = HashMap::new();
        let mut queue = std::collections::VecDeque::from([from]);
        while let Some(p) = queue.pop_front() {
            if p == to {
                break;
            }
            for wire in &wires {
                let next = if wire.a == p {
                    wire.b
                } else if wire.b == p {
                    wire.a
                } else {
                    continue;
                };
                if next != from && !previous.contains_key(&next) {
                    previous.insert(next, p);
                    queue.push_back(next);
                }
            }
        }
        let mut path = Vec::new();
        let mut p = to;
        while let Some(&back) = previous.get(&p) {
            if back == from {
                break;
            }
            path.push(back);
            p = back;
        }
        path.reverse();
        path
    }

    fn loop_response(&self, steps: &[Step], arrow_of: &HashMap<usize, bool>, along: &[bool], independent: bool) -> LearnerLoopResponse {
        let mut members = Vec::new();
        let mut terms = Vec::new();
        let (mut left, mut right): (Terms, Terms) = (Vec::new(), Vec::new());
        for step in steps {
            let n = self.graph.links[step.link].edge;
            let part = &self.parts[n];
            members.push(MemberResponse { id: part.id.clone(), internal: false, forward: step.forward });
            // The branch the part is in, and whether the learner's current runs through it from `a` to `b`.
            let place = self.network.branches.iter().enumerate().find_map(|(b, branch)| {
                branch.members.iter().find(|m| m.part == n && !m.internal).map(|m| (b, m.forward == along[b]))
            });
            let usual = match part.kind {
                Kind::Resistor => place.is_none_or(|(_, forward)| forward),
                _ => true,
            };
            let arrow = arrow_of.get(&n).copied();
            let forward = arrow.unwrap_or(usual);
            terms.push(Term { latex: voltage_name(&part.id), minus: forward != step.forward, id: part.id.clone(), arrow: arrow.is_some() });

            // With Ohm's law, as drops along the loop: R·I on the left, the sources' voltages on the right.
            let current = |b: usize| {
                let name = self.equations.names[b].clone();
                match &self.equations.currents[b] {
                    Current::Unknown(_) => name,
                    Current::Known { symbol, .. } => symbol.trim_start_matches('-').to_string(),
                }
            };
            let index = index(&part.id);
            match part.kind {
                Kind::Resistor => {
                    if let Some((b, with)) = place {
                        left.push((with != step.forward, format!("R_{{{index}}} {}", current(b))));
                    }
                }
                Kind::VoltageSource => {
                    // From `−` to `+` the loop gains U; an internal resistance drops R_i·I.
                    if let (Some(_), Some((b, with))) = (&part.internal, place) {
                        left.push((with != step.forward, format!("R_{{\\mathrm{{i,{}}}}} {}", part.id, current(b))));
                    }
                    right.push((step.forward, format!("U_{{{index}}}")));
                }
                Kind::CurrentSource => left.push((!step.forward, format!("U_{{q,{index}}}"))),
                Kind::Wire => {}
            }
        }
        let latex = written(&terms.iter().map(|t| (t.minus, t.latex.clone())).collect::<Vec<_>>(), &[]);
        LearnerLoopResponse { members, terms, latex, currents: written(&left, &right), independent, error: None }
    }
}

/// The potential of each node, from the voltage of each edge (V(a) − V(b)); the first node of
/// each connected part of the circuit is at zero.
pub(super) fn potentials(graph: &Graph, voltages: &[Value]) -> Vec<Value> {
    let mut potential: Vec<Option<Value>> = vec![None; graph.nodes.len()];
    for start in 0..potential.len() {
        if potential[start].is_some() {
            continue;
        }
        potential[start] = Some(Value::zero());
        let mut stack = vec![start];
        while let Some(node) = stack.pop() {
            let here = potential[node].clone().expect("set when pushed");
            for link in &graph.links {
                let u = &voltages[link.edge];
                let (next, value) = if link.a == node {
                    (link.b, here.sub(u))
                } else if link.b == node {
                    (link.a, here.add(u))
                } else {
                    continue;
                };
                if potential[next].is_none() {
                    potential[next] = Some(value);
                    stack.push(next);
                }
            }
        }
    }
    potential.into_iter().map(|p| p.unwrap_or_else(Value::zero)).collect()
}
