// Geometry kernel adapter: Open CASCADE through replicad.
// Nothing outside this file touches replicad. Another kernel can take its
// place by exporting the same functions (docs/CAD-ENGINE.md).
import initOC from '../../node_modules/replicad-opencascadejs/dist/replicad_single.js';
import * as R from '../../node_modules/replicad/dist/replicad.js';

export const name = 'Open CASCADE';
let ready = null;
export function init() {
  // the STEP writer reports its progress on stdout; keep the console readable
  if (!ready) ready = initOC({ print: () => {}, printErr: () => {} }).then((oc) => { R.setOC(oc); });
  return ready;
}

const v3 = (v) => (Array.isArray(v) ? v : [v.x, v.y, v.z]);
const tidy = (n) => (Math.abs(n) < 1e-9 ? 0 : n);
const round = (v) => v3(v).map((n) => tidy(+n.toFixed(6)));

// ---- solids -------------------------------------------------------------------
// every primitive stands on z = 0, centred on x and y
export const box = (w, d, h) => R.makeBox([-w / 2, -d / 2, 0], [w / 2, d / 2, h]);
export const cylinder = (r, h) => R.makeCylinder(r, h);
export const sphere = (r) => R.makeSphere(r).translate(0, 0, r);
export function cone(r1, r2, h) {
  if (Math.abs(r1 - r2) < 1e-9) return cylinder(r1, h);
  const pts = [[0, 0], [r1, 0]];
  if (r2 > 1e-9) pts.push([r2, h]);
  pts.push([0, h]);
  return revolve({ outer: { pts }, holes: [] }, 360);
}

// ---- profiles -----------------------------------------------------------------
// a loop is {c:[x,y], r} or {pts:[[x, y, bulge?], …]}; bulge is the DXF kind:
// tan(quarter of the arc angle) from this point to the next, + is counter-clockwise
function drawLoop(loop) {
  if (loop.c) return R.drawCircle(loop.r).translate(loop.c[0], loop.c[1]);
  const p = loop.pts;
  if (!p || p.length < 2) throw new Error('A sketch needs at least three points');
  const pen = R.draw([p[0][0], p[0][1]]);
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-7) continue;
    if (a[2]) {
      // the arc's middle point sits a sagitta away from the chord's middle
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const mid = [(a[0] + b[0]) / 2 + (dy * a[2]) / 2, (a[1] + b[1]) / 2 - (dx * a[2]) / 2];
      pen.threePointsArcTo([b[0], b[1]], mid);
    } else if (i < p.length - 1) pen.lineTo([b[0], b[1]]);
  }
  return pen.close();
}
function drawing(profile) {
  let d = drawLoop(profile.outer);
  for (const h of profile.holes || []) d = d.cut(drawLoop(h));
  return d;
}
export const extrude = (profile, h) => drawing(profile).sketchOnPlane('XY').extrude(h);
// the profile's x is the radius and its y is the height; turns round z
export const revolve = (profile, deg) => drawing(profile).sketchOnPlane('XZ').revolve([0, 0, 1], { angle: deg == null ? 360 : deg });
export function loft(sections) {
  const sk = sections.map((s) => drawLoop(s.profile.outer).sketchOnPlane('XY', s.z));
  return sk[0].loftWith(sk.slice(1), { ruled: true });
}
// path: 3D points; the profile is carried along it, square to the first leg
export function sweep(profile, path) {
  if (path.length < 2) throw new Error('A sweep needs a path of two or more points');
  const edges = [];
  for (let i = 1; i < path.length; i++) edges.push(R.makeLine(path[i - 1], path[i]));
  const spine = R.assembleWire(edges);
  const d = path[1].map((n, i) => n - path[0][i]);
  const len = Math.hypot(...d) || 1, n = d.map((x) => x / len);
  const xd = Math.abs(n[2]) > 0.9 ? [1, 0, 0] : [-n[1], n[0], 0];
  const plane = new R.Plane(path[0], xd, n);
  const wire = drawLoop(profile.outer).sketchOnPlane(plane).wire;
  let out = R.genericSweep(wire, spine, { transitionMode: 'right', forceProfileSpineOthogonality: false });
  for (const h of profile.holes || []) {
    out = out.cut(R.genericSweep(drawLoop(h).sketchOnPlane(plane).wire, spine, { transitionMode: 'right' }));
  }
  return out;
}

