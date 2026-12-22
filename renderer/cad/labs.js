// The Checks, Strength, Motion and Build panels of the 3D workspace, and
// every export. Numbers from here are estimates and say so.
window.ElectriCADLabs3D = (() => {
  'use strict';
  function create(app) {
    const M = window.ElectriCADModel3D, C = window.ElectriCADBoardCase, X = window.ElectriCADMesh3D, S = window.ElectriCADStress3D, Mo = window.ElectriCADMotion3D, E = window.ElectriCADExport3D, U = window.ElectriCADCadUi;
    const { h, n2, field, pick: choose, time } = U, toast = (t, ms) => app.ctx.toast(t, ms || 3000);
    const store = (k, d) => { try { const v = JSON.parse(localStorage.getItem('ec_cad_' + k)); return v == null ? d : v; } catch (e) { return d; } }, keep = (k, v) => localStorage.setItem('ec_cad_' + k, JSON.stringify(v));
    const printer = Object.assign({ bed: [220, 220, 250], nozzle: 0.4, angle: 45 }, store('printer', {}));
    const mat = (p) => M.MATERIALS[p.material], mesh = (id) => app.info[id] && app.info[id].mesh, plain = (m) => ({ positions: m.positions, indices: m.indices });
    const on = () => app.doc.parts.filter((p) => p.visible && mesh(p.id) && !app.info[p.id].error);
    const bodyOf = (p) => { const m = app.info[p.id].measures; return { mass: app.mass(p) / 1000, center: m.centroid }; };
    let stamp = 0;                            // rises with every change, so late answers are dropped

    // ---- checks -------------------------------------------------------------------------
    let list = [], checking = false, checkedAt = -1, checkT = null, painted = null;
    const add = (l, sev, message, at, part, extra) => l.push(Object.assign({ sev, message, at, part }, extra));
    function plugBoxes() {
      const s = app.board;
      if (!s) return [];
      const at = app.boardAt();
      return C.openings(s).map((q) => {
        const p = q.part, z = C.PLUGS[p.plug], w = z ? Math.max(z[0], 1) : q.w, ph = z ? z[1] : p.h, mid = p.side === 'bottom' ? at[2] - p.h / 2 : at[2] + s.t + p.h / 2, b = p.box, L = 18, g = 0.05;
        const box = { left: [b[0] - L, q.mid - w / 2, b[0] - g, q.mid + w / 2], right: [b[2] + g, q.mid - w / 2, b[2] + L, q.mid + w / 2], front: [q.mid - w / 2, b[1] - L, q.mid + w / 2, b[1] - g], back: [q.mid - w / 2, b[3] + g, q.mid + w / 2, b[3] + L] }[q.side];
        return { name: p.name, box: [box[0] + at[0], box[1] + at[1], box[2] + at[0], box[3] + at[1]], z: mid - ph / 2, h: ph };
      });
    }
    const holder = () => { const z = app.boardAt()[2], l = on().filter((p) => app.info[p.id].measures.bounds.min[2] < z - 0.5 && !/clip/.test(p.id)); return l.length ? l.sort((a, b) => app.info[b.id].measures.volume - app.info[a.id].measures.volume).find((p) => p.id === 'base') || l[0] : null; };
    async function check() {
      if (checking) return;
      checking = true; const mine = stamp, l = [], parts = on(), bodies = app.boardBodies();
      app.panels();
      for (const p of app.doc.parts) { const i = app.info[p.id]; if (i && i.error) add(l, 'bad', `${p.name}: ${i.error}`, i.measures && i.measures.centroid, p.id); }
      try {
        for (const p of parts) {
          const m = app.info[p.id].measures;
          if (m.solids > 1) add(l, 'warn', `${p.name} is ${m.solids} separate pieces`, m.centroid, p.id);
          if (!mat(p).sheet) {
            const R = E.layFlat(mesh(p.id), app.info[p.id].faces).R, s = X.bounds(E.moved(mesh(p.id), R)), d = s.max.map((x, i) => x - s.min[i]), b = printer.bed;
            if (!((d[0] <= b[0] && d[1] <= b[1]) || (d[0] <= b[1] && d[1] <= b[0])) || d[2] > b[2]) add(l, 'bad', `${p.name} is too big for the printer: ${d.map((x) => n2(x, 1)).join(' × ')} mm on a ${b.join(' × ')} mm bed`, m.centroid, p.id);
          }
        }
        const cl = await app.geo('clash', { doc: app.doc, bodies: app.boardModelShown() ? bodies : [] });
        for (const c of cl) add(l, 'bad', `${c.aName} and ${c.bName || 'the board'} overlap by ${n2(c.volume, 1)} mm³`, c.at, c.a);
        if (app.board && holder()) {
          const f = await app.geo('fit', { doc: app.doc, holder: holder().id, bodies, plugs: plugBoxes() });
          for (const q of f) add(l, 'bad', q.kind === 'drop' ? `${q.name} catches on ${q.partName} when the board is lowered in` : `A plug cannot reach ${q.name}: ${q.partName} is in the way`, q.at, q.part);
          if (!f.length) add(l, 'ok', 'The board goes in, and a cable reaches every socket');
        }
        const pr = parts.filter((p) => !mat(p).sheet), r = pr.length ? await app.calc('checks', { nozzle: printer.nozzle, angle: printer.angle, parts: pr.map((p) => ({ id: p.id, mesh: plain(E.moved(mesh(p.id), E.layFlat(mesh(p.id), app.info[p.id].faces).R)) })) }) : [];
        const mid = (id, t) => { const m = mesh(id), a = m.indices[t * 3] * 3; return [m.positions[a], m.positions[a + 1], m.positions[a + 2]]; };
        for (const q of r) {
          const p = app.part(q.id); if (!p) continue;
          if (q.thin.min != null && q.thin.min < printer.nozzle * 2 - 1e-3) add(l, q.thin.min < printer.nozzle ? 'bad' : 'warn', `${p.name} has walls ${n2(q.thin.min)} mm thin. A ${printer.nozzle} mm nozzle wants at least ${n2(printer.nozzle * 2)} mm`, mid(q.id, q.thin.tris[0]), p.id, { tris: q.thin.tris, color: 0xff5c5c });
          if (q.hang.area > 40) add(l, 'info', `${p.name} has ${n2(q.hang.area / 100, 1)} cm² of overhang steeper than ${printer.angle}°, laid flat. It may need support`, mid(q.id, q.hang.tris[0]), p.id, { tris: q.hang.tris, color: 0xffa500 });
        }
        for (const t of torques()) if (t.use > 0.7) add(l, t.use > 1 ? 'bad' : 'warn', `${t.name}: needs ${n2(t.need, 0)} ${t.unit}, ${Math.round(t.use * 100)}% of what the ${t.motor.name} gives`, t.at, t.part);
        for (const w of heat().warn) add(l, 'warn', w.message, w.at);
      } catch (e) { if (!e.stopped) add(l, 'bad', e.message); }
      checking = false;
      if (mine === stamp) { list = l; checkedAt = stamp; painted = null; app.marks(); } else if (app.tabNow === 'checks') soon();
      app.panels();
    }
    const soon = () => { clearTimeout(checkT); checkT = setTimeout(check, 700); };
    function checksTab(box) {
      const num = (label, get, set, tip) => h('div', { class: 'cad-f' }, h('label', { title: tip || '' }, label), field({ value: get(), set: (v) => { const x = Number(v); if (!(x > 0)) return toast('That must be more than zero'); set(x); keep('printer', printer); stamp++; soon(); } }));
      const real = list.filter((q) => q.sev !== 'ok').length;
      box.replaceChildren(h('div', { class: 'cad-row' }, h('b', {}, checking ? 'Checking…' : checkedAt !== stamp ? 'Waiting for the design to settle…' : real ? `${real} thing${real === 1 ? '' : 's'} to look at` : app.doc.parts.length ? '✓ Nothing wrong found' : 'Nothing to check yet'), h('span', { class: 'grow' }), h('button', { class: 'mini', onclick: check, disabled: checking }, '⟳ Check again')),
        ...list.map((q) => h('button', { class: 'cad-prob ' + q.sev + (painted === q ? ' on' : ''), title: q.at ? 'Show it in the view' : '', onclick: () => { painted = painted === q ? null : q; if (q.part && app.part(q.part)) app.select([{ part: q.part }]); if (q.at) app.sc.focus(q.at, 80); app.marks(); app.panels(); } }, { bad: '⛔', warn: '⚠', info: 'ℹ', ok: '✓' }[q.sev] + ' ' + q.message)),
        U.section('printer', 'My printer', h('div', {}, num('Bed length', () => printer.bed[0], (v) => { printer.bed[0] = v; }), num('Bed width', () => printer.bed[1], (v) => { printer.bed[1] = v; }), num('Print height', () => printer.bed[2], (v) => { printer.bed[2] = v; }), num('Nozzle', () => printer.nozzle, (v) => { printer.nozzle = v; }), num('Overhang limit°', () => printer.angle, (v) => { printer.angle = v; }, 'Steeper than this usually needs support'))));
      if (checkedAt !== stamp && !checking) soon();
    }

    // ---- strength --------------------------------------------------------------------------
    const load = Object.assign({ force: 20, dir: 'down', mode: 'force', drop: 1000, torque: 0.5 }, store('load', {}));
    let held = [], loaded = [], picking = null, solved = null, solving = null, boost = 1, last = null;
    const faceName = (s) => { const p = app.part(s.part), f = app.info[s.part] && app.info[s.part].faces[s.face]; return p && f ? `${p.name}: ${f.type === 'plane' ? 'flat' : f.type} face, ${n2(f.area, 0)} mm²` : 'gone'; };
    const alive = (l) => l.filter((s) => app.info[s.part] && app.info[s.part].faces[s.face]);
    const tris = (l, id) => { const m = mesh(id), o = []; for (const s of l) if (s.part === id) for (const r of m.faceRanges) if (r.id === s.face) for (let k = r.start / 3; k < (r.start + r.count) / 3; k++) o.push(k); return o; };
    const heat3 = (t) => { const x = Math.max(0, Math.min(1, t)), s = [[0.16, 0.42, 0.85], [0.1, 0.72, 0.75], [0.3, 0.8, 0.35], [0.98, 0.82, 0.2], [0.93, 0.22, 0.16]], k = Math.min(3, Math.floor(x * 4)), f = x * 4 - k; return s[k].map((a, i) => { const c = a + (s[k + 1][i] - a) * f; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }); };
    function paintField() {
      for (const p of app.doc.parts) if (!solved || solved.part !== p.id || app.tabNow !== 'strength') app.sc.setField(p.id, null);
      if (!solved || app.tabNow !== 'strength' || !mesh(solved.part)) return;
      const n = solved.usage.length, c = new Float32Array(n * 3), top = Math.max(solved.use, 1e-6), scale = top > 1 ? 1 : top;
      for (let i = 0; i < n; i++) c.set(heat3(solved.usage[i] / scale), i * 3);
      const b = app.info[solved.part].measures.bounds, big = Math.max(...b.max.map((x, i) => x - b.min[i]));
      solved.auto = solved.bend > 1e-9 ? (big * 0.08) / solved.bend : 0;
      app.sc.setField(solved.part, { colors: c, move: solved.move, scale: solved.auto * boost });
    }
    async function runStress() {
      const p = app.target(); if (!p || !mesh(p.id)) return toast('Pick the part to test first');
      held = alive(held); loaded = alive(loaded);
      const m = mesh(p.id), b = app.info[p.id].measures.bounds;
      let hold = tris(held, p.id);
      const drop = load.mode === 'drop';
      if (!hold.length && !drop) return toast('Choose where the part is held first');
      if (!hold.length) { for (let t = 0; t < m.indices.length / 3; t++) { const q = X.normalOf(m, t); if (q.at[2] < b.min[2] + 0.05) hold.push(t); } }
      const push = tris(loaded, p.id), w = drop ? 0 : load.force;
      if (load.mode === 'force' && !push.length) return toast('Choose where the load pushes first');
      let d = { down: [0, 0, -1], up: [0, 0, 1], left: [-1, 0, 0], right: [1, 0, 0], front: [0, -1, 0], back: [0, 1, 0] }[load.dir];
      if (load.dir === 'in') { const f = loaded.find((s) => s.part === p.id); d = app.info[p.id].faces[f.face].normal.map((x) => -x); }
      const g = drop ? S.dropLoad(load.drop) : 1, mine = stamp;
      solving = { t: 0 }; app.panels();
      try {
        const r = await app.calc('stress', { mesh: plain(m), held: hold, loaded: load.mode === 'force' ? push : [], force: d.map((x) => x * w), accel: load.mode === 'force' ? [0, 0, 0] : [0, 0, -9.81 * g], material: mat(p), volume: app.info[p.id].measures.volume, budget: 38000 }, (t) => { if (solving) { solving.t = t; const e = document.getElementById('cadStressBar'); if (e) e.value = t; } });
        solving = null;
        if (mine !== stamp) { toast('The design changed while it was being tested. Run it again.'); return app.panels(); }
        solved = Object.assign(r, { part: p.id, name: p.name, material: mat(p).name, load: drop ? `a ${n2(load.drop / 1000)} m drop (about ${n2(g, 0)} g)` : load.mode === 'weight' ? 'its own weight' : `${n2(load.force)} N ${load.dir === 'in' ? 'into the face' : load.dir}`, key: app.info[p.id].key });
        last = { safety: r.safety, bend: r.bend, part: p.name }; app.sc.setExplode(0); paintField(); app.marks();
      } catch (e) { solving = null; if (!e.stopped) toast(e.message, 5000); }
      app.panels();
    }
    // changes worth trying, each shown as a preview first
    function fixes() {
      const p = app.part(solved.part), out = [];
      if (!p) return out;
      const text = JSON.stringify(p.steps);
      for (const [k, v] of Object.entries(app.doc.params)) if (/wall|thick|floor_t|lid_t/i.test(k) && typeof v.value === 'number' && new RegExp('"(size|h|r|t|wall|thick|depth|d)":(\\[[^\\]]*|"[^"]*)\\b' + k + '\\b').test(text)) out.push({ text: `${v.label || k} from ${v.value} to ${n2(v.value * 1.35, 1)} mm`, change: { summary: 'Thicker ' + (v.label || k).toLowerCase(), params: { [k]: { value: +(v.value * 1.35).toFixed(1), max: Math.max(v.max || 0, v.value * 2) } } } });
      const ed = app.info[p.id].edges.filter((e) => solved.useAt && e.type === 'line' && e.length > 3).sort((a, b) => Math.hypot(...a.mid.map((x, i) => x - solved.useAt[i])) - Math.hypot(...b.mid.map((x, i) => x - solved.useAt[i])))[0];
      if (ed && !p.pos.some(Boolean) && !p.rot.some(Boolean)) out.push({ text: 'Round the edge nearest the worst spot, 1.5 mm', change: { summary: 'Rounded edge at the worst spot', addSteps: [{ part: p.id, steps: [{ op: 'fillet', r: 1.5, edges: { near: ed.mid } }] }] } });
      const now = mat(p), better = Object.entries(M.MATERIALS).filter(([k, m]) => k !== p.material && !!m.print === !!now.print && Math.min(m.yield, m.yield * m.layer) > Math.min(now.yield, now.yield * now.layer) * 1.05).sort((a, b) => b[1].yield * b[1].layer - a[1].yield * a[1].layer)[0];
      if (better) out.push({ text: `Print it in ${better[1].name}`, change: { summary: `${p.name} in ${better[1].name}`, parts: [{ id: p.id, material: better[0] }] } });
      return out;
    }
    function strengthTab(box) {
      const p = app.target(); held = alive(held); loaded = alive(loaded);
      const picker = (name, l, k) => h('div', {}, h('div', { class: 'cad-row' }, h('button', { class: 'action' + (picking === k ? ' primary' : ''), onclick: () => { picking = picking === k ? null : k; if (picking) app.setTool('pick'); else app.setTool('select'); app.panels(); } }, picking === k ? '✓ Done picking' : name), l.length ? h('button', { class: 'mini', onclick: () => { l.length = 0; app.marks(); app.panels(); } }, 'Clear') : ''), ...l.map((s) => h('div', { class: 'dim2' }, '• ' + faceName(s))));
      const row = (a, ...b) => h('div', { class: 'cad-f' }, h('label', {}, a), ...b), set = (k) => (v) => { load[k] = typeof load[k] === 'number' ? Number(v) || load[k] : v; keep('load', load); app.panels(); };
      const r = solved && solved.part && app.part(solved.part) ? solved : null, old = r && app.info[r.part] && app.info[r.part].key !== r.key;
      const verdict = r && (r.safety >= 2 ? ['ok', 'Strong enough, with room to spare'] : r.safety >= 1.2 ? ['warn', 'Holds, but close to its limit'] : ['bad', 'Likely to break or bend for good']);
      const kids = [h('p', { class: 'dim2' }, p ? `Testing ${p.name}, ${mat(p).name}.` : 'Pick a part to test.'), row('Test', choose([['force', 'A push or a hanging load'], ['weight', 'Its own weight'], ['drop', 'A drop on the floor']], load.mode, set('mode'))),
        picker('📌 Where it is held', held, 'held')];
      if (load.mode === 'force') kids.push(picker('⬇ Where the load is', loaded, 'loaded'), row('Force in newtons', field({ value: load.force, title: '10 N is about 1 kg', set: set('force') })), h('p', { class: 'dim2' }, `About ${n2(load.force / 9.81)} kg`), row('Pushes', choose([['down', 'Down'], ['up', 'Up'], ['left', 'Left'], ['right', 'Right'], ['front', 'To the front'], ['back', 'To the back'], ['in', 'Into the face']], load.dir, set('dir'))));
      if (load.mode === 'drop') kids.push(row('Drop height mm', field({ value: load.drop, set: set('drop') })), h('p', { class: 'dim2' }, 'Lands on its lowest face unless you pick held places.'));
      kids.push(solving ? h('div', { class: 'cad-row' }, h('progress', { id: 'cadStressBar', max: 1, value: solving.t }), h('button', { class: 'mini', onclick: () => { app.calc.stop(); solving = null; app.panels(); } }, 'Stop')) : h('button', { class: 'action primary', onclick: runStress, disabled: !p }, '💪 Test it'));
      if (r) {
        kids.push(h('div', { class: 'cad-result ' + verdict[0] }, h('b', {}, verdict[1]), h('div', {}, `Safety factor ${r.safety > 99 ? 'over 99' : n2(r.safety, 1)}× under ${r.load}`), h('div', {}, `Bends ${n2(r.bend, r.bend < 0.1 ? 3 : 2)} mm at most · worst stress ${n2(r.maxStress, 1)} MPa`), old ? h('div', {}, '⚠ The part changed since this test') : '', r.coarse ? h('div', {}, '⚠ The walls are thin for this test, so treat it as rough') : '', r.converged === false ? h('div', {}, '⚠ The sum did not settle. Is the held place attached to the rest?') : ''),
          h('div', { class: 'cad-legend' }, h('span', {}, 'Relaxed'), h('i'), h('span', {}, r.use > 1 ? 'Breaking' : 'Most loaded, ' + Math.round(r.use * 100) + '% of its strength')),
          row('Show bending', h('input', { type: 'range', min: 0, max: 3, step: 0.05, value: boost, 'data-live': '1', oninput: (e) => { boost = Number(e.target.value); paintField(); } })), h('p', { class: 'dim2' }, `Bending is drawn ${n2(r.auto * boost, 0)}× larger than real.`),
          h('div', { class: 'cad-row wrap' }, h('button', { class: 'mini', onclick: stressReport }, '📄 Save a report'), h('button', { class: 'mini', onclick: () => { solved = null; paintField(); app.marks(); app.panels(); } }, 'Clear the colours')),
          h('h4', {}, 'Try a fix'), ...fixes().map((f) => h('button', { class: 'cad-prob info', title: 'Shows a preview first', onclick: () => app.propose(f.change).then((q) => q.errors.length && toast(q.errors[0], 5000)) }, '🔧 ' + f.text)), h('button', { class: 'cad-prob info', onclick: strengthen }, '💬 Ask the copilot to make it stronger'));
      }
      kids.push(U.section('screws', 'Screw tightening', screwBox()), U.section('snap', 'Snap-fit clip', snapBox()), U.section('heat', 'Heat inside the case', heatBox()), h('p', { class: 'dim2' }, 'These are estimates. They assume solid plastic of typical quality: the inside fill of a print, its layers and its age all make it weaker. Do not rely on them for anything that could hurt someone.'));
      box.replaceChildren(...kids);
    }
    function screwBox() {
      const used = [...new Set(app.doc.parts.flatMap((p) => p.steps.filter((s) => s.op === 'hole' && M.SCREWS[s.screw]).map((s) => s.screw + '|' + p.material)))];
      return h('div', {}, h('div', { class: 'cad-f' }, h('label', {}, 'Torque in N·m'), field({ value: load.torque, title: 'Fingertip tight with a small screwdriver is about 0.3 to 0.6', set: (v) => { load.torque = Number(v) || load.torque; keep('load', load); app.panels(); } })), ...(used.length ? used.map((k) => { const [s, m] = k.split('|'), q = M.SCREWS[s], r = S.screwLoad(load.torque, q.d, q.head, M.MATERIALS[m].yield); return h('div', { class: 'cad-prob ' + (r.use > 1 ? 'bad' : r.use > 0.6 ? 'warn' : 'ok') }, `${s} in ${M.MATERIALS[m].name}: pulls ${n2(r.force, 0)} N, ${Math.round(r.use * 100)}% of what the plastic under the head takes`); }) : [h('p', { class: 'dim2' }, 'No screw holes in this design.')]));
    }
    const clip = Object.assign({ length: 12, thickness: 1.6, width: 6, bend: 0.8 }, store('clip', {}));
    function snapBox() {
      const p = app.target() || app.doc.parts[0], m = p ? mat(p) : M.MATERIALS.pla, r = S.snapFit(Object.assign({ material: m }, clip)), f = (k, t) => h('div', { class: 'cad-f' }, h('label', {}, t), field({ value: clip[k], set: (v) => { if (Number(v) > 0) clip[k] = Number(v); keep('clip', clip); app.panels(); } }));
      return h('div', {}, f('length', 'Arm length'), f('thickness', 'Arm thickness'), f('width', 'Arm width'), f('bend', 'Hook depth'), h('div', { class: 'cad-prob ' + (r.use > 1 ? 'bad' : r.use > 0.7 ? 'warn' : 'ok') }, `${m.name}: stretches ${n2(r.strain * 100, 1)}%, ${Math.round(r.use * 100)}% of its limit. Needs ${n2(r.force, 1)} N to click.${r.use > 0.7 ? ` An arm ${n2(r.bestLength, 0)} mm long would last.` : ''}`));
    }
    function heat() {
      const w = app.ctx.wiring ? app.ctx.wiring() : null, out = { watts: 0, warn: [], live: !!(w && w.running), parts: [] };
      if (!w || !w.running) return out;
      out.parts = w.power.filter((q) => q.power > 0.02); out.watts = out.parts.reduce((a, q) => a + q.power, 0);
      const shell = on(); if (!shell.length || !app.doc.board) return out;
      const lo = [0, 1, 2].map((i) => Math.min(...shell.map((p) => app.info[p.id].measures.bounds.min[i]))), s = [0, 1, 2].map((i) => Math.max(...shell.map((p) => app.info[p.id].measures.bounds.max[i])) - lo[i]);
      let vent = 0;
      const vars = M.paramValues(app.doc.params), area = (l) => (l.c ? Math.PI * l.r * l.r : Math.abs(l.pts.reduce((a, q, i) => { const n = l.pts[(i + 1) % l.pts.length]; return a + q[0] * n[1] - n[0] * q[1]; }, 0)) / 2);
      for (const p of shell) for (const q of M.resolvePart(app.doc, p, vars).steps) if (q.op === 'vents') vent += M.ventLoops(q).reduce((a, l) => a + area(l), 0) * M.copies(q.repeat).length;
      const r = S.caseHeat({ watts: out.watts, area: 2 * (s[0] * s[1] + s[1] * s[2] + s[0] * s[2]), ventArea: vent });
      out.air = r.air; out.rise = r.rise; out.vent = vent;
      const soft = shell.map((p) => [p, mat(p).max]).sort((a, b) => a[1] - b[1])[0];
      if (r.air > soft[1] - 10) out.warn.push({ message: `The air inside may reach ${n2(r.air, 0)} °C. ${soft[0].name} is ${mat(soft[0]).name}, which softens near ${soft[1]} °C` });
      const at = app.boardAt();
      for (const q of (app.board && app.board.parts) || []) {
        const e = q.uid != null && out.parts.find((z) => String(z.uid) === String(q.uid)); if (!e) continue;
        const t = S.partHeat({ watts: e.power, area: 2 * ((q.box[2] - q.box[0]) + (q.box[3] - q.box[1])) * q.h + (q.box[2] - q.box[0]) * (q.box[3] - q.box[1]), air: r.air }), c = [(q.box[0] + q.box[2]) / 2 + at[0], (q.box[1] + q.box[3]) / 2 + at[1], at[2] + app.board.t + q.h];
        for (const p of shell) { const m = mesh(p.id), T = m.tree || (m.tree = X.tree(m)); for (const d of [[0, 0, 1], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]]) { const k = X.cast(T, c, d, 1e-3), half = d[2] ? 0 : (d[0] ? q.box[2] - q.box[0] : q.box[3] - q.box[1]) / 2; if (k && k.t - half < 4 && t > mat(p).max) { out.warn.push({ message: `${q.name} may reach ${n2(t, 0)} °C, ${n2(Math.max(0, k.t - half), 1)} mm from ${p.name}, which softens near ${mat(p).max} °C`, at: c }); break; } } }
      }
      return out;
    }
    function heatBox() {
      const q = heat();
      if (!q.live) return h('p', { class: 'dim2' }, 'Run the circuit simulator on the Wiring tab, and the heat of every part is used here.');
      return h('div', {}, h('p', {}, `The circuit turns ${n2(q.watts)} W into heat.` + (q.air ? ` The air inside may reach about ${n2(q.air, 0)} °C in a 25 °C room, with ${n2(q.vent / 100, 1)} cm² of vents.` : ' Make a case to estimate the temperature.')), ...q.warn.map((w) => h('div', { class: 'cad-prob warn' }, '⚠ ' + w.message)), ...q.parts.slice(0, 6).map((p) => h('div', { class: 'dim2' }, `${p.name}: ${n2(p.power * 1000, 0)} mW`)));
    }
    async function stressReport() {
      const r = solved, p = app.part(r.part), pic = (v) => app.sc.picture(900, 600, v, { white: true, floor: false, board: false, show: [r.part], jpeg: true });
      const html = `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><title>${U.esc(app.doc.name)}: strength estimate</title><style>body{font:16px/1.5 "Segoe UI",system-ui,sans-serif;max-width:900px;margin:32px auto;padding:0 20px;color:#1b1f24}img{width:49%}td,th{padding:6px 10px;border-bottom:1px solid #d5dae0;text-align:left}.n{background:#fff4d6;padding:10px 14px;border-radius:8px}</style><h1>${U.esc(p.name)}: strength estimate</h1><p>${U.esc(app.doc.name)} · ${new Date().toLocaleString()}</p><p class="n"><b>Estimate only.</b> It assumes solid ${U.esc(r.material)} with typical published strength. Real prints are weaker where they are sparsely filled and between layers. Test the real part before you rely on it.</p><p><img src="${pic('home')}" alt="Stress colours"><img src="${pic('front')}" alt="From the front"></p><table><tr><th>Load</th><td>${U.esc(r.load)}</td></tr><tr><th>Held at</th><td>${held.filter((s) => s.part === r.part).map((s) => U.esc(faceName(s))).join('<br>') || 'its lowest face'}</td></tr><tr><th>Safety factor</th><td>${n2(r.safety, 1)}</td></tr><tr><th>Largest bending</th><td>${n2(r.bend, 3)} mm (drawn ${n2(r.auto * boost, 0)}× larger)</td></tr><tr><th>Largest stress</th><td>${n2(r.maxStress, 1)} MPa</td></tr><tr><th>Worst spot</th><td>${r.useAt ? r.useAt.map((x) => n2(x, 1)).join(', ') + ' mm' : ''}</td></tr><tr><th>Method</th><td>${r.elements} cubes of ${n2(r.cube, 2)} mm, linear elastic, weaker between printed layers</td></tr></table></html>`;
      saveText('strength-' + p.id + '.html', html, 'Web page', 'html');
    }
    const stressText = () => (solved && app.part(solved.part) ? `${solved.name} (${solved.material}) under ${solved.load}: safety factor ${n2(solved.safety, 1)}, bends ${n2(solved.bend, 3)} mm, worst at ${JSON.stringify((solved.useAt || []).map((x) => +x.toFixed(1)))}, max stress ${n2(solved.maxStress, 1)} MPa` : '');
    const strengthen = () => app.ctx.ask(solved ? 'Make the design stronger where the stress estimate is worst, without changing how it fits the board. Add ribs, thicker walls or rounded inside corners, and say what you expect it to do.' : 'Make this design stronger: find its weakest spots (thin walls, sharp inside corners, long unsupported spans) and reinforce them without changing how it fits.');

    // ---- motion ---------------------------------------------------------------------------------
    let q = {}, joint = null, phys = null, play = null, hits = [], range = {}, tip = store('tip', {});
    // joints with their sums worked out
    function rdoc() { let v = {}; try { v = M.paramValues(app.doc.params); } catch (e) { /* shown elsewhere */ } const r = (x, d) => { try { return x == null ? d : M.resolve(x, v); } catch (e) { return d; } }; return Object.assign({}, app.doc, { joints: app.doc.joints.map((j) => Object.assign({}, j, { at: r(j.at, [0, 0, 0]), axis: r(j.axis, [0, 0, 1]), min: r(j.min), max: r(j.max) }, j.with ? { with: { joint: j.with.joint, ratio: r(j.with.ratio, 0) } } : {})) }); }
    const rj = (id) => rdoc().joints.find((j) => j.id === id);
    const showPose = () => { app.sc.setPoses(app.tabNow === 'motion' || play ? Mo.pose(rdoc(), q) : null); jointGizmo(); };
    function moves() {
      const d = rdoc(), { by } = Mo.chain(d), out = {};
      const all = Mo.coupled(d, q);
      for (const p of d.parts) { const l = []; for (let j = by[p.id]; j; j = by[j.a]) { const v = all[j.id] || 0; if (v && j.type !== 'fixed') l.push(j.type === 'slider' ? { slide: ((u) => u.map((x) => x * v))(j.axis.map((x) => x / Math.hypot(...j.axis))) } : { deg: v, axis: j.axis, at: j.at }); if (!j.a || j.a === 'ground') break; } out[p.id] = l; }
      return out;
    }
    function torques() {
      const d = rdoc(), b = {}; for (const p of app.doc.parts) if (app.info[p.id] && app.info[p.id].measures) b[p.id] = bodyOf(p);
      return d.joints.filter((j) => Mo.motorOf(j) && j.type !== 'wheel' && b[j.b]).map((j) => {
        const m = Mo.motorOf(j), kg = (tip[j.id] || 0) / 1000, ex = [];
        for (const k of d.joints) { const w = k !== j && k.type !== 'fixed' && k.a && Mo.motorOf(k); if (w) ex.push({ part: k.a, kg: w.grams / 1000, at: k.at }); }
        if (kg) { const c = app.info[j.b].measures.bounds, pts = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => [k & 1 ? c.max[0] : c.min[0], k & 2 ? c.max[1] : c.min[1], k & 4 ? c.max[2] : c.min[2]]); ex.push({ part: j.b, kg, at: pts.sort((x, y) => Math.hypot(...y.map((v, i) => v - j.at[i])) - Math.hypot(...x.map((v, i) => v - j.at[i])))[0] }); }
        const t = Mo.holdTorque(d, j, b, ex), give = j.type === 'slider' ? m.torque / 5 : m.torque;
        return { id: j.id, name: j.name || j.id, need: t.torque, unit: j.type === 'slider' ? 'N' : 'N·mm', use: t.torque / give, give, motor: m, at: j.at, part: j.b };
      });
    }
    function jointGizmo() {
      if (app.tabNow !== 'motion' || !joint || play || app.tool === 'move') { if (app.tool !== 'move') app.sc.setGizmo(null); return; }
      const j = rj(joint); if (!j || j.type === 'fixed') return app.sc.setGizmo(null);
      const P = Mo.pose(rdoc(), q), up = j.a && P[j.a] ? P[j.a] : Mo.identity(), at = Mo.point(up, j.at), ax = Mo.turnVec(up, j.axis), k = ax.map(Math.abs).indexOf(Math.max(...ax.map(Math.abs))), sg = ax[k] < 0 ? -1 : 1, from = q[joint] || 0, [lo, hi] = Mo.limits(j), slide = j.type === 'slider';
      app.sc.setGizmo(at, (kind, axis, amt, done) => { q[joint] = Math.max(lo, Math.min(hi, from + sg * amt)); app.sc.setPoses(Mo.pose(rdoc(), q)); if (done) { showPose(); app.panels(); jointClash(); } }, (slide ? 'move' : 'turn') + k);
    }
    async function jointClash() { try { const mv = moves(), rest = await app.geo('clash', { doc: app.doc, bodies: [] }), now = await app.geo('clash', { doc: app.doc, bodies: app.boardBodies(), moves: mv }), was = new Map(rest.map((c) => [c.a + '|' + c.b, c.volume])); hits = now.filter((c) => c.volume > (was.get(c.a + '|' + c.b) || 0) + 1); app.panels(); app.marks(); } catch (e) { /* the build shows it */ } }
    async function sweep(id) {
      const j = rj(id), [lo, hi] = Mo.limits(j), keepQ = q, bad = [];
      range[id] = 'Checking…'; app.panels();
      const rest = new Map((await app.geo('clash', { doc: app.doc, bodies: [] })).map((c) => [c.a + '|' + c.b, c.volume]));
      for (let i = 0; i <= 12; i++) { q = Object.assign({}, keepQ, { [id]: lo + ((hi - lo) * i) / 12 }); const m = moves(); const r = (await app.geo('clash', { doc: app.doc, bodies: app.boardBodies(), moves: m })).filter((c) => c.volume > (rest.get(c.a + '|' + c.b) || 0) + 1); if (r.length) bad.push([q[id], r[0]]); }
      q = keepQ; const u = j.type === 'slider' ? ' mm' : '°';
      range[id] = bad.length ? `Hits something between ${n2(bad[0][0], 0)}${u} and ${n2(bad[bad.length - 1][0], 0)}${u}: ${bad[0][1].aName} and ${bad[0][1].bName}` : `Clear all the way from ${n2(lo, 0)}${u} to ${n2(hi, 0)}${u}`;
      showPose(); app.panels();
    }
    async function start() {
      const parts = on(); if (!parts.length) return toast('Make a part first');
      if (!phys) phys = app.client('cad/physics-worker.js');
      const d = rdoc(), mine = (play = { ready: false, t: 0, speed: play ? play.speed : 1, run: true, from: stamp, src: null });
      app.panels();
      try {
        const bx = await app.calc('boxes', { parts: parts.map((p) => ({ id: p.id, mesh: plain(mesh(p.id)) })) }), bodies = {};
        for (const b of bx) bodies[b.id] = Object.assign({ mass: Math.max(1e-4, app.mass(app.part(b.id)) / 1000) }, b);
        const touching = [];
        for (let i = 0; i < bx.length; i++) for (let k = i + 1; k < bx.length; k++) if (bx[i].boxes.some((a) => bx[k].boxes.some((b) => [0, 1, 2].every((n) => (a.size[n] + b.size[n]) / 2 - Math.abs(a.at[n] - b.at[n]) > 0.35)))) touching.push([bx[i].id, bx[k].id]);
        const s = Mo.scene(Object.assign({}, d, { parts: d.parts.filter((p) => bodies[p.id]) }), bodies, { free: store('free', true), gravity: store('gravity', true), touching });
        const { by } = Mo.chain(d); mine.motors = s.order.map((id) => by[id]).filter((j) => j && j.type !== 'fixed' && Mo.motorOf(j)).map((j) => ({ id: j.id, type: j.type, m: Mo.motorOf(j) }));
        if (store('sketch', true) && mine.motors.length) {
          const w = app.ctx.wiring ? app.ctx.wiring() : { motors: [] }, code = app.ctx.sketch ? app.ctx.sketch() : '';
          for (const m of mine.motors) { const e = w.motors.find((x) => String(x.uid) === String(m.m.part) || x.name === m.m.part) || (m.m.part ? null : w.motors.filter((x) => (x.type === 'servo') === (m.m.kind === 'servo'))[mine.motors.filter((x) => x.m.kind === m.m.kind).indexOf(m)]); m.pin = m.m.pin != null && m.m.pin !== '' ? Number(m.m.pin) : e ? e.pin : null; m.on = e && e.on; m.wired = e ? e.name : null; }
          if (code) { const io = { pins: {}, servos: {}, analog: () => 512 }; try { mine.src = window.ElectriCADSketchRun.create(code, io); mine.io = io; } catch (e) { mine.note = 'The sketch cannot move the model: ' + e.message; } } else mine.note = 'Open a sketch to let it drive the motors. The sliders drive them for now.';
        }
        const st = await phys('start', { xml: s.xml, order: s.order, motors: mine.motors.map((m) => m.id) });
        if (play !== mine) return;
        mine.ready = true; apply(st);
      } catch (e) { if (play === mine) { play = null; toast(e.message, 6000); } }
      app.panels();
    }
    function apply(st) {
      const o = {};
      for (const [id, b] of Object.entries(st.bodies)) { const [w, x, y, z] = b.quat, t = b.pos; o[id] = [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y), t[0], 2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x), t[1], 2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y), t[2]]; }
      app.sc.setPoses(o); play.state = st;
      const c = [0, 0, 0], ids = Object.keys(o).filter((id) => app.info[id] && app.info[id].measures);
      for (const id of ids) { const b = app.info[id].measures.bounds, mid = b.min.map((v, i) => (v + b.max[i]) / 2), p = Mo.point(o[id], mid); for (let i = 0; i < 3; i++) c[i] += (p[i] - mid[i]) / ids.length; }
      const was = play.moved || [0, 0, 0]; c[2] = 0;
      if (Math.hypot(c[0] - was[0], c[1] - was[1]) > 1) { app.sc.follow(c.map((v, i) => v - was[i])); play.moved = c; }
      const e = document.getElementById('cadPhys');
      if (e) { const n = (id) => (app.part(id) || {}).name || id; e.textContent = `${n2(st.time, 1)} s` + (st.hits.length ? ' · touching: ' + st.hits.slice(0, 3).map((p) => `${n(p[0])} and ${n(p[1])}`).join('; ') : '') + (play.motors || []).filter((m) => Math.abs(st.load[m.id] || 0) > ((m.type === 'slider' ? m.m.torque / 5 : m.m.torque / 1000) * 0.98)).map((m) => ` · ⚠ ${(rj(m.id) || {}).name || m.id} is at full strength`).join('') + (play.note ? ' · ' + play.note : ''); }
    }
    function frame(dt) {
      if (!play || !play.ready || !play.run || play.busy) return;
      if (play.from !== stamp) return stop();
      const ms = Math.min(50, dt * 1000) * play.speed, me = play;
      if (me.src) try { me.src.run(ms); } catch (e) { me.note = 'The sketch stopped: ' + e.message; me.src = null; }
      const ctrl = me.motors.map((m) => {
        const inv = m.m.invert ? -1 : 1, man = q[m.id] || 0;
        if (m.m.kind === 'servo') { const a = me.src && m.pin != null && me.io.servos[m.pin] != null ? (me.io.servos[m.pin] - m.m.center) * inv : man; return m.type === 'slider' ? a / 1000 : (a * Math.PI) / 180; }
        const duty = me.src && m.pin != null ? (me.io.pins[m.pin] || 0) / 255 : m.on != null && m.pin == null ? m.on : 1;
        return (m.type === 'slider' ? duty * 0.03 : (duty * m.m.speed * Math.PI) / 180) * inv;
      });
      me.busy = true;
      phys('step', { ms, ctrl }).then((st) => { me.busy = false; if (play !== me) return; if (st.bad) { toast('The simulation blew up: parts may start inside each other. Look at the Checks tab.', 5000); return stop(); } apply(st); }).catch((e) => { me.busy = false; if (play === me) { toast(e.message, 5000); stop(); } });
    }
    function stop() { if (play && play.moved) app.sc.follow(play.moved.map((v) => -v)); play = null; if (phys) phys('stop').catch(() => {}); showPose(); app.panels(); }
    async function newJoint() {
      const parts = app.doc.parts; if (!parts.length) return toast('Make a part first');
      // the axis of a round hole, rod or edge that is selected is where the joint goes
      const s = app.sel[app.sel.length - 1], i = s && app.info[s.part], f = i && (s.face != null ? i.faces[s.face] : s.edge != null ? i.edges[s.edge] : null), at = f && (f.axisAt || f.center) || (s && s.point) || null, ax = f && (f.axis || f.normal);
      const b = s ? s.part : parts[parts.length - 1].id, others = [['ground', 'The ground'], ...parts.map((p) => [p.id, p.name])].map(([value, label]) => ({ value, label }));
      const near = ax ? ['x', 'y', 'z'][ax.map(Math.abs).indexOf(Math.max(...ax.map(Math.abs)))] : 'z';
      const r = await window.electricadDialog({ title: 'New joint', okLabel: 'Add', fields: [{ key: 'type', label: 'Moves like', value: 'hinge', options: [{ value: 'hinge', label: 'A hinge' }, { value: 'wheel', label: 'A wheel (turns freely)' }, { value: 'slider', label: 'A slider' }, { value: 'fixed', label: 'Fixed together' }] }, { key: 'b', label: 'Part that moves', value: b, options: others.slice(1) }, { key: 'a', label: 'Attached to', value: (parts.find((p) => p.id !== b) || { id: 'ground' }).id, options: others }, { key: 'axis', label: 'Turns round / slides along', value: near, options: [{ value: 'x', label: 'X, left to right' }, { value: 'y', label: 'Y, front to back' }, { value: 'z', label: 'Z, up and down' }] }, { key: 'at', label: at ? 'At (from what you selected)' : 'At X, Y, Z (or select a round hole first)', value: (at || [0, 0, 0]).map((x) => n2(x)).join(', ') }] });
      if (!r) return;
      const p = r.at.split(/[,;]\s*|\s+/).map(U.value); if (p.length !== 3) return toast('The position needs X, Y and Z');
      if (r.a === r.b) return toast('A part cannot be joined to itself');
      const id = M.slug(r.type, new Set(app.doc.joints.map((j) => j.id)));
      joint = id; app.edit((d) => { d.joints.push(Object.assign({ id, name: { hinge: 'Hinge', wheel: 'Wheel', slider: 'Slider', fixed: 'Joint' }[r.type] + ' of ' + app.part(r.b).name, type: r.type, a: r.a, b: r.b, at: p, axis: { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }[r.axis] }, r.type === 'hinge' ? { min: -90, max: 90 } : r.type === 'slider' ? { min: 0, max: 20 } : {})); });
    }
    function jointCard(j) {
      const r = rj(j.id), [lo, hi] = Mo.limits(r), u = j.type === 'slider' ? ' mm' : '°', m = Mo.motorOf(j), t = torques().find((x) => x.id === j.id), set = (f) => app.edit((d) => { f(d.joints.find((x) => x.id === j.id)); }), row = (a, b) => h('div', { class: 'cad-f' }, h('label', {}, a), b), open = joint === j.id;
      const lab = h('span', { class: 'cad-val' }, n2(q[j.id] || 0, 0) + u), w = app.ctx.wiring ? app.ctx.wiring().motors : [];
      return h('div', { class: 'cad-step' + (open ? ' open' : '') }, h('div', { class: 'cad-sh', onclick: (e) => { if (!e.target.closest('button')) { joint = open ? null : j.id; jointGizmo(); app.marks(); app.panels(); } } }, h('span', { class: 'cad-si' }, { hinge: '🚪', wheel: '🛞', slider: '↔', fixed: '🔗' }[j.type]), h('span', { class: 'grow' }, j.name || j.id), h('button', { class: 'cad-ic', title: 'Delete this joint', onclick: () => app.edit((d) => { d.joints = d.joints.filter((x) => x.id !== j.id); }) }, '✕')),
        j.with ? h('div', { class: 'dim2' }, `Turns with ${(rj(j.with.joint) || {}).name || j.with.joint}, ${n2(Number(r.with.ratio) || 0, 3)}×`) : j.type !== 'fixed' ? h('div', { class: 'cad-f' }, h('input', { type: 'range', min: lo, max: hi, step: 1, value: q[j.id] || 0, 'data-live': '1', 'aria-label': 'Move ' + (j.name || j.id), oninput: (e) => { q[j.id] = Number(e.target.value); lab.textContent = q[j.id] + u; if (!play) showPose(); }, onchange: () => { if (!play) jointClash(); } }), lab) : '',
        range[j.id] ? h('div', { class: 'cad-prob ' + (/^Clear/.test(range[j.id]) ? 'ok' : 'warn') }, range[j.id]) : '',
        t ? h('div', { class: 'cad-prob ' + (t.use > 1 ? 'bad' : t.use > 0.7 ? 'warn' : 'ok') }, `Holding needs ${n2(t.need, 0)} of ${n2(t.give, 0)} ${t.unit} (${Math.round(t.use * 100)}%)`) : '',
        open ? h('div', { class: 'cad-form' }, row('Name', h('input', { class: 'cad-in', value: j.name || '', onchange: (e) => set((x) => { x.name = e.target.value; }) })), row('At X × Y × Z', h('div', { class: 'cad-3' }, ...[0, 1, 2].map((i) => field({ value: (j.at || [0, 0, 0])[i], set: (v) => set((x) => { x.at = (x.at || [0, 0, 0]).slice(); x.at[i] = U.value(v); }) })))), row('Axis X × Y × Z', h('div', { class: 'cad-3' }, ...[0, 1, 2].map((i) => field({ value: (j.axis || [0, 0, 1])[i], set: (v) => set((x) => { x.axis = (x.axis || [0, 0, 1]).slice(); x.axis[i] = U.value(v); }) })))),
          j.type === 'hinge' || j.type === 'slider' ? row('From and to', h('div', { class: 'cad-3' }, field({ value: lo, set: (v) => set((x) => { x.min = U.value(v); }) }), field({ value: hi, set: (v) => set((x) => { x.max = U.value(v); }) }))) : '',
          j.type !== 'fixed' && app.doc.joints.length > 1 ? row('Turns with', choose([['', 'Nothing'], ...app.doc.joints.filter((x) => x.id !== j.id && x.type !== 'fixed' && !(x.with && x.with.joint === j.id)).map((x) => [x.id, x.name || x.id])], j.with ? j.with.joint : '', (v) => set((x) => { if (v) { x.with = { joint: v, ratio: (x.with && x.with.ratio) || -1 }; delete x.motor; } else delete x.with; }))) : '',
          j.with ? row('Turns per turn', field({ value: j.with.ratio, title: 'Driver teeth ÷ driven teeth. Meshing gears turn opposite ways, so it is negative; a belt keeps the direction.', set: (v) => set((x) => { x.with = Object.assign({}, x.with, { ratio: v }); }) })) : '',
          j.type !== 'fixed' && !j.with ? row('Motor', choose([['', 'None'], ...Object.entries(Mo.MOTORS).map(([k, x]) => [k, x.name])], m ? m.model : '', (v) => set((x) => { if (!v) delete x.motor; else x.motor = Object.assign({}, x.motor, { model: v, kind: Mo.MOTORS[v].kind, torque: undefined, speed: undefined }); }))) : '',
          m ? [row('On the wiring', choose([['', w.length ? 'In order' : 'No motors wired'], ...w.map((x) => [String(x.uid), x.name + (x.pin != null ? ` (pin ${x.pin})` : '')])], m.part || '', (v) => set((x) => { if (v) x.motor.part = v; else delete x.motor.part; }))), row('Strength N·mm', field({ value: m.torque, title: 'From your motor\'s datasheet', set: (v) => set((x) => { x.motor.torque = Number(v); }) })), row('Speed °/s', field({ value: m.speed, set: (v) => set((x) => { x.motor.speed = Number(v); }) })), m.kind === 'servo' ? row('Servo angle at rest°', field({ value: m.center, set: (v) => set((x) => { x.motor.center = Number(v); }) })) : '', row('Backwards', h('input', { type: 'checkbox', checked: m.invert, onchange: (e) => set((x) => { x.motor.invert = e.target.checked; }) })), j.type !== 'wheel' ? row('Extra load at the end, g', field({ value: tip[j.id] || 0, set: (v) => { tip[j.id] = Number(v) || 0; keep('tip', tip); app.panels(); } })) : ''] : '',
          j.type === 'hinge' || j.type === 'slider' ? h('button', { class: 'mini', onclick: () => sweep(j.id) }, '🔍 Check the whole range') : '') : '');
    }
    function motionTab(box) {
      const flag = (k, t, d) => h('label', { class: 'cad-check' }, h('input', { type: 'checkbox', checked: store(k, d), onchange: (e) => { keep(k, e.target.checked); if (play) start(); } }), t);
      box.replaceChildren(h('div', { class: 'cad-row wrap' }, play ? h('button', { class: 'action primary', onclick: () => { play.run = !play.run; app.panels(); } }, play.run ? '❚❚ Pause' : '▶ Go on') : h('button', { class: 'action primary', onclick: start, disabled: !app.doc.parts.length }, '▶ Run'), h('button', { class: 'action', disabled: !play, onclick: stop }, '■ Reset'), choose([[1, 'Full speed'], [0.5, 'Half speed'], [0.25, 'Slow'], [0.1, 'Very slow']], play ? play.speed : 1, (v) => { if (play) play.speed = Number(v); })),
        h('div', { id: 'cadPhys', class: 'dim2' }, play ? 'Starting…' : 'Runs gravity, contact and the motors.'), h('div', { class: 'cad-row wrap' }, flag('gravity', 'Gravity', true), flag('free', 'Loose parts can fall', true), flag('sketch', 'My sketch drives the motors', true)),
        ...hits.map((c) => h('button', { class: 'cad-prob bad', onclick: () => app.sc.focus(c.at, 80) }, `⛔ ${c.aName} hits ${c.bName}`)), h('h4', {}, `Joints (${app.doc.joints.length})`), ...app.doc.joints.map(jointCard), h('button', { class: 'action', onclick: newJoint }, '＋ New joint'), h('p', { class: 'dim2' }, 'Tip: select a round hole or shaft first and the joint goes on its axis. Click a joint, then drag its ring in the view. Motor strengths are typical values: use the numbers from your own datasheet.'));
    }

    // ---- build plan, lists, exports -----------------------------------------------------------------
    const measuresNow = () => Object.fromEntries(Object.entries(app.info).filter(([, i]) => i.measures).map(([k, i]) => [k, i.measures]));
    function electronics() {
      const w = app.ctx.bom ? app.ctx.bom() : [];
      const b = app.board && app.board.id !== 'pcb' ? [{ name: app.board.name, qty: 1, note: 'Board inside the case' }] : [];
      return b.concat(w.filter((x) => !b.some((y) => y.name === x.name)));
    }
    const printing = () => on().filter((p) => !mat(p).sheet).map((p) => Object.assign({ p }, E.printEstimate(app.info[p.id].measures, mat(p))));
    function makeTab(box) {
      const m = measuresNow(), rows = E.partsList(app.doc, m, electronics()), cuts = E.cutList(app.doc, m), steps = E.planSteps(app.doc, app.board), pr = printing(), sum = (k) => pr.reduce((a, x) => a + x[k], 0);
      const tbl = (head, body) => h('table', { class: 'cad-table' }, h('tr', {}, ...head.map((x) => h('th', {}, x))), ...body.map((r) => h('tr', {}, ...r.map((x) => h('td', {}, String(x))))));
      box.replaceChildren(h('div', { class: 'cad-row wrap' }, h('button', { class: 'action primary', onclick: savePlan, title: 'One page with pictures, parts and steps. Print it from any browser.' }, '📖 Save build plan'), h('button', { class: 'action', onclick: savePlates, title: 'Turns every part onto its best side and packs them on your bed' }, '🖨 Lay flat for printing'), h('button', { class: 'action', onclick: saveDrawings }, '📐 Drawings (PDF)')),
        U.section('print', 'Printing', pr.length ? h('div', {}, tbl(['Part', 'Time', 'Filament'], [...pr.map((x) => [x.p.name, time(x.minutes), `${n2(x.grams, 0)} g · ${n2(x.metres, 1)} m`]), ['All', time(sum('minutes')), `${n2(sum('grams'), 0)} g · ${n2(sum('metres'), 1)} m`]]), h('p', { class: 'dim2' }, 'Estimated for 0.2 mm layers, 3 walls and 15% fill. Your slicer gives the real figure.'), h('button', { class: 'mini', onclick: () => app.ctx.sendToPrinter().catch((e) => toast(e.message, 5000)) }, '🐙 Send sliced G-code to OctoPrint')) : h('p', { class: 'dim2' }, 'No printed parts.')),
        U.section('list', `Parts list (${rows.length})`, h('div', {}, tbl(['Part', 'Qty', 'Details'], rows.map((r) => [r.name, r.qty, r.note || r.kind])), h('button', { class: 'mini', onclick: () => saveText('parts-list.csv', E.csv(rows, [['kind', 'Type'], ['name', 'Part'], ['qty', 'Quantity'], ['note', 'Details']]), 'Spreadsheet', 'csv') }, '💾 Save as CSV'))),
        U.section('cuts', `Cut list (${cuts.length})`, cuts.length ? h('div', {}, tbl(['Part', 'Material', 'Size mm'], cuts.map((c) => [c.name, c.material, `${c.length} × ${c.width} × ${c.thickness}`])), h('button', { class: 'mini', onclick: saveDxf }, '💾 Save for laser cutting (DXF)')) : h('p', { class: 'dim2' }, 'Parts made of acrylic, plywood or aluminium appear here. Change a part\'s material on the Design tab.')),
        U.section('plan', `Build steps (${steps.length})`, h('div', {}, ...steps.map((s, i) => h('div', { class: 'cad-plan' }, h('b', {}, `${i + 1}. ${s.title}`), h('p', {}, s.text), s.show ? h('button', { class: 'mini', onclick: () => { app.select([]); for (const p of app.doc.parts) app.sc.look(p.id, { dim: !s.show.includes(p.id) }); setTimeout(() => app.doc.parts.forEach((p) => app.sc.look(p.id, { dim: false })), 4000); } }, '👁 Show') : '')), h('button', { class: 'mini', onclick: () => app.ctx.ask('Write a better step-by-step build plan for this design as "plan" in an electricad-3d block: each step with a title, one or two plain sentences, and the ids of the parts to show.') }, '💬 Write a better plan'))));
    }
    const base = () => (app.doc.name || 'design').replace(/[^\w-]+/g, '-').toLowerCase().replace(/^-|-$/g, '') || 'design';
    async function where(name, label, ext) { const f = app.fileOf(name) || name; const p = await app.ctx.api.file.saveDialog({ defaultPath: f, filters: [{ name: label, extensions: [ext] }] }); return p ? (new RegExp('\\.' + ext + '$', 'i').test(p) ? p : p + '.' + ext) : null; }
    const done = (p) => { toast('Saved ' + p.split(/[\\/]/).pop(), 3000); if (app.ctx.onFilesChanged) app.ctx.onFilesChanged(); };
    async function saveText(name, text, label, ext) { const p = await where(name, label, ext); if (!p) return; await app.ctx.api.file.write(p, text); done(p); }
    async function saveBytes(name, u8, label, ext) { const p = await where(name, label, ext); if (!p) return; await app.ctx.api.file.writeBase64(p, app.b64(u8)); done(p); }
    let scope = 'all';
    const chosen = () => { const t = app.target(), l = scope === 'one' && t ? [t] : on(); if (!l.length) throw new Error('There is nothing to export yet'); const bad = l.find((p) => !mesh(p.id) || app.info[p.id].error); if (bad) throw new Error(`${bad.name} did not build, so it cannot be exported`); return l; };
    const nameOf = (l) => (l.length === 1 ? l[0].id : base());
    const item = (p) => ({ id: p.id, name: p.name, color: p.color, material: mat(p).name, mesh: mesh(p.id), faces: app.info[p.id].faces });
    async function saveStl() { const l = chosen(); await saveBytes(nameOf(l) + '.stl', E.stl(l.map((p) => mesh(p.id))), 'STL model', 'stl'); }
    async function save3mf() { const l = chosen(), p = await where(nameOf(l) + '.3mf', '3MF model', '3mf'); if (!p) return; await app.ctx.api.file.zipWrite(p, E.threeMf(l.map(item), app.doc.name)); done(p); }
    async function saveStep() { const l = chosen(); await saveText(nameOf(l) + '.step', await app.geo('step', { doc: app.doc, ids: l.map((p) => p.id) }), 'STEP model', 'step'); }
    async function saveDxf() { let l = chosen(); if (scope !== 'one') { const s = l.filter((p) => mat(p).sheet); if (s.length) l = s; } const f = []; for (const p of l) f.push(Object.assign({ name: p.name }, await app.geo('flat', { doc: app.doc, id: p.id }))); await saveText(nameOf(l) + '.dxf', E.dxf(f), 'DXF drawing', 'dxf'); }
    async function savePlates() {
      const l = chosen().filter((p) => !mat(p).sheet); if (!l.length) return toast('There are no printed parts');
      const pl = E.plates(l.flatMap((p) => Array.from({ length: p.qty || 1 }, () => item(p))), printer.bed), big = pl.flat().find((x) => x.tooBig);
      const p = await where(base() + '-print.3mf', '3MF model', '3mf'); if (!p) return;
      for (let i = 0; i < pl.length; i++) await app.ctx.api.file.zipWrite(i ? p.replace(/\.3mf$/i, `-plate${i + 1}.3mf`) : p, E.threeMf(pl[i], app.doc.name));
      done(p); toast(big ? `${big.name} is bigger than your ${printer.bed.join(' × ')} mm bed` : `${pl.length} plate${pl.length === 1 ? '' : 's'} ready to slice`, 4000);
    }
    async function saveDrawings() {
      const pages = []; app.status('Drawing…');
      for (const p of chosen()) {
        const i = app.info[p.id], m = Object.assign(plain(i.mesh), { lines: i.mesh.lines }), sheets = {};
        for (const v of ['front', 'top', 'right', 'iso']) sheets[v] = await app.calc('drawing', { items: [m], view: E.VIEWS[v] });
        // a hole's skin faces its own axis
        const holes = i.faces.filter((f) => { if (f.type !== 'cylinder' || !f.radius || !f.axisAt) return false; const r = i.mesh.faceRanges.find((x) => x.id === f.id); if (!r) return false; const t = X.normalOf(i.mesh, r.start / 3), d = t.at.map((x, k) => x - f.axisAt[k]), a = d.reduce((s, x, k) => s + x * f.axis[k], 0); return d.reduce((s, x, k) => s + (x - a * f.axis[k]) * t.n[k], 0) < 0; });
        pages.push(E.drawingPage({ name: p.name, project: app.doc.name, material: mat(p).name, grams: n2(app.mass(p), 0), date: new Date().toLocaleDateString(), size: i.measures.bounds.max.map((x, k) => x - i.measures.bounds.min[k]), holes }, sheets));
      }
      app.status(app.totals()); await saveText(base() + '-drawings.pdf', E.pdf(pages), 'PDF drawing', 'pdf');
    }
    async function savePlan() {
      chosen(); if (play) stop();
      const m = measuresNow(), pr = printing(), pic = (show, board) => app.sc.picture(900, 560, 'home', { white: true, floor: false, show, board: !!board, jpeg: true }), steps = E.planSteps(app.doc, app.board).map((s) => Object.assign({}, s, { image: s.show && s.show.length ? pic(s.show, s.board) : null }));
      await saveText(base() + '-build-plan.html', E.planHtml(app.doc, { date: new Date().toLocaleDateString(), cover: pic(on().map((p) => p.id), true), rows: E.partsList(app.doc, m, electronics()), cuts: E.cutList(app.doc, m), steps, printed: pr.length ? `${time(pr.reduce((a, x) => a + x.minutes, 0))} and ${n2(pr.reduce((a, x) => a + x.grams, 0), 0)} g of filament` : '' }), 'Web page', 'html');
    }
    async function savePicture() { const u = app.sc.picture(1920, 1280, null, {}); const p = await where(base() + '.png', 'PNG picture', 'png'); if (p) { await app.ctx.api.file.writeBase64(p, u.split(',')[1]); done(p); } }
    function exportMenu(btn) {
      U.menu(btn, (box, close) => {
        const t = app.target(), seg = h('div', { class: 'cad-seg' }), draw = () => seg.replaceChildren(...[['all', 'Everything shown'], ['one', t ? 'Only ' + t.name : 'Only the picked part']].map(([k, x]) => h('button', { class: scope === k ? 'on' : '', disabled: k === 'one' && !t, onclick: () => { scope = k; draw(); } }, x)));
        if (!t) scope = 'all'; draw();
        const b = (i, x, tip, f) => h('button', { class: 'cad-tile', title: tip, onclick: () => { close(); Promise.resolve().then(f).catch((e) => toast(e.message, 5000)); } }, h('span', {}, i), x);
        box.append(seg, h('h4', {}, 'For printing'), h('div', { class: 'cad-tiles' }, b('🖨', 'Lay flat (3MF)', 'Every part on its best side, packed on your bed', savePlates), b('🧊', '3MF', 'Keeps names and colours', save3mf), b('🔻', 'STL', 'Works with every slicer', saveStl), b('🐙', 'OctoPrint', 'Send a sliced G-code file to your printer', () => app.ctx.sendToPrinter())), h('h4', {}, 'For other tools'), h('div', { class: 'cad-tiles' }, b('📦', 'STEP', 'Exact shapes for other CAD programs', saveStep), b('✂', 'DXF', 'Flat outlines for a laser cutter', saveDxf), b('📐', 'Drawings (PDF)', 'Dimensioned sheets, one for each part', saveDrawings), b('📷', 'Picture', 'What the view shows now', savePicture), b('📖', 'Build plan', 'Parts, pictures and steps on one page', savePlan)));
      });
    }

    // ---- what the workspace asks of the panels ---------------------------------------------------------
    return {
      draw: (t, box) => ({ checks: checksTab, strength: strengthTab, motion: motionTab, make: makeTab }[t])(box),
      changed: () => { stamp++; clearTimeout(checkT); list = []; painted = null; hits = []; range = {}; if (play) stop(); },
      built: () => { paintField(); if (app.tabNow === 'motion') showPose(); if (app.tabNow === 'checks') soon(); },
      tab: (t) => { if (t !== 'motion') { if (play) stop(); joint = null; hits = []; if (app.tool !== 'move') app.sc.setGizmo(null); } if (t !== 'strength' && picking) { picking = null; app.setTool('select'); } paintField(); app.sc.setPoses(t === 'motion' ? Mo.pose(rdoc(), q) : null); },
      selected: () => {}, frame,
      click: (e) => {
        if (!picking) return false;
        if (app.tool !== 'pick') { picking = null; app.panels(); return false; }
        const s = app.sc.pick(e); if (!s || s.face == null) return true;
        const l = picking === 'held' ? held : loaded, i = l.findIndex((x) => x.part === s.part && x.face === s.face);
        if (i >= 0) l.splice(i, 1); else l.push({ part: s.part, face: s.face });
        app.marks(); app.panels(); return true;
      },
      marks: () => {
        const o = [];
        if (app.tabNow === 'strength') {
          for (const [l, c] of [[held, 0x4aa3ff], [loaded, 0xff6500]]) if (!solved || picking) for (const s of alive(l)) o.push({ tris: app.sc.faceTris(s.part, [s.face]), color: c });
          if (solved && solved.useAt && app.part(solved.part)) o.push({ dot: solved.useAt, color: 0xff3b30, size: 6 }, { label: 'Worst spot', at: solved.useAt });
        }
        if (app.tabNow === 'checks' && painted) { if (painted.tris) o.push({ tris: app.sc.faceTris(painted.part, null, painted.tris), color: painted.color }); else if (painted.at) o.push({ dot: painted.at, color: 0xff3b30, size: 7 }); }
        if (app.tabNow === 'motion') { for (const c of hits) o.push({ dot: c.at, color: 0xff3b30, size: 7 }); const j = joint && rj(joint); if (j && !play) { const u = j.axis.map((x) => x / Math.hypot(...j.axis)); o.push({ line: [j.at.map((x, i) => x - u[i] * 40), j.at.map((x, i) => x + u[i] * 40)], dash: true, color: 0xffc34d }); } }
        return o;
      },
      problems: () => list.filter((x) => x.sev !== 'ok').map((x) => ({ message: x.message })), stressText, strengthen, facts: () => (last && solved ? last : { safety: null, bend: null }),
      exportMenu, exportAll: () => savePlates(),
      _test: { check, runStress, start, stop, pickFace: (k, s) => (k === 'held' ? held : loaded).push(s), get solved() { return solved; }, get list() { return list; }, get play() { return play; }, get checking() { return checking; }, load, E, saveStl, save3mf, saveStep, saveDxf, savePlates, saveDrawings, savePlan, savePicture, sweep, get range() { return range; } }
    };
  }
  return { create };
})();
