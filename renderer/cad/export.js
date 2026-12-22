// Files made from the design: STL, 3MF, DXF, PDF drawings, cut lists, build plans.
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const M = node ? require('./model.js') : root.ElectriCADModel3D;
  const X = node ? require('./mesh.js') : root.ElectriCADMesh3D;
  const xml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
  const f = (n) => String(+(+n).toFixed(4));
  // move a mesh by a 3×3 rotation (rows) and an offset
  function moved(m, R, t) {
    const P = m.positions, o = new Float32Array(P.length);
    for (let i = 0; i < P.length; i += 3) for (let r = 0; r < 3; r++) o[i + r] = R[r][0] * P[i] + R[r][1] * P[i + 1] + R[r][2] * P[i + 2] + (t ? t[r] : 0);
    return { positions: o, indices: m.indices };
  }
  function stl(meshes) {
    const n = meshes.reduce((a, m) => a + m.indices.length / 3, 0), buf = new ArrayBuffer(84 + n * 50), v = new DataView(buf);
    'ElectriCAD binary STL, millimetres'.split('').forEach((c, i) => v.setUint8(i, c.charCodeAt(0)));
    v.setUint32(80, n, true);
    let o = 84;
    for (const m of meshes) for (let t = 0; t < m.indices.length / 3; t++) {
      X.normalOf(m, t).n.forEach((x, k) => v.setFloat32(o + k * 4, x, true));
      for (let q = 0; q < 3; q++) for (let k = 0; k < 3; k++) v.setFloat32(o + 12 + q * 12 + k * 4, m.positions[m.indices[t * 3 + q] * 3 + k], true);
      o += 50;
    }
    return new Uint8Array(buf);
  }
  // corners shared by faces are one vertex in 3MF, or slicers call the part broken
  function weld(m) {
    const at = new Map(), pts = [], idx = [], P = m.positions;
    for (const i of m.indices) {
      const k = Math.round(P[i * 3] * 1e4) + ',' + Math.round(P[i * 3 + 1] * 1e4) + ',' + Math.round(P[i * 3 + 2] * 1e4);
      let q = at.get(k);
      if (q == null) { q = pts.length; at.set(k, q); pts.push([P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]); }
      idx.push(q);
    }
    const tris = [];
    for (let t = 0; t < idx.length; t += 3) if (idx[t] !== idx[t + 1] && idx[t + 1] !== idx[t + 2] && idx[t] !== idx[t + 2]) tris.push([idx[t], idx[t + 1], idx[t + 2]]);
    return { pts, tris };
  }
  // every edge used once each way: a closed, printable skin
  function watertight(m) {
    const { tris } = weld(m), e = new Map();
    for (const t of tris) for (let k = 0; k < 3; k++) { const a = t[k], b = t[(k + 1) % 3], id = a < b ? a + '_' + b : b + '_' + a; e.set(id, (e.get(id) || 0) + (a < b ? 1 : -1)); }
    let open = 0;
    for (const v of e.values()) if (v) open++;
    return open === 0;
  }
  function threeMf(items, title) {
    const res = items.map((it, i) => {
      const w = weld(it.mesh), c = /^#[0-9a-f]{6}$/i.test(it.color || '') ? it.color.toUpperCase() : '#8899AA';
      return `  <basematerials id="${100 + i}"><base name="${xml(it.material || 'PLA')}" displaycolor="${c}FF"/></basematerials>\n  <object id="${i + 1}" type="model" name="${xml(it.name)}" pid="${100 + i}" pindex="0"><mesh>\n<vertices>${w.pts.map((p) => `<vertex x="${f(p[0])}" y="${f(p[1])}" z="${f(p[2])}"/>`).join('')}</vertices>\n<triangles>${w.tris.map((t) => `<triangle v1="${t[0]}" v2="${t[1]}" v3="${t[2]}"/>`).join('')}</triangles>\n</mesh></object>`;
    }).join('\n');
    return [
      { name: '[Content_Types].xml', text: '<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>' },
      { name: '_rels/.rels', text: '<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>' },
      { name: '3D/3dmodel.model', text: `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">\n <metadata name="Title">${xml(title || 'Design')}</metadata>\n <metadata name="Application">ElectriCAD</metadata>\n <resources>\n${res}\n </resources>\n <build>\n${items.map((_, i) => `  <item objectid="${i + 1}"/>`).join('\n')}\n </build>\n</model>\n` }];
  }

  // ---- lying flat ----------------------------------------------------------------------
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
  // rotation that turns direction n to point straight down
  function faceDown(n) {
    const z = unit(n).map((x) => -x), a = Math.abs(z[0]) < 0.9 && Math.abs(z[2]) > 0.9 ? [1, 0, 0] : Math.abs(z[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1], x = unit(cross(a, z)), y = cross(z, x);
    return Math.abs(z[2]) > 0.9 ? [unit(cross([0, 1, 0], z)), unit(cross(z, cross([0, 1, 0], z))), z] : [x, y, z];
  }
  // the way down that needs the least support, from the part's own flat faces
  function layFlat(mesh, faces) {
    const flats = faces.filter((x) => x.type === 'plane').sort((a, b) => b.area - a.area).slice(0, 10), seen = [];
    let best = null;
    for (const q of flats.concat([{ normal: [0, 0, -1], area: 0 }])) {
      if (seen.some((s) => s[0] * q.normal[0] + s[1] * q.normal[1] + s[2] * q.normal[2] > 0.999)) continue;
      seen.push(q.normal);
      const R = faceDown(q.normal), m = moved(mesh, R), b = X.bounds(m), hang = X.overhangs(m, 45);
      let sits = 0;
      for (let t = 0; t < m.indices.length / 3; t++) { const k = X.normalOf(m, t); if (k.n[2] < -0.99 && k.at[2] < b.min[2] + 0.05) sits += k.area; }
      const score = hang.area * 2 + (b.max[2] - b.min[2]) * 2 - Math.min(sits, 4000) * 0.6;
      if (sits > 5 && (!best || score < best.score)) best = { score, R, overhang: hang.area, contact: sits };
    }
    return best || { R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], overhang: 0, contact: 0 };
  }
  // rows of parts on a print bed; returns several plates when one is not enough
  function plates(items, bed, gap) {
    const g = gap == null ? 6 : gap, laid = items.map((it) => {
      const R = layFlat(it.mesh, it.faces).R;
      let m = moved(it.mesh, R), b = X.bounds(m), s = b.max.map((x, i) => x - b.min[i]);
      if (s[0] > bed[0] && s[1] <= bed[0] && s[0] <= bed[1]) { m = moved(m, [[0, -1, 0], [1, 0, 0], [0, 0, 1]]); b = X.bounds(m); s = b.max.map((x, i) => x - b.min[i]); }
      return { it, m, b, s, big: s[0] > bed[0] || s[1] > bed[1] || s[2] > bed[2] };
    }).sort((a, b) => b.s[1] - a.s[1]);
    const out = [];
    let cur = null, x = 0, y = 0, row = 0;
    for (const q of laid) {
      if (cur && x + q.s[0] > bed[0]) { x = 0; y += row + g; row = 0; }
      if (!cur || y + q.s[1] > bed[1]) { cur = []; out.push(cur); x = y = row = 0; }
      cur.push(Object.assign({}, q.it, { tooBig: q.big, mesh: moved(q.m, [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [x - q.b.min[0], y - q.b.min[1], -q.b.min[2]]) }));
      x += q.s[0] + g; row = Math.max(row, q.s[1]);
    }
    return out;
  }

  // ---- laser cutting ----------------------------------------------------------------------
  // flat: from the worker. Lines stay lines and circles stay circles in the DXF.
  function dxf(flats, kerf) {
    void kerf;
    const out = ['0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1009', '9', '$INSUNITS', '70', '4', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES'];
    const add = (...a) => a.forEach((x) => out.push(typeof x === 'number' ? f(x) : x));
    let left = 0;
    for (const q of flats) {
      const n = unit(q.face.normal), a = Math.abs(n[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1], u = Math.abs(n[2]) > 0.9 ? unit(a.map((x, i) => x - n[i] * n[0])) : unit(cross(a, n)), v = cross(n, u);
      const pr = (p) => [p[0] * u[0] + p[1] * u[1] + p[2] * u[2], p[0] * v[0] + p[1] * v[1] + p[2] * v[2]];
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity;
      for (const e of q.edges) for (let i = 0; i < e.points.length; i += 3) { const p = pr(e.points.slice(i, i + 3)); x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); }
      const at = (p) => { const k = pr(p); return [k[0] - x0 + left, k[1] - y0]; }, layer = String(q.name || 'CUT').toUpperCase().replace(/[^A-Z0-9_-]+/g, '_').slice(0, 30);
      for (const e of q.edges) {
        if (e.type === 'line') { const s = at(e.start), t = at(e.end); add('0', 'LINE', '8', layer, '10', s[0], '20', s[1], '11', t[0], '21', t[1]); }
        else if (e.type === 'circle' && e.closed) { const c = at(e.center); add('0', 'CIRCLE', '8', layer, '10', c[0], '20', c[1], '40', e.radius); }
        else if (e.type === 'circle') {
          const c = at(e.center), deg = (p) => { const k = at(p); return ((Math.atan2(k[1] - c[1], k[0] - c[0]) * 180) / Math.PI + 360) % 360; };
          let s = deg(e.start), t = deg(e.end);
          const mid = deg(e.mid), span = (t - s + 360) % 360;
          if ((mid - s + 360) % 360 > span) [s, t] = [t, s];
          add('0', 'ARC', '8', layer, '10', c[0], '20', c[1], '40', e.radius, '50', s, '51', t);
        } else for (let i = 0; i + 5 < e.points.length; i += 6) { const s = at(e.points.slice(i, i + 3)), t = at(e.points.slice(i + 3, i + 6)); add('0', 'LINE', '8', layer, '10', s[0], '20', s[1], '11', t[0], '21', t[1]); }
      }
      left += x1 - x0 + 8;
    }
    add('0', 'ENDSEC', '0', 'EOF');
    return out.join('\r\n') + '\r\n';
  }

  // ---- PDF, just lines and text --------------------------------------------------------------
  function pdf(pages) {
    const obj = [], add = (s) => obj.push(s), esc = (s) => String(s).replace(/[×–—’“”·→≥²³°Ø]/g, (c) => ({ '×': '\\327', '–': '-', '—': '-', '’': "'", '“': '"', '”': '"', '·': '\\267', '→': '->', '≥': '>=', '²': '\\262', '³': '\\263', '°': '\\260', 'Ø': '\\330' }[c])).replace(/[()]/g, '\\$&').replace(/[^\x20-\x7e]/g, '?');
    add('<</Type/Catalog/Pages 2 0 R>>'); add(null); add('<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>'); add('<</Type/Font/Subtype/Type1/BaseFont/Helvetica-Bold/Encoding/WinAnsiEncoding>>');
    const kids = [];
    for (const p of pages) {
      const k = 72 / 25.4, s = [];
      for (const i of p.items) {
        if (i.text != null) s.push(`BT /F${i.bold ? 2 : 1} ${f(i.size || 9)} Tf ${i.turn ? `0 1 -1 0 ${f(i.x * k)} ${f(i.y * k)} Tm` : `${f(i.x * k)} ${f(i.y * k)} Td`} (${esc(i.text)}) Tj ET`);
        else s.push(`${f((i.w || 0.25) * k)} w [${i.dash ? '3 2' : ''}] 0 d ${i.grey ? '0.55 G' : '0 G'} ${i.lines.map((l) => `${f(l[0] * k)} ${f(l[1] * k)} m ${f(l[2] * k)} ${f(l[3] * k)} l`).join(' ')} S`);
      }
      const body = s.join('\n');
      add(`<</Length ${body.length}>>\nstream\n${body}\nendstream`);
      add(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${f(p.w * k)} ${f(p.h * k)}]/Resources<</Font<</F1 3 0 R/F2 4 0 R>>>>/Contents ${obj.length} 0 R>>`);
      kids.push(obj.length + ' 0 R');
    }
    obj[1] = `<</Type/Pages/Kids[${kids.join(' ')}]/Count ${kids.length}>>`;
    let out = '%PDF-1.4\n';
    const at = obj.map((o, i) => { const p = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return p; });
    const x = out.length;
    return out + `xref\n0 ${obj.length + 1}\n0000000000 65535 f \n${at.map((p) => String(p).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<</Size ${obj.length + 1}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF\n`;
  }
  const VIEWS = {
    front: { name: 'Front', dir: [0, -1, 0], right: [1, 0, 0], up: [0, 0, 1] }, top: { name: 'Top', dir: [0, 0, 1], right: [1, 0, 0], up: [0, 1, 0] }, right: { name: 'Right', dir: [1, 0, 0], right: [0, 1, 0], up: [0, 0, 1] },
    iso: { name: '', dir: unit([-1, -1.3, 1]), right: unit(cross([0, 0, 1], unit([-1, -1.3, 1]))), up: cross(unit([-1, -1.3, 1]), unit(cross([0, 0, 1], unit([-1, -1.3, 1])))) }
  };
  // one A4 sheet per part: three views and a picture, third-angle, with sizes
  function drawingPage(part, sheets) {
    const W = 297, H = 210, items = [], size = part.size, frame = [[8, 8, W - 8, 8], [W - 8, 8, W - 8, H - 8], [W - 8, H - 8, 8, H - 8], [8, H - 8, 8, 8], [8, 26, W - 8, 26]];
    items.push({ lines: frame, w: 0.4 });
    const fit = Math.min(125 / Math.max(size[0], 1), 62 / Math.max(size[1], 1), 62 / Math.max(size[2], 1), 200 / (size[0] + size[1] + 30));
    const nice = [10, 5, 4, 3, 2, 1.5, 1, 0.75, 0.5, 0.4, 0.25, 0.2, 0.1, 0.05].find((s) => s <= fit) || fit;
    const place = (v, L, cx, cy, sc, hidden) => {
      const all = L.visible.concat(L.hidden);
      if (!all.length) return null;
      const xs = all.flatMap((l) => [l[0], l[2]]), ys = all.flatMap((l) => [l[1], l[3]]), mx = (Math.min(...xs) + Math.max(...xs)) / 2, my = (Math.min(...ys) + Math.max(...ys)) / 2;
      const map = (l) => [(l[0] - mx) * sc + cx, (l[1] - my) * sc + cy, (l[2] - mx) * sc + cx, (l[3] - my) * sc + cy];
      if (hidden && L.hidden.length) items.push({ lines: L.hidden.map(map), w: 0.13, dash: true, grey: true });
      if (L.visible.length) items.push({ lines: L.visible.map(map), w: 0.3 });
      return { x0: (Math.min(...xs) - mx) * sc + cx, x1: (Math.max(...xs) - mx) * sc + cx, y0: (Math.min(...ys) - my) * sc + cy, y1: (Math.max(...ys) - my) * sc + cy };
    };
    const cx = 22 + (size[0] * nice) / 2 + 8, fy = 48 + (size[2] * nice) / 2, ty = fy + (size[2] * nice) / 2 + 20 + (size[1] * nice) / 2, rx = cx + (size[0] * nice) / 2 + 26 + (size[1] * nice) / 2;
    const F = place('front', sheets.front, cx, fy, nice, true), T = place('top', sheets.top, cx, ty, nice, true), Rr = place('right', sheets.right, rx, fy, nice, true);
    const iso = sheets.iso.visible, ex = iso.length ? Math.max(...iso.flatMap((l) => [Math.abs(l[0] - l[2]), 1])) : 1; void ex;
    if (iso.length) { const xs = iso.flatMap((l) => [l[0], l[2]]), ys = iso.flatMap((l) => [l[1], l[3]]); place('iso', { visible: iso, hidden: [] }, 236, 140, Math.min(90 / (Math.max(...xs) - Math.min(...xs)), 85 / (Math.max(...ys) - Math.min(...ys))), false); }
    const arrow = (x, y, dx, dy) => [[x, y, x + dx * 2 - dy * 0.7, y + dy * 2 + dx * 0.7], [x, y, x + dx * 2 + dy * 0.7, y + dy * 2 - dx * 0.7]];
    const wide = (b, y, v) => { items.push({ w: 0.13, lines: [[b.x0, b.y0 - 1, b.x0, y - 1.5], [b.x1, b.y0 - 1, b.x1, y - 1.5], [b.x0, y, b.x1, y], ...arrow(b.x0, y, 1, 0), ...arrow(b.x1, y, -1, 0)] }); items.push({ text: f(+v.toFixed(2)), x: (b.x0 + b.x1) / 2 - 3, y: y + 1, size: 8 }); };
    const tall = (b, x, v) => { items.push({ w: 0.13, lines: [[b.x0 - 1, b.y0, x - 1.5, b.y0], [b.x0 - 1, b.y1, x - 1.5, b.y1], [x, b.y0, x, b.y1], ...arrow(x, b.y0, 0, 1), ...arrow(x, b.y1, 0, -1)] }); items.push({ text: f(+v.toFixed(2)), x: x - 1, y: (b.y0 + b.y1) / 2 - 3, size: 8, turn: true }); };
    if (F) { wide(F, F.y0 - 8, size[0]); tall(F, F.x0 - 7, size[2]); items.push({ text: 'FRONT', x: F.x0, y: F.y1 + 3, size: 7 }); }
    if (T) { tall(T, T.x0 - 7, size[1]); items.push({ text: 'TOP', x: T.x0, y: T.y1 + 3, size: 7 }); }
    if (Rr) items.push({ text: 'RIGHT', x: Rr.x0, y: Rr.y1 + 3, size: 7 });
    // hole sizes, grouped
    const holes = {};
    for (const h of part.holes || []) { const k = f(+(h.radius * 2).toFixed(2)); holes[k] = (holes[k] || 0) + 1; }
    Object.entries(holes).slice(0, 9).forEach(([d, n], i) => items.push({ text: `${n} × Ø${d}`, x: 196, y: 84 - i * 5, size: 8 }));
    items.push({ text: part.name, x: 12, y: 18, size: 13, bold: true }, { text: part.project || '', x: 12, y: 12, size: 8 }, { text: part.material, x: 110, y: 18, size: 9 }, { text: `Scale ${nice >= 1 ? f(nice) + ':1' : '1:' + f(1 / nice)}`, x: 110, y: 12, size: 9 }, { text: 'Sizes in mm · third-angle', x: 160, y: 18, size: 9 }, { text: `About ${part.grams} g`, x: 160, y: 12, size: 9 }, { text: part.date || '', x: 250, y: 12, size: 9 });
    return { w: W, h: H, items };
  }

  // ---- lists and estimates ---------------------------------------------------------------------
  // time and filament for a typical printer: 0.2 mm layers, 3 walls, 15% inside
  function printEstimate(m, mat, o) {
    const q = Object.assign({ layer: 0.2, walls: 3, line: 0.45, infill: 0.15, flow: 9 }, o || {});
    const skin = Math.min(m.volume, m.area * q.walls * q.line * 0.85), plastic = skin + (m.volume - skin) * q.infill, h = m.bounds.max[2] - m.bounds.min[2];
    const grams = (plastic / 1000) * mat.density, sec = plastic / q.flow + (h / q.layer) * 4 + 240;
    return { grams, metres: plastic / (Math.PI * 0.875 * 0.875) / 1000, minutes: sec / 60 };
  }
  function hardware(doc) {
    const vars = M.paramValues(doc.params), n = {};
    const add = (k, c) => { n[k] = (n[k] || 0) + c; };
    for (const p of doc.parts) for (const s of M.resolvePart(doc, p, vars).steps) if (s.op === 'hole' && s.screw) {
      const c = M.copies(s.repeat).length;
      if (s.kind === 'insert') add(`${s.screw} heat-set insert`, c);
      if (s.kind === 'tap' || s.kind === 'insert') add(`${s.screw} screw`, c);
    }
    if (!Object.keys(n).some((k) => /screw$/.test(k))) for (const p of doc.parts) for (const s of M.resolvePart(doc, p, vars).steps) if (s.op === 'hole' && s.screw && s.kind !== 'insert') add(`${s.screw} screw and nut`, M.copies(s.repeat).length);
    return Object.entries(n).map(([name, qty]) => ({ name, qty, kind: 'Hardware' }));
  }
  // measures: part id → measures. electronics: [{name, qty, note}]
  function partsList(doc, measures, electronics) {
    const rows = (electronics || []).map((e) => Object.assign({ kind: 'Electronics' }, e));
    rows.push(...hardware(doc));
    for (const p of doc.parts) {
      const m = measures[p.id], mat = M.MATERIALS[p.material];
      if (!m) continue;
      const s = m.bounds.max.map((x, i) => x - m.bounds.min[i]);
      rows.push({ kind: mat.sheet ? 'Sheet part' : 'Printed part', name: p.name, qty: p.qty || 1, note: `${mat.name}, ${s.map((x) => f(+x.toFixed(1))).join(' × ')} mm, ${mat.sheet ? ((m.volume / 1000) * mat.density).toFixed(0) : printEstimate(m, mat).grams.toFixed(0)} g` });
    }
    return rows;
  }
  function cutList(doc, measures) {
    return doc.parts.filter((p) => M.MATERIALS[p.material].sheet && measures[p.id]).map((p) => {
      const m = measures[p.id], s = m.bounds.max.map((x, i) => x - m.bounds.min[i]).sort((a, b) => a - b), rod = s[1] < s[2] / 5;
      return { name: p.name, material: M.MATERIALS[p.material].name, qty: p.qty || 1, kind: rod ? 'Rod or bar' : 'Sheet', thickness: +s[0].toFixed(2), width: +s[1].toFixed(1), length: +s[2].toFixed(1) };
    });
  }
  const csv = (rows, cols) => [cols.map((c) => c[1]).join(','), ...rows.map((r) => cols.map(([k]) => { let v = String(r[k] == null ? '' : r[k]); if (/^[=+@]/.test(v)) v = "'" + v; return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(','))].join('\r\n') + '\r\n';
  function planSteps(doc, board) {
    if (Array.isArray(doc.plan) && doc.plan.length) return doc.plan.map((s) => ({ title: String(s.title || 'Step'), text: String(s.text || ''), show: s.parts || null }));
    const vars = M.paramValues(doc.params), out = [], mat = (p) => M.MATERIALS[p.material], printed = doc.parts.filter((p) => !mat(p).sheet), sheet = doc.parts.filter((p) => mat(p).sheet), hw = (p, kind) => M.resolvePart(doc, p, vars).steps.filter((s) => s.op === 'hole' && s.kind === kind);
    const names = (l) => l.map((p) => p.name).join(', ');
    if (printed.length) out.push({ title: 'Print the parts', text: `Print ${names(printed)}. Use the lay-flat export so each part sits on its best side.`, show: printed.map((p) => p.id) });
    if (sheet.length) out.push({ title: 'Cut the flat parts', text: `Cut ${names(sheet)} from sheet, using the cut list. Dry-fit them before any glue.`, show: sheet.map((p) => p.id) });
    const ins = doc.parts.filter((p) => hw(p, 'insert').length);
    if (ins.length) out.push({ title: 'Press in the heat-set inserts', text: ins.map((p) => `${p.name}: ${hw(p, 'insert').length} × ${hw(p, 'insert')[0].screw}`).join('. ') + '. Heat them with a soldering iron and stop level with the surface.', show: ins.map((p) => p.id) });
    if (board && doc.board) { const base = doc.parts[0], q = base ? hw(base, 'tap').concat(hw(base, 'insert')) : []; out.push({ title: `Fit the ${board.name}`, text: `Lower the board into ${base ? base.name.toLowerCase() : 'the base'}, sockets lined up with their openings.` + (q.length ? ` Hold it with ${q.length} × ${q[0].screw} screws; stop as soon as they are snug.` : ''), show: base ? [base.id] : null, board: true }); out.push({ title: 'Connect the wiring', text: 'Plug in the wires and check the circuit on the bench before closing the case.', show: base ? [base.id] : null, board: true }); }
    const { by } = root.ElectriCADMotion3D ? root.ElectriCADMotion3D.chain(doc) : node ? require('./motion.js').chain(doc) : { by: {} };
    const done = new Set(doc.parts.filter((p) => !by[p.id]).slice(0, 1).map((p) => p.id));
    for (const p of doc.parts) {
      if (done.has(p.id)) continue;
      done.add(p.id);
      const j = by[p.id], on = j && doc.parts.find((x) => x.id === j.a);
      out.push({ title: `Add the ${p.name.toLowerCase()}`, text: j ? `Fit ${p.name.toLowerCase()} to ${on ? on.name.toLowerCase() : 'its place'}${j.type === 'fixed' ? '' : ` so it can ${j.type === 'slider' ? 'slide' : 'turn'} freely`}.` : /lid/i.test(p.name) ? `Put ${p.name.toLowerCase()} on${hw(p, 'tap').length ? ` and screw it down with ${hw(p, 'tap').length} × ${hw(p, 'tap')[0].screw} screws` : ' and press until it seats all round'}.` : `Put ${p.name.toLowerCase()} in place.`, show: [...done], board: !!doc.board });
    }
    return out;
  }
  // a page that stands on its own: pictures inside, prints from any browser
  function planHtml(doc, o) {
    const row = (r) => `<tr><td>${xml(r.kind)}</td><td>${xml(r.name)}</td><td>${xml(r.qty)}</td><td>${xml(r.note || '')}</td></tr>`;
    return `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><title>${xml(doc.name)}: build plan</title><style>body{font:16px/1.5 "Segoe UI",system-ui,sans-serif;max-width:900px;margin:32px auto;padding:0 20px;color:#1b1f24}h1{margin:0 0 4px}img{max-width:100%;border:1px solid #d5dae0;border-radius:8px}table{border-collapse:collapse;width:100%;margin:12px 0}td,th{border-bottom:1px solid #d5dae0;padding:6px 8px;text-align:left}section{break-inside:avoid;margin:28px 0}.n{color:#5a6673}</style>
<h1>${xml(doc.name)}</h1><p class="n">Build plan · ${xml(o.date || '')}</p>${o.cover ? `<img src="${o.cover}" alt="The finished design">` : ''}
<h2>Parts</h2><table><tr><th>Type</th><th>Part</th><th>Qty</th><th>Details</th></tr>${o.rows.map(row).join('')}</table>
${o.cuts.length ? `<h2>Cut list</h2><table><tr><th>Part</th><th>Material</th><th>Qty</th><th>Size, mm</th></tr>${o.cuts.map((c) => `<tr><td>${xml(c.name)}</td><td>${xml(c.material)}</td><td>${c.qty}</td><td>${c.length} × ${c.width} × ${c.thickness}</td></tr>`).join('')}</table>` : ''}
${o.printed ? `<p class="n">Printing: about ${xml(o.printed)}. An estimate for a typical printer; your slicer knows better.</p>` : ''}<h2>Steps</h2>${o.steps.map((s, i) => `<section><h3>${i + 1}. ${xml(s.title)}</h3>${s.image ? `<img src="${s.image}" alt="${xml(s.title)}">` : ''}<p>${xml(s.text)}</p></section>`).join('')}</html>`;
  }
  const api = { stl, threeMf, weld, watertight, moved, layFlat, plates, dxf, pdf, VIEWS, drawingPage, printEstimate, hardware, partsList, cutList, csv, planSteps, planHtml };
  if (node) module.exports = api;
  else root.ElectriCADExport3D = api;
})(typeof window !== 'undefined' ? window : globalThis);
