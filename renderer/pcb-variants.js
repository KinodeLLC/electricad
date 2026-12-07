// Population variants share one board and copper layout. Each variant changes
// assembly data for selected references without changing their pad geometry.
(function (root) {
  'use strict';

  const BASE_ID = 'base';
  const FIELDS = ['populate', 'value', 'lcsc', 'maker', 'mfr', 'note'];
  const csvq = (value) => '"' + String(value == null ? '' : value).replace(/"/g, '""') + '"';
  const slug = (value) => String(value || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48);
  const plain = (value) => String(value == null ? '' : value).trim().slice(0, 500);
  const copy = (value) => JSON.parse(JSON.stringify(value));

  function ensure(layout) {
    if (!layout || typeof layout !== 'object') throw new TypeError('A PCB layout is required');
    if (!layout.variants || !Array.isArray(layout.variants.items)) {
      layout.variants = { active: BASE_ID, items: [{ id: BASE_ID, name: 'Base', overrides: {}, tests: [] }] };
    }
    if (!layout.variants.items.some((item) => item.id === BASE_ID)) {
      layout.variants.items.unshift({ id: BASE_ID, name: 'Base', overrides: {}, tests: [] });
    }
    if (!layout.variants.items.some((item) => item.id === layout.variants.active)) layout.variants.active = BASE_ID;
    return layout.variants;
  }

  function get(layout, id) {
    const state = ensure(layout);
    const item = state.items.find((entry) => entry.id === (id || state.active));
    if (!item) throw new Error('Unknown PCB variant');
    return item;
  }

  function add(layout, name, copyFrom) {
    const state = ensure(layout);
    const label = plain(name);
    if (!label) throw new Error('Variant name is required');
    const base = slug(label) || 'variant';
    let id = base, n = 2;
    while (state.items.some((entry) => entry.id === id)) id = `${base}-${n++}`;
    const source = copyFrom ? get(layout, copyFrom) : null;
    const item = { id, name: label, overrides: source ? copy(source.overrides || {}) : {}, tests: source ? copy(source.tests || []) : [] };
    state.items.push(item);
    state.active = id;
    return item;
  }

  function rename(layout, id, name) {
    const label = plain(name);
    if (!label) throw new Error('Variant name is required');
    const item = get(layout, id);
    item.name = label;
    return item;
  }

  function remove(layout, id) {
    const state = ensure(layout);
    if (id === BASE_ID) throw new Error('The base variant cannot be removed');
    const index = state.items.findIndex((item) => item.id === id);
    if (index < 0) throw new Error('Unknown PCB variant');
    state.items.splice(index, 1);
    if (state.active === id) state.active = BASE_ID;
  }

  function select(layout, id) {
    get(layout, id);
    layout.variants.active = id;
    return get(layout, id);
  }

  function setPart(layout, id, ref, changes, net) {
    const item = get(layout, id);
    if (!net || !Array.isArray(net.comps) || !net.comps.some((comp) => comp.ref === ref)) throw new Error('Unknown component reference');
    if (!changes || typeof changes !== 'object' || Object.keys(changes).some((field) => !FIELDS.includes(field))) {
      throw new Error('Variants can change population and assembly fields only; footprint changes need a new PCB layout');
    }
    const next = { ...((item.overrides || {})[ref] || {}) };
    for (const [field, value] of Object.entries(changes)) {
      if (value == null || value === '') delete next[field];
      else next[field] = field === 'populate' ? Boolean(value) : plain(value);
    }
    item.overrides = item.overrides || {};
    if (Object.keys(next).length) item.overrides[ref] = next;
    else delete item.overrides[ref];
    return next;
  }

  function setTests(layout, id, tests) {
    if (!Array.isArray(tests)) throw new TypeError('Tests must be a list');
    const item = get(layout, id);
    item.tests = tests.map((test) => ({
      name: plain(test.name), expected: plain(test.expected), required: test.required !== false
    })).filter((test) => test.name);
    return item.tests;
  }

  function audit(layout, net, id) {
    const variant = get(layout, id);
    const refs = new Set((net && net.comps || []).map((comp) => comp.ref));
    const issues = [];
    for (const ref of Object.keys(variant.overrides || {})) {
      if (!refs.has(ref)) issues.push({ ref, message: `${ref} is not on the current board`, severity: 'error' });
      const fields = Object.keys(variant.overrides[ref] || {});
      for (const field of fields) if (!FIELDS.includes(field)) issues.push({ ref, message: `${ref} has unsupported ${field} override`, severity: 'error' });
    }
    return issues;
  }

  function project(layout, net, id) {
    const variant = get(layout, id);
    const excluded = [];
    const comps = [];
    for (const comp of net.comps || []) {
      const over = (variant.overrides || {})[comp.ref] || {};
      if (over.populate === false) { excluded.push(comp.ref); continue; }
      const change = {};
      for (const field of ['value', 'lcsc', 'maker', 'mfr']) if (over[field] != null) change[field] = over[field];
      comps.push({ ...comp, ...change });
    }
    const present = new Set(comps.map((comp) => comp.ref));
    const nets = (net.nets || []).map((entry) => ({ ...entry, nodes: (entry.nodes || []).filter((node) => present.has(node.ref)) }))
      .filter((entry) => entry.nodes.length);
    return { variant, net: { ...net, comps, nets }, excluded, issues: audit(layout, net, variant.id) };
  }

  function testCsv(layout, id) {
    const variant = get(layout, id);
    return ['Test,Expected result,Required'].concat((variant.tests || []).map((test) =>
      [csvq(test.name), csvq(test.expected), test.required === false ? 'No' : 'Yes'].join(','))).join('\r\n') + '\r\n';
  }

  function exportFiles(layout, net, pcb, id) {
    const result = project(layout, net, id);
    if (result.issues.some((issue) => issue.severity === 'error')) throw new Error(result.issues.map((issue) => issue.message).join('; '));
    const variant = result.variant;
    const manifest = {
      schema: 1, variant: { id: variant.id, name: variant.name },
      board: { w: layout.board.w, h: layout.board.h, shape: layout.board.shape || 'rect' },
      populated: result.net.comps.map((comp) => comp.ref), unpopulated: result.excluded,
      overrides: copy(variant.overrides || {}), tests: copy(variant.tests || [])
    };
    return {
      'bom.csv': pcb.bomCsv(result.net, 'generic'),
      'bom-jlcpcb.csv': pcb.bomCsv(result.net, 'jlcpcb'),
      'bom-pcbway.csv': pcb.bomCsv(result.net, 'pcbway'),
      'cpl-jlcpcb.csv': pcb.cplCsv(layout, result.net, 'jlcpcb'),
      'cpl-pcbway.csv': pcb.cplCsv(layout, result.net, 'pcbway'),
      'assembly.json': JSON.stringify(manifest, null, 2) + '\n',
      'tests.csv': testCsv(layout, variant.id)
    };
  }

  const api = { BASE_ID, FIELDS, ensure, get, add, rename, remove, select, setPart, setTests, audit, project, testCsv, exportFiles, slug };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ElectriCADPcbVariants = api;
})(typeof window !== 'undefined' ? window : globalThis);
