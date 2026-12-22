// Geometry kernel adapter: ElectriCAD's own engine (kernel/, built to WebAssembly).
// Exports the functions listed in docs/CAD-ENGINE.md, so it can stand in for
// kernel-occ.js by changing one import.
import packed from './kernel-native-wasm.js';

export const name = 'ElectriCAD kernel';
let wasm = null, ready = null;
export function init() {
  if (!ready) {
    const raw = atob(packed), bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    ready = WebAssembly.instantiate(bytes, {}).then((r) => { wasm = r.instance.exports; });
  }
  return ready;
}

// ---- calling the engine ---------------------------------------------------------
class Shape { constructor(id) { this.id = id; } }
// give a shape's memory back once nothing in the app holds it
const spent = new FinalizationRegistry((id) => wasm.free_shape(id));
const NONE = new Uint8Array(0);
function call(op, args, data = NONE) {
  if (!wasm) throw new Error('The CAD engine has not started yet');
  const n = args.length * 8, a = wasm.room(n), b = wasm.room(data.length);
  let code;
  try {
    new Float64Array(wasm.memory.buffer, a, args.length).set(args);
    new Uint8Array(wasm.memory.buffer, b, data.length).set(data);
    code = wasm.call(op, a, args.length, b, data.length);
  } catch (e) {
    throw new Error('The CAD engine could not finish that operation');
  }
  wasm.unroom(a, n);
  wasm.unroom(b, data.length);
  if (code >= 0) {
    const s = new Shape(code);
    spent.register(s, code);
    return s;
  }
  const out = new Uint8Array(wasm.memory.buffer, wasm.out_at(), wasm.out_len()).slice();
  if (code === -2) throw new Error(new TextDecoder().decode(out));
  return out;
}
const numbers = (op, args) => new Float64Array(call(op, args).buffer);
const tidy = (n) => (Math.abs(n) < 1e-9 ? 0 : n);
const point = (a, i) => [0, 1, 2].map((k) => tidy(+a[i + k].toFixed(6)));

// a loop goes over as its point count (0 for a circle), then its numbers
function loop(l) {
  if (l.c) return [0, l.c[0], l.c[1], l.r];
  if (!l.pts || l.pts.length < 2) throw new Error('A sketch needs at least three points');
  return [l.pts.length, ...l.pts.flatMap((p) => [p[0], p[1], p[2] || 0])];
}
const outline = (p) => [...loop(p.outer), (p.holes || []).length, ...(p.holes || []).flatMap(loop)];

// ---- solids -------------------------------------------------------------------
// every primitive stands on z = 0, centred on x and y
export const box = (w, d, h) => call(1, [w, d, h]);
export const cylinder = (r, h) => call(2, [r, h]);
export const sphere = (r) => call(3, [r]);
export const cone = (r1, r2, h) => call(4, [r1, r2, h]);
export const extrude = (profile, h) => call(5, [...outline(profile), h]);
export const revolve = (profile, deg) => call(6, [...outline(profile), deg == null ? 360 : deg]);
export const sweep = (profile, path) => call(7, [...outline(profile), path.length, ...path.flat()]);
export const loft = (sections) => call(8, [sections.length, ...sections.flatMap((s) => [...outline(s.profile), s.z])]);

// ---- moving -------------------------------------------------------------------
const O = [0, 0, 0];
export const translate = (s, v) => call(10, [s.id, ...v]);
export const rotate = (s, deg, axis, at) => call(11, [s.id, deg, ...axis, ...(at || O)]);
export const mirror = (s, normal, at) => call(12, [s.id, ...normal, ...(at || O)]);
export const scale = (s, k, at) => call(13, [s.id, k, ...(at || O)]);

// ---- combining ----------------------------------------------------------------
export const fuse = (a, b) => call(20, [a.id, b.id]);
export const cut = (a, b) => call(21, [a.id, b.id]);
export const common = (a, b) => call(22, [a.id, b.id]);
export const compound = (list) => (list.length === 1 ? list[0] : call(23, [list.length, ...list.map((s) => s.id)]));
export const fillet = (s, ids, r) => call(30, [s.id, r, ids.length, ...ids]);
export const chamfer = (s, ids, r) => call(31, [s.id, r, ids.length, ...ids]);
export const shell = (s, faceIds, t) => call(32, [s.id, t, faceIds.length, ...faceIds]);

