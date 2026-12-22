// Runs a design's steps through a geometry kernel. K is the kernel
// (kernel-occ.js or another with the same functions), M is model.js.
(function (root) {
  'use strict';
  function create(K, M, opts) {
    const o = opts || {};
    const cache = new Map();          // recipe so far → shape, so a change late in a part is quick
    const LIMIT = 240;
    const remember = (key, shape) => { cache.delete(key); cache.set(key, shape); while (cache.size > LIMIT) cache.delete(cache.keys().next().value); return shape; };
    const files = new Map();          // imported file name → shape

    const say = (e) => {
      const m = e && e.message;
      return typeof m === 'string' && m && !/WebAssembly|unreachable|BRep|Standard_|TopoDS|StdFail|gp_/i.test(m) && !/^\d+$/.test(m) ? m : '';
    };
    function aim(s, dir) {
      switch (dir || 'z') {
        case 'z': return s;
        case '-z': return K.rotate(s, 180, [1, 0, 0]);
        case '-y': return K.rotate(s, 90, [1, 0, 0]);
        case 'y': return K.rotate(K.rotate(s, 90, [1, 0, 0]), 180, [0, 0, 1]);
        case 'x': return K.rotate(K.rotate(s, 90, [1, 0, 0]), 90, [0, 0, 1]);
        case '-x': return K.rotate(K.rotate(s, 90, [1, 0, 0]), -90, [0, 0, 1]);
        default: throw new Error(`There is no direction ${dir}; use x, -x, y, -y, z or -z`);
      }
    }
    function spin(s, rot, at) {
      if (!rot) return s;
      if (rot[0]) s = K.rotate(s, rot[0], [1, 0, 0], at);
      if (rot[1]) s = K.rotate(s, rot[1], [0, 1, 0], at);
      if (rot[2]) s = K.rotate(s, rot[2], [0, 0, 1], at);
      return s;
    }
    function put(s, step) {
      s = aim(s, step.dir);
      s = spin(s, step.rot);
      const a = step.at;
      return a && (a[0] || a[1] || a[2]) ? K.translate(s, a) : s;
    }
    // join a list in pairs: far quicker than one long chain
    function fuseAll(list) {
      while (list.length > 1) {
        const next = [];
        for (let i = 0; i < list.length; i += 2) next.push(i + 1 < list.length ? K.fuse(list[i], list[i + 1]) : list[i]);
        list = next;
      }
      return list[0];
    }
    const pos = (n, what) => { if (!(n > 0)) throw new Error(`${what} must be more than zero`); return n; };
    function solid(step, ctx) {
      switch (step.op) {
        case 'box': {
          const [w, d, h] = step.size;
          pos(w, 'Width'); pos(d, 'Depth'); pos(h, 'Height');
          return step.round > 0 ? K.extrude({ outer: M.rectLoop(w, d, Math.min(step.round, w / 2 - 1e-4, d / 2 - 1e-4)), holes: [] }, h) : K.box(w, d, h);
        }
        case 'cylinder': return K.cylinder(pos(step.d, 'Diameter') / 2, pos(step.h, 'Height'));
        case 'cone': return K.cone(step.d1 / 2, step.d2 / 2, pos(step.h, 'Height'));
        case 'sphere': return K.sphere(pos(step.d, 'Diameter') / 2);
        case 'tube': {
          const r = pos(step.d, 'Diameter') / 2, i = r - pos(step.wall, 'Wall');
          if (i <= 0) return K.cylinder(r, step.h);
          return K.extrude({ outer: { c: [0, 0], r }, holes: [{ c: [0, 0], r: i }] }, pos(step.h, 'Height'));
        }
        case 'extrude': return K.extrude(M.profileOf(step.sketch), pos(step.h, 'Height'));
        case 'revolve': return K.revolve(M.profileOf(step.sketch), step.angle || 360);
        case 'sweep': return K.sweep(M.profileOf(step.sketch), step.path);
        case 'loft': return K.loft(step.sections.map((s) => ({ profile: M.profileOf(s.sketch), z: s.z })));
        case 'gear': {
          const holes = step.bore > 0 ? [{ c: [0, 0], r: step.bore / 2 }] : [];
          return K.extrude({ outer: M.gearLoop(step.teeth, step.module), holes }, pos(step.h, 'Height'));
        }
        case 'pulley': {
          const holes = step.bore > 0 ? [{ c: [0, 0], r: step.bore / 2 }] : [], r = step.teeth / Math.PI + 1, f = 1;
          const body = K.extrude({ outer: M.pulleyLoop(step.teeth), holes }, pos(step.h, 'Height'));
          const rim = K.extrude({ outer: { c: [0, 0], r }, holes }, f);
          return K.fuse(K.fuse(rim, K.translate(body, [0, 0, f])), K.translate(rim, [0, 0, step.h + f]));
        }
        case 'vents': return K.compound(M.ventLoops(step).map((outer) => K.extrude({ outer, holes: [] }, pos(step.depth, 'Depth'))));
        case 'text': {
          const segs = o.textStrokes ? o.textStrokes(step.text, 0, 0, step.size) : [];
          if (!segs.length) throw new Error('There is nothing to write; use letters, digits and simple punctuation');
          const w = step.stroke || Math.max(0.5, step.size * 0.13);
          return fuseAll(segs.map(([x1, y1, x2, y2]) => {
            const l = Math.hypot(x2 - x1, y2 - y1), loop = M.loopOf({ shape: 'slot', l: l + w, w, at: [(x1 + x2) / 2, -(y1 + y2) / 2], turn: (-Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI });
            return K.extrude({ outer: loop, holes: [] }, pos(step.depth, 'Depth'));
          }));
        }
        case 'import': {
          const s = files.get(step.file);
          if (!s) throw new Error(`The file ${step.file} is not loaded`);
          return s;
        }
        case 'part': return ctx.partShape(step.part);
        default: throw new Error(`There is no step called ${step.op}`);
      }
    }
    // a hole is always cut; it starts at the surface and goes along dir
    function holeTool(step, body) {
      const q = M.SCREWS[step.screw] || { clear: step.d, tap: step.d, head: step.d * 1.9, insert: step.d, insertDepth: step.depth };
      const b = K.bounds(body), through = Math.hypot(...b.max.map((x, i) => x - b.min[i])) + 2;
      const kind = step.kind || 'clear', d = kind === 'tap' ? q.tap : kind === 'insert' ? q.insert : q.clear;
      const depth = step.depth > 0 ? step.depth : kind === 'insert' ? q.insertDepth : through;
      let s = K.translate(K.cylinder(d / 2, depth + 0.5), [0, 0, -0.5]);
      if (kind === 'csk') {
        const R1 = q.head / 2 + 0.2, r = d / 2;
        s = K.fuse(s, K.fuse(K.cone(R1, r, R1 - r), K.translate(K.cylinder(R1, 0.5), [0, 0, -0.5])));
      }
      return s;
    }
    const spread = (s, rep) => {
      const c = M.copies(rep);
      if (c.length === 1 && !c[0].turn && !c[0].move.some(Boolean)) return [s];
      return c.map((q) => (q.turn ? K.rotate(s, q.turn, [0, 0, 1], q.at) : K.translate(s, q.move)));
    };
    const measureEdges = (body) => [K.edges(body), K.bounds(body)];
    function apply(body, step, ctx) {
      if (M.SOLID_OPS.includes(step.op)) {
        const hole = step.op === 'hole', tool = put(hole ? holeTool(step, body) : solid(step, ctx), hole && !step.dir ? Object.assign({}, step, { dir: '-z' }) : step);
        ctx.tools[step.id] = { tool, mode: hole ? 'cut' : step.mode || 'add' };
        return combine(body, spread(tool, step.repeat), hole ? 'cut' : step.mode || 'add', step);
      }
      if (!body) throw new Error('There is nothing to work on yet');
      switch (step.op) {
        case 'fillet': case 'chamfer': {
          const [ed, b] = measureEdges(body), ids = M.pickEdges(ed, b, step.edges);
          if (!ids.length) throw new Error('No edges match that choice');
          if (!(step.r > 0)) return body;
          let out;
          try { out = K[step.op](body, ids, step.r); } catch (e) { out = null; }
          if (!out || !(K.volume(out) > 0)) throw new Error(`${step.op === 'fillet' ? 'A radius' : 'An angled edge'} of ${step.r} mm does not fit on ${ids.length === 1 ? 'that edge' : 'those ' + ids.length + ' edges'}; try a smaller one`);
          return out;
        }
        case 'shell': {
          const wall = pos(step.wall, 'Wall');
          const hollow = (from) => {
            const ids = M.pickFaces(K.faces(from), K.bounds(from), step.open || ['top']);
            if (!ids.length) throw new Error('No open face matches that choice');
            let out;
            try { out = K.shell(from, ids, wall); } catch (e) { return null; }
            const v = out ? K.volume(out) : 0, was = K.volume(from);
            // the engine sometimes hands back the solid as it was
            return v > 0 && v < was && !(v > was * 0.97 && v > K.area(from) * wall * 1.15) ? out : null;
          };
          let out = hollow(body);
          // a wall cannot follow roundings smaller than itself: hollow the shape
          // as it was before them, and take that same room out of the rounded one
          const plain = !out && ctx.plain ? ctx.plain() : null, thin = plain && hollow(plain);
          if (thin) out = K.cut(body, K.cut(plain, thin));
          if (!out || !(K.volume(out) > 0)) throw new Error(`A ${step.wall} mm wall does not work here; make the wall thinner, or hollow it out before adding small details`);
          return out;
        }
        case 'mirror': {
          const n = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }[step.plane];
          if (!n) throw new Error('Mirror needs plane x, y or z');
          const m = K.mirror(body, n, step.at || [0, 0, 0]);
          return step.keep === false ? m : K.fuse(body, m);
        }
        case 'pattern': {
          const of = step.of ? [].concat(step.of) : null;
          if (!of) return fuseAll(spread(body, step.repeat));
          for (const id of of) {
            const t = ctx.tools[id];
            if (!t) throw new Error(`There is no earlier step ${id} to repeat`);
            body = combine(body, spread(t.tool, step.repeat), t.mode, step);
          }
          return body;
        }
        case 'move': return K.translate(body, step.by);
        case 'turn': return K.rotate(body, step.angle, { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }[step.axis || 'z'] || [0, 0, 1], step.at);
        case 'scale': return K.scale(body, pos(step.k, 'Scale'), step.at);
        default: throw new Error(`There is no step called ${step.op}`);
      }
    }
    function combine(body, tools, mode, step) {
      if (!body) {
        if (mode !== 'add') throw new Error('The first step must add material');
        return tools.length > 1 ? fuseAll(tools) : tools[0];
      }
      if (mode === 'add') return K.fuse(body, tools.length > 1 ? fuseAll(tools) : tools[0]);
      if (mode === 'common') { const r = K.common(body, tools.length > 1 ? fuseAll(tools) : tools[0]); if (!(K.volume(r) > 1e-6)) throw new Error('Nothing is left after this step'); return r; }
      if (mode !== 'cut') throw new Error(`There is no mode called ${mode}`);
      const r = K.cut(body, K.compound(tools));
      if (!(K.volume(r) > 1e-6)) throw new Error('This cut removes the whole part');
      void step;
      return r;
    }
    // the part's own shape, before its place in the assembly
    function part(doc, id, vars, seen) {
      const p = doc.parts.find((x) => x.id === id);
      if (!p) throw new Error(`There is no part called ${id}`);
      seen = seen || [];
      if (seen.includes(id)) throw new Error('Two parts are built from each other');
      const r = M.resolvePart(doc, p, vars);
      const deps = {};
      const ctx = { tools: {}, partShape: (other) => { const s = placed(doc, other, vars, seen.concat(id)); return unplace(s, r); } };
      let body = null, key = '', at = 0;
      const keys = r.steps.map((s) => {
        const dep = s.op === 'part' ? (deps[s.part] = deps[s.part] || recipe(doc, s.part, vars, seen.concat(id)) + JSON.stringify([r.pos, r.rot])) : '';
        return (key += JSON.stringify(Object.assign({}, s, { id: undefined, name: undefined, note: undefined })) + dep + ';');
      });
      // steps a later pattern repeats have to run again for their tool
      const wanted = new Set(r.steps.filter((s) => s.op === 'pattern' && s.of).flatMap((s) => [].concat(s.of)));
      for (let i = r.steps.length - 1; i >= 0; i--) {
        if (!cache.has(keys[i])) continue;
        if (r.steps.slice(i + 1).some((s) => s.op === 'pattern') && r.steps.slice(0, i + 1).some((s) => wanted.has(s.id))) continue;
        body = remember(keys[i], cache.get(keys[i])); at = i + 1;
        break;
      }
      for (let i = at; i < r.steps.length; i++) {
        // the same steps so far without rounded or angled edges
        ctx.plain = () => {
          const kept = r.steps.slice(0, i).filter((s) => s.op !== 'fillet' && s.op !== 'chamfer');
          if (!kept.length || kept.length === i) return null;
          const c = { tools: {}, partShape: ctx.partShape };
          try { return kept.reduce((b, s) => apply(b, s, c), null); } catch (e) { return null; }
        };
        try { body = remember(keys[i], apply(body, r.steps[i], ctx)); }
        catch (e) {
          const err = new Error(say(e) || `The engine could not make this ${r.steps[i].op}. Check its sizes, or nudge it so faces do not just touch.`);
          err.step = r.steps[i].id; err.partial = body;
          throw err;
        }
      }
      if (!body) throw new Error('This part has no steps yet');
      return { shape: body, place: r, key: keys[keys.length - 1] || '' };
    }
    function recipe(doc, id, vars, seen) {
      if (seen.includes(id)) throw new Error('Two parts are built from each other');
      const p = doc.parts.find((x) => x.id === id);
      if (!p) throw new Error(`There is no part called ${id}`);
      const r = M.resolvePart(doc, p, vars);
      return JSON.stringify(r) + r.steps.filter((s) => s.op === 'part').map((s) => recipe(doc, s.part, vars, seen.concat(id))).join('');
    }
    const place = (s, r) => { s = spin(s, r.rot); return r.pos.some(Boolean) ? K.translate(s, r.pos) : s; };
    function unplace(s, r) {
      if (r.pos.some(Boolean)) s = K.translate(s, r.pos.map((n) => -n));
      if (r.rot[2]) s = K.rotate(s, -r.rot[2], [0, 0, 1]);
      if (r.rot[1]) s = K.rotate(s, -r.rot[1], [0, 1, 0]);
      if (r.rot[0]) s = K.rotate(s, -r.rot[0], [1, 0, 0]);
      return s;
    }
    function placed(doc, id, vars, seen) { const b = part(doc, id, vars, seen); return place(b.shape, b.place); }
    return { part, placed, place, files, clear: () => cache.clear(), say, solid, put };
  }
  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ElectriCADBuild3D = api;
})(typeof window !== 'undefined' ? window : globalThis);
