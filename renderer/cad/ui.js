// Small building blocks for the 3D workspace panels.
window.ElectriCADCadUi = (() => {
  'use strict';
  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
      else if (v === true) { if (k in e) e[k] = true; else e.setAttribute(k, ''); }
      else if (v !== false && v != null) { if (k === 'value') e.value = v; else e.setAttribute(k, v); }
    }
    if (tag === 'button' && !e.hasAttribute('type')) e.type = 'button';
    for (const k of kids.flat(3)) if (k != null && k !== '') e.append(k);
    if (tag === 'select' && attrs && attrs.value != null) e.value = attrs.value;
    // a range must know its limits before its value
    if (tag === 'input' && attrs && attrs.type === 'range') e.value = attrs.value;
    return e;
  }
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const n2 = (v, d) => (Number.isFinite(+v) ? String(+(+v).toFixed(d == null ? 2 : d)) : '?');
  const time = (min) => (min < 1 ? 'under a minute' : min < 60 ? Math.round(min) + ' min' : `${Math.floor(min / 60)} h ${Math.round(min % 60)} min`);
  // what someone typed: a number, or a sum using named sizes
  function value(x) { const s = String(x).trim().replace(/^(-?\d+),(\d+)$/, '$1.$2'); return s !== '' && Number.isFinite(Number(s)) ? Number(s) : s; }
  function field(o) {
    const e = h('input', { class: 'cad-in', value: o.value == null ? '' : o.value, title: (o.title ? o.title + ' · ' : '') + 'a number, or a sum such as wall*2', spellcheck: 'false', placeholder: o.placeholder || '' });
    let was = e.value;
    const go = () => { if (e.value !== was) { was = e.value; o.set(e.value); } };
    e.addEventListener('change', go);
    e.addEventListener('keydown', (k) => {
      if (k.key === 'Enter') { go(); e.blur(); }
      if (k.key === 'Escape') { e.value = was; e.blur(); }
      if ((k.key === 'ArrowUp' || k.key === 'ArrowDown') && e.value !== '' && Number.isFinite(Number(e.value))) { k.preventDefault(); e.value = +(Number(e.value) + (k.key === 'ArrowUp' ? 1 : -1) * (k.shiftKey ? 0.1 : 1)).toFixed(3); go(); }
    });
    return e;
  }
  const pick = (list, val, set, title) => h('select', { class: 'cad-in', value: val, title: title || '', onchange: (e) => set(e.target.value) }, ...list.map((x) => h('option', { value: Array.isArray(x) ? x[0] : x }, Array.isArray(x) ? x[1] : x)));
  function section(id, title, body) {
    const k = 'ec_cad_fold_' + id, d = h('details', { class: 'cad-sec', open: localStorage.getItem(k) !== '0' }, h('summary', {}, title), body);
    d.addEventListener('toggle', () => localStorage.setItem(k, d.open ? '1' : '0'));
    return d;
  }
  function menu(btn, fill) {
    const open = document.querySelector('.cad-menu');
    if (open) { const same = open._btn === btn; open._close(); if (same) return; }
    const box = h('div', { class: 'cad-menu' });
    const close = () => { box.remove(); document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', esc1, true); };
    const away = (e) => { if (!box.contains(e.target) && !btn.contains(e.target)) close(); }, esc1 = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); btn.focus(); } };
    box._btn = btn; box._close = close;
    fill(box, close);
    document.body.append(box);
    const r = btn.getBoundingClientRect(), b = box.getBoundingClientRect();
    box.style.left = Math.max(8, Math.min(r.left, innerWidth - b.width - 8)) + 'px'; box.style.top = r.bottom + 6 + 'px'; box.style.maxHeight = innerHeight - r.bottom - 20 + 'px';
    document.addEventListener('pointerdown', away, true); document.addEventListener('keydown', esc1, true);
  }
  // a panel over the 3D view
  function sheet(host, title, wide) {
    const body = h('div', { class: 'cad-sheetbody' }), o = { body, onClose: null }, el = h('div', { class: 'cad-sheet' + (wide ? ' wide' : ''), role: 'dialog', 'aria-label': title }, h('div', { class: 'cad-sheethead' }, h('b', {}, title), h('span', { class: 'grow' }), h('button', { class: 'action', onclick: () => o.close() }, '✕ Close')), body);
    host.querySelectorAll('.cad-sheet').forEach((x) => x._close());
    o.close = () => { el.remove(); if (o.onClose) o.onClose(); };
    el._close = o.close;
    el.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); o.close(); } });
    host.append(el);
    return o;
  }
  const resizable = (el, key, def) => { el.style.height = (Number(localStorage.getItem(key)) || def) + 'px'; };
  function bindSplit(bar, el, key) {
    if (!bar) return;
    bar.addEventListener('pointerdown', (e) => { const y = e.clientY, was = el.offsetHeight; bar.setPointerCapture(e.pointerId); bar.onpointermove = (m) => { el.style.height = Math.max(60, was + m.clientY - y) + 'px'; }; bar.onpointerup = () => { bar.onpointermove = bar.onpointerup = null; localStorage.setItem(key, el.offsetHeight); }; });
  }
  function dragWidth(bar, el, key, min, def) {
    bar.addEventListener('pointerdown', (e) => { const x = e.clientX, was = el.offsetWidth; bar.setPointerCapture(e.pointerId); bar.classList.add('dragging'); bar.onpointermove = (m) => { el.style.width = Math.max(min, Math.min(innerWidth * 0.5, was + m.clientX - x)) + 'px'; }; bar.onpointerup = () => { bar.onpointermove = bar.onpointerup = null; bar.classList.remove('dragging'); localStorage.setItem(key, el.offsetWidth); }; });
    bar.addEventListener('dblclick', () => { el.style.width = def + 'px'; localStorage.removeItem(key); });
  }

  // ---- editing one step ---------------------------------------------------------------
  const F = {
    box: [['size', ['Length', 'Width', 'Height']], ['round', 'Corner radius', 0]], cylinder: [['d', 'Diameter'], ['h', 'Height']], cone: [['d1', 'Bottom diameter'], ['d2', 'Top diameter'], ['h', 'Height']], sphere: [['d', 'Diameter']], tube: [['d', 'Outside diameter'], ['wall', 'Wall'], ['h', 'Height']],
    extrude: [['h', 'Height']], revolve: [['angle', 'Angle°', 360]], sweep: [], loft: [], text: [['text', 'Text', '', 'text'], ['size', 'Letter height'], ['depth', 'Depth']],
    hole: [['screw', 'Screw', 'M3', ['M2', 'M2.5', 'M3', 'M4', 'M5']], ['kind', 'Fit', 'clear', [['clear', 'Screw passes through'], ['tap', 'Screw bites the plastic'], ['csk', 'Countersunk'], ['insert', 'Heat-set insert']]], ['depth', 'Depth (empty = through)', '']],
    vents: [['style', 'Shape', 'slots', [['slots', 'Slots'], ['hex', 'Honeycomb'], ['round', 'Round holes']]], ['size', ['Width', 'Height']], ['slot', 'Opening', 2], ['gap', 'Bar between', 2], ['depth', 'Depth']],
    gear: [['teeth', 'Teeth'], ['module', 'Module'], ['h', 'Thickness'], ['bore', 'Shaft hole', 0]], pulley: [['teeth', 'Teeth'], ['h', 'Belt width'], ['bore', 'Shaft hole', 0]], import: [], part: [],
    fillet: [['r', 'Radius']], chamfer: [['r', 'Size']], shell: [['wall', 'Wall']], mirror: [['plane', 'Mirror across', 'x', [['x', 'Left and right'], ['y', 'Front and back'], ['z', 'Top and bottom']]], ['at', ['X', 'Y', 'Z']]], pattern: [], move: [['by', ['X', 'Y', 'Z']]], turn: [['axis', 'Round', 'z', ['x', 'y', 'z']], ['angle', 'Angle°'], ['at', ['X', 'Y', 'Z']]], scale: [['k', 'Times']]
  };
  const DIRS = [['z', 'Up'], ['-z', 'Down'], ['x', 'Right'], ['-x', 'Left'], ['y', 'Back'], ['-y', 'Front']], MODES = [['add', 'Add material'], ['cut', 'Cut away'], ['common', 'Keep only inside']];
  const EDGES = [['all', 'All edges'], ['vertical', 'Upright edges'], ['top', 'Top edges'], ['bottom', 'Bottom edges'], ['left', 'Left'], ['right', 'Right'], ['front', 'Front'], ['back', 'Back']];
  function stepForm(s, o) {
    const row = (label, ...x) => h('div', { class: 'cad-f' }, h('label', {}, label), ...x), out = [], solid = o.M.SOLID_OPS.includes(s.op);
    const num = (get, set, extra) => field(Object.assign({ value: get(s), set: (v) => o.set((q) => { const x = value(v); set(q, x); }) }, extra || {}));
    const trio = (key, names, def) => h('div', { class: 'cad-3' }, ...names.map((n, i) => num((q) => (q[key] ? q[key][i] : def), (q, v) => { q[key] = (q[key] || names.map(() => 0)).slice(); q[key][i] = v === '' ? 0 : v; }, { title: n })));
    out.push(row('Name', h('input', { class: 'cad-in', value: s.name || '', placeholder: o.M.stepLabel(Object.assign({}, s, { name: '' })), onchange: (e) => o.set((q) => { if (e.target.value.trim()) q.name = e.target.value.trim(); else delete q.name; }) })));
    for (const [k, name, def, kind] of F[s.op] || []) {
      if (Array.isArray(name)) out.push(row(name.join(' × '), trio(k, name, 0)));
      else if (Array.isArray(kind)) out.push(row(name, pick(kind, s[k] || def, (v) => o.set((q) => { q[k] = v; }))));
      else if (kind === 'text') out.push(row(name, h('input', { class: 'cad-in', value: s[k] || '', onchange: (e) => o.set((q) => { q[k] = e.target.value; }) })));
      else out.push(row(name, num((q) => (q[k] == null ? def : q[k]), (q, v) => { if (v === '') delete q[k]; else q[k] = v; })));
    }
    if (s.op === 'part') out.push(row('Part', pick(o.doc.parts.filter((p) => p.id !== o.part.id).map((p) => [p.id, p.name]), s.part, (v) => o.set((q) => { q.part = v; }))));
    if (s.op === 'import') out.push(h('p', { class: 'dim2' }, 'From ' + s.file));
    if (s.sketch) out.push(...sketchForm(s.sketch, (f) => o.set((q) => f(q.sketch)), row));
    if (s.op === 'loft') s.sections.forEach((c, i) => out.push(h('div', { class: 'dim2' }, `Outline ${i + 1}`), row('At height', num(() => c.z, (q, v) => { q.sections[i].z = v; })), ...sketchForm(c.sketch, (f) => o.set((q) => f(q.sections[i].sketch)), row)));
    if (s.op === 'sweep') out.push(row('Path', h('textarea', { class: 'cad-in', rows: Math.min(8, s.path.length + 1), title: 'One corner per line: X, Y, Z', onchange: (e) => { const p = e.target.value.split(/\n/).map((l) => l.split(/[,;\t ]+/).filter(Boolean).map(value)).filter((l) => l.length); if (p.length < 2 || p.some((l) => l.length !== 3)) return o.toast('Each line needs X, Y and Z, and a path needs two lines', 3500); o.set((q) => { q.path = p; }); } }, s.path.map((p) => p.join(', ')).join('\n'))));
    if (s.op === 'fillet' || s.op === 'chamfer') { const plain = typeof s.edges === 'string' || s.edges == null; out.push(row('Edges', pick(plain ? EDGES : [['', `${[].concat(s.edges).length} picked`], ...EDGES], plain ? s.edges || 'all' : '', (v) => v && o.set((q) => { q.edges = v; })))); }
    if (s.op === 'shell') { const a = [].concat(s.open || []); out.push(row('Open side', pick([...(a.some((x) => typeof x !== 'string') ? [['', `${a.length} picked`]] : []), ['none', 'Closed all round'], ...EDGES.slice(2)], a.length ? (typeof a[0] === 'string' ? a[0] : '') : 'none', (v) => v && o.set((q) => { q.open = v === 'none' ? [] : [v]; })))); }
    if (solid) {
      if (s.op !== 'hole') out.push(row('Does', pick(MODES, s.mode || 'add', (v) => o.set((q) => { q.mode = v; }))));
      if (s.op !== 'sweep') out.push(row('Position X × Y × Z', trio('at', ['X', 'Y', 'Z'], 0)));
      if (!['sphere', 'sweep', 'import', 'part'].includes(s.op)) out.push(row(s.op === 'hole' ? 'Drill goes' : 'Points', pick(DIRS, s.dir || (s.op === 'hole' ? '-z' : 'z'), (v) => o.set((q) => { q.dir = v; }))));
      if (s.op !== 'hole') out.push(row('Turned°', trio('rot', ['X', 'Y', 'Z'], 0)));
    }
    if (solid || s.op === 'pattern') {
      const r = s.repeat, kind = !r ? 'none' : r.ring ? 'ring' : 'grid';
      out.push(row('Repeat', pick([...(s.op === 'pattern' ? [] : [['none', 'No']]), ['grid', 'Rows'], ['ring', 'In a ring']], kind, (v) => o.set((q) => { if (v === 'none') delete q.repeat; else q.repeat = v === 'ring' ? { ring: { n: 6, angle: 360, at: [0, 0, 0] } } : { n: [2, 1], step: [20, 20] }; }))));
      if (kind === 'grid') out.push(row('Copies X × Y × Z', h('div', { class: 'cad-3' }, ...[0, 1, 2].map((i) => num(() => (r.n || [])[i] || 1, (q, v) => { q.repeat.n = [0, 1, 2].map((k) => (q.repeat.n || [])[k] || 1); q.repeat.n[i] = v; })))), row('Spacing X × Y × Z', h('div', { class: 'cad-3' }, ...[0, 1, 2].map((i) => num(() => (r.step || [])[i] || 0, (q, v) => { q.repeat.step = [0, 1, 2].map((k) => (q.repeat.step || [])[k] || 0); q.repeat.step[i] = v; })))), row('Centred', h('input', { type: 'checkbox', checked: !!r.center, onchange: (e) => o.set((q) => { q.repeat.center = e.target.checked; }) })));
      if (kind === 'ring') out.push(row('Copies', num(() => r.ring.n, (q, v) => { q.repeat.ring.n = v; })), row('Angle° in all', num(() => r.ring.angle || 360, (q, v) => { q.repeat.ring.angle = v; })), row('Round X × Y', h('div', { class: 'cad-3' }, ...[0, 1].map((i) => num(() => (r.ring.at || [])[i] || 0, (q, v) => { q.repeat.ring.at = (q.repeat.ring.at || [0, 0, 0]).slice(); q.repeat.ring.at[i] = v; })))));
    }
    return h('div', { class: 'cad-form' }, ...out);
  }
  function sketchForm(k, set, row) {
    const f = (key, name, def) => row(name, field({ value: k[key] == null ? def : k[key], set: (v) => set((q) => { const x = value(v); if (x === '') delete q[key]; else q[key] = x; }) }));
    const D = { rect: { w: 30, h: 20 }, circle: { d: 20 }, slot: { l: 30, w: 10 }, polygon: { n: 6, d: 20 }, belt: { d1: 13, d2: 26, c: 60 }, outline: { pts: [[-15, -10], [15, -10], [15, 10], [-15, 10]] } }, shape = k.shape || 'rect';
    const out = [row('Outline', pick([['rect', 'Rectangle'], ['circle', 'Circle'], ['slot', 'Slot'], ['polygon', 'Polygon'], ['belt', 'Belt round two circles'], ['outline', 'Drawn']], shape, (v) => set((q) => { for (const x of ['w', 'h', 'r', 'd', 'l', 'n', 'pts', 'd1', 'd2', 'c']) delete q[x]; Object.assign(q, { shape: v }, JSON.parse(JSON.stringify(D[v]))); })))];
    if (shape === 'rect') out.push(f('w', 'Outline width'), f('h', 'Outline height'), f('r', 'Outline corners', 0));
    if (shape === 'circle') out.push(f('d', 'Outline diameter'));
    if (shape === 'belt') out.push(f('d1', 'First circle'), f('d2', 'Second circle'), f('c', 'Distance apart'));
    if (shape === 'slot') out.push(f('l', 'Slot length'), f('w', 'Slot width'));
    if (shape === 'polygon') out.push(f('n', 'Sides'), f('d', 'Across corners'));
    if (shape === 'outline') out.push(row(`${k.pts.length} points`, h('button', { class: 'mini', onclick: () => outlineEditor(k.pts, (pts) => set((q) => { q.pts = pts; })) }, '✏ Draw it…')));
    return out;
  }
  // click to add corners, drag to move them, right-click to remove
  function outlineEditor(points, done) {
    let pts = points.map((p) => p.slice()), grab = -1, snap = 1;
    const NS = 'http://www.w3.org/2000/svg', ov = h('div', { class: 'modal-overlay' }), svg = document.createElementNS(NS, 'svg'), txt = h('textarea', { class: 'cad-in', rows: 12, title: 'One corner per line: X, Y and, for an arc to the next corner, a bulge (1 is a half circle)' });
    const nums = pts.every((p) => p.every((x) => Number.isFinite(Number(x)))), span = () => Math.max(25, ...(nums ? pts.flatMap((p) => [Math.abs(p[0]), Math.abs(p[1])]) : [0])) * 1.25;
    let R = span();
    const el = (n, a) => { const e = document.createElementNS(NS, n); for (const k in a) e.setAttribute(k, a[k]); svg.append(e); return e; };
    const draw = (keep) => {
      svg.setAttribute('viewBox', `${-R} ${-R} ${2 * R} ${2 * R}`); svg.replaceChildren();
      const g = R > 60 ? 10 : 5;
      for (let i = -Math.floor(R / g) * g; i <= R; i += g) { el('line', { x1: i, x2: i, y1: -R, y2: R, class: i ? 'g' : 'ax' }); el('line', { y1: i, y2: i, x1: -R, x2: R, class: i ? 'g' : 'ax' }); }
      if (nums) {
        const arc = (a, b) => { const k = Number(a[2]) || 0; if (!k) return `L${b[0]} ${-b[1]}`; const c = Math.hypot(b[0] - a[0], b[1] - a[1]), r = (c * (1 + k * k)) / (4 * Math.abs(k)); return `A${r} ${r} 0 ${Math.abs(k) > 1 ? 1 : 0} ${k > 0 ? 0 : 1} ${b[0]} ${-b[1]}`; };
        el('path', { d: `M${pts[0][0]} ${-pts[0][1]}` + pts.map((p, i) => arc(p, pts[(i + 1) % pts.length])).join('') + 'Z', class: 'o' });
        pts.forEach((p, i) => { const c = el('circle', { cx: p[0], cy: -p[1], r: R / 55, class: 'p' }); c.dataset.i = i; });
      }
      if (!keep) txt.value = pts.map((p) => p.join(', ')).join('\n');
    };
    const at = (e) => { const r = svg.getBoundingClientRect(), k = (2 * R) / Math.min(r.width, r.height); return [((e.clientX - r.left - r.width / 2) * k), -((e.clientY - r.top - r.height / 2) * k)].map((v) => +(Math.round(v / snap) * snap).toFixed(2)); };
    svg.setAttribute('class', 'cad-outline');
    svg.addEventListener('contextmenu', (e) => { e.preventDefault(); if (e.target.dataset.i != null && pts.length > 3) { pts.splice(+e.target.dataset.i, 1); draw(); } });
    svg.addEventListener('pointerdown', (e) => {
      if (e.button || !nums) return;
      if (e.target.dataset.i != null) grab = +e.target.dataset.i;
      else { const q = at(e); let best = 0, bd = Infinity; pts.forEach((p, i) => { const n = pts[(i + 1) % pts.length], dx = n[0] - p[0], dy = n[1] - p[1], t = Math.max(0, Math.min(1, ((q[0] - p[0]) * dx + (q[1] - p[1]) * dy) / (dx * dx + dy * dy || 1))), d = Math.hypot(p[0] + dx * t - q[0], p[1] + dy * t - q[1]); if (d < bd) { bd = d; best = i; } }); pts.splice(best + 1, 0, q); grab = best + 1; }
      svg.setPointerCapture(e.pointerId); draw();
    });
    svg.addEventListener('pointermove', (e) => { if (grab < 0) return; const q = at(e); pts[grab][0] = q[0]; pts[grab][1] = q[1]; draw(); });
    svg.addEventListener('pointerup', () => { grab = -1; });
    txt.addEventListener('input', () => { const p = txt.value.split('\n').map((l) => l.split(/[,;\t ]+/).filter(Boolean).map(value)).filter((l) => l.length); if (p.length > 2 && p.every((l) => l.length === 2 || l.length === 3)) { pts = p; if (nums) draw(true); } });
    const close = () => ov.remove();
    ov.append(h('div', { class: 'modal wide-modal' }, h('div', { class: 'modal-title' }, 'Draw the outline'), h('div', { class: 'cad-row' }, svg, txt), h('p', { class: 'dim2' }, 'Click to add a corner, drag to move it, right-click to remove it. The grid is ' + (R > 60 ? 10 : 5) + ' mm.'), h('div', { class: 'modal-actions cad-row' }, h('button', { class: 'action', onclick: () => { R *= 1.3; draw(true); } }, '− Zoom out'), h('button', { class: 'action', onclick: () => { R /= 1.3; draw(true); } }, '＋ Zoom in'), h('span', { class: 'grow' }), h('button', { class: 'action', onclick: close }, 'Cancel'), h('button', { class: 'action primary', onclick: () => { close(); done(pts); } }, 'Use it'))));
    ov.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); e.stopPropagation(); });
    document.body.append(ov); draw(); txt.focus();
  }
  return { h, esc, n2, time, value, field, pick, section, menu, sheet, resizable, bindSplit, dragWidth, stepForm };
})();