// ---- edges and faces ------------------------------------------------------------
const EDGE = ['line', 'circle', 'curve'];
const FACE = ['plane', 'cylinder', 'cone', 'sphere', 'torus', 'surface'];
const EW = 21, FW = 15;
export function edges(s) {
  const a = numbers(40, [s.id]), out = [];
  for (let i = 0; i < a.length; i += EW) {
    const o = { id: i / EW, type: EDGE[a[i]], start: point(a, i + 2), end: point(a, i + 5), mid: point(a, i + 8), length: a[i + 11], closed: !!a[i + 1] };
    if (o.type === 'circle') { o.center = point(a, i + 12); o.axis = point(a, i + 15); o.radius = a[i + 18]; }
    out.push(o);
  }
  return out;
}
export function faces(s) {
  const a = numbers(41, [s.id]), out = [];
  for (let i = 0; i < a.length; i += FW) {
    const o = { id: i / FW, type: FACE[a[i]], center: point(a, i + 1), normal: point(a, i + 4), area: a[i + 7] };
    if (o.type !== 'plane' && o.type !== 'surface') {
      o.axisAt = point(a, i + 8);
      if (o.type !== 'sphere') o.axis = point(a, i + 11);
      if (o.type !== 'cone') o.radius = a[i + 14];
    }
    out.push(o);
  }
  return out;
}
// the edges round one face, by the same ids edges() gives
export function faceEdges(s, faceId) {
  const a = numbers(40, [s.id]), out = [];
  for (let i = 0; i < a.length; i += EW) if (a[i + 19] === faceId || a[i + 20] === faceId) out.push(i / EW);
  return out;
}

// ---- measuring ------------------------------------------------------------------
// shapes never change, so each is measured once
const sizes = new WeakMap();
function size(s) {
  if (!sizes.has(s)) sizes.set(s, numbers(42, [s.id]));
  return sizes.get(s);
}
export const volume = (s) => size(s)[0];
export const area = (s) => size(s)[1];
export const centroid = (s) => point(size(s), 2);
export const bounds = (s) => ({ min: point(size(s), 5), max: point(size(s), 8) });
export const solidCount = (s) => size(s)[11];
export const distance = (a, b) => numbers(43, [a.id, b.id])[0];

// ---- meshes ---------------------------------------------------------------------
export function mesh(s, tol) {
  const b = call(44, [s.id, tol || 0.05]).buffer;
  const [p, i, f, l, e] = new Uint32Array(b, 0, 5);
  let at = 20;
  const take = (T, n) => { const a = new T(b, at, n); at += n * 4; return a; };
  const ranges = (a) => Array.from({ length: a.length / 3 }, (_, k) => ({ id: a[k * 3], start: a[k * 3 + 1], count: a[k * 3 + 2] }));
  const positions = take(Float32Array, p).slice(), normals = take(Float32Array, p).slice(), indices = take(Uint32Array, i).slice();
  const faceRanges = ranges(take(Uint32Array, f * 3));
  const lines = take(Float32Array, l).slice();
  return { positions, normals, indices, faceRanges, lines, edgeRanges: ranges(take(Uint32Array, e * 3)) };
}

// ---- files ----------------------------------------------------------------------
const raw = (b) => (typeof b === 'string' ? new TextEncoder().encode(b) : b instanceof ArrayBuffer ? new Uint8Array(b) : new Uint8Array(b.buffer, b.byteOffset, b.byteLength));
export async function readStep(bytes) { return call(50, [], raw(bytes)); }
export async function readStl(bytes) { return call(51, [], raw(bytes)); }
// parts: [{shape, name, color}] keep their names and colours in the file
export async function writeStep(parts) {
  const hex = (c) => { const m = /^#?([0-9a-f]{6})$/i.exec(c || ''); return m ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255) : [-1, -1, -1]; };
  const text = [new Date().toISOString().slice(0, 19), ...parts.map((p, i) => String(p.name || 'Part ' + (i + 1)).replace(/\s+/g, ' '))].join('\n');
  return new TextDecoder().decode(call(52, [parts.length, ...parts.flatMap((p) => [p.shape.id, ...hex(p.color)])], raw(text)));
}
