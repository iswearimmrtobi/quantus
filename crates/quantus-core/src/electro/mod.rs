//! Electronics mode: passive DC circuits. UI-independent, no state of its own.

pub mod circuit;
pub mod eseries;
pub mod float;
pub mod interface;
pub mod materials;
pub mod reverse;
pub mod solve;
pub mod sweep;
pub mod text;
pub mod wire;

pub use circuit::{Ac, Circuit, Element, ElementKind, GROUND};
pub use materials::Material;
pub use reverse::{solve_for, Measure, Parameter, Reverse, Target};
pub use solve::{solve, solve_at, ElementResult, NodeResult, Output, Reason, Solution};
pub use sweep::{sweep, Mark, MarkKind, Response, Sweep};
pub use wire::{Warning, Wire};
pub use interface::{CircuitRequest, CircuitResponse, SweepRequest, SweepResponse};
