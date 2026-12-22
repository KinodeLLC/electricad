// The 3D design document: named sizes, parts built from steps, joints.
// Everything here is plain data and pure functions, shared by the workspace,
// the geometry worker, the copilot and the tests. A design is a recipe: the
// worker turns the steps into solids, so any size can change afterwards.
(function (root) {
  'use strict';

  const MATERIALS = {
    // density g/cm³, E MPa, yield MPa, layer = strength between printed layers
    // compared with along them, max = softening limit in °C. Typical published
    // values for the plain grade; brands differ.
    pla: { name: 'PLA', density: 1.24, E: 3300, yield: 50, layer: 0.55, nu: 0.36, max: 55, strain: 0.02, print: true, color: '#3aa0c8' },
    petg: { name: 'PETG', density: 1.27, E: 2000, yield: 45, layer: 0.65, nu: 0.38, max: 70, strain: 0.035, print: true, color: '#4bb58a' },
    abs: { name: 'ABS', density: 1.04, E: 2100, yield: 38, layer: 0.55, nu: 0.37, max: 90, strain: 0.03, print: true, color: '#c9b458' },
    asa: { name: 'ASA', density: 1.07, E: 2000, yield: 40, layer: 0.6, nu: 0.37, max: 90, strain: 0.03, print: true, color: '#8f98a3' },
    tpu: { name: 'TPU 95A', density: 1.21, E: 60, yield: 9, layer: 0.8, nu: 0.45, max: 70, strain: 0.25, print: true, color: '#d06a6a' },
    nylon: { name: 'Nylon (PA12)', density: 1.01, E: 1700, yield: 45, layer: 0.75, nu: 0.39, max: 100, strain: 0.05, print: true, color: '#d9d5c7' },
    acrylic: { name: 'Acrylic', density: 1.19, E: 3000, yield: 65, layer: 1, nu: 0.37, max: 80, strain: 0.015, sheet: true, color: '#9fd3e8' },
    plywood: { name: 'Plywood (birch)', density: 0.68, E: 9000, yield: 40, layer: 0.2, nu: 0.3, max: 120, strain: 0.008, sheet: true, color: '#c79a62' },
    aluminium: { name: 'Aluminium 6061', density: 2.7, E: 68900, yield: 276, layer: 1, nu: 0.33, max: 200, strain: 0.004, sheet: true, color: '#b9bfc6' }
  };

  // ISO metric: clearance (ISO 273 medium), tapping drill (coarse), countersunk
  // head (ISO 7046) and the usual hole for a short brass heat-set insert
  const SCREWS = {
    'M2': { d: 2, clear: 2.4, tap: 1.6, head: 3.8, insert: 3.2, insertDepth: 4 },
    'M2.5': { d: 2.5, clear: 2.9, tap: 2.05, head: 4.7, insert: 4, insertDepth: 5 },
    'M3': { d: 3, clear: 3.4, tap: 2.5, head: 5.5, insert: 4, insertDepth: 6.7 },
    'M4': { d: 4, clear: 4.5, tap: 3.3, head: 8.4, insert: 5.6, insertDepth: 9.1 },
    'M5': { d: 5, clear: 5.5, tap: 4.2, head: 9.3, insert: 6.4, insertDepth: 10.5 }
  };

  const SOLID_OPS = ['box', 'cylinder', 'cone', 'sphere', 'tube', 'extrude', 'revolve', 'sweep', 'loft', 'text', 'hole', 'vents', 'gear', 'pulley', 'import', 'part'];
  const BODY_OPS = ['fillet', 'chamfer', 'shell', 'mirror', 'pattern', 'move', 'turn', 'scale'];
  const OPS = new Set([...SOLID_OPS, ...BODY_OPS]);
  const NEEDS = {
    box: ['size'], cylinder: ['d', 'h'], cone: ['d1', 'd2', 'h'], sphere: ['d'], tube: ['d', 'wall', 'h'],
    extrude: ['sketch', 'h'], revolve: ['sketch'], sweep: ['sketch', 'path'], loft: ['sections'], text: ['text', 'size', 'depth'],
    hole: ['screw'], vents: ['size', 'depth'], gear: ['teeth', 'module', 'h'], pulley: ['teeth', 'h'], import: ['file'], part: ['part'],
    fillet: ['r'], chamfer: ['r'], shell: ['wall'], mirror: ['plane'], pattern: ['repeat'], move: ['by'], turn: ['angle'], scale: ['k']
  };
  const TEXT_KEYS = new Set(['op', 'id', 'name', 'mode', 'dir', 'shape', 'text', 'screw', 'kind', 'file', 'part', 'plane', 'axis', 'open', 'style', 'note', 'of', 'format']);
  const JOINTS = new Set(['fixed', 'hinge', 'slider', 'wheel']);

  // ---- sizes and sums --------------------------------------------------------------
  // a tiny calculator: numbers, names, + - * / ( ) and a few functions. No code runs.
  const FN = { min: Math.min, max: Math.max, abs: Math.abs, sqrt: Math.sqrt, round: Math.round, floor: Math.floor, ceil: Math.ceil,
    sin: (d) => Math.sin(d * Math.PI / 180), cos: (d) => Math.cos(d * Math.PI / 180), tan: (d) => Math.tan(d * Math.PI / 180) };
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  function calc(src, vars) {
    if (typeof src === 'number') { if (!Number.isFinite(src)) throw new Error('A size is not a number'); return src; }
    const s = String(src), tok = s.match(/\d+\.?\d*(?:e[+-]?\d+)?|\.\d+|[A-Za-z_]\w*|[-+*/(),]|\S/gi) || [];
    let i = 0;
    const bad = (why) => { throw new Error(`"${s}": ${why}`); };
    function sum() { let v = product(); while (tok[i] === '+' || tok[i] === '-') v = tok[i++] === '+' ? v + product() : v - product(); return v; }
    function product() {
      let v = unary();
      while (tok[i] === '*' || tok[i] === '/') {
        if (tok[i++] === '*') v *= unary();
        else { const d = unary(); if (!d) bad('divides by zero'); v /= d; }
      }
      return v;
    }
    function unary() { if (tok[i] === '-') { i++; return -unary(); } if (tok[i] === '+') { i++; return unary(); } return atom(); }
    function atom() {
      const t = tok[i++];
      if (t == null) bad('is unfinished');
      if (t === '(') { const v = sum(); if (tok[i++] !== ')') bad('is missing a bracket'); return v; }
      if (/^[\d.]/.test(t)) return Number(t);
      if (/^[A-Za-z_]/.test(t)) {
        if (tok[i] === '(') {
          if (!own(FN, t)) bad(`has no function called ${t}`);
          i++;
          const a = [sum()];
          while (tok[i] === ',') { i++; a.push(sum()); }
          if (tok[i++] !== ')') bad('is missing a bracket');
          return FN[t](...a);
        }
        if (vars && own(vars, t)) return vars[t];
        bad(`uses a size called ${t} that is not defined`);
      }
      return bad(`has something unexpected (${t})`);
    }
    if (!tok.length) bad('is empty');
    const v = sum();
    if (i < tok.length) bad(`has something unexpected (${tok[i]})`);
    if (!Number.isFinite(v)) bad('is not a number');
    return v;
  }
  // named sizes may use each other
  function paramValues(params) {
    const out = {}, busy = new Set();
    const get = (k) => {
      if (own(out, k)) return out[k];
      if (busy.has(k)) throw new Error(`The size ${k} depends on itself`);
      busy.add(k);
      const raw = params[k] && typeof params[k] === 'object' ? params[k].value : params[k];
      const need = typeof raw === 'string' ? (raw.match(/[A-Za-z_]\w*/g) || []).filter((n) => own(params, n)) : [];
      const vars = {};
      for (const n of need) vars[n] = get(n);
      out[k] = calc(raw, vars);
      busy.delete(k);
      return out[k];
    };
    for (const k of Object.keys(params || {})) get(k);
    return out;
  }
  function resolve(value, vars, key) {
    if (Array.isArray(value)) return value.map((x) => resolve(x, vars, key));
    if (value && typeof value === 'object') {
      const o = {};
      for (const k of Object.keys(value)) o[k] = resolve(value[k], vars, k);
      return o;
    }
    if (typeof value === 'string') return TEXT_KEYS.has(key) || key === 'edges' ? value : calc(value, vars);
    return value;
  }

  // ---- the document ------------------------------------------------------------------
  const clone = (o) => JSON.parse(JSON.stringify(o));
  function empty(name) { return { v: 1, name: name || 'Design', params: {}, parts: [], joints: [], comments: [], loads: null, board: null }; }
  function slug(name, taken) {
    const base = String(name || 'part').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'part';
    let id = base, n = 2;
    while (taken.has(id)) id = base + '-' + n++;
    return id;
  }
  const vec = (v, d) => (Array.isArray(v) && v.length === 3 ? v : (d || [0, 0, 0]).slice());
  function normalize(raw) {
    const d = Object.assign(empty(), clone(raw || {}));
    if (!Array.isArray(d.parts)) d.parts = [];
    if (!Array.isArray(d.joints)) d.joints = [];
    if (!Array.isArray(d.comments)) d.comments = [];
    if (!d.params || typeof d.params !== 'object') d.params = {};
    for (const k of Object.keys(d.params)) if (typeof d.params[k] !== 'object' || !d.params[k]) d.params[k] = { value: d.params[k] };
    const taken = new Set();
    d.parts = d.parts.filter((p) => p && typeof p === 'object').map((p) => {
      const id = p.id && !taken.has(p.id) ? String(p.id) : slug(p.name || p.id, taken);
      taken.add(id);
      const mat = MATERIALS[p.material] ? p.material : 'pla';
      const steps = Array.isArray(p.steps) ? p.steps : [], used = new Set();
      return Object.assign({}, p, { id, name: p.name || id, material: mat, color: p.color || MATERIALS[mat].color,
        visible: p.visible !== false, locked: !!p.locked, pos: vec(p.pos), rot: vec(p.rot),
        steps: steps.filter((s) => s && typeof s === 'object').map((s) => {
          let sid = s.id && !used.has(s.id) ? String(s.id) : null;
          for (let n = 1; !sid; n++) if (!used.has('s' + n) && !steps.some((x) => x && x.id === 's' + n)) sid = 's' + n;
          used.add(sid);
          return Object.assign({}, s, { id: sid });
        }) });
    });
    return d;
  }
  // what is wrong with a design before the engine even sees it
  function validate(doc) {
    const out = [];
    let vars = {};
    try { vars = paramValues(doc.params); } catch (e) { return [{ message: e.message }]; }
    const ids = new Set(doc.parts.map((p) => p.id));
    for (const p of doc.parts) {
      const add = (s, message) => out.push({ part: p.id, step: s && s.id, message: `${p.name}: ${message}` });
      try { resolve([p.pos, p.rot], vars); } catch (e) { add(null, e.message); }
      if (!p.steps.length) add(null, 'has no steps yet');
      let body = false;
      for (const s of p.steps) {
        if (s.off) continue;
        if (!OPS.has(s.op)) { add(s, `there is no step called ${s.op}`); continue; }
        const miss = NEEDS[s.op].filter((k) => s[k] == null);
        if (miss.length) { add(s, `${s.op} needs ${miss.join(' and ')}`); continue; }
        if (s.op === 'hole' && !SCREWS[s.screw] && !(s.d > 0)) add(s, `unknown screw size ${s.screw}`);
        if (s.op === 'part' && (!ids.has(s.part) || s.part === p.id)) add(s, `there is no other part called ${s.part}`);
        try { resolve(s, vars); } catch (e) { add(s, e.message); }
        if (SOLID_OPS.includes(s.op)) {
          if (!body && (s.mode === 'cut' || s.mode === 'common' || s.op === 'hole')) add(s, 'the first step must add material');
          body = true;
        } else if (!body) add(s, `${s.op} needs something to work on`);
      }
    }
    for (const j of doc.joints) {
      if (!JOINTS.has(j.type)) out.push({ joint: j.id, message: `There is no joint type ${j.type}` });
      if (!ids.has(j.b) || (j.a && j.a !== 'ground' && !ids.has(j.a))) out.push({ joint: j.id, message: `The joint ${j.name || j.id} names a part that is not there` });
      if (j.with && (j.with.joint === j.id || !doc.joints.some((x) => x.id === j.with.joint))) out.push({ joint: j.id, message: `The joint ${j.name || j.id} follows a joint that is not there` });
    }
    return out;
  }
  function resolvePart(doc, part, vars) {
    vars = vars || paramValues(doc.params);
    return { id: part.id, pos: resolve(part.pos, vars), rot: resolve(part.rot, vars), steps: part.steps.filter((s) => !s.off).map((s) => resolve(s, vars)) };
  }

  // ---- outlines ---------------------------------------------------------------------
  const BULGE90 = Math.tan(Math.PI / 8);
  function rectLoop(w, h, r) {
    const x = w / 2, y = h / 2, q = Math.min(r || 0, x, y);
    if (q <= 0) return { pts: [[-x, -y], [x, -y], [x, y], [-x, y]] };
    return { pts: [[-x + q, -y], [x - q, -y, BULGE90], [x, -y + q], [x, y - q, BULGE90], [x - q, y], [-x + q, y, BULGE90], [-x, y - q], [-x, -y + q, BULGE90]] };
  }
  const positive = (n, what) => { if (!(n > 0)) throw new Error(`${what} must be more than zero`); return n; };
  function loopOf(sk) {
    let loop;
    switch (sk.shape || 'rect') {
      case 'rect': loop = rectLoop(positive(sk.w, 'Width'), positive(sk.h, 'Height'), sk.r); break;
      case 'circle': loop = { c: [0, 0], r: positive(sk.d, 'Diameter') / 2 }; break;
      case 'slot': {
        const l = positive(sk.l, 'Slot length'), w = positive(sk.w, 'Slot width'), x = l / 2 - w / 2;
        if (x <= 1e-6) { loop = { c: [0, 0], r: w / 2 }; break; }
        loop = { pts: [[-x, -w / 2], [x, -w / 2, 1], [x, w / 2], [-x, w / 2, 1]] };
        break;
      }
      case 'belt': {                                // round two circles, d1 at the origin and d2 at x = c
        const a = positive(sk.d1, 'First diameter') / 2, b = positive(sk.d2, 'Second diameter') / 2, c = positive(sk.c, 'Distance between shafts');
        if (c <= Math.abs(a - b) + 1e-6) throw new Error('The shafts are too close together for a belt');
        const th = Math.acos((a - b) / c), x = Math.cos(th), y = Math.sin(th);
        loop = { pts: [[c + b * x, -b * y, Math.tan(th / 2)], [c + b * x, b * y], [a * x, a * y, Math.tan((Math.PI - th) / 2)], [a * x, -a * y]] };
        break;
      }
      case 'polygon': {
        const n = Math.max(3, Math.round(sk.n || 6)), r = positive(sk.d, 'Diameter') / 2;
        loop = { pts: Array.from({ length: n }, (_, i) => { const a = (2 * Math.PI * i) / n + (n % 2 ? Math.PI / 2 : Math.PI / n); return [r * Math.cos(a), r * Math.sin(a)]; }) };
        break;
      }
      case 'outline': {
        if (!Array.isArray(sk.pts) || sk.pts.length < 3) throw new Error('An outline needs at least three points');
        loop = { pts: sk.pts.map((p) => p.slice(0, 3)) };
        break;
      }
      default: throw new Error(`There is no sketch shape called ${sk.shape}`);
    }
    return moveLoop(loop, sk.at, sk.turn);
  }
  function moveLoop(loop, at, turn) {
    const [ax, ay] = at || [0, 0], a = ((turn || 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
    const f = ([x, y]) => [x * c - y * s + ax, x * s + y * c + ay];
    if (loop.c) return { c: f(loop.c), r: loop.r };
    return { pts: loop.pts.map((p) => (p[2] ? [...f(p), p[2]] : f(p))) };
  }
  function profileOf(sk) { return { outer: loopOf(sk), holes: (sk.holes || []).map((h) => loopOf(h)) }; }

  // an involute spur gear, 20° pressure angle
  function gearLoop(teeth, module) {
    const z = Math.round(teeth);
    if (z < 6) throw new Error('A gear needs at least 6 teeth');
    const m = positive(module, 'Gear module'), rp = (m * z) / 2, rb = rp * Math.cos(Math.PI / 9), ra = rp + m, rf = Math.max(rp - 1.25 * m, m * 0.5);
    const inv = (a) => Math.tan(a) - a, half = Math.PI / (2 * z) + inv(Math.PI / 9) - 0.05 / rp;   // a little backlash
    const pts = [], from = Math.max(rb, rf), N = 6;
    const flank = Array.from({ length: N + 1 }, (_, i) => { const r = from + ((ra - from) * i) / N; const al = Math.acos(Math.min(1, rb / r)); return [r, Math.max(0.0005, half - inv(al))]; });
    for (let k = 0; k < z; k++) {
      const a0 = (2 * Math.PI * k) / z, at = (r, a) => [r * Math.cos(a0 + a), r * Math.sin(a0 + a)];
      if (rf < from - 1e-6) pts.push(at(rf, -flank[0][1]));
      for (const [r, a] of flank) pts.push(at(r, -a));
      for (const [r, a] of flank.slice().reverse()) pts.push(at(r, a));
      if (rf < from - 1e-6) pts.push(at(rf, flank[0][1]));
    }
    return { pts };
  }
  // a GT2 belt pulley: 2 mm pitch, 0.254 mm pitch-line offset, round-bottomed grooves
  function pulleyLoop(teeth) {
    const z = Math.round(teeth);
    if (z < 10) throw new Error('A GT2 pulley needs at least 10 teeth');
    const ro = z / Math.PI - 0.254, g = 0.555 + 0.05, depth = 0.75, pts = [];
    const half = g / ro;
    for (let k = 0; k < z; k++) {
      const a = (2 * Math.PI * k) / z, at = (r, d) => [r * Math.cos(a + d), r * Math.sin(a + d)];
      const straight = ro - (depth - 0.555);
      pts.push(at(ro, -half), [...at(straight, -g / straight), -1], at(straight, g / straight), at(ro, half));
    }
    return { pts };
  }

  // ---- repeats --------------------------------------------------------------------
  // where the copies go: [{move:[x,y,z], turn: degrees round z at `at`}]
  function copies(rep) {
    if (!rep) return [{ move: [0, 0, 0], turn: 0 }];
    const out = [];
    if (rep.ring) {
      const n = Math.max(1, Math.round(rep.ring.n || 1)), span = rep.ring.angle || 360;
      const each = Math.abs(span) >= 360 ? span / n : n > 1 ? span / (n - 1) : 0;
      for (let i = 0; i < n; i++) out.push({ move: [0, 0, 0], turn: (rep.ring.start || 0) + each * i, at: vec(rep.ring.at) });
    } else {
      const n = (rep.n || [1]).concat([1, 1, 1]).slice(0, 3).map((x) => Math.max(1, Math.round(x)));
      const st = (rep.step || [0]).concat([0, 0, 0]).slice(0, 3), c = rep.center ? n.map((k, i) => ((k - 1) * st[i]) / 2) : [0, 0, 0];
      for (let i = 0; i < n[0]; i++) for (let j = 0; j < n[1]; j++) for (let k = 0; k < n[2]; k++)
        out.push({ move: [i * st[0] - c[0], j * st[1] - c[1], k * st[2] - c[2]], turn: 0 });
    }
    if (out.length > 400) throw new Error(`That repeats ${out.length} times; the limit is 400`);
    return out;
  }
  // slot, hexagon or round openings filling a w × h area
  function ventLoops(s) {
    const [w, h] = s.size, slot = s.slot || 2, gap = s.gap || 2, loops = [];
    if (s.style === 'hex' || s.style === 'round') {
      const d = Math.max(2, s.slot || 5), px = d + gap, py = px * Math.sqrt(3) / 2;
      const rows = Math.max(1, Math.floor((h - d) / py) + 1), cols = Math.max(1, Math.floor((w - d) / px) + 1);
      for (let r = 0; r < rows; r++) {
        const n = r % 2 && cols > 1 ? cols - 1 : cols;
        for (let c = 0; c < n; c++) loops.push(loopOf(s.style === 'hex' ? { shape: 'polygon', n: 6, d, turn: 30, at: [(c - (n - 1) / 2) * px, (r - (rows - 1) / 2) * py] }
          : { shape: 'circle', d, at: [(c - (n - 1) / 2) * px, (r - (rows - 1) / 2) * py] }));
      }
    } else {
      const n = Math.max(1, Math.floor((w + gap) / (slot + gap)));
      for (let i = 0; i < n; i++) loops.push(loopOf({ shape: 'slot', l: h, w: Math.min(slot, h), turn: 90, at: [(i - (n - 1) / 2) * (slot + gap), 0] }));
    }
    if (loops.length > 400) throw new Error('That is more than 400 vent openings; make them larger');
    return loops;
  }

  // ---- picking edges and faces -------------------------------------------------------
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const near = (n, m) => Math.abs(n - m) < 1e-3;
  const SIDE = { top: [2, 1], bottom: [2, -1], right: [0, 1], left: [0, -1], back: [1, 1], front: [1, -1] };
  function pickFaces(faces, bounds, want) {
    const out = new Set();
    for (const w of Array.isArray(want) ? want : [want]) {
      if (w && w.near) {
        const f = faces.slice().sort((a, b) => dist(a.center, w.near) - dist(b.center, w.near))[0];
        if (f) out.add(f.id);
      } else if (SIDE[w]) {
        const [ax, sg] = SIDE[w], lim = sg > 0 ? bounds.max[ax] : bounds.min[ax];
        for (const f of faces) if (f.type === 'plane' && near(f.center[ax], lim) && Math.abs(f.normal[ax]) > 0.99) out.add(f.id);
      } else throw new Error(`There is no face called ${typeof w === 'string' ? w : JSON.stringify(w)}`);
    }
    return [...out];
  }
  function pickEdges(edges, bounds, want) {
    const out = new Set();
    for (const w of Array.isArray(want) ? want : [want == null ? 'all' : want]) {
      let hit;
      if (w && w.near) {
        hit = edges.slice().sort((a, b) => Math.min(dist(a.mid, w.near), a.center ? Math.abs(dist(a.center, w.near) - a.radius) + 1e-3 : 1e9)
          - Math.min(dist(b.mid, w.near), b.center ? Math.abs(dist(b.center, w.near) - b.radius) + 1e-3 : 1e9)).slice(0, 1);
      } else if (w && w.box) {
        hit = edges.filter((e) => [0, 1, 2].every((i) => e.mid[i] >= w.box[0][i] - 1e-3 && e.mid[i] <= w.box[1][i] + 1e-3));
      } else if (w === 'all') hit = edges.filter((e) => !(e.type === 'line' && e.length < 1e-6));
      else if (w === 'vertical') hit = edges.filter((e) => e.type === 'line' && near(e.start[0], e.end[0]) && near(e.start[1], e.end[1]));
      else if (SIDE[w]) {
        const [ax, sg] = SIDE[w], lim = sg > 0 ? bounds.max[ax] : bounds.min[ax];
        hit = edges.filter((e) => near(e.start[ax], lim) && near(e.end[ax], lim) && near(e.mid[ax], lim));
      } else throw new Error(`There is no edge group called ${typeof w === 'string' ? w : JSON.stringify(w)}`);
      hit.forEach((e) => out.add(e.id));
    }
    return [...out];
  }

  // ---- changes from the copilot --------------------------------------------------------
  const nice = (s) => ({ box: 'box', cylinder: 'cylinder', cone: 'cone', sphere: 'sphere', tube: 'tube', extrude: 'extruded outline', revolve: 'turned shape', sweep: 'swept shape', loft: 'blended shape',
    text: `text "${String(s.text || '').slice(0, 24)}"`, hole: `${s.screw || ''} ${{ tap: 'threaded', csk: 'countersunk', insert: 'insert' }[s.kind] || 'clearance'} hole`.trim(), vents: 'vents', gear: `gear, ${s.teeth} teeth`, pulley: `belt pulley, ${s.teeth} teeth`,
    import: `file ${s.file}`, part: `shape of ${s.part}`, fillet: 'rounded edges', chamfer: 'angled edges', shell: 'hollow out', mirror: 'mirror', pattern: 'repeat', move: 'move', turn: 'turn', scale: 'scale' }[s.op] || s.op);
  function stepLabel(s) {
    if (s.name) return s.name;
    const t = nice(s), cut = s.mode === 'cut' && s.op !== 'hole' && s.op !== 'vents';
    return (cut ? 'Cut: ' : s.mode === 'common' ? 'Keep inside: ' : '') + (cut ? t : t[0].toUpperCase() + t.slice(1));
  }
  // returns a new document, a plain-words list of what changed, and what was refused
  function applyChange(doc, change) {
    const d = clone(doc), lines = [], errors = [], touched = new Set();
    if (!change || typeof change !== 'object' || Array.isArray(change)) return { doc: d, lines, errors: ['The change could not be read'], touched: [], summary: '' };
    const part = (id) => d.parts.find((p) => p.id === id || p.name === id);
    const list = (v) => (Array.isArray(v) ? v : v ? [v] : []);
    const locked = (p) => { if (p.locked) { errors.push(`${p.name} is locked`); return true; } return false; };
    for (const [k, v] of Object.entries(change.params || {})) {
      if (!/^[A-Za-z_]\w{0,40}$/.test(k) || own(FN, k)) { errors.push(`${k} is not a usable size name`); continue; }
      const old = own(d.params, k) ? d.params[k] : null;
      const next = Object.assign({}, old || {}, v && typeof v === 'object' ? v : { value: v });
      if (next.value == null) { errors.push(`The size ${k} has no value`); continue; }
      d.params[k] = next;
      if (!old) lines.push(`New size ${next.label || k} = ${next.value}`);
      else if (old.value !== next.value) lines.push(`${next.label || k}: ${old.value} → ${next.value}`);
    }
    for (const p of list(change.parts)) {
      const old = p && part(p.id || p.name);
      if (old) {
        if (locked(old)) continue;
        Object.assign(old, p, { id: old.id });
        lines.push(p.steps ? `Rebuild ${old.name} (${p.steps.length} steps)` : `Update ${old.name}`);
        touched.add(old.id);
      } else if (p && Array.isArray(p.steps)) {
        const id = slug(p.id || p.name, new Set(d.parts.map((x) => x.id)));
        d.parts.push(Object.assign({}, p, { id }));
        lines.push(`Add ${p.name || id} (${p.steps.length} steps)`);
        touched.add(id);
      } else errors.push(`A new part needs steps${p && p.name ? ': ' + p.name : ''}`);
    }
    for (const a of list(change.addSteps)) {
      const p = part(a.part);
      if (!p) { errors.push(`There is no part called ${a.part}`); continue; }
      if (locked(p)) continue;
      const steps = list(a.steps), at = a.after ? p.steps.findIndex((s) => s.id === a.after) + 1 : p.steps.length;
      if (a.after && !at) { errors.push(`${p.name} has no step ${a.after}`); continue; }
      p.steps.splice(at, 0, ...steps);
      steps.forEach((s) => lines.push(`${p.name}: add ${stepLabel(s)}`));
      touched.add(p.id);
    }
    for (const e of list(change.setSteps)) {
      const p = part(e.part), s = p && p.steps.find((x) => x.id === e.step);
      if (!s) { errors.push(`There is no step ${e.step} in ${e.part}`); continue; }
      if (locked(p)) continue;
      for (const [k, v] of Object.entries(e.set || {})) {
        if (k === 'id') continue;
        lines.push(`${p.name}, ${stepLabel(s)}: ${k} ${short(s[k])} → ${short(v)}`);
        s[k] = v;
      }
      touched.add(p.id);
    }
    for (const r of list(change.removeSteps)) {
      const p = part(r.part);
      const i = p ? p.steps.findIndex((x) => x.id === r.step) : -1;
      if (i < 0) { errors.push(`There is no step ${r.step} in ${r.part}`); continue; }
      if (locked(p)) continue;
      lines.push(`${p.name}: remove ${stepLabel(p.steps[i])}`);
      p.steps.splice(i, 1); touched.add(p.id);
    }
    for (const id of list(change.removeParts)) {
      const p = part(id);
      if (!p) { errors.push(`There is no part called ${id}`); continue; }
      if (locked(p)) continue;
      d.parts = d.parts.filter((x) => x !== p);
      d.joints = d.joints.filter((j) => j.a !== p.id && j.b !== p.id);
      lines.push(`Remove ${p.name}`);
    }
    for (const j of list(change.joints)) {
      const old = d.joints.find((x) => x.id === j.id);
      if (old) { Object.assign(old, j); lines.push(`Change joint ${old.name || old.id}`); }
      else { const id = slug(j.id || j.name || 'joint', new Set(d.joints.map((x) => x.id))); d.joints.push(Object.assign({}, j, { id })); lines.push(`Add ${j.type} joint ${j.name || id}`); }
    }
    for (const id of list(change.removeJoints)) {
      const n = d.joints.length;
      d.joints = d.joints.filter((j) => j.id !== id);
      if (d.joints.length < n) lines.push(`Remove joint ${id}`); else errors.push(`There is no joint called ${id}`);
    }
    if (Array.isArray(change.plan)) { d.plan = change.plan.filter((x) => x && x.title).slice(0, 60); lines.push(`Build plan: ${d.plan.length} steps`); }
    if (change.board !== undefined) d.board = change.board;
    const out = normalize(d);
    for (const p of validate(out)) if (!errors.includes(p.message)) errors.push(p.message);
    return { doc: out, lines, errors, touched: [...touched], summary: String(change.summary || '').slice(0, 300) };
  }
  const short = (v) => { const s = v == null ? 'default' : typeof v === 'string' ? v : JSON.stringify(v); return s.length > 48 ? s.slice(0, 45) + '…' : s; };

  // the design as the copilot reads it: the recipe plus what the engine measured
  function contextText(doc, info, limit) {
    const o = info || {}, n = (v) => +Number(v).toFixed(2);
    const lines = [];
    if (o.board) lines.push('Board the design is built around: ' + o.board);
    lines.push('Named sizes (mm): ' + (Object.entries(doc.params).map(([k, p]) => `${k}=${p.value}`).join(', ') || 'none'));
    for (const p of doc.parts) {
      const m = (o.measures || {})[p.id];
      lines.push(`PART ${p.id} "${p.name}" ${MATERIALS[p.material].name}${p.locked ? ' LOCKED' : ''} pos ${JSON.stringify(p.pos)} rot ${JSON.stringify(p.rot)}`);
      if (m && m.bounds) lines.push(`  measured: ${m.bounds.max.map((x, i) => n(x - m.bounds.min[i])).join(' × ')} mm, from ${JSON.stringify(m.bounds.min.map(n))} to ${JSON.stringify(m.bounds.max.map(n))}, ${n(m.volume / 1000)} cm³, ${n((m.volume / 1000) * MATERIALS[p.material].density)} g`);
      if (m && m.error) lines.push(`  BUILD FAILED at step ${m.step || '?'}: ${m.error}`);
      for (const s of p.steps) lines.push('  ' + JSON.stringify(s));
    }
    if (doc.joints.length) lines.push('Joints: ' + JSON.stringify(doc.joints));
    if (o.selection) lines.push('SELECTED by the user: ' + o.selection);
    if (o.problems && o.problems.length) lines.push('Checks:\n' + o.problems.slice(0, 20).map((x) => '- ' + x.message).join('\n'));
    if (o.stress) lines.push('Last stress estimate: ' + o.stress);
    if (doc.comments.length) lines.push('Comments on the model: ' + doc.comments.map((c, i) => `${i + 1}${c.done ? ' (done)' : ''}: ${c.part ? 'part ' + c.part + ' at its own ' : ''}${JSON.stringify((c.at || []).map(n))} ${c.text}`).join(' | '));
    const s = lines.join('\n');
    return s.length > (limit || 24000) ? s.slice(0, limit || 24000) + '\n… (design shortened to fit)' : s;
  }

  const INSTRUCTIONS = `The user is in the 3D part workspace, designing physical parts (cases, mounts, brackets, frames). To create or change the design, answer with one short sentence and ONE fenced block with the language electricad-3d containing JSON (no comments, no trailing commas):
{"summary":"...","params":{"wall":{"value":2,"label":"Wall thickness","min":1,"max":6,"step":0.2}},"parts":[{"id":"base","name":"Base","material":"pla","steps":[...]}],"addSteps":[{"part":"base","after":"s2","steps":[...]}],"setSteps":[{"part":"base","step":"s1","set":{"h":12}}],"removeSteps":[{"part":"base","step":"s3"}],"removeParts":["lid"],"joints":[{"id":"door","type":"hinge","a":"base","b":"lid","at":[0,20,10],"axis":[1,0,0],"min":0,"max":110}],"removeJoints":["door"]}
Include only the keys you need. Sending a part that exists replaces the fields you give; send steps only to rebuild it whole. Prefer addSteps and setSteps for small edits.
Units: mm and degrees, z is up. Any number may be a sum using named sizes, such as "wall*2+pcb_w". Give important sizes a name in params.
A part's steps run in order. Steps that make material take: id, op, mode ("add" default, "cut", "common"), at [x,y,z], dir (where the shape's own +z points: "z" default, "-z","x","-x","y","-y"; on side directions the shape's y points up), rot [x,y,z] degrees, repeat {"n":[3,2],"step":[10,10],"center":true} or {"ring":{"n":6,"angle":360,"at":[0,0,0]}} (a ring turns copies round z at that point). All shapes are centred on x and y and start at z = 0 before they are moved, except sphere (centred on its lowest point) and sweep (follows its path).
 box {size:[w,d,h], round: corner radius} | cylinder {d,h} | tube {d,wall,h} | cone {d1,d2,h} | sphere {d}
 extrude {sketch,h} | revolve {sketch (x = radius, y = height), angle} | sweep {sketch, path:[[x,y,z],...]} | loft {sections:[{sketch,z},...]}
 sketch: {shape:"rect",w,h,r} {shape:"circle",d} {shape:"slot",l,w} {shape:"polygon",n,d} {shape:"belt",d1,d2,c} {shape:"outline",pts:[[x,y,bulge?],...]}; each may add at:[x,y], turn, and holes:[sketch,...]
 hole {screw:"M2|M2.5|M3|M4|M5", kind:"clear|tap|csk|insert", depth (left out = right through)}: at is the point on the surface, dir is the way the drill goes ("-z" default)
 vents {size:[w,h], depth, style:"slots|hex|round", slot, gap, mode:"cut"} | text {text,size,depth,mode} (capitals, digits and simple punctuation)
 gear {teeth,module,h,bore} | pulley {teeth,h,bore} (GT2 belt) | part {part:"id"} (another part's shape, as placed, for cutting a fit)
Steps that work on the part so far: fillet {r,edges} | chamfer {r,edges} | shell {wall,open:["top"]} | mirror {plane:"x|y|z",at:[0,0,0],keep:true} | pattern {of:["s2"],repeat} | move {by} | turn {axis:"x|y|z",angle,at} | scale {k}
 edges: "all","vertical","top","bottom","left","right","front","back", {"near":[x,y,z]}, {"box":[[min],[max]]}, or a list. Round vertical edges before hollowing out (shell), and round top or bottom edges after it, with a radius smaller than the wall.
Build plan (only when asked): "plan":[{"title":"...","text":"...","parts":["base"]}].
Joint types: fixed, hinge, slider, wheel; a may be "ground"; motor {"kind":"servo|dc","part":"SERVO1"} ties it to a part on the wiring canvas. Gears, belts and linkages: give the driven joint "with":{"joint":"driver-id","ratio":-0.5} (turns per driver turn; negative turns the other way) and no motor.
Parts sit where their steps put them; use pos and rot on the part to move it whole. For a printed fit leave 0.2 mm per side. Cuts must go past the surface they open (start 1 mm outside). The user sees a preview and presses Apply; never say it is already done. If a build failed, fix the step named in the error.`;

  const api = { MATERIALS, SCREWS, SOLID_OPS, BODY_OPS, NEEDS, calc, paramValues, resolve, empty, normalize, validate, resolvePart, slug, clone,
    loopOf, profileOf, rectLoop, moveLoop, gearLoop, pulleyLoop, copies, ventLoops, pickFaces, pickEdges, stepLabel, applyChange, contextText, INSTRUCTIONS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ElectriCADModel3D = api;
})(typeof window !== 'undefined' ? window : globalThis);
