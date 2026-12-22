//! ElectriCAD's own solid geometry kernel.
pub mod arrange;
pub mod big;
pub mod blend;
pub mod make;
pub mod math;
pub mod measure;
pub mod ops;
pub mod shell;
pub mod solid;
pub mod step_in;
pub mod step_out;
pub mod stl;
pub mod surf;
pub mod tidy;
pub mod api;
#[cfg(test)]
mod tests;
