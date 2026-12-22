// The 3D workspace: the design being edited, its panels and tools, saving,
// versions, and what the copilot sees and changes. Solids come from the
// geometry worker, drawing from scene.js, analysis panels from labs.js.
window.ElectriCADCadView = (() => {
  'use strict';
  const M = window.ElectriCADModel3D, C = window.ElectriCADBoardCase, X = window.ElectriCADMesh3D, Mo = window.ElectriCADMotion3D, U = window.ElectriCADCadUi;
  const { h, esc, n2, field, pick: choose, section: fold, menu } = U;
  let ctx = null, root = null, sc = null, geo = null, calc = null, labs = null, doc = M.empty(), els = {}, ready = null;
  let undo = [], redo = [], info = {}, sel = [], tool = 'select', tab = 'design', openStep = null, preview = null, versions = [], files = new Set();
  let boardSpec = null, building = false, again = false, buildWait = [], saveT = null, dirty = false, loadedFor = null, loading = false, measure = [], broken = false;
  const icons = { box: '⬛', cylinder: '🥫', sphere: '⚪', cone: '🔺', tube: '⭕', extrude: '⬒', revolve: '🏺', sweep: '〰', loft: '⏏', text: '🔤', gear: '⚙', pulley: '🛞', hole: '◎', vents: '≣', import: '📂', part: '🧩', fillet: '◜', chamfer: '◣', shell: '🗃', mirror: '🪞', pattern: '⁙', move: '✥', turn: '⟳', scale: '⤢' };

  // ---- the workers ------------------------------------------------------------------
  function client(url) {
    let w = null, id = 0;
    const wait = new Map();
    const boot = () => {
      w = new Worker(url, { type: 'module' });
      w.onmessage = (e) => { const q = wait.get(e.data.id); if (!q) return; if (e.data.progress != null) { if (q.progress) q.progress(e.data.progress); return; } wait.delete(e.data.id); e.data.ok ? q.ok(e.data.result) : q.no(new Error(e.data.error)); };
      w.onerror = (e) => { const err = new Error('The 3D engine stopped: ' + (e.message || 'it could not start')); wait.forEach((q) => q.no(err)); wait.clear(); w = null; };
    };
    const call = (cmd, args, progress) => new Promise((ok, no) => { if (!w) boot(); wait.set(++id, { ok, no, progress }); w.postMessage({ id, cmd, args }); });
    call.stop = () => { if (w) { w.terminate(); w = null; const e = Object.assign(new Error('Stopped'), { stopped: true }); wait.forEach((q) => q.no(e)); wait.clear(); } };
    return call;
  }

  // ---- edits, undo ----------------------------------------------------------------------
  const part = (id) => doc.parts.find((p) => p.id === id);
  const picked = () => (sel.length && part(sel[sel.length - 1].part)) || null;
  const target = () => picked() || (doc.parts.length === 1 ? doc.parts[0] : null);
  function commit(next, o) {
    const q = o || {};
    if (!q.join || !undo.length || undo[undo.length - 1].join !== q.join || performance.now() - undo[undo.length - 1].t > 1500) undo.push({ doc: JSON.stringify(doc), join: q.join, t: performance.now() });
    else undo[undo.length - 1].t = performance.now();
    if (undo.length > 200) undo.shift();
    redo = []; doc = M.normalize(next); return changed(q);
  }
  function changed(q) {
    dirty = true; scheduleSave(); clearPreview();
    sel = sel.filter((s) => part(s.part)); if (sc) sc.setSelection(sel);
    if (labs) labs.changed();
    return refresh(q);
  }
  // f changes a copy; anything it throws is shown, not half applied
  function edit(f, o) {
    const d = M.clone(doc);
    try { if (f(d) === false) return; } catch (e) { return ctx.toast(e.message, 3500); }
    return commit(d, o);
  }
  const editPart = (id, f, o) => edit((d) => { const p = d.parts.find((x) => x.id === id); if (!p) return false; if (p.locked && !(o && o.locked)) { ctx.toast(`${p.name} is locked. Unlock it in the parts list first.`, 3000); return false; } return f(p, d); }, o);
  function step(from, to, word) {
    if (!from.length) return ctx.toast('Nothing to ' + word);
    to.push({ doc: JSON.stringify(doc) }); doc = JSON.parse(from.pop().doc); changed();
  }
  const undoOne = () => step(undo, redo, 'undo'), redoOne = () => step(redo, undo, 'redo');

  // ---- building ------------------------------------------------------------------------
  async function loadFiles(d) {
    const dir = ctx.getProjectDir();
    for (const p of d.parts) for (const s of p.steps) if (s.op === 'import' && s.file && !files.has(s.file)) {
      if (!dir) continue;
      try { await addFile(s.file, await ctx.api.file.readBase64(join(dir, 'models', s.file))); } catch (e) { /* the build says which file is missing */ }
    }
  }
  const bytes = (b64) => Uint8Array.from(atob(String(b64).replace(/^data:[^,]*,/, '')), (c) => c.charCodeAt(0));
  const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 32768) s += String.fromCharCode.apply(null, u8.subarray(i, i + 32768)); return btoa(s); };
  const join = (d, ...p) => [d.replace(/[\\/]+$/, ''), ...p].join(d.includes('\\') ? '\\' : '/');
  async function addFile(name, data) { const r = await geo('addFile', { name, kind: /\.stl$/i.test(name) ? 'stl' : 'step', bytes: bytes(data) }); files.add(name); return r; }
  // latest wins: while one build runs, later edits wait and are built together
  function refresh() {
    panels();
    return new Promise((done) => { buildWait.push(done); if (building) { again = true; return; } run(); });
  }
  // face numbers move when a shape changes: follow a picked face or edge to the
  // same place on the new shape, or fall back to the whole part
  function keepPicked(p) {
    const old = info[p.id];
    if (!old) return;
    sel = sel.map((s) => {
      if (s.part !== p.id || (s.face == null && s.edge == null)) return s;
      const k = s.face != null ? 'face' : 'edge', was = (old[k + 's'] || [])[s[k]], where = (x) => x.center || x.mid;
      if (!was) return { part: s.part };
      let best = -1, far = 3;
      (p[k + 's'] || []).forEach((x, i) => {
        if (x.type !== was.type || (x.normal && was.normal && dot(x.normal, was.normal) < 0.99)) return;
        const d = len(sub(where(x), where(was)));
        if (d < far) { far = d; best = i; }
      });
      return best < 0 ? { part: s.part } : Object.assign({}, s, { [k]: best });
    });
  }
  async function run() {
    building = true;
    const waiting = buildWait; buildWait = [];
    status('Building…');
    const d = M.clone(doc), known = {};
    for (const id in info) if (info[id].key && !info[id].error) known[id] = info[id].key;
    try {
      const bad = M.validate(d).filter((v) => !v.part && !v.joint);
      if (bad.length) throw new Error(bad[0].message);
      await loadFiles(d);
      const r = await geo('build', { doc: d, known });
      for (const p of r.parts) {
        const now = d.parts.find((q) => q.id === p.id);
        if (p.same) { sc.look(p.id, { color: now.color, visible: now.visible }); continue; }
        keepPicked(p);
        info[p.id] = { key: p.key, mesh: p.mesh, faces: p.faces || [], edges: p.edges || [], measures: p.measures, error: p.error, step: p.step, ms: p.ms };
        if (p.mesh) sc.setPart({ id: p.id, mesh: p.mesh, faces: p.faces, edges: p.edges, color: now.color, visible: now.visible }); else sc.removePart(p.id);
      }
      for (const id of Object.keys(info)) if (!d.parts.some((p) => p.id === id)) { sc.removePart(id); delete info[id]; }
      broken = false;
    } catch (e) { broken = e.message; }
    building = false;
    if (again) { again = false; buildWait.push(...waiting); return run(); }
    // face numbers move when a shape changes; keep a selection only if it still points at something
    sel = sel.filter((s) => info[s.part] && (s.face == null || info[s.part].faces[s.face]) && (s.edge == null || info[s.part].edges[s.edge]));
    sc.setSelection(sel);
    showBoard(); panels(); marks(); gizmo();
    if (labs) labs.built();
    const fail = doc.parts.filter((p) => info[p.id] && info[p.id].error);
    status(broken ? '⚠ ' + broken : fail.length ? `⚠ ${fail[0].name}: ${info[fail[0].id].error}` : totals());
    waiting.forEach((f) => f());
  }
  function mass(p) { const m = info[p.id] && info[p.id].measures; return m ? (m.volume / 1000) * M.MATERIALS[p.material].density : 0; }
  function totals() {
    const on = doc.parts.filter((p) => p.visible && info[p.id] && info[p.id].measures);
    if (!on.length) return doc.parts.length ? 'Everything is hidden' : 'Nothing here yet';
    const lo = [0, 1, 2].map((i) => Math.min(...on.map((p) => info[p.id].measures.bounds.min[i]))), hi = [0, 1, 2].map((i) => Math.max(...on.map((p) => info[p.id].measures.bounds.max[i])));
    return `${on.length} part${on.length === 1 ? '' : 's'} · ${hi.map((x, i) => n2(x - lo[i], 1)).join(' × ')} mm · ${n2(on.reduce((a, p) => a + info[p.id].measures.volume, 0) / 1000, 1)} cm³ · ${n2(on.reduce((a, p) => a + mass(p), 0), 1)} g solid`;
  }
  const status = (t) => { if (els.status) els.status.textContent = t; };

  // ---- the board inside ---------------------------------------------------------------------
  let boardKey = '';
  function specFor(id) { try { return ctx.boardSpec(id); } catch (e) { return null; } }
  async function showBoard() {
    boardSpec = doc.board ? doc.board.id === 'custom' ? C.custom(doc.board.custom || {}) : specFor(doc.board.id) : null;
    if (!boardSpec) { boardKey = ''; sc.setBoard(null); return banner(); }
    let at = [0, 0, 0];
    try { at = M.resolve(doc.board.at || at, M.paramValues(doc.params)); } catch (e) { /* the build reports it */ }
    const key = doc.board.id + C.fingerprint(boardSpec);
    if (key !== boardKey) {
      boardKey = key;
      sc.setBoard(sc.boardModel(boardSpec), at);
      if (ctx.boardModel) ctx.boardModel(doc.board.id, sc.THREE).then((g) => { if (g && boardKey === key) sc.setBoard(g, boardAt()); }).catch(() => {});
    } else sc.setBoard(undefined, at);
    banner();
  }
  function boardAt() { try { return M.resolve((doc.board && doc.board.at) || [0, 0, 0], M.paramValues(doc.params)); } catch (e) { return [0, 0, 0]; } }
  // the board's own bodies, for clash and fit checks
  function boardBodies() {
    if (!boardSpec) return [];
    const at = boardAt(), s = boardSpec, z = at[2];
    return [{ name: s.name, box: [at[0], at[1], at[0] + s.w - (s.overhang || 0), at[1] + s.h], z, h: s.t }, ...s.parts.map((p) => ({ name: `${p.name} on the ${s.name}`, box: [p.box[0] + at[0], p.box[1] + at[1], p.box[2] + at[0], p.box[3] + at[1]], z: p.side === 'bottom' ? z - p.h : z + s.t, h: p.h }))].filter((b) => b.box[2] - b.box[0] > 0.05 && b.box[3] - b.box[1] > 0.05 && b.h > 0.05);
  }
  const stale = () => !!(doc.board && doc.board.print && boardSpec && doc.board.print !== C.fingerprint(boardSpec));
  function banner() {
    const b = els.banner;
    b.replaceChildren();
    b.classList.toggle('hidden', !stale() && !preview);
    if (preview) b.append(h('span', {}, preview.busy ? 'Building the preview…' : 'Preview: green is new, faint is what it replaces.'), h('button', { class: 'action primary', disabled: preview.busy || preview.failed, onclick: () => acceptPreview() }, '✓ Apply'), h('button', { class: 'action', onclick: () => clearPreview(true) }, '✕ Reject'));
    else if (stale()) b.append(h('span', {}, `${boardSpec.name} changed since this case was made.`), h('button', { class: 'action primary', title: 'Rebuild the case for the new board. Your own steps and wall sizes stay.', onclick: updateCase }, '⟳ Update the case'), h('button', { class: 'action', onclick: () => edit((d) => { d.board.print = C.fingerprint(boardSpec); }) }, 'Keep it as it is'));
  }
  function applyCase(spec, options, keep) {
    const made = C.caseFor(spec, options);
    if (spec.id === 'custom') made.board.custom = options.custom;
    if (keep) {
      const auto = new Set(made.parts.flatMap((p) => p.steps.map((s) => p.id + '/' + s.id)));
      for (const k in made.params) if (doc.params[k] && !/^board_/.test(k)) made.params[k].value = ['standoff', 'headroom'].includes(k) ? Math.max(made.params[k].value, Number(doc.params[k].value) || 0) : doc.params[k].value;
      for (const p of made.parts) {
        const old = part(p.id);
        if (!old) continue;
        // steps the user added have ids the generator never makes
        p.steps.push(...old.steps.filter((s) => !auto.has(p.id + '/' + s.id) && !/^(post|screw|rail|ear|web|lidscrew|open|snap|click|tab|tabhole)\d+$/.test(s.id)));
        for (const k of ['name', 'color', 'material', 'locked', 'pos', 'rot']) p[k] = old[k];
        p.locked = false;
      }
    }
    return made;
  }
  function updateCase() {
    const r = M.applyChange(doc, applyCase(boardSpec, doc.board.options || {}, true));
    if (r.errors.length) return ctx.toast(r.errors[0], 5000);
    commit(r.doc); ctx.toast(`Case rebuilt for ${boardSpec.name}. Ctrl+Z puts the old one back.`, 3500);
  }
  async function caseDialog(fixed) {
    const list = ctx.boardList(), cur = fixed || (doc.board && doc.board.id) || (list[0] && list[0].id) || 'custom', o = (doc.board && doc.board.options) || {};
    const r = await window.electricadDialog({ title: '📦 Case for my board', okLabel: 'Make the case', fields: [
      { key: 'board', label: 'Board', value: cur, options: [...list.map((b) => ({ value: b.id, label: b.label })), { value: 'custom', label: 'Another board (type its size)' }] },
      { key: 'lid', label: 'Lid', value: o.lid || 'snap', options: [{ value: 'snap', label: 'Snap-fit' }, { value: 'screw', label: 'Screw-down (4 × M3)' }, { value: 'slide', label: 'Sliding' }, { value: 'friction', label: 'Push-fit' }] },
      { key: 'vents', label: 'Air vents', value: o.vents === false ? 'none' : o.ventStyle || 'slots', options: [{ value: 'slots', label: 'Slots' }, { value: 'hex', label: 'Honeycomb' }, { value: 'round', label: 'Round holes' }, { value: 'none', label: 'None' }] },
      { key: 'mount', label: 'Mounting', value: o.mount || 'none', options: [{ value: 'none', label: 'None' }, { value: 'tabs', label: 'Wall tabs' }, { value: 'feet', label: 'Feet' }, { value: 'din', label: 'DIN rail clip' }] },
      { key: 'screws', label: 'Board screws go into', value: o.inserts ? 'insert' : 'tap', options: [{ value: 'tap', label: 'The plastic' }, { value: 'insert', label: 'Brass heat-set inserts' }] },
      { key: 'label', label: 'Text on the lid', value: o.label || '' }] });
    if (!r) return;
    const opt = { lid: r.lid, vents: r.vents !== 'none', ventStyle: r.vents === 'none' ? 'slots' : r.vents, mount: r.mount, inserts: r.screws === 'insert', label: r.label ? r.label.trim() : '' };
    let spec;
    if (r.board === 'custom') {
      const q = await window.electricadDialog({ title: 'Your board, in mm', okLabel: 'Make the case', fields: [{ key: 'name', label: 'Name', value: 'My board' }, { key: 'w', label: 'Length', value: 50, type: 'number' }, { key: 'h', label: 'Width', value: 30, type: 'number' }, { key: 't', label: 'Board thickness', value: 1.6, type: 'number' }, { key: 'tall', label: 'Tallest part', value: 12, type: 'number' }, { key: 'hole', label: 'Mounting hole diameter (0 for none)', value: 0, type: 'number' }, { key: 'inset', label: 'Hole centre from each edge', value: 3, type: 'number' }] });
      if (!q) return;
      opt.custom = q; spec = C.custom(q);
    } else spec = specFor(r.board);
    if (!spec) return ctx.toast('There are no exact sizes for that board yet. Choose "Another board" and type them in.', 4500);
    const made = applyCase(spec, opt), d = M.clone(doc);
    d.parts = d.parts.filter((p) => !['base', 'lid', 'din-clip'].includes(p.id));
    const a = M.applyChange(d, made);
    if (a.errors.length) return ctx.toast(a.errors[0], 5000);
    if (a.doc.name === 'Design') a.doc.name = spec.name + ' case';
    sel = [];
    await commit(a.doc); sc.fit();
    if (spec.assumed && spec.assumed.length) ctx.toast(`Check before you print: ${spec.assumed.slice(0, 3).join('; ')}${spec.assumed.length > 3 ? ` and ${spec.assumed.length - 3} more` : ''}.`, 9000);
    else ctx.toast(`${spec.name} case made.`);
  }

  // ---- adding things ---------------------------------------------------------------------------
  const NEW = { box: { size: [30, 20, 10] }, cylinder: { d: 20, h: 10 }, sphere: { d: 20 }, cone: { d1: 20, d2: 10, h: 15 }, tube: { d: 20, wall: 2, h: 20 },
    extrude: { sketch: { shape: 'rect', w: 30, h: 20, r: 3 }, h: 10 }, revolve: { sketch: { shape: 'outline', pts: [[0, 0], [12, 0], [8, 10], [10, 20], [0, 20]] }, angle: 360 }, sweep: { sketch: { shape: 'circle', d: 5 }, path: [[0, 0, 0], [0, 0, 20], [20, 0, 20]] },
    loft: { sections: [{ sketch: { shape: 'rect', w: 30, h: 20 }, z: 0 }, { sketch: { shape: 'circle', d: 12 }, z: 20 }] }, text: { text: 'TEXT', size: 8, depth: 1 }, gear: { teeth: 20, module: 1, h: 6, bore: 5 }, pulley: { teeth: 20, h: 7, bore: 5 }, vents: { size: [24, 16], slot: 2, gap: 2.4, depth: 6, style: 'slots', mode: 'cut' }, hole: { screw: 'M3', kind: 'clear' } };
  const NAMES = { box: 'Box', cylinder: 'Cylinder', sphere: 'Sphere', cone: 'Cone', tube: 'Tube', extrude: 'Drawn outline', revolve: 'Turned shape', sweep: 'Pipe or sweep', loft: 'Blend', text: 'Text', gear: 'Gear', pulley: 'Belt pulley', vents: 'Vents', hole: 'Screw hole' };
  // a point and direction on the model, in the part's own frame before pos and rot
  function toLocal(p, at, dir) {
    const vars = M.paramValues(doc.params), pos = M.resolve(p.pos, vars), rot = M.resolve(p.rot, vars);
    const back = (v) => { for (const [i, ax] of [[2, [0, 0, 1]], [1, [0, 1, 0]], [0, [1, 0, 0]]]) if (rot[i]) v = Mo.turnVec(Mo.about([0, 0, 0], ax, -rot[i]), v); return v; };
    return { at: back(at.map((x, i) => x - pos[i])).map((x) => +x.toFixed(2)), dir: dir && back(dir) };
  }
  function toWorld(p, at) {
    const vars = M.paramValues(doc.params), pos = M.resolve(p.pos, vars), rot = M.resolve(p.rot, vars);
    let v = at;
    [[1, 0, 0], [0, 1, 0], [0, 0, 1]].forEach((ax, i) => { if (rot[i]) v = Mo.turnVec(Mo.about([0, 0, 0], ax, rot[i]), v); });
    return v.map((x, i) => x + pos[i]);
  }
  // a comment stays on the spot of the part it was pinned to
  const commentAt = (c) => { const p = c.part && part(c.part); try { return p ? toWorld(p, c.at) : c.at; } catch (e) { return c.at; } };
  const DIRS = { x: [1, 0, 0], '-x': [-1, 0, 0], y: [0, 1, 0], '-y': [0, -1, 0], z: [0, 0, 1], '-z': [0, 0, -1] };
  const nearDir = (v) => Object.keys(DIRS).sort((a, b) => DIRS[b].reduce((s, x, i) => s + x * v[i], 0) - DIRS[a].reduce((s, x, i) => s + x * v[i], 0))[0];
  function spot(p) {
    const s = sel.find((x) => x.part === p.id && x.normal && x.point);
    if (!s) return null;
    const l = toLocal(p, s.local || s.point, s.normal);
    return { at: l.at, dir: nearDir(l.dir) };
  }
  function addShape(op, how) {
    const p = how === 'new' ? null : target(), s = Object.assign({ op }, M.clone(NEW[op]));
    if (!p && how !== 'new') return ctx.toast('Pick a part first', 2200);
    if (op === 'hole' && !p) return ctx.toast('Click the spot for the hole on a part first', 2600);
    const at = p && spot(p);
    if (at) { s.at = at.at; const cut = how === 'cut' || op === 'hole' || s.mode === 'cut'; s.dir = cut ? { x: '-x', '-x': 'x', y: '-y', '-y': 'y', z: '-z', '-z': 'z' }[at.dir] : at.dir; if (cut && op !== 'hole') s.at = at.at.map((x, i) => +(x + DIRS[at.dir][i]).toFixed(2)); if (!cut && op === 'text') s.at = at.at.map((x, i) => +(x - DIRS[at.dir][i] * 0.1).toFixed(2)); }
    if (how === 'cut') s.mode = 'cut';
    if (!p) { const id = M.slug(NAMES[op], new Set(doc.parts.map((x) => x.id))), n = doc.parts.length; const colors = ['#3aa0c8', '#4bb58a', '#c9b458', '#d06a6a', '#8f98a3', '#a07bd0']; sel = [{ part: id }]; edit((d) => { d.parts.push({ id, name: NAMES[op] + (id.match(/-(\d+)$/) ? ' ' + id.match(/-(\d+)$/)[1] : ''), color: colors[n % 6], steps: [s] }); }).then(() => { if (n === 0) sc.fit(); }); openStep = id + '/s1'; }
    else addSteps(p.id, [s]);
  }
  function addSteps(id, steps) {
    return editPart(id, (p) => { const used = new Set(p.steps.map((s) => s.id)); steps.forEach((s) => { let n = 1; while (used.has('s' + n)) n++; s.id = 's' + n; used.add(s.id); p.steps.push(s); }); openStep = id + '/' + steps[steps.length - 1].id; });
  }
  // one-click steps: take the first size that really builds
  async function addThatFits(p, tries, sorry) {
    if (p.locked) return editPart(p.id, () => {});
    for (const t of tries) {
      const d = M.clone(doc), q = d.parts.find((x) => x.id === p.id);
      if (!q) return;
      q.steps.push(...t.steps.map((s) => Object.assign({ id: 'trying' }, s)));
      const r = await geo('build', { doc: d, known: {}, only: [p.id] }).catch(() => null);
      if (r && r.parts[0] && !r.parts[0].error) return addSteps(p.id, t.steps);
    }
    ctx.toast(sorry, 4000);
  }
  function addFeature(k) {
    const p = target(), at = p && spot(p);
    if (!at) return ctx.toast('Click the spot on the part first, then add ' + C.FEATURES[k].name.toLowerCase(), 3200);
    addSteps(p.id, C.FEATURES[k].make(at.at, at.dir).map((s) => Object.assign({ name: s.name || (s.op === 'hole' ? undefined : C.FEATURES[k].name) }, s)));
    if (C.FEATURES[k].note) ctx.toast(C.FEATURES[k].note, 3500);
  }
  async function addTemplate(k) {
    const t = C.TEMPLATES[k];
    let o = null;
    if (k === 'fingerbox' || k === 'fold') {
      o = await window.electricadDialog({ title: t.name, okLabel: 'Make it', fields: [{ key: 'l', label: 'Length', value: 100, type: 'number' }, { key: 'w', label: 'Width', value: 70, type: 'number' }, { key: 'h', label: 'Height', value: 45, type: 'number' }, { key: 't', label: 'Sheet thickness', value: k === 'fold' ? 1.5 : 3, type: 'number' }] });
      if (!o) return;
      for (const q in o) if (!((o[q] = Number(o[q])) > 0)) return ctx.toast('Every size must be more than zero', 2600);
    }
    insert(t.make(o)); if (t.note) ctx.toast(t.note, 5000);
  }
  // brings in parts, sizes and joints under names that do not collide
  function insert(change) {
    const c = M.clone(change), ids = {}, names = {}, have = new Set(doc.parts.map((p) => p.id));
    for (const p of c.parts) { ids[p.id] = M.slug(p.id, have); have.add(ids[p.id]); }
    for (const k in c.params || {}) { let n = k, i = 2; while (doc.params[n] && JSON.stringify(doc.params[n].value) !== JSON.stringify(c.params[k].value)) n = k + '_' + i++; names[k] = n; }
    const swap = (v, key) => { if (Array.isArray(v)) return v.map((x) => swap(x, key)); if (v && typeof v === 'object') { const o = {}; for (const k in v) o[k] = swap(v[k], k); return o; } return typeof v === 'string' && !['name', 'text', 'op', 'id', 'dir', 'mode', 'shape', 'kind', 'screw', 'color', 'label', 'material', 'file', 'a', 'b', 'type', 'plane', 'axis', 'style'].includes(key) ? v.replace(/[A-Za-z_]\w*/g, (w) => names[w] || w) : v; };
    const params = {}; for (const k in c.params || {}) params[names[k]] = swap(c.params[k]);
    const r = M.applyChange(doc, { params, parts: c.parts.map((p) => Object.assign(swap(p), { id: ids[p.id], steps: swap(p.steps).map((s) => (s.op === 'part' ? Object.assign(s, { part: ids[s.part] || s.part }) : s)) })), joints: (c.joints || []).map((j) => Object.assign(swap(j), { id: M.slug(j.id, new Set(doc.joints.map((x) => x.id))), a: ids[j.a] || j.a, b: ids[j.b] || j.b })) });
    if (r.errors.length) return ctx.toast(r.errors[0], 5000);
    sel = r.touched.slice(0, 1).map((id) => ({ part: id }));
    return commit(r.doc).then(() => sc.fit());
  }
  // ---- your own library of parts, kept on this computer
  const LIB = 'ec_cad_library';
  const lib = () => { try { return JSON.parse(localStorage.getItem(LIB)) || []; } catch (e) { return []; } };
  async function libSave() {
    const p = target();
    if (!p) return ctx.toast('Pick the part to keep first', 2400);
    const r = await window.electricadDialog({ title: 'Add to my library', okLabel: 'Add', fields: [{ key: 'name', label: 'Name', value: p.name }] });
    if (!r || !r.name.trim()) return;
    const params = {}, need = (v) => { for (const k of (JSON.stringify(v).match(/[A-Za-z_]\w*/g) || [])) if (doc.params[k] && !params[k]) { params[k] = doc.params[k]; need(doc.params[k].value); } };
    need([p.steps, p.pos, p.rot]);
    const list = lib().filter((x) => x.name !== r.name.trim()); list.push({ name: r.name.trim(), change: { summary: r.name.trim(), params, parts: [p] } });
    try { localStorage.setItem(LIB, JSON.stringify(list)); ctx.toast('Added to your library', 2000); } catch (e) { ctx.toast('Your library is full: remove something first', 3500); }
  }
  async function openFile(path) {
    const file = path || await ctx.api.project.pickFile({ filters: [{ name: '3D files', extensions: ['step', 'stp', 'stl'] }] });
    if (!file) return;
    const name = file.split(/[\\/]/).pop().replace(/[^\w.() -]/g, '_');
    try { await takeFile(name, await ctx.api.file.readBase64(file)); } catch (e) { ctx.toast('Could not open ' + name + ': ' + e.message, 5000); }
  }
  async function takeFile(name, data) {
    if (!/\.(step|stp|stl)$/i.test(name)) return ctx.toast('Open a STEP or STL file', 3000);
    status('Reading ' + name + '…');
    try { await addFile(name, data); } catch (e) { status(totals()); return ctx.toast(e.message, 5000); }
    const dir = ctx.getProjectDir();
    if (dir) { await ctx.api.file.mkdir(join(dir, 'models')); await ctx.api.file.writeBase64(join(dir, 'models', name), data); ctx.onFilesChanged && ctx.onFilesChanged(); }
    const base = name.replace(/\.\w+$/, ''), id = M.slug(base, new Set(doc.parts.map((x) => x.id)));
    sel = [{ part: id }];
    await edit((d) => { d.parts.push({ id, name: base, color: '#8f98a3', steps: [{ op: 'import', file: name }] }); });
    sc.fit();
    if (!dir) ctx.toast('Open a project so this file is saved with your design', 3500);
  }

  // ---- selection, tools -------------------------------------------------------------------------
  function select(list, quiet) { sel = list; sc.setSelection(sel); if (labs) labs.selected(sel); if (!quiet) { panels(); gizmo(); } }
  function setTool(t) {
    tool = t; measure = []; sc.setHover(null);
    root.querySelectorAll('[data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === t));
    els.hint.textContent = { select: 'Click a face or edge. Shift adds more. Double-click a part to zoom in on it.', measure: 'Click a corner, edge, face or centre. Click a second one for the distance or angle.', move: 'Pick a part, then drag an arrow or ring. Hold Shift for fine steps.', change: 'Click the spot to change, then say what you want in the chat on the right.', comment: 'Click the model to pin a comment there.', pick: '' }[t] || '';
    marks(); gizmo();
    if (t === 'change' && sel.length) askHere();
  }
  function askHere() { ctx.focusChat(selText(true)); }
  function selText(short) {
    return sel.map((s) => {
      const p = part(s.part), i = info[s.part];
      if (!p) return '';
      const f = s.face != null && i && i.faces[s.face], e = s.edge != null && i && i.edges[s.edge], r = (v) => JSON.stringify(v.map((x) => +x.toFixed(1)));
      if (short) return p.name + (f ? `, ${sideName(f)}` : e ? `, ${e.type === 'circle' ? 'round edge' : 'edge'}` : '');
      return `part ${p.id}` + (f ? `, ${f.type} face, centre ${r(f.center)}, facing ${r(f.normal)}, area ${n2(f.area, 1)} mm²${f.radius ? `, radius ${n2(f.radius)}` : ''}${s.point ? `, clicked at ${r(s.point)}` : ''}` : e ? `, ${e.type} edge, middle ${r(e.mid)}, length ${n2(e.length)}${e.radius ? `, radius ${n2(e.radius)}` : ''}` : '');
    }).filter(Boolean).join('; ');
  }
  const sideName = (f) => (f.type === 'cylinder' ? 'round face' : f.type !== 'plane' ? 'curved face' : { x: 'right', '-x': 'left', y: 'back', '-y': 'front', z: 'top', '-z': 'bottom' }[nearDir(f.normal)] + ' face');
  function clicked(e) {
    if (labs && labs.click && labs.click(e)) return;
    if (tool === 'measure') return measureClick(e);
    const h = sc.pick(e, { edges: tool === 'select' || tool === 'change' });
    if (tool === 'comment') { if (h) addComment(h); return; }
    if (!h) { if (!e.shiftKey) select([]); return; }
    const s = tool === 'move' ? { part: h.part, point: h.point } : { part: h.part, face: h.face, edge: h.edge, point: h.point, local: h.local, normal: h.normal };
    const same = (a) => a.part === s.part && a.face === s.face && a.edge === s.edge;
    if (e.shiftKey && tool !== 'move') select(sel.some(same) ? sel.filter((x) => !same(x)) : [...sel, s]); else select([s]);
    if (tool === 'change') askHere();
  }
  function hover(e) { if (tool === 'pick') { const h = sc.pick(e); sc.setHover(h && { part: h.part, face: h.face }); return; } const h = sc.pick(e, { edges: tool !== 'move' && tool !== 'comment', snap: tool === 'measure' }); sc.setHover(h ? tool === 'move' ? { part: h.part } : h.snap ? { part: h.part, edge: h.edge } : { part: h.part, face: h.face, edge: h.edge } : null); if (tool === 'measure') marks(h); }
  function rightClick(e) {
    const q = sc.pick(e, { edges: true });
    if (!q) return window.electricadContextMenu(e.clientX, e.clientY, [{ label: 'Fit everything', keys: 'F', run: () => sc.fit() }, { label: 'Show every part', run: () => edit((d) => { d.parts.forEach((p) => { p.visible = true; }); }) }, { label: 'Open a STEP or STL file…', run: () => openFile() }]);
    if (!sel.some((s) => s.part === q.part && s.face === q.face && s.edge === q.edge)) select([{ part: q.part, face: q.face, edge: q.edge, point: q.point, local: q.local, normal: q.normal }]);
    const p = part(q.part);
    window.electricadContextMenu(e.clientX, e.clientY, [{ label: '💬 Change this in the chat', run: () => askHere() }, '-', ...(q.edge != null ? [{ label: 'Round this edge', run: () => edgeOp('fillet') }, { label: 'Angle this edge', run: () => edgeOp('chamfer') }] : [{ label: 'M3 hole here', run: () => addFeature('hole-m3') }, { label: 'Hollow out from this face', run: hollow }]), '-', { label: 'Comment here', run: () => addComment(q) }, { label: 'Duplicate part', keys: 'Ctrl+D', run: duplicate }, { label: p.visible ? 'Hide part' : 'Show part', run: () => editPart(p.id, (x) => { x.visible = !x.visible; }, { locked: true }) }, { label: 'Delete part', danger: true, keys: 'Del', run: () => removePart(p.id) }]);
  }
  function edgeOp(op) {
    const p = target(), e = sel.filter((s) => s.edge != null && p && s.part === p.id).map((s) => info[p.id].edges[s.edge]);
    if (!p) return ctx.toast('Pick a part or an edge first', 2400);
    addThatFits(p, [1, 0.6, 0.3].map((r) => ({ steps: [{ op, r, edges: e.length ? e.map((x) => ({ near: toLocal(p, x.mid).at })) : 'all' }] })), 'These edges are too small for that. Pick one or two of them and try again.');
  }
  function hollow() {
    const p = target(); if (!p) return ctx.toast('Pick a part first', 2200);
    const f = sel.filter((s) => s.face != null && s.part === p.id).map((s) => info[p.id].faces[s.face]);
    const flat = f.filter((x) => x.type === 'plane'), step = { op: 'shell', wall: 2, open: flat.length ? flat.map((x) => ({ near: toLocal(p, x.center).at })) : ['top'] };
    addThatFits(p, [2, 1.5, 1].map((wall) => ({ steps: [Object.assign({}, step, { wall })] })), 'This shape cannot be hollowed out as it is. Try before adding small details.');
  }
  async function combine(mode) {
    const p = target(), others = doc.parts.filter((x) => p && x.id !== p.id);
    if (!others.length) return ctx.toast('That needs a selected part and at least one other part', 3000);
    const r = await window.electricadDialog({ title: { add: 'Join into ', cut: 'Cut out of ', common: 'Keep only the overlap with ' }[mode] + p.name, okLabel: 'Do it', fields: [{ key: 'id', label: 'Other part', value: others[0].id, options: others.map((x) => ({ value: x.id, label: x.name })) }] });
    if (!r) return;
    await addSteps(p.id, [{ op: 'part', part: r.id, mode }]);
    if (mode !== 'common') editPart(r.id, (x) => { x.visible = false; }, { locked: true });
  }
  function duplicate() {
    const p = target(); if (!p) return ctx.toast('Pick a part first');
    const id = M.slug(p.id, new Set(doc.parts.map((x) => x.id))), m = info[p.id] && info[p.id].measures, gap = m ? m.bounds.max[0] - m.bounds.min[0] + 5 : 20;
    sel = [{ part: id }];
    edit((d) => { const c = M.clone(p), x = M.resolve(p.pos, M.paramValues(doc.params)); d.parts.push(Object.assign(c, { id, name: p.name + ' copy', locked: false, pos: [+(x[0] + gap).toFixed(2), x[1], x[2]] })); });
  }
  function removePart(id) { editPart(id, (p, d) => { const used = d.parts.filter((x) => x.steps.some((s) => s.op === 'part' && s.part === id)); if (used.length) { ctx.toast(`${used[0].name} is built from ${p.name}, so it stays`, 3500); return false; } d.parts = d.parts.filter((x) => x.id !== id); d.joints = d.joints.filter((j) => j.a !== id && j.b !== id); }); }
  const rotOf = (r) => r.reduceRight((m, deg, i) => Mo.mul(m, Mo.about([0, 0, 0], [i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0], deg)), Mo.identity());
  function gizmo() {
    const p = tool === 'move' && target(), i = p && info[p.id];
    if (!p || !i || !i.measures || p.locked) return sc.setGizmo(null);
    const c = i.measures.bounds.min.map((x, k) => (x + i.measures.bounds.max[k]) / 2);
    sc.setGizmo(c, (kind, axis, amt, done) => {
      els.hint.textContent = kind === 'move' ? `${'XYZ'[axis]} ${amt > 0 ? '+' : ''}${n2(amt)} mm` : `Turn round ${'XYZ'[axis]}: ${n2(amt)}°`;
      sc.dragPart(p.id, amt ? kind : null, axis, amt, c);
      if (!done) return;
      if (!amt) return;
      const vars = M.paramValues(doc.params), pos = M.resolve(p.pos, vars), rot = M.resolve(p.rot, vars);
      const clear = () => sc.dragPart(p.id, null);
      if (kind === 'move') editPart(p.id, (x) => { x.pos = pos.map((v, k) => (k === axis ? +(v + amt).toFixed(3) : p.pos[k])); }).then(clear);
      else {
        const ax = [0, 0, 0]; ax[axis] = 1;
        const D = Mo.about(c, ax, amt), R = Mo.mul(D, rotOf(rot)), np = Mo.point(D, pos), d = 180 / Math.PI;
        const ry = Math.asin(Math.max(-1, Math.min(1, -R[8]))), flat = Math.abs(R[8]) > 0.99999;
        const e = flat ? [Math.atan2(-R[6], R[5]) * d, ry * d, 0] : [Math.atan2(R[9], R[10]) * d, ry * d, Math.atan2(R[4], R[0]) * d];
        editPart(p.id, (x) => { x.pos = np.map((v) => +v.toFixed(3)); x.rot = e.map((v) => +v.toFixed(3)); }).then(clear);
      }
    });
  }

  // ---- measuring -----------------------------------------------------------------------------------
  const sub = (a, b) => a.map((x, i) => x - b[i]), dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0), len = (a) => Math.hypot(...a);
  function entity(q) {
    const i = info[q.part];
    if (q.snap) return { kind: 'point', at: q.snap.point, what: q.snap.kind, radius: q.snap.kind === 'centre' ? q.snap.radius : null, part: q.part };
    if (q.edge != null) { const e = i.edges[q.edge]; return { kind: 'edge', edge: e, at: q.at, part: q.part, id: q.edge }; }
    const f = i.faces[q.face]; return { kind: 'face', face: f, at: q.point, normal: q.normal, part: q.part, id: q.face, tri: q.tri };
  }
  function measureClick(e) {
    const q = sc.pick(e, { edges: true, snap: true });
    if (!q) { measure = []; return marks(); }
    if (measure.length > 1) measure = [];
    measure.push(entity(q)); marks();
  }
  function reading() {
    const [a, b] = measure, out = [];
    if (!a) return out;
    const one = (q) => {
      if (q.kind === 'edge') return q.edge.radius ? `Radius ${n2(q.edge.radius)} mm · Ø ${n2(q.edge.radius * 2)} mm${q.edge.closed ? '' : ` · arc ${n2(q.edge.length)} mm`}` : `Length ${n2(q.edge.length)} mm`;
      if (q.kind === 'face') { const m = info[q.part].mesh, T = m.tree || (m.tree = X.tree(m)), w = X.thickness(m, T, q.at, X.normalOf(m, q.tri).n); return `${q.face.radius ? `Radius ${n2(q.face.radius)} mm · Ø ${n2(q.face.radius * 2)} mm · ` : ''}Area ${n2(q.face.area, 1)} mm²${w ? ` · wall ${n2(w)} mm thick here` : ''}`; }
      return `${q.what[0].toUpperCase() + q.what.slice(1)} at ${q.at.map((x) => n2(x)).join(', ')}${q.radius ? ` · radius ${n2(q.radius)} mm` : ''}`;
    };
    if (!b) return [one(a)];
    const d = sub(b.at, a.at), na = a.kind === 'face' && a.face.type === 'plane' ? a.face.normal : a.kind === 'edge' && a.edge.type === 'line' ? sub(a.edge.end, a.edge.start) : null, nb = b.kind === 'face' && b.face.type === 'plane' ? b.face.normal : b.kind === 'edge' && b.edge.type === 'line' ? sub(b.edge.end, b.edge.start) : null;
    if (na && nb) {
      const c = Math.abs(dot(na, nb)) / (len(na) * len(nb)), sameKind = a.kind === b.kind, ang = (Math.acos(Math.min(1, c)) * 180) / Math.PI, real = sameKind ? ang : 90 - ang;
      if (real < 0.05) { const u = a.kind === 'face' ? na : b.kind === 'face' ? nb : null, k = u ? Math.abs(dot(d, u)) / len(u) : len(sub(d, na.map((x) => (x * dot(d, na)) / dot(na, na)))); out.push(`Parallel, ${n2(k)} mm apart`); } else out.push(`Angle ${n2(real, 1)}°`);
    }
    out.push(`Distance ${n2(len(d))} mm`, `X ${n2(Math.abs(d[0]))} · Y ${n2(Math.abs(d[1]))} · Z ${n2(Math.abs(d[2]))}`);
    return out;
  }
  function marks(hoverHit) {
    if (!sc) return;
    const list = [];
    if (tool === 'measure') {
      measure.forEach((m) => list.push({ dot: m.at }));
      if (hoverHit && hoverHit.snap) list.push({ dot: hoverHit.snap.point, color: 0xffffff, size: 5 });
      const r = reading();
      if (measure.length === 2) list.push({ line: [measure[0].at, measure[1].at] });
      if (r.length) { const at = measure.length === 2 ? measure[0].at.map((x, i) => (x + measure[1].at[i]) / 2) : measure[0].at; list.push({ label: r.join('\n'), at, cls: 'measure' }); }
    }
    if (labs) list.push(...labs.marks());
    if (els.comments && els.comments.checked !== false) doc.comments.forEach((c, i) => list.push({ label: String(i + 1), at: commentAt(c), title: c.text, cls: 'pin' + (c.done ? ' done' : ''), onClick: () => commentMenu(i) }));
    sc.setMarks(list);
  }

  // ---- comments and drawing on the model -------------------------------------------------------------
  async function addComment(q) {
    const r = await window.electricadDialog({ title: 'Comment on the model', okLabel: 'Pin it', fields: [{ key: 'text', label: 'Comment', value: '' }] });
    if (r && r.text.trim()) edit((d) => { d.comments.push({ at: toLocal(part(q.part), q.local || q.point).at, part: q.part, text: r.text.trim() }); });
  }
  function commentMenu(i) {
    const c = doc.comments[i];
    window.electricadConfirm('Comment ' + (i + 1), c.text, [{ label: 'Close', value: '' }, { label: 'Delete', value: 'del', danger: true }, { label: c.done ? 'Open again' : '✓ Done', value: 'done' }, { label: '💬 Ask the copilot to do it', value: 'ask', primary: true }]).then((v) => {
      if (v === 'del') edit((d) => { d.comments.splice(i, 1); });
      if (v === 'done') edit((d) => { d.comments[i].done = !c.done; });
      if (v === 'ask') ctx.ask(`Do what comment ${i + 1} on the model asks: "${c.text}" (pinned at ${JSON.stringify(commentAt(c).map((x) => +x.toFixed(1)))}${part(c.part) ? ' on ' + part(c.part).name : ''}).`);
    });
  }
  function drawOnModel() {
    const host = els.stage, cv = h('canvas', { class: 'cad-draw' }), bar = h('div', { class: 'cad-drawbar' });
    const w = host.clientWidth, hh = host.clientHeight;
    cv.width = w; cv.height = hh;
    const g = cv.getContext('2d'); g.strokeStyle = '#ff3b30'; g.lineWidth = 4; g.lineCap = g.lineJoin = 'round';
    let down = false;
    cv.addEventListener('pointerdown', (e) => { down = true; cv.setPointerCapture(e.pointerId); g.beginPath(); g.moveTo(e.offsetX, e.offsetY); });
    cv.addEventListener('pointermove', (e) => { if (down) { g.lineTo(e.offsetX, e.offsetY); g.stroke(); } });
    cv.addEventListener('pointerup', () => { down = false; });
    const esc1 = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
    const close = () => { cv.remove(); bar.remove(); window.removeEventListener('keydown', esc1, true); };
    window.addEventListener('keydown', esc1, true);
    const say = h('input', { class: 'input', placeholder: 'What should change where you drew?' });
    const send = () => {
      const im = new Image(), view = sc.picture(w, hh, null, {});
      im.onload = () => { const o = document.createElement('canvas'); o.width = w; o.height = hh; const c = o.getContext('2d'); c.drawImage(im, 0, 0, w, hh); c.drawImage(cv, 0, 0); close(); ctx.ask((say.value.trim() || 'Change the design the way I drew on the picture.') + '\n(The picture shows the 3D view with my red drawing on it.)', { images: [o.toDataURL('image/jpeg', 0.85)] }); };
      im.src = view;
    };
    say.addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });
    bar.append(say, h('button', { class: 'action primary', onclick: send }, '➤ Send to the chat'), h('button', { class: 'action', onclick: () => g.clearRect(0, 0, w, hh) }, 'Clear'), h('button', { class: 'action', onclick: close }, '✕ Cancel'));
    host.append(cv, bar); say.focus();
  }

  // ---- copilot -----------------------------------------------------------------------------------------
  function contextInfo() {
    const measures = {};
    for (const p of doc.parts) { const i = info[p.id]; if (i) measures[p.id] = Object.assign({ error: i.error, step: i.step }, i.measures || {}); }
    let board = '';
    const s = boardSpec || specFor(ctx.boardId());
    if (s) { const at = doc.board ? boardAt() : [0, 0, 0]; board = `${s.name}, ${s.w} × ${s.h} × ${s.t} mm (${s.source}); its corner is at ${JSON.stringify(at)}; mounting holes ${JSON.stringify(s.holes)}; parts [name, box x1 y1 x2 y2 from the corner, height, side]: ${s.parts.slice(0, 40).map((p) => `[${p.name}${p.plug ? ' socket' : ''}, ${p.box.map((x) => n2(x, 1)).join(' ')}, ${n2(p.h, 1)}, ${p.side}]`).join(' ')}`; }
    return M.contextText(doc, { board, measures, selection: selText(), problems: labs ? labs.problems() : [], stress: labs ? labs.stressText() : '' });
  }
  // builds a change beside the design and shows it as a ghost
  async function propose(change) {
    const r = M.applyChange(doc, change);
    const mine = { change, doc: r.doc, busy: true, base: doc };
    clearPreview(); preview = mine; banner();
    const res = { lines: r.lines, errors: r.errors.slice(), summary: r.summary, measures: {}, notes: [], id: mine };
    if (!r.errors.length) try {
      await ready; await loadFiles(r.doc);
      const known = {}; for (const id in info) if (info[id].key && !info[id].error) known[id] = info[id].key;
      const b = await geo('build', { doc: r.doc, known }), ghost = [];
      for (const p of b.parts) {
        const now = r.doc.parts.find((x) => x.id === p.id);
        if (p.error) res.errors.push(`${now.name}, step ${p.step || '?'}: ${p.error}`);
        if (p.measures) { res.measures[p.id] = p.measures; if (p.measures.solids > 1) res.notes.push(`${now.name} comes out as ${p.measures.solids} separate pieces`); }
        if (!p.same && p.mesh) ghost.push({ id: p.id, mesh: p.mesh });
      }
      const gone = doc.parts.filter((p) => !r.doc.parts.some((x) => x.id === p.id) && info[p.id] && info[p.id].mesh).map((p) => ({ id: p.id, mesh: info[p.id].mesh, gone: true }));
      if (!res.errors.length && r.doc.parts.length > 1) for (const c of (await geo('clash', { doc: r.doc, bodies: bodiesFor(r.doc) })).filter((q) => q.volume > 0.5).slice(0, 4)) res.notes.push(`${c.aName} overlaps ${c.bName} by ${n2(c.volume, 1)} mm³ near ${JSON.stringify(c.at.map((x) => +x.toFixed(1)))}`);
      if (preview === mine) { for (const g of ghost.concat(gone)) sc.look(g.id, { dim: true }); sc.setGhost(ghost.concat(gone)); if (!doc.parts.length) sc.fit(); }
    } catch (e) { res.errors.push(e.message); }
    mine.busy = false; mine.failed = !!res.errors.length;
    if (preview === mine) banner();
    return res;
  }
  const bodiesFor = (d) => { const keep = doc; doc = d; try { return boardBodies(); } finally { doc = keep; } };
  function clearPreview(byUser) {
    if (!preview) return;
    const p = preview; preview = null;
    sc.setGhost(null); for (const q of doc.parts) sc.look(q.id, { dim: false });
    banner(); if (p.onDone) p.onDone(false, byUser);
  }
  // apply again on the design as it is now, so edits made meanwhile are kept
  function acceptPreview(change) {
    const p = preview, c = change || (p && p.change);
    if (!c) return false;
    const r = M.applyChange(doc, c);
    if (r.errors.length) { ctx.toast(r.errors[0], 5000); return false; }
    if (p) p.onDone && p.onDone(true); if (p) p.onDone = null;
    const first = !doc.parts.length;
    sel = r.touched.slice(0, 1).map((id) => ({ part: id }));
    commit(r.doc).then(() => { if (first) sc.fit(); });
    return true;
  }

  // ---- saving, recovery, versions -------------------------------------------------------------------------
  const fileOf = (n) => { const d = loadedFor || ctx.getProjectDir(); return d ? join(d, n) : null; };
  function scheduleSave() { clearTimeout(saveT); saveT = setTimeout(save, 900); }
  async function save() {
    clearTimeout(saveT);
    if (!dirty || !loadedFor || loading) return;
    dirty = false;
    const text = JSON.stringify(doc, null, 1), f = fileOf('design3d.json');
    try {
      if (await ctx.api.file.exists(f)) { const old = await ctx.api.file.read(f); try { JSON.parse(old); await ctx.api.file.write(fileOf('.design3d-backup.json'), old); } catch (e) { /* a broken file is no backup */ } }
      await ctx.api.file.write(f, text);
    } catch (e) { dirty = true; ctx.toast('The 3D design could not be saved: ' + e.message, 5000); }
  }
  async function load() {
    const dir = ctx.getProjectDir();
    if (loadedFor === dir) return;
    if (loadedFor && dirty) await save();
    // work begun without a project moves into the first one opened, if that has no design
    const carry = !loadedFor && doc.parts.length ? doc : null;
    loading = true; loadedFor = dir; clearPreview(); undo = []; redo = []; sel = []; measure = []; versions = []; files = new Set(); doc = M.empty(); dirty = false;
    if (dir) {
      for (const n of ['design3d.json', '.design3d-backup.json']) {
        const f = join(dir, n);
        if (!(await ctx.api.file.exists(f).catch(() => false))) continue;
        try { doc = M.normalize(JSON.parse(await ctx.api.file.read(f))); if (n[0] === '.') ctx.toast('design3d.json was damaged, so the last good save was opened', 5000); break; } catch (e) { /* try the backup */ }
      }
      try { versions = JSON.parse(await ctx.api.file.read(join(dir, 'design3d-versions.json'))) || []; } catch (e) { versions = []; }
    }
    loading = false;
    if (carry && !doc.parts.length) { doc = carry; dirty = true; scheduleSave(); }
    if (labs) labs.changed();
    for (const id of Object.keys(info)) { sc.removePart(id); delete info[id]; }
    await refresh(); sc.fit(); sc.snap();
  }
  async function saveVersion() {
    if (!doc.parts.length) return ctx.toast('There is nothing to save yet');
    const r = await window.electricadDialog({ title: 'Save this version', okLabel: 'Save', fields: [{ key: 'name', label: 'Name', value: 'Version ' + (versions.length + 1) }] });
    if (!r || !r.name.trim()) return;
    versions.push({ name: r.name.trim(), when: new Date().toISOString(), doc: M.clone(doc), shot: sc.picture(320, 220, 'home', { jpeg: true, floor: false }), facts: labs ? labs.facts() : null });
    await writeVersions(); ctx.toast('Saved ' + r.name.trim(), 2000); panels();
  }
  async function writeVersions() { const f = fileOf('design3d-versions.json'); if (f) await ctx.api.file.write(f, JSON.stringify(versions)); else ctx.toast('Open a project to keep versions between sessions', 3500); }
  function versionPanel() {
    const box = U.sheet(els.stage, '🕘 Versions');
    const draw = () => {
      box.body.replaceChildren(h('div', { class: 'cad-row' }, h('button', { class: 'action primary', onclick: async () => { await saveVersion(); draw(); } }, '＋ Save this version'), h('button', { class: 'action', disabled: !versions.length, onclick: () => { box.close(); compare(); } }, '◫ Compare two')),
        ...(versions.length ? versions.map((v, i) => h('div', { class: 'cad-ver' }, h('img', { src: v.shot, alt: '' }), h('div', { class: 'grow' }, h('b', {}, v.name), h('div', { class: 'dim2' }, new Date(v.when).toLocaleString() + ` · ${v.doc.parts.length} parts`)), h('button', { class: 'mini', onclick: () => { commit(M.clone(v.doc)).then(() => sc.fit()); box.close(); ctx.toast(`Opened ${v.name}. Ctrl+Z goes back.`, 3000); } }, 'Open'), h('button', { class: 'mini', title: 'Delete this version', onclick: async () => { if (await window.electricadConfirm('Delete ' + v.name + '?', 'The saved version is removed for good.', [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, danger: true }])) { versions.splice(i, 1); await writeVersions(); draw(); } } }, '🗑'))).reverse() : [h('p', { class: 'dim' }, 'Save a version before a big change. You can open it again or compare two side by side.')]));
    };
    draw();
  }
  async function compare() {
    const all = [{ name: 'Now', doc }, ...versions], opts = all.map((v, i) => ({ value: String(i), label: v.name }));
    const r = await window.electricadDialog({ title: 'Compare side by side', okLabel: 'Compare', fields: [{ key: 'a', label: 'Left', value: '1', options: opts }, { key: 'b', label: 'Right', value: '0', options: opts }] });
    if (!r) return;
    const box = U.sheet(els.stage, `◫ ${all[+r.a].name} and ${all[+r.b].name}`, true), grid = h('div', { class: 'cad-compare' }), views = [], rows = [];
    box.body.append(grid);
    box.onClose = () => views.forEach((v) => v.destroy());
    let busy = false;
    for (const k of [r.a, r.b]) {
      const v = all[+k], cell = h('div', { class: 'cad-cmp' }, h('b', {}, v.name)), host = h('div', { class: 'cad-cmpview' }); cell.append(host); grid.append(cell);
      const s = await window.ElectriCADScene3D.create(host, { onCamera: (c) => { if (busy) return; busy = true; views.forEach((o) => o !== s && o.setCam(c)); busy = false; } });
      views.push(s);
      await loadFiles(v.doc);
      const b = await geo('build', { doc: v.doc, known: {} }), f = { grams: 0, volume: 0, min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9], safety: v.facts && v.facts.safety, bend: v.facts && v.facts.bend, parts: v.doc.parts.length, minutes: 0 };
      if (v.doc === doc && labs) { const q = labs.facts(); f.safety = q.safety; f.bend = q.bend; }
      for (const p of b.parts) { const d = v.doc.parts.find((x) => x.id === p.id); if (!p.mesh) continue; s.setPart({ id: p.id, mesh: p.mesh, faces: p.faces, edges: p.edges, color: d.color, visible: d.visible }); const m = p.measures, mat = M.MATERIALS[d.material]; f.volume += m.volume; f.grams += (m.volume / 1000) * mat.density; if (!mat.sheet) f.minutes += window.ElectriCADExport3D.printEstimate(m, mat).minutes; for (let i = 0; i < 3; i++) { f.min[i] = Math.min(f.min[i], m.bounds.min[i]); f.max[i] = Math.max(f.max[i], m.bounds.max[i]); } }
      s.fit(); s.snap(); rows.push(f);
    }
    if (views.length === 2) views[1].setCam(views[0].cam());
    const size = (f) => (f.volume ? f.max.map((x, i) => n2(x - f.min[i], 1)).join(' × ') + ' mm' : 'empty'), tr = (n, g) => h('tr', {}, h('th', {}, n), h('td', {}, g(rows[0])), h('td', {}, g(rows[1])));
    box.body.append(h('table', { class: 'cad-table' }, tr('Parts', (f) => String(f.parts)), tr('Size', size), tr('Weight, solid', (f) => n2(f.grams, 1) + ' g'), tr('Printing, about', (f) => U.time(f.minutes)), tr('Safety factor (estimate)', (f) => (f.safety ? n2(f.safety, 1) + '×' : 'not checked')), tr('Bending (estimate)', (f) => (f.bend != null ? n2(f.bend) + ' mm' : 'not checked'))));
  }

  // ---- panels ------------------------------------------------------------------------------------------------
  let panelT = 0;
  function panels() { cancelAnimationFrame(panelT); panelT = requestAnimationFrame(drawPanels); }
  function drawPanels() {
    if (!root) return;
    els.empty.classList.toggle('hidden', !!doc.parts.length || !!preview);
    sc.placeholder(!doc.parts.length && !preview);
    els.undo.disabled = !undo.length; els.redo.disabled = !redo.length;
    // never pull a box out from under someone typing in it
    const a = document.activeElement;
    if (a && els.body.contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName) && a.type !== 'range' && a.dataset.live !== '1') { els.late = true; return; }
    els.late = false;
    root.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
    const top = els.body.scrollTop;
    if (tab === 'design') designTab(els.body); else labs.draw(tab, els.body);
    els.body.scrollTop = top;
  }
  function designTab(box) {
    const rows = doc.parts.map((p) => {
      const i = info[p.id], on = sel.some((s) => s.part === p.id);
      return h('div', { class: 'cad-part' + (on ? ' on' : '') + (p.visible ? '' : ' off'), onclick: (e) => { if (e.target.closest('button,input')) return; select(e.shiftKey ? [...sel, { part: p.id }] : [{ part: p.id }]); }, ondblclick: (e) => { if (!e.target.closest('button,input')) renamePart(p); } },
        h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(p.color) ? p.color : '#3aa0c8', title: 'Colour', onchange: (e) => editPart(p.id, (x) => { x.color = e.target.value; }, { locked: true }) }),
        h('span', { class: 'cad-pname', title: 'Double-click to rename' }, p.name, h('small', {}, i && i.error ? '⚠ ' + i.error : i && i.measures ? `${i.measures.bounds.max.map((x, k) => n2(x - i.measures.bounds.min[k], 1)).join(' × ')} mm · ${n2(mass(p), 1)} g` : '…')),
        h('button', { class: 'cad-ic', title: p.visible ? 'Hide' : 'Show', onclick: () => editPart(p.id, (x) => { x.visible = !x.visible; }, { locked: true }) }, p.visible ? '👁' : '🚫'),
        h('button', { class: 'cad-ic', title: p.locked ? 'Unlock: let it change again' : 'Lock: nothing changes this part', onclick: () => editPart(p.id, (x) => { x.locked = !x.locked; }, { locked: true }) }, p.locked ? '🔒' : '🔓'));
    });
    const list = h('div', { class: 'cad-parts' }, ...(rows.length ? rows : [h('p', { class: 'dim' }, 'No parts yet. Describe one in the chat, or use ＋ Add.')]));
    U.resizable(list, 'ec_cad_parts_h', 190);
    const keys = Object.keys(doc.params);
    const sizes = h('div', {}, ...keys.map((k) => sizeRow(k)), h('button', { class: 'mini', onclick: newSize }, '＋ New size'));
    const p = target();
    box.replaceChildren(fold('parts', `Parts (${doc.parts.length})`, h('div', {}, list, h('div', { class: 'cad-split-h', title: 'Drag to resize the parts list' }))), fold('sizes', `Sizes (${keys.length})`, sizes), ...(p ? [fold('part', p.name, partPanel(p)), fold('steps', `Steps of ${p.name} (${p.steps.length})`, stepsPanel(p))] : []));
    U.bindSplit(box.querySelector('.cad-split-h'), list, 'ec_cad_parts_h');
  }
  async function renamePart(p) { const r = await window.electricadDialog({ title: 'Rename part', okLabel: 'Rename', fields: [{ key: 'name', label: 'Name', value: p.name }] }); if (r && r.name.trim()) editPart(p.id, (x) => { x.name = r.name.trim(); }, { locked: true }); }
  function sizeRow(k) {
    const p = doc.params[k], v = Number(p.value), num = Number.isFinite(v) && typeof p.value !== 'string';
    const set = (x, join) => edit((d) => { const q = U.value(x); M.calc(q, Object.fromEntries(Object.entries(M.paramValues(d.params)).filter(([n]) => n !== k))); d.params[k].value = q; }, { join: join && 'size:' + k });
    const min = p.min != null ? p.min : v > 0 ? 0 : v - 20, max = p.max != null ? p.max : Math.max(10, Math.ceil(Math.abs(v) * 2.5));
    const box = field({ value: p.value, set: (x) => set(x), title: `Called ${k} in sums` });
    return h('div', { class: 'cad-size' }, h('label', { title: `Called ${k} in sums. Right-click to remove.`, oncontextmenu: (e) => { e.preventDefault(); window.electricadContextMenu(e.clientX, e.clientY, [{ label: 'Rename label…', run: async () => { const r = await window.electricadDialog({ title: 'Label for ' + k, fields: [{ key: 'l', label: 'Label', value: p.label || k }] }); if (r) edit((d) => { d.params[k].label = r.l; }); } }, { label: 'Remove this size', danger: true, run: () => edit((d) => { delete d.params[k]; const bad = M.validate(d)[0]; if (bad) throw new Error('Still used: ' + bad.message); }) }]); } }, p.label || k),
      num ? h('input', { type: 'range', min, max, step: p.step || (max - min > 50 ? 1 : 0.1), value: v, 'aria-label': p.label || k, oninput: (e) => { box.value = e.target.value; clearTimeout(sizeRow.t); sizeRow.t = setTimeout(() => set(Number(e.target.value), true), 60); } }) : h('span', { class: 'dim2 grow' }, '= ' + (() => { try { return n2(M.paramValues(doc.params)[k]); } catch (e) { return '?'; } })()), box);
  }
  async function newSize() {
    const r = await window.electricadDialog({ title: 'New named size', okLabel: 'Add', fields: [{ key: 'k', label: 'Short name for sums (letters, no spaces)', value: 'size' + (Object.keys(doc.params).length + 1) }, { key: 'label', label: 'Label', value: '' }, { key: 'v', label: 'Value in mm', value: '10' }] });
    if (!r) return;
    const a = M.applyChange(doc, { params: { [r.k.trim()]: { value: U.value(r.v), label: r.label.trim() || r.k.trim() } } });
    if (a.errors.length) return ctx.toast(a.errors[0], 3500);
    commit(a.doc);
  }
  function partPanel(p) {
    const m = info[p.id] && info[p.id].measures, v3 = (key, name) => h('div', { class: 'cad-f' }, h('label', {}, name), h('div', { class: 'cad-3' }, ...[0, 1, 2].map((i) => field({ value: p[key][i], title: 'XYZ'[i], set: (x) => editPart(p.id, (q) => { q[key][i] = U.value(x); }) }))));
    const s = sel.filter((x) => x.part === p.id && (x.face != null || x.edge != null));
    return h('div', {},
      h('div', { class: 'cad-f' }, h('label', {}, 'Material'), choose(Object.entries(M.MATERIALS).map(([k, x]) => [k, x.name]), p.material, (x) => editPart(p.id, (q) => { if (q.color === M.MATERIALS[q.material].color) q.color = M.MATERIALS[x].color; q.material = x; }))),
      v3('pos', 'Position'), v3('rot', 'Turned (°)'),
      m ? h('p', { class: 'dim2' }, `${n2(m.volume / 1000, 2)} cm³ · surface ${n2(m.area / 100, 1)} cm² · ${n2(mass(p), 1)} g solid${m.solids > 1 ? ` · ⚠ ${m.solids} separate pieces` : ''}`) : '',
      s.length ? h('p', { class: 'cad-selinfo' }, 'Selected: ' + selText(true)) : '',
      h('div', { class: 'cad-row wrap' }, ...[['◜', 'Round', () => edgeOp('fillet'), 'Round the selected edges, or all of them'], ['◣', 'Angle', () => edgeOp('chamfer'), 'Cut the selected edges at 45°'], ['🗃', 'Hollow', hollow, 'Leave walls and open the selected face, or the top'], ['🪞', 'Mirror', () => addSteps(p.id, [{ op: 'mirror', plane: 'x', at: [0, 0, 0], keep: true }]), 'Mirror and keep both halves'], ['⟳', 'Repeat', () => repeatLast(p), 'Repeat the last step in a row or a ring'], ['➕', 'Join', () => combine('add'), 'Join another part into this one'], ['➖', 'Cut', () => combine('cut'), 'Cut another part\'s shape out of this one'], ['⋂', 'Overlap', () => combine('common'), 'Keep only what two parts share'], ['⧉', 'Copy', duplicate, 'Duplicate (Ctrl+D)'], ['⭐', 'Keep', libSave, 'Add this part to your library']].map(([i, t, f, tip]) => h('button', { class: 'cad-b', title: tip, onclick: f }, h('span', {}, i), t))));
  }
  function repeatLast(p) { const s = p.steps.filter((x) => M.SOLID_OPS.includes(x.op)).pop(); if (!s) return; editPart(p.id, (q) => { const x = q.steps.find((y) => y.id === s.id); x.repeat = x.repeat || { n: [2, 1], step: [20, 20] }; openStep = p.id + '/' + x.id; }); }
  function stepsPanel(p) {
    const box = h('div', { class: 'cad-steps' });
    let from = null;
    p.steps.forEach((s, i) => {
      const key = p.id + '/' + s.id, open = openStep === key, bad = info[p.id] && info[p.id].step === s.id;
      const row = h('div', { class: 'cad-step' + (open ? ' open' : '') + (s.off ? ' off' : '') + (bad ? ' bad' : ''), draggable: !p.locked },
        h('div', { class: 'cad-sh', onclick: (e) => { if (!e.target.closest('button')) { openStep = open ? null : key; drawPanels(); } } }, h('span', { class: 'cad-grip', title: 'Drag to change the order' }, '⋮⋮'), h('span', { class: 'cad-si' }, icons[s.op] || '•'), h('span', { class: 'grow' }, M.stepLabel(s)), h('button', { class: 'cad-ic', title: s.off ? 'Turn on' : 'Turn off without deleting', onclick: () => editPart(p.id, (q) => { q.steps[i].off = !q.steps[i].off; }) }, s.off ? '○' : '●'), h('button', { class: 'cad-ic', title: 'Delete this step', onclick: () => editPart(p.id, (q) => { q.steps.splice(i, 1); }) }, '✕')),
        bad ? h('div', { class: 'cad-err' }, '⚠ ' + info[p.id].error) : '', open ? U.stepForm(s, { M, doc, part: p, set: (f, join) => editPart(p.id, (q) => f(q.steps[i]), { join: join && key }), toast: ctx.toast }) : '');
      row.addEventListener('dragstart', (e) => { if (e.target.closest && e.target.closest('input,select,textarea')) return e.preventDefault(); from = i; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', s.id); });
      row.addEventListener('dragover', (e) => { if (from != null) { e.preventDefault(); e.stopPropagation(); row.classList.add('drop'); } });
      row.addEventListener('dragleave', () => row.classList.remove('drop'));
      row.addEventListener('drop', (e) => { if (from == null) return; e.preventDefault(); e.stopPropagation(); const a = from; from = null; if (a !== i) editPart(p.id, (q) => { const [x] = q.steps.splice(a, 1); q.steps.splice(i, 0, x); }); });
      box.append(row);
    });
    return box;
  }

  // ---- menus ------------------------------------------------------------------------------------------------------
  function addMenu(btn) {
    const p = target();
    let how = p ? 'add' : 'new';
    menu(btn, (box, close) => {
      const go = (f) => () => { close(); f(); };
      const modes = h('div', { class: 'cad-seg' }), draw = () => { modes.replaceChildren(...[['new', 'New part'], ['add', p ? 'Add to ' + p.name : 'Add to part'], ['cut', p ? 'Cut from ' + p.name : 'Cut from part']].map(([k, t]) => h('button', { class: how === k ? 'on' : '', disabled: k !== 'new' && !p, onclick: () => { how = k; draw(); } }, t))); };
      draw();
      const tile = (i, t, f, tip) => h('button', { class: 'cad-tile', title: tip || t, onclick: go(f) }, h('span', {}, i), t);
      const groups = {}; for (const [k, f] of Object.entries(C.FEATURES)) (groups[f.group] = groups[f.group] || []).push(tile(f.icon, f.name, () => addFeature(k), f.note || 'Goes where you clicked'));
      box.append(modes, h('div', { class: 'cad-tiles' }, ...Object.keys(NAMES).map((k) => tile(icons[k], NAMES[k], () => addShape(k, how)))),
        h('h4', {}, p && spot(p) ? 'At the spot you clicked' : 'At a spot (click the model first)'), ...Object.entries(groups).map(([g, t]) => h('div', {}, h('div', { class: 'dim2' }, g), h('div', { class: 'cad-tiles' }, ...t))));
    });
  }
  function readyMenu(btn) {
    menu(btn, (box, close) => {
      const groups = {};
      for (const [k, t] of Object.entries(C.TEMPLATES)) (groups[t.group] = groups[t.group] || []).push(h('button', { class: 'cad-tile', title: t.note || t.name, onclick: () => { close(); addTemplate(k); } }, h('span', {}, t.icon), t.name));
      const mine = lib();
      box.append(h('h4', {}, 'My library'), h('div', { class: 'cad-tiles' }, ...mine.map((x) => h('button', { class: 'cad-tile', title: 'Right-click to remove', onclick: () => { close(); insert(x.change); }, oncontextmenu: (e) => { e.preventDefault(); localStorage.setItem(LIB, JSON.stringify(lib().filter((q) => q.name !== x.name))); close(); ctx.toast('Removed from your library'); } }, h('span', {}, '⭐'), x.name)), h('button', { class: 'cad-tile', onclick: () => { close(); libSave(); } }, h('span', {}, '＋'), 'Keep the selected part')),
        h('h4', {}, 'Cases'), h('div', { class: 'cad-tiles' }, ...ctx.boardList().concat({ id: 'custom', label: 'Another board' }).map((b) => h('button', { class: 'cad-tile', onclick: () => { close(); caseDialog(b.id); } }, h('span', {}, '📦'), b.label))), ...Object.entries(groups).flatMap(([g, t]) => [h('h4', {}, g), h('div', { class: 'cad-tiles' }, ...t)]));
    });
  }

  // ---- the frame ------------------------------------------------------------------------------------------------------
  function big(icon, text, tip, f, extra) { return h('button', Object.assign({ class: 'cad-big', title: tip, onclick: f }, extra || {}), h('span', { class: 'ci' }, icon), h('span', {}, text)); }
  function buildFrame(host) {
    const views = [['⌂', 'Home', 'home', 'H'], ['▣', 'Top', 'top', '5'], ['▭', 'Front', 'front', '1'], ['▯', 'Side', 'right', '4']];
    els.undo = big('↶', 'Undo', 'Undo (Ctrl+Z)', undoOne); els.redo = big('↷', 'Redo', 'Redo (Ctrl+Y)', redoOne);
    els.shade = h('div', { class: 'cad-seg' }, ...[['shaded', 'Shaded', 'Solid colours'], ['xray', 'See-through', 'Look inside'], ['wire', 'Wireframe', 'Edges only']].map(([k, t, tip]) => h('button', { class: k === 'shaded' ? 'on' : '', title: tip, onclick: (e) => { sc.setShade(k); [...els.shade.children].forEach((b) => b.classList.toggle('on', b === e.currentTarget)); } }, t)));
    const top = h('div', { class: 'cad-top' }, big('＋', 'Add', 'Add a shape, hole or opening', (e) => addMenu(e.currentTarget)), big('📦', 'Case', 'Make a case for your board in one click', () => caseDialog()), big('🧰', 'Ready-made', 'Brackets, battery holders, gears, robots and your own library', (e) => readyMenu(e.currentTarget)), big('📂', 'Open', 'Open a STEP or STL file (or drop one on the view)', () => openFile()), h('i'), els.undo, els.redo, h('i'), ...views.map(([i, t, v, k]) => big(i, t, `${t} view (${k})`, () => sc.preset(v))), big('⛶', 'Fit', 'Fit everything in view (F)', () => sc.fit()), h('i'), els.shade,
      h('span', { class: 'grow' }), big('🕘', 'Versions', 'Save, open and compare named versions', versionPanel), big('💾', 'Export', 'STL, 3MF, STEP, DXF, drawings and pictures', (e) => labs.exportMenu(e.currentTarget)));
    els.body = h('div', { class: 'cad-body' }); els.stage = h('div', { class: 'cad-stage' });
    els.body.addEventListener('focusout', () => setTimeout(() => { if (els.late) drawPanels(); }, 0));
    const dock = h('div', { class: 'cad-dock' }, h('div', { class: 'cad-tabs' }, ...[['design', '🧱', 'Design', 'Parts, sizes and steps'], ['checks', '✅', 'Checks', 'Will it print, and does everything fit'], ['strength', '💪', 'Strength', 'Where it bends or breaks'], ['motion', '🎬', 'Motion', 'Joints, motors and gravity'], ['make', '🔨', 'Build', 'Parts list, build steps, drawings and printing']].map(([k, i, t, tip]) => h('button', { 'data-tab': k, title: tip, onclick: () => setTab(k) }, h('span', {}, i), t))), els.body);
    dock.style.width = (Number(localStorage.getItem('ec_cad_dock')) || 340) + 'px';
    const split = h('div', { class: 'vsplit', title: 'Drag to resize · double-click for the default size' });
    U.dragWidth(split, dock, 'ec_cad_dock', 240, 340);
    els.banner = h('div', { class: 'cad-banner hidden', role: 'status' }); els.hint = h('div', { class: 'cad-hint' }); els.status = h('div', { class: 'cad-status' }, 'Starting the 3D engine…');
    els.empty = h('div', { class: 'cad-empty' }, h('h2', {}, 'Tell the copilot what you want to make'), h('div', { class: 'cad-row' }, h('button', { class: 'action primary', onclick: () => ctx.focusChat() }, '💬 Describe a part'), h('button', { class: 'action', onclick: () => caseDialog() }, '📦 Case for my board'), h('button', { class: 'action', onclick: () => openFile() }, '📂 Or open a 3D file')));
    const slide = (name, max, f, tip) => h('label', { class: 'cad-slide', title: tip }, h('span', {}, name), h('input', { type: 'range', min: 0, max, value: 0, oninput: (e) => f(Number(e.target.value), e.target) }));
    let axis = 1;
    const cut = (v) => { const b = sc.bounds(); if (!v || b.isEmpty()) return sc.setSection({ on: false }); const lo = b.min.toArray()[axis] - 0.01, hi = b.max.toArray()[axis] + 0.01; sc.setSection({ on: true, axis, flip: axis !== 2, at: axis !== 2 ? lo + ((hi - lo) * v) / 100 : hi - ((hi - lo) * v) / 100 }); };
    const secIn = slide('Section', 100, cut, 'Slice the model open to look inside');
    const ax = h('button', { class: 'mini', title: 'Slice from the front, the side or the top', onclick: () => { axis = { 1: 0, 0: 2, 2: 1 }[axis]; ax.textContent = { 1: 'Front', 0: 'Side', 2: 'Top' }[axis]; cut(Number(secIn.querySelector('input').value)); } }, 'Front');
    secIn.append(ax);
    els.stage.append(els.banner, els.empty, h('div', { class: 'cad-sliders' }, secIn, slide('Explode', 100, (v) => sc.setExplode(v / 100), 'Pull the parts away from each other'), h('div', { class: 'cad-slide' }, h('label', { class: 'cad-check', title: 'Show the circuit board inside the case' }, h('input', { type: 'checkbox', checked: true, onchange: (e) => sc.showBoard(e.target.checked) }), 'Board'), h('label', { class: 'cad-check', title: 'Show pinned comments' }, els.comments = h('input', { type: 'checkbox', checked: true, onchange: () => marks() }), 'Comments'))),
      h('div', { class: 'cad-tools', role: 'toolbar', 'aria-label': 'Tools' }, ...[['select', '⮝', 'Select', 'Select faces, edges and parts (V)'], ['measure', '📏', 'Measure', 'Distances, angles, radius and wall thickness (M)'], ['move', '✥', 'Move', 'Move and turn a part (G)'], ['change', '✏', 'Change', 'Click something, then say what to change (C)'], ['comment', '📌', 'Comment', 'Pin a comment to the model']].map(([k, i, t, tip]) => h('button', { 'data-tool': k, class: k === 'select' ? 'on' : '', title: tip, onclick: () => setTool(k) }, h('span', {}, i), t)), h('button', { 'data-tool': 'draw', title: 'Draw on the picture and send it to the chat', onclick: drawOnModel }, h('span', {}, '🖍'), 'Draw')),
      h('div', { class: 'cad-foot' }, els.status, h('span', { class: 'grow' }), els.hint));
    root = h('div', { class: 'cad' }, top, h('div', { class: 'cad-mid' }, dock, split, els.stage));
    host.replaceChildren(root);
    els.stage.addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); els.stage.classList.add('dropping'); } });
    els.stage.addEventListener('dragleave', () => els.stage.classList.remove('dropping'));
    els.stage.addEventListener('drop', async (e) => { els.stage.classList.remove('dropping'); const f = e.dataTransfer.files[0]; if (!f) return; e.preventDefault(); e.stopPropagation(); takeFile(f.name.replace(/[^\w.() -]/g, '_'), b64(new Uint8Array(await f.arrayBuffer()))); });
  }
  function setTab(t) { tab = t; if (labs) labs.tab(t); drawPanels(); marks(); }
  function keys(e) {
    if (!isActive() || document.querySelector('.modal-overlay')) return;
    if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName) && e.target.type !== 'range' && e.target.type !== 'checkbox' || e.target.isContentEditable) return;
    const k = e.key.toLowerCase(), c = e.ctrlKey || e.metaKey;
    if (c && k === 'z') (e.shiftKey ? redoOne : undoOne)(); else if (c && k === 'y') redoOne(); else if (c && k === 'd') duplicate(); else if (c && k === 's') { dirty = true; save().then(() => ctx.toast('Design saved', 1500)); }
    else if (c || e.altKey) return;
    else if (k === 'v') setTool('select'); else if (k === 'm') setTool('measure'); else if (k === 'g') setTool('move'); else if (k === 'c') setTool('change');
    else if (k === 'escape') { if (preview) clearPreview(true); else if (tool !== 'select') setTool('select'); else select([]); }
    else if ((k === 'delete' || k === 'backspace') && picked()) removePart(picked().id);
    else return;
    e.preventDefault(); e.stopPropagation();
  }
  const isActive = () => !!(root && root.offsetParent);

  async function init(host, context) {
    ctx = context;
    buildFrame(host);
    geo = client('cad/worker.js'); calc = client('cad/calc-worker.js');
    ready = (async () => {
      sc = await window.ElectriCADScene3D.create(els.stage, { onClick: clicked, onHover: hover, onLeave: () => sc.setHover(null), onMenu: rightClick, onFrame: (dt) => labs && labs.frame(dt), onDouble: (e) => { const q = sc.pick(e); if (!q) return false; sc.focus(q.point, 90); return true; } });
      sc.setTheme(document.body.classList.contains('light'));
      new MutationObserver(() => sc.setTheme(document.body.classList.contains('light'))).observe(document.body, { attributes: true, attributeFilter: ['class'] });
      labs = window.ElectriCADLabs3D.create({ get doc() { return doc; }, get sc() { return sc; }, get info() { return info; }, get sel() { return sel; }, get stage() { return els.stage; }, get tool() { return tool; }, get board() { return boardSpec; }, get tabNow() { return tab; }, ctx, geo, calc, client, edit, editPart, commit, part, target, mass, boardAt, boardBodies, boardModelShown: () => sc.boardShown(), propose, acceptPreview, clearPreview, panels, marks, status, totals, setTool, select, join, b64, fileOf, isActive });
      setTool('select');
      document.addEventListener('keydown', keys, true);
      const first = geo('init');
      loadedFor = undefined; await load();
      first.catch((e) => { status('⚠ ' + e.message); ctx.toast(e.message, 6000); });
    })();
    return ready.catch((e) => { status('⚠ ' + e.message); throw e; });
  }
  return {
    init, isActive, propose, acceptPreview, clearPreview: () => clearPreview(true), contextInfo, undo: () => undoOne(), redo: () => redoOne(),
    onShow: () => { if (ready) ready.then(() => { sc.redraw(); load(); showBoard(); }).catch(() => {}); },
    onProjectChange: () => { if (ready) return ready.then(load); },
    async flushSave() { if (ready) { await ready.catch(() => {}); await save(); } },
    hasPreview: (p) => preview === p, onPreviewDone: (p, f) => { if (preview === p) p.onDone = f; },
    selectionLabel: () => (isActive() && sel.length ? selText(true) : ''),
    picture: (w, hh) => sc && sc.picture(w || 900, hh || 640, 'home', { jpeg: true }),
    caseFor: (id) => ready.then(() => caseDialog(id)), hasDesign: () => !!doc.parts.length, target: () => { const p = target(); return p ? p.name : ''; },
    openFile: (p) => ready.then(() => openFile(p)), export: () => labs && labs.exportAll(), hasSpot: () => !!(target() && spot(target())), strengthen: () => labs.strengthen(),
    _state: () => ({ doc, info, sel, preview, sc, labs, undo, busy: building }), _commit: commit
  };
})();
