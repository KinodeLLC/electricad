// Parametric print files for a PCB case. Dimensions are millimetres.
(function (root) {
  'use strict';
  const Shape = typeof module !== 'undefined' && module.exports ? require('./pcbshape') : root.ElectriCADPcbShape;
  const number = (v, fallback, min, max) => {
    const n = Number(v == null || v === '' ? fallback : v);
    if (!Number.isFinite(n) || n < min || n > max) throw new Error(`Enter a value from ${min} to ${max} mm`);
    return n;
  };
  function options(layout, user) {
    const b = layout && layout.board;
    if (!b || !(b.w > 0) || !(b.h > 0)) throw new Error('The PCB needs a board size');
    const p = user || {};
    const clearance = number(p.clearance, 1.5, 0.5, 20);
    const wall = number(p.wall, 2, 1, 10);
    const floor = number(p.floor, 2, 1, 10);
    const height = number(p.height, 18, 5, 150);
    const lid = number(p.lid, 2, 1, 10);
    const standoff = number(p.standoff, 3, 1, 30);
    if (height <= floor + standoff + 1.6) throw new Error('Case height must clear the PCB and its standoffs');
    return { clearance, wall, floor, height, lid, standoff,
      width: b.w + 2 * (clearance + wall), depth: b.h + 2 * (clearance + wall) };
  }
  const v = (x, y, z) => [x, y, z];
  function mesh() {
    const triangles = [];
    const tri = (a, b, c) => triangles.push([a, b, c]);
    const quad = (a, b, c, d) => { tri(a, b, c); tri(a, c, d); };
    const ring = (outer, inner, z) => {
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4;
        quad(v(...outer[i], z), v(...outer[j], z), v(...inner[j], z), v(...inner[i], z));
      }
    };
    const sides = (poly, z0, z1, reverse) => {
      for (let i = 0; i < poly.length; i++) {
        const j = (i + 1) % poly.length;
        if (reverse) quad(v(...poly[j], z0), v(...poly[i], z0), v(...poly[i], z1), v(...poly[j], z1));
        else quad(v(...poly[i], z0), v(...poly[j], z0), v(...poly[j], z1), v(...poly[i], z1));
      }
    };
    return { triangles, tri, quad, ring, sides };
  }
  const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  function cylinderRing(m, x, y, inner, outer, z0, z1) {
    const n = 24;
    for (let i = 0; i < n; i++) {
      const a = i * Math.PI * 2 / n, b = (i + 1) * Math.PI * 2 / n;
      const p = (r, theta, z) => v(x + r * Math.cos(theta), y + r * Math.sin(theta), z);
      m.quad(p(outer, a, z0), p(outer, b, z0), p(outer, b, z1), p(outer, a, z1));
      m.quad(p(inner, b, z0), p(inner, a, z0), p(inner, a, z1), p(inner, b, z1));
      m.quad(p(outer, a, z1), p(outer, b, z1), p(inner, b, z1), p(inner, a, z1));
    }
  }
  function stl(name, triangles) {
    const n = (x) => Number(x.toFixed(4));
    const lines = [`solid ${name}`];
    for (const t of triangles) {
      const a = t[0], b = t[1], c = t[2];
      const u = b.map((x, i) => x - a[i]), w = c.map((x, i) => x - a[i]);
      const cross = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
      const len = Math.hypot(...cross) || 1;
      lines.push(`facet normal ${cross.map((x) => n(x / len)).join(' ')}`, ' outer loop');
      for (const point of t) lines.push('  vertex ' + point.map(n).join(' '));
      lines.push(' endloop', 'endfacet');
    }
    lines.push(`endsolid ${name}`);
    return lines.join('\n') + '\n';
  }
  function generate(layout, user) {
    const p = options(layout, user), outer = rect(0, 0, p.width, p.depth);
    const inner = rect(p.wall, p.wall, p.width - p.wall, p.depth - p.wall);
    const base = mesh();
    base.quad(v(0, 0, 0), v(0, p.depth, 0), v(p.width, p.depth, 0), v(p.width, 0, 0));
    base.sides(outer, 0, p.height, false);
    base.ring(outer, inner, p.height);
    base.sides(inner, p.floor, p.height, true);
    base.quad(v(p.wall, p.wall, p.floor), v(p.width - p.wall, p.wall, p.floor),
      v(p.width - p.wall, p.depth - p.wall, p.floor), v(p.wall, p.depth - p.wall, p.floor));
    const offset = p.wall + p.clearance;
    for (const hole of layout.holes || []) {
      const x = offset + hole.x, y = offset + hole.y;
      const outerRadius = Math.max(2.5, (hole.d || 3.2) / 2 + 1.6);
      if (x - outerRadius <= p.wall || y - outerRadius <= p.wall ||
          x + outerRadius >= p.width - p.wall || y + outerRadius >= p.depth - p.wall) continue;
      cylinderRing(base, x, y, Math.max(0.8, (hole.d || 3.2) / 2 - 0.4), outerRadius,
        p.floor, p.floor + p.standoff);
    }
    const lid = mesh();
    const z = p.lid;
    lid.quad(v(0, 0, 0), v(0, p.depth, 0), v(p.width, p.depth, 0), v(p.width, 0, 0));
    lid.quad(v(0, 0, z), v(p.width, 0, z), v(p.width, p.depth, z), v(0, p.depth, z));
    lid.sides(outer, 0, z, false);
    return { baseStl: stl('ElectriCAD_case_base', base.triangles),
      lidStl: stl('ElectriCAD_case_lid', lid.triangles), dimensions: p };
  }
  function dxfOutline(layout) {
    const b = layout.board;
    const points = Shape.outlinePoints(b);
    const out = ['0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '4', '0', 'ENDSEC',
      '0', 'SECTION', '2', 'ENTITIES'];
    const add = (...s) => out.push(...s.map(String));
    for (let i = 0; i < points.length; i++) {
      const a = points[i], c = points[(i + 1) % points.length];
      add('0', 'LINE', '8', 'Board_Outline', '10', a[0], '20', a[1], '11', c[0], '21', c[1]);
    }
    for (const h of layout.holes || []) add('0', 'CIRCLE', '8', 'Mounting_Holes', '10', h.x, '20', h.y, '40', (h.d || 3.2) / 2);
    add('0', 'ENDSEC', '0', 'EOF');
    return out.join('\n') + '\n';
  }
  const api = { options, generate, dxfOutline };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ElectriCADEnclosure = api;
})(typeof window !== 'undefined' ? window : globalThis);
