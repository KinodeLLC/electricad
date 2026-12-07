// Compact PCB assembly and footprint viewer. Geometry comes from pcb.json and
// the footprint library; physical package heights are shown only when known.
(function (root) {
  'use strict';
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const finite = (v) => typeof v === 'number' && Number.isFinite(v);
  const mm = (v) => finite(v) ? Number(v.toFixed(3)).toString() + ' mm' : 'unknown';

  function measure(fp) {
    if (!fp) return null;
    const pads = (fp.pads || []).filter((p) => finite(p.x) && finite(p.y) && finite(p.w) && finite(p.h));
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    const add = (x, y) => { if (finite(x) && finite(y)) { x1 = Math.min(x1, x); y1 = Math.min(y1, y); x2 = Math.max(x2, x); y2 = Math.max(y2, y); } };
    for (const p of pads) { add(p.x - p.w / 2, p.y - p.h / 2); add(p.x + p.w / 2, p.y + p.h / 2); }
    for (const s of fp.silk || []) {
      if (s.l) { add(s.l[0], s.l[1]); add(s.l[2], s.l[3]); }
      if (s.c) { add(s.c[0] - s.c[2], s.c[1] - s.c[2]); add(s.c[0] + s.c[2], s.c[1] + s.c[2]); }
    }
    for (const h of fp.npth || []) if (finite(h.x) && finite(h.y) && finite(h.d)) {
      add(h.x - h.d / 2, h.y - h.d / 2); add(h.x + h.d / 2, h.y + h.d / 2);
    }
    if (!Number.isFinite(x1)) return null;
    const nearest = pads.map((p, i) => {
      let d = Infinity;
      for (let j = 0; j < pads.length; j++) if (j !== i) {
        const q = pads[j], v = Math.hypot(p.x - q.x, p.y - q.y);
        if (v > 1e-6) d = Math.min(d, v);
      }
      return Number.isFinite(d) ? +d.toFixed(3) : null;
    });
    const distances = nearest.filter((v) => v != null);
    return { bounds: { x1, y1, x2, y2 }, width: +(x2 - x1).toFixed(3), height: +(y2 - y1).toFixed(3),
      pads, nearest, pitchMin: distances.length ? Math.min(...distances) : null,
      pitchMax: distances.length ? Math.max(...distances) : null };
  }

  const proj = (x, y, z) => [130 + x * .85 - y * .48, 105 + x * .27 + y * .46 - z];
  const points = (xs) => xs.map((p) => p.map((n) => n.toFixed(1)).join(',')).join(' ');
  function slab(x1, y1, x2, y2, scale, cx, cy, color) {
    const P = (x, y, z) => proj((x - cx) * scale, (y - cy) * scale, z);
    const a = P(x1, y1, 0), b = P(x2, y1, 0), c = P(x2, y2, 0), d = P(x1, y2, 0);
    const aa = P(x1, y1, 7), bb = P(x2, y1, 7), cc = P(x2, y2, 7), dd = P(x1, y2, 7);
    return `<polygon points="${points([a,b,c,d])}" fill="#0a3940" stroke="#426d6a"/>` +
      `<polygon points="${points([b,c,cc,bb])}" fill="#174a4c"/><polygon points="${points([c,d,dd,cc])}" fill="#113f42"/>` +
      `<polygon points="${points([aa,bb,cc,dd])}" fill="${color}" stroke="#8bd1cb" stroke-width="1"/>`;
  }
  function footprintSvg(entry, fp, data) {
    if (!data) return '<div class="pv-empty">No footprint geometry available</div>';
    const b = data.bounds, cx = (b.x1 + b.x2) / 2, cy = (b.y1 + b.y2) / 2;
    const scale = Math.min(7, 150 / Math.max(1, data.width + data.height * .55));
    const P = (x, y, z) => proj((x - cx) * scale, (y - cy) * scale, z);
    const body = slab(b.x1, b.y1, b.x2, b.y2, scale, cx, cy, entry.kind === 'board' ? '#086b87' : '#303946');
    const pads = data.pads.map((p) => {
      const [x,y] = P(p.x,p.y,9);
      const rx = Math.max(2.5, p.w * scale * .33), ry = Math.max(1.8, p.h * scale * .22);
      return `<ellipse cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" rx="${rx.toFixed(1)}" ry="${ry.toFixed(1)}" fill="#dcae55" stroke="#f8d991"/>`;
    }).join('');
    return `<svg class="pv-svg" viewBox="0 0 260 200" role="img" aria-label="3D footprint preview of ${esc(entry.ref || entry.name || fp.name)}"><title>Footprint preview; component body height is not inferred</title>${body}${pads}</svg>`;
  }

  function assemblySvg(entry) {
    const board = entry.board || {}, w = Number(board.w), h = Number(board.h);
    if (!(w > 0 && h > 0)) return '<div class="pv-empty">Set a board size to preview the assembly</div>';
    const scale = Math.min(6, 155 / Math.max(w, h * .65));
    const cx = w / 2, cy = h / 2;
    let shapes = slab(0, 0, w, h, scale, cx, cy, '#086b67');
    const P = (x, y, z) => proj((x - cx) * scale, (y - cy) * scale, z);
    for (const c of entry.components || []) {
      const fp = c.footprint || (root.ElectriCADPcb && root.ElectriCADPcb.footprint(c.fp));
      const data = measure(fp), pl = c.placement;
      if (!data || !pl || !finite(pl.x) || !finite(pl.y)) continue;
      const width = Math.max(1, data.width), height = Math.max(1, data.height);
      const [x,y] = P(pl.x,pl.y,11);
      const rw = Math.max(3, Math.min(width * scale * .55, 45));
      const rh = Math.max(2, Math.min(height * scale * .3, 26));
      shapes += `<rect x="${(x-rw/2).toFixed(1)}" y="${(y-rh/2).toFixed(1)}" width="${rw.toFixed(1)}" height="${rh.toFixed(1)}" rx="2" fill="#343d4b" stroke="#c4cfda"/>`;
    }
    return `<svg class="pv-svg" viewBox="0 0 260 200" role="img" aria-label="3D assembly preview"><title>Placement preview; package heights are not inferred</title>${shapes}</svg>`;
  }

  function mount(container, initialEntries, onSelect) {
    let entries = Array.isArray(initialEntries) ? initialEntries.slice() : [], selected = 0;
    function draw() {
      const count = entries.length, e = entries[selected];
      if (!e) { container.innerHTML = '<section class="pv-panel"><b>3D parts</b><div class="pv-empty">Place parts on the wiring canvas to browse them here.</div></section>'; return; }
      const fp = e.footprint || (root.ElectriCADPcb && root.ElectriCADPcb.footprint(e.fp));
      const d = measure(fp), assembly = e.kind === 'assembly';
      const title = assembly ? 'Assembly' : (e.ref || e.name || 'Part');
      const detail = assembly ? `${(e.components || []).length} placed parts` : (e.value || e.name || e.fp || '');
      const pitch = d && d.pitchMin != null ? (d.pitchMin === d.pitchMax ? mm(d.pitchMin) : `${mm(d.pitchMin)}–${mm(d.pitchMax)}`) : 'unknown';
      const dims = assembly ? `<div>Board: ${mm(Number(e.board && e.board.w))} × ${mm(Number(e.board && e.board.h))}</div>` :
        `<div>Footprint: ${d ? mm(d.width) + ' × ' + mm(d.height) : 'unknown'}</div><div>Nearest pin spacing: ${pitch}</div><div>Body height: ${finite(e.heightMm) ? mm(e.heightMm) : 'unknown'}</div>`;
      const rows = d ? d.pads.map((p, i) => `<tr><td>${esc(p.num)}</td><td>${mm(p.x)}, ${mm(p.y)}</td><td>${mm(p.w)} × ${mm(p.h)}</td><td>${p.drill ? mm(p.drill) : 'SMD'}</td><td>${mm(d.nearest[i])}</td></tr>`).join('') : '';
      container.innerHTML = `<section class="pv-panel"><div class="pv-head"><b>3D parts</b><span>${selected+1} / ${count}</span></div>
        <div class="pv-nav"><button class="mini" data-pv="prev" title="Previous part" aria-label="Previous part">‹</button>
        <select class="input slim" data-pv="pick" aria-label="Choose part">${entries.map((item, i) => `<option value="${i}" ${i===selected?'selected':''}>${esc(item.kind === 'assembly' ? 'Assembly' : `${item.ref || item.name || 'Part'} · ${item.value || item.name || ''}`)}</option>`).join('')}</select>
        <button class="mini" data-pv="next" title="Next part" aria-label="Next part">›</button></div>
        <div class="pv-title">${esc(title)}</div><div class="pv-sub">${esc(detail)}</div>
        ${assembly ? assemblySvg(e) : footprintSvg(e, fp || {}, d)}
        <div class="pv-dims">${dims}</div>
        ${!assembly && d && d.pads.length ? `<details class="pv-pads"><summary>${d.pads.length} pads and pin measurements</summary><div class="pv-scroll"><table><thead><tr><th>Pin</th><th>Center (x, y)</th><th>Pad (w × h)</th><th>Drill</th><th>Nearest</th></tr></thead><tbody>${rows}</tbody></table></div></details>` : ''}
        ${e.check ? `<div class="pv-note">${esc(e.check)}</div>` : ''}
        <div class="pv-note">Preview uses footprint geometry. Confirm the exact package and physical height against the maker's datasheet before fabrication.</div></section>`;
      const choose = (i) => { selected = (i + count) % count; draw(); if (typeof onSelect === 'function') onSelect(selected, entries[selected]); };
      container.querySelector('[data-pv="prev"]').addEventListener('click', () => choose(selected - 1));
      container.querySelector('[data-pv="next"]').addEventListener('click', () => choose(selected + 1));
      container.querySelector('[data-pv="pick"]').addEventListener('change', (ev) => choose(Number(ev.target.value)));
    }
    draw();
    return {
      setEntries(next) { const ref = entries[selected] && entries[selected].ref; entries = Array.isArray(next) ? next.slice() : []; const i = entries.findIndex((e) => ref && e.ref === ref); selected = i >= 0 ? i : Math.min(selected, Math.max(0, entries.length - 1)); draw(); },
      select(i) { if (!entries.length) return; selected = Math.max(0, Math.min(entries.length - 1, Number(i) || 0)); draw(); },
      getSelectedIndex() { return selected; }
    };
  }

  const api = { mount, measure };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ElectriCADPcbPartView = api;
})(typeof window !== 'undefined' ? window : globalThis);
