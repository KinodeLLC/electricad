# ElectriCAD's own geometry kernel

`kernel/` is a solid geometry engine written for ElectriCAD in Rust, with no
outside libraries. It compiles to WebAssembly and runs wherever the app does,
without a download or a network request.

- `kernel/src/` is the engine and its tests.
- `kernel/build.sh` builds it and writes `renderer/cad/kernel-native-wasm.js`.
- `renderer/cad/kernel-native.js` is the module the app imports. It exports the
  geometry functions of the 3D workspace: basic shapes, extrude, revolve,
  sweep, loft, move, fuse, cut, common, fillet, chamfer, shell, measuring,
  meshing, STEP in and out, and STL in.

The page needs `'wasm-unsafe-eval'` in its script-src policy.

## Building and testing

```
rustup target add wasm32-unknown-unknown
bash kernel/build.sh
cd kernel && cargo test --release
```

## How it works

**Solids.** A solid is a closed skin of triangles, and every triangle knows the
true surface it belongs to: plane, cylinder, cone, sphere, torus or free form.
The triangles carry the shape through every operation; the true surfaces give
round edges their radius, make finer meshes exact, and go into STEP files.
Corners sit on a grid of 1/1048576 mm. Curves are cut into flats that stay
within a hundredth of a millimetre.

**Fuse, cut and common** (`arrange.rs`, `ops.rs`). Every pair of crossing
triangles is intersected and split along the crossing. Left, right and equal
are decided with whole numbers and fractions, never with rounded ones, so a
decision cannot contradict another. Each resulting patch is kept or dropped by
its winding number. Faces that were meant to lie flush, and circles that share
an axis and radius, are lined up first. Afterwards `tidy.rs` removes slivers.
If rounding has folded a part into itself, `heal` separates it and the cut is
tried again.

**Fillets and chamfers** (`blend.rs`). A ball or a flat blade is run along the
chosen edges to make a cutter, which is then cut away or added. Where an edge
runs into a wall, the cutter is trimmed to that wall's true shape first. The
size of a chamfer is the straight distance from the edge. The cutter reaches
just past the faces so that it cuts cleanly. If that leaves a nick, one that
ends exactly on the flat faces is tried too, and the cleaner result is kept.

**Shell** (`shell.rs`). Every face is moved in by the wall thickness. When that
makes a face vanish or run into another, the core is found instead by removing
everything within a wall's thickness of the faces that stay.

**Measuring** (`measure.rs`). Volume and area are taken at several levels of
refinement and extrapolated, so round parts are not measured as polygons.

## Limits

- Parts must stay within 8 m of the origin.
- Fillets and chamfers refuse some edges: where the size is close to that of a
  neighbouring face, where a wall rises beside a ledge narrower than the size,
  or where an edge turns from an outside to an inside corner. They fail with a
  message and leave the part unchanged.
- A few fillets and chamfers that work leave tiny extra faces, mostly where an
  edge ends at a slant or beside a ledge about as wide as the size.
- Shell refuses some intricate shapes (12 of 239 random parts), and can take
  several seconds on others. In the slower method inside corners are rounded
  and the wall can be up to 0.3 % thinner than asked.
- A shell keeps inside corners sharp where Open CASCADE rounds them.
- Lofts and fillets along free curves are close approximations (a few parts in
  ten thousand by volume), and are written to STEP as many small faces or
  approximated ones.
- STEP files are read for solids. Assemblies' colours, names, sketches and
  annotations are ignored. A surface type it does not know is refused.
- No threads, draft angles, variable fillets or surface modelling.

## How it compares with Open CASCADE

Measured on 22 December 2026 against replicad-opencascadejs 1.2.1 under Node.

| Check | Result |
|---|---|
| 34 fixed parts | 33 agree. 27 of them to better than 1 part in a million by volume, the loosest to 1.6 in a thousand. Open CASCADE failed on the last one. |
| Four Uno cases from the 3D workspace | volumes agree to 1 part in ten million, with the same faces; built 2 to 5 times faster |
| 1976 random fuse and cut steps (440 parts) | 1970 agree. An exact line-by-line count of the recipe sided with this kernel on the other 6, and on every one found in earlier rounds. |
| Files | each engine opened the other's STEP file for every fixed part |

Random fillets and chamfers on the same 440 parts:

| Result | Fillets | Chamfers |
|---|---|---|
| Both agree | 232 | 109 |
| Differ | 5 | 2 |
| Only this kernel refuses | 6 | 6 |
| Only Open CASCADE refuses | 33 | 12 |
| Both refuse | 23 | 6 |

"Agree" allows 3 parts in ten thousand of the whole part's volume, so a small
fault at one edge can hide in it. In all 7 that differ, Open CASCADE's result is
broken: a change in volume far beyond what the edge allows, or a face with a
negative area. This kernel's results there have a plausible volume.

Five differences from earlier rounds were settled by working out the volumes by
hand. This kernel was right on four. On the fifth it was right on one edge and
slightly off on the other, which has been fixed.

Random shells: Open CASCADE's results are not a usable yardstick there, as it
often returned a part that was not hollowed. Walls were instead tested directly:
a point must be solid exactly when it lies within the wall thickness of a kept
face. 220 of 227 hollowed parts passed. In the other 7 more than 0.4 % of the
points were off; the one looked at closely had its opening on a curved face,
where the rim follows the opening.

## Sources

The code is original; no code was taken from another engine. The methods are
known from the literature:

- Zhou, Grinspun, Zorin, Jacobson, *Mesh Arrangements for Solid Geometry*,
  2016 (keeping patches by winding number)
- Jacobson, Kavan, Sorkine-Hornung, *Robust Inside-Outside Segmentation using
  Generalized Winding Numbers*, 2013
- Van Oosterom, Strackee, *The Solid Angle of a Plane Triangle*, 1983
- Rossignac, Requicha, *Offsetting Operations in Solid Modelling*, 1986
  (rolling-ball fillets and shells by offsetting)
- Shewchuk, *Adaptive Precision Floating-Point Arithmetic and Fast Robust
  Geometric Predicates*, 1997 (quick test first, exact one when in doubt)
- Richardson's extrapolation
- ISO 10303-21 and AP214 for STEP
