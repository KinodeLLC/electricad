// The geometry worker: owns the kernel and every solid. The page sends the
// design as plain data and gets back meshes, measurements and files.
import * as K from './kernel-occ.js';
import './model.js';
import './build.js';
import '../pcb.js';

const M = globalThis.ElectriCADModel3D;
const B = globalThis.ElectriCADBuild3D.create(K, M, { textStrokes: globalThis.ElectriCADPcb.textStrokes });

function measure(s) {
  return { bounds: K.bounds(s), volume: K.volume(s), area: K.area(s), centroid: K.centroid(s), solids: K.solidCount(s) };
}
const quality = (s) => { const b = K.bounds(s), d = Math.max(...b.max.map((x, i) => x - b.min[i])); return Math.max(0.02, Math.min(0.15, d / 1500)); };
function boxShape(b) {
  // {box:[x1,y1,x2,y2], z, h}
  return K.translate(K.box(b.box[2] - b.box[0], b.box[3] - b.box[1], b.h), [(b.box[0] + b.box[2]) / 2, (b.box[1] + b.box[3]) / 2, b.z]);
}
const overlap = (a, b) => [0, 1, 2].every((i) => a.min[i] < b.max[i] - 1e-3 && a.max[i] > b.min[i] + 1e-3);

const cmds = {
  async init() { await K.init(); return { name: K.name }; },
  // known: part id → key of the mesh the page already has
  build({ doc, known, only }) {
    const vars = M.paramValues(doc.params), parts = [], transfer = [];
    for (const p of doc.parts) {
      if (only && !only.includes(p.id)) continue;
      const t0 = performance.now();
      try {
        const r = B.part(doc, p.id, vars), key = r.key + JSON.stringify([r.place.pos, r.place.rot]);
        if (known && known[p.id] === key) { parts.push({ id: p.id, key, same: true }); continue; }
        const s = B.place(r.shape, r.place), mesh = K.mesh(s, quality(s));
        for (const k of ['positions', 'normals', 'indices', 'lines']) transfer.push(mesh[k].buffer);
        parts.push({ id: p.id, key, mesh, faces: K.faces(s), edges: K.edges(s), measures: measure(s), ms: Math.round(performance.now() - t0) });
      } catch (e) {
        const out = { id: p.id, key: 'failed:' + Math.random(), error: B.say(e) || 'The engine could not build this part.', step: e.step };
        // show what there was before the step that failed
        if (e.partial) try {
          const s = B.place(e.partial, M.resolvePart(doc, p, vars)), mesh = K.mesh(s, quality(s));
          Object.assign(out, { mesh, faces: K.faces(s), edges: K.edges(s), measures: measure(s) });
        } catch (x) { /* nothing to show */ }
        parts.push(out);
      }
    }
    return { result: { parts }, transfer };
  },
  // can the board be lowered in, and does a cable reach every socket?
  fit({ doc, holder, bodies, plugs }) {
    const vars = M.paramValues(doc.params), out = [], shapes = doc.parts.filter((p) => p.visible !== false).map((p) => { try { const shape = B.placed(doc, p.id, vars); return { id: p.id, name: p.name, shape, b: K.bounds(shape) }; } catch (e) { return null; } }).filter(Boolean);
    const hit = (b, s) => { const q = boxShape(b); if (!overlap(K.bounds(q), s.b)) return 0; try { return K.volume(K.common(q, s.shape)); } catch (e) { return 0; } };
    const base = shapes.find((s) => s.id === holder);
    if (base) for (const b of bodies) for (const lift of [1, 3, 6, 10, 16, 25]) {
      const v = hit(Object.assign({}, b, { z: b.z + lift }), base);
      if (v > 0.05) { out.push({ kind: 'drop', name: b.name, part: base.id, partName: base.name, lift, volume: v, at: [(b.box[0] + b.box[2]) / 2, (b.box[1] + b.box[3]) / 2, b.z + lift] }); break; }
    }
    for (const b of plugs) for (const s of shapes) { const v = hit(b, s); if (v > 0.5) out.push({ kind: 'plug', name: b.name, part: s.id, partName: s.name, volume: v, at: [(b.box[0] + b.box[2]) / 2, (b.box[1] + b.box[3]) / 2, b.z + b.h / 2] }); }
    return out;
  },
  // parts overlapping each other or the board's own bodies. moves: part id to the
  // turns and slides its joints have made
  clash({ doc, bodies, moves }) {
    const vars = M.paramValues(doc.params), items = [], out = [];
    for (const p of doc.parts) { if (p.visible === false) continue; try { let shape = B.placed(doc, p.id, vars); for (const m of (moves && moves[p.id]) || []) shape = m.slide ? K.translate(shape, m.slide) : K.rotate(shape, m.deg, m.axis, m.at); items.push({ id: p.id, name: p.name, shape, b: K.bounds(shape) }); } catch (e) { /* reported by build */ } }
    const extra = (bodies || []).map((b) => { const shape = boxShape(b); return { name: b.name, shape, b: K.bounds(shape), board: true }; });
    items.forEach((a, i) => {
      for (const c of [...items.slice(i + 1), ...extra]) {
        if (!overlap(a.b, c.b)) continue;
        let r, v = 0;
        try { r = K.common(a.shape, c.shape); v = K.volume(r); } catch (e) { continue; }
        if (v > 0.05) out.push({ a: a.id, aName: a.name, b: c.id, bName: c.name, board: !!c.board, volume: v, at: K.centroid(r) });
      }
    });
    return out;
  },
  async addFile({ name, kind, bytes }) {
    const s = kind === 'stl' ? await K.readStl(bytes) : await K.readStep(bytes);
    if (!(K.volume(s) > 0)) throw new Error('That file has no solid in it. Export it as a solid body and try again.');
    B.files.set(name, s);
    B.clear();
    return measure(s);
  },
  hasFile({ name }) { return B.files.has(name); },
  async step({ doc, ids }) {
    const vars = M.paramValues(doc.params);
    return K.writeStep(doc.parts.filter((p) => !ids || ids.includes(p.id)).map((p) => ({ shape: B.placed(doc, p.id, vars), name: p.name, color: p.color })));
  },
  // the biggest flat face and the edges round it, for laser cutting
  flat({ doc, id }) {
    const s = B.placed(doc, id), f = K.faces(s).filter((x) => x.type === 'plane').sort((a, b) => b.area - a.area)[0];
    if (!f) throw new Error('This part has no flat face');
    const ids = new Set(K.faceEdges(s, f.id)), m = K.mesh(s, 0.02), all = K.edges(s);
    return { face: f, thickness: K.volume(s) / f.area, edges: all.filter((e) => ids.has(e.id)).map((e) => {
      const r = m.edgeRanges.find((q) => q.id === e.id);
      return Object.assign({}, e, { points: r ? Array.from(m.lines.slice(r.start * 3, (r.start + r.count) * 3)) : [] });
    }) };
  }
};
let queue = Promise.resolve();
self.onmessage = (ev) => {
  const { id, cmd, args } = ev.data;
  queue = queue.then(async () => {
    try {
      await K.init();
      const r = await cmds[cmd](args || {});
      if (r && r.transfer) self.postMessage({ id, ok: true, result: r.result }, [...new Set(r.transfer)]);
      else self.postMessage({ id, ok: true, result: r });
    } catch (e) { self.postMessage({ id, ok: false, error: B.say(e) || 'The geometry engine could not do that.' }); }
  });
};
