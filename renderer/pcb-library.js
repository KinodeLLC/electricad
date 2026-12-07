// Project part records stay with pcb.json so the chosen package and source can
// be reviewed alongside each board revision.
(function (root) {
  'use strict';
  const clean = (value, limit) => String(value == null ? '' : value).trim().slice(0, limit);

  function ensure(layout) {
    if (!layout.library || typeof layout.library !== 'object' || Array.isArray(layout.library)) layout.library = {};
    return layout.library;
  }

  function signature(comp, pcb) {
    const fp = comp.fpData || (pcb && pcb.footprint(comp.fp));
    return JSON.stringify({ footprint: comp.fp || '', pads: (fp && fp.pads || []).map((pad) =>
      [String(pad.num), pad.x, pad.y, pad.w, pad.h, pad.drill || 0]), mapping: (comp.pads || []).map((pad) =>
      [String(pad.key || ''), String(pad.pad || ''), String(pad.label || '')]) });
  }

  function set(layout, ref, patch) {
    if (!ref || typeof patch !== 'object' || !patch) throw new Error('Part reference and changes are required');
    const records = ensure(layout), old = records[ref] || {};
    const next = { ...old };
    if ('approved' in patch) next.approved = !!patch.approved;
    if ('signature' in patch) next.signature = clean(patch.signature, 20000);
    for (const key of ['revision', 'source', 'note']) if (key in patch) next[key] = clean(patch[key], key === 'note' ? 500 : 200);
    if (next.source && !/^https?:\/\/[^\s]+$/i.test(next.source)) throw new Error('Part source must be an HTTP or HTTPS URL');
    records[ref] = next;
    return next;
  }

  function audit(layout, net, pcb) {
    const records = ensure(layout), issues = [], refs = new Set((net.comps || []).map((c) => c.ref));
    for (const c of net.comps || []) {
      if (c.type === 'board') continue;
      const fp = c.fpData || (pcb && pcb.footprint(c.fp));
      if (!fp) { issues.push({ severity: 'error', ref: c.ref, message: `${c.ref}: footprint ${c.fp || '(none)'} is unavailable` }); continue; }
      const numbers = new Set((fp.pads || []).map((p) => String(p.num)));
      const missing = [...new Set((c.pads || []).map((p) => String(p.pad)).filter((pad) => !numbers.has(pad)))];
      if (missing.length) issues.push({ severity: 'error', ref: c.ref, message: `${c.ref}: footprint is missing pad ${missing.join(', ')}` });
      if (c.check) issues.push({ severity: 'warning', ref: c.ref, message: `${c.ref}: ${c.check}` });
      if (!records[c.ref] || !records[c.ref].approved || records[c.ref].signature !== signature(c, pcb))
        issues.push({ severity: 'warning', ref: c.ref, message: `${c.ref}: package and pinout need approval` });
    }
    for (const ref of Object.keys(records)) if (!refs.has(ref)) issues.push({ severity: 'warning', ref, message: `${ref}: stale project part record` });
    return issues;
  }

  function manifest(layout, net, pcb) {
    const records = ensure(layout);
    return { schema: 1, parts: (net.comps || []).filter((c) => c.type !== 'board').map((c) => ({
      ref: c.ref, value: c.value || c.name || '', footprint: (pcb.footprint(c.fp) || {}).name || c.fp || '',
      lcsc: c.lcsc || '', maker: c.maker || '', mfr: c.mfr || '',
      approved: !!(records[c.ref] && records[c.ref].approved && records[c.ref].signature === signature(c, pcb)),
      revision: (records[c.ref] || {}).revision || '', source: (records[c.ref] || {}).source || '',
      note: (records[c.ref] || {}).note || ''
    })) };
  }

  const api = { ensure, set, signature, audit, manifest };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ElectriCADPcbLibrary = api;
})(typeof window !== 'undefined' ? window : globalThis);
