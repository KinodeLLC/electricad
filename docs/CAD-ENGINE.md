# The geometry kernel interface

The 3D workspace talks to its geometry engine through one file,
`renderer/cad/kernel-occ.js` (Open CASCADE through replicad). It runs inside a
module Web Worker (`renderer/cad/worker.js`). An engine that exports the same
functions can replace it: change the one `import * as K` line in the worker.

Lengths are millimetres, angles are degrees, z is up. A *shape* is opaque: the
workspace only hands it back to the kernel. Functions never change the shape
they are given; they return a new one, and throw an `Error` with a readable
message when an operation is impossible.

| Function | Result |
|---|---|
| `name` | engine name, a string |
| `init()` | promise, resolves when the engine is ready |
| `box(w, d, h)` `cylinder(r, h)` `sphere(r)` `cone(r1, r2, h)` | solids standing on z = 0, centred on x and y |
| `extrude(profile, h)` | solid from z = 0 to h |
| `revolve(profile, deg)` | profile x = radius, y = height, turned round z |
| `sweep(profile, path)` | profile carried along a list of 3D points |
| `loft([{profile, z}])` | solid through two or more outlines |
| `translate(s, [x,y,z])` `rotate(s, deg, axis, at)` `mirror(s, normal, at)` `scale(s, k, at)` | moved copy |
| `fuse(a, b)` `cut(a, b)` `common(a, b)` | booleans; an empty result has volume 0 |
| `compound(list)` | several shapes held as one, not joined |
| `edges(s)` | `[{id, type, start, end, mid, length, closed, center?, radius?, axis?}]`, type `line`, `circle` or `curve` |
| `faces(s)` | `[{id, type, center, normal, area, radius?, axis?, axisAt?}]`, type `plane`, `cylinder`, `cone`, `sphere`, `torus` or `surface` |
| `faceEdges(s, faceId)` | edge ids round a face |
| `fillet(s, edgeIds, r)` `chamfer(s, edgeIds, r)` | rounded or angled edges |
| `shell(s, faceIds, t)` | hollowed; the listed faces are left open; t is the wall, kept inside the original outline |
| `volume(s)` `area(s)` `centroid(s)` `bounds(s)` `distance(a, b)` `solidCount(s)` | measurements; `bounds` is `{min, max}` |
| `mesh(s, tol)` | `{positions, normals, indices, faceRanges, lines, edgeRanges}` |
| `readStep(bytes)` `readStl(bytes)` | promise of a shape |
| `writeStep([{shape, name, color}])` | promise of STEP text |

A **profile** is `{outer: loop, holes: [loop]}`. A **loop** is either a circle,
`{c: [x, y], r}`, or `{pts: [[x, y, bulge?], …]}`, closed automatically. `bulge`
is the DXF convention: the tangent of a quarter of the arc's angle from this
point to the next, positive for counter-clockwise.

In `mesh`, triangles are wound counter-clockwise seen from outside.
`faceRanges` and `edgeRanges` are `[{id, start, count}]`: for faces, a range in
`indices`; for edges, a range of vertices in `lines`, which holds line-segment
pairs. The ids match `faces(s)` and `edges(s)`, and are stable for the same
input, since loads and joints refer to them only through saved points.