// ---- moving -------------------------------------------------------------------
// replicad consumes the shape it moves, so work on a clone
export const translate = (s, v) => s.clone().translate(v[0], v[1], v[2]);
export const rotate = (s, deg, axis, at) => s.clone().rotate(deg, at || [0, 0, 0], axis);
export const mirror = (s, normal, at) => {
  const p = Math.abs(normal[0]) > 0.5 ? 'YZ' : Math.abs(normal[1]) > 0.5 ? 'XZ' : 'XY';
  return s.clone().mirror(p, at || [0, 0, 0]);
};
export const scale = (s, k, at) => s.clone().scale(k, at || [0, 0, 0]);

// ---- combining ----------------------------------------------------------------
export const fuse = (a, b) => a.fuse(b);
export const cut = (a, b) => a.cut(b);
export const common = (a, b) => a.intersect(b);
export const compound = (list) => (list.length === 1 ? list[0] : R.makeCompound(list));

// ---- edges and faces ------------------------------------------------------------
const EDGE = { LINE: 'line', CIRCLE: 'circle' };
const FACE = { PLANE: 'plane', CYLINDRE: 'cylinder', CONE: 'cone', SPHERE: 'sphere', TORUS: 'torus' };
// a circle through three points on it
function circleOf(a, b, c) {
  const sub = (p, q) => p.map((n, i) => n - q[i]);
  const cross = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
  const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  const u = sub(b, a), v = sub(c, a), w = cross(u, v), ww = dot(w, w);
  if (ww < 1e-18) return null;
  const k1 = cross(w, u), k2 = cross(v, w), vv = dot(v, v), uu = dot(u, u);
  const off = k1.map((n, i) => (n * vv + k2[i] * uu) / (2 * ww));
  const len = Math.sqrt(ww);
  return { center: a.map((n, i) => n + off[i]), radius: Math.hypot(...off), axis: w.map((n) => n / len) };
}
export function edges(s) {
  return s.edges.map((e, id) => {
    const type = EDGE[e.geomType] || 'curve';
    const o = { id, type, start: round(e.startPoint), end: round(e.endPoint), mid: round(e.pointAt(0.5)), length: e.length, closed: e.isClosed };
    if (type === 'circle') {
      const c = circleOf(v3(e.pointAt(0)).slice(), v3(e.pointAt(0.31)), v3(e.pointAt(0.62)));
      if (c) { o.center = round(c.center); o.radius = c.radius; o.axis = round(c.axis); }
    }
    return o;
  });
}
export function faces(s) {
  return s.faces.map((f, id) => {
    const type = FACE[f.geomType] || 'surface';
    const o = { id, type, center: round(f.center), area: R.measureArea(f) };
    try { o.normal = round(f.normalAt(f.center)); } catch (e) { o.normal = [0, 0, 1]; }
    if (type === 'cylinder') {
      const arc = f.edges.find((e) => e.geomType === 'CIRCLE');
      const c = arc && circleOf(v3(arc.pointAt(0)), v3(arc.pointAt(0.31)), v3(arc.pointAt(0.62)));
      if (c) { o.radius = c.radius; o.axis = round(c.axis); o.axisAt = round(c.center); }
    }
    return o;
  });
}
// the edges round one face, by the same ids edges() gives
export function faceEdges(s, faceId) {
  const f = s.faces[faceId], all = s.edges;
  return f.edges.map((e) => all.findIndex((x) => x.isSame(e))).filter((i) => i >= 0);
}
const pickEdges = (s, ids) => { const all = s.edges; return (f) => f.inList(ids.map((i) => all[i])); };
export const fillet = (s, ids, r) => s.clone().fillet(r, pickEdges(s, ids));
export const chamfer = (s, ids, r) => s.clone().chamfer(r, pickEdges(s, ids));
export const shell = (s, faceIds, t) => { const all = s.faces; return s.clone().shell(t, (f) => f.inList(faceIds.map((i) => all[i]))); };

// ---- measuring ------------------------------------------------------------------
// an empty boolean result has no solids, and no volume
export const volume = (s) => (s.solids.length ? R.measureVolume(s) : 0);
export const area = (s) => R.measureArea(s);
export const centroid = (s) => round(R.measureShapeVolumeProperties(s).centerOfMass);
export function bounds(s) { const b = s.boundingBox.bounds; return { min: round(b[0]), max: round(b[1]) }; }
export const distance = (a, b) => R.measureDistanceBetween(a, b);
export const solidCount = (s) => s.solids.length;

// ---- meshes ---------------------------------------------------------------------
// faceRanges and edgeRanges carry the ids faces() and edges() use
export function mesh(s, tol) {
  const m = s.mesh({ tolerance: tol || 0.05, angularTolerance: 12 });
  const e = s.meshEdges({ tolerance: tol || 0.05, angularTolerance: 12 });
  const ids = s.faces, hash = new Map(ids.map((f, i) => [f.hashCode, i]));
  const eh = new Map(s.edges.map((x, i) => [x.hashCode, i]));
  return {
    positions: Float32Array.from(m.vertices), normals: Float32Array.from(m.normals), indices: Uint32Array.from(m.triangles),
    faceRanges: m.faceGroups.map((g, i) => ({ id: hash.has(g.faceId) ? hash.get(g.faceId) : i, start: g.start, count: g.count })),
    lines: Float32Array.from(e.lines),
    edgeRanges: e.edgeGroups.map((g, i) => ({ id: eh.has(g.edgeId) ? eh.get(g.edgeId) : i, start: g.start, count: g.count }))
  };
}

// ---- files ----------------------------------------------------------------------
export async function readStep(bytes) { return (await R.importSTEP(new Blob([bytes]))); }
export async function readStl(bytes) {
  const oc = R.getOC(), file = '/open.stl', raw = new oc.TopoDS_Shape();
  oc.FS.writeFile(file, bytes);
  let ok = false;
  try { ok = new oc.StlAPI_Reader().Read(raw, file); } finally { oc.FS.unlink(file); }
  if (!ok) throw new Error('This STL file cannot be read');
  // join the loose triangles into closed skins, then merge the flat ones
  const sew = new oc.BRepBuilderAPI_Sewing(0.001, true, true, true, false);
  sew.Add(raw); sew.Perform(new oc.Message_ProgressRange());
  const merge = new oc.ShapeUpgrade_UnifySameDomain(sew.SewedShape(), true, true, false);
  merge.Build();
  const solids = [], holes = [];
  for (const sh of R.iterTopo(merge.Shape(), 'shell')) {
    const s = R.cast(new oc.BRepBuilderAPI_MakeSolid(oc.TopoDS.Shell(sh)).Solid()), v = R.measureVolume(s);
    if (Math.abs(v) < 1e-6) continue;
    if (v > 0) solids.push(s); else holes.push(R.cast(new oc.BRepBuilderAPI_MakeSolid(oc.TopoDS.Shell(sh.Reversed())).Solid()));
  }
  // an STL turned inside out reads as nothing but holes
  let out = solids.length ? solids : holes.splice(0);
  if (!out.length) throw new Error('This STL file has no closed solid in it');
  if (holes.length) out = out.map((s) => cut(s, compound(holes)));
  return out.length > 1 ? compound(out) : out[0];
}
// parts: [{shape, name, color}] keep their names and colours in the file
export async function writeStep(parts) { return (await R.exportSTEP(parts, { unit: 'MM', modelUnit: 'MM' }).text()); }
