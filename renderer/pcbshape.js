// Board outline geometry shared by the PCB canvas, design checks and exports.
(function (root) {
  'use strict';
  const rectangle = (w, h) => [[0, 0], [w, 0], [w, h], [0, h]];
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  function outlinePoints(board) {
    const w = Number(board?.w), h = Number(board?.h);
    if (!(w > 0 && h > 0)) return [];
    const shape = board.shape || 'rect';
    if (shape === 'custom' && Array.isArray(board.points) && board.points.length >= 3)
      return board.points.map((p) => [Number(p[0]), Number(p[1])]);
    if (shape === 'circle') return Array.from({ length: 72 }, (_, i) => {
      const a = i * Math.PI * 2 / 72;
      return [w / 2 + w / 2 * Math.cos(a), h / 2 + h / 2 * Math.sin(a)];
    });
    const r = clamp(Number(board.radius) || 3, 0.1, Math.min(w, h) / 2);
    if (shape === 'chamfer') return [[r, 0], [w - r, 0], [w, r], [w, h - r],
      [w - r, h], [r, h], [0, h - r], [0, r]];
    if (shape === 'rounded') {
      const corners = [[w - r, r, -Math.PI / 2], [w - r, h - r, 0],
        [r, h - r, Math.PI / 2], [r, r, Math.PI]];
      return corners.flatMap(([cx, cy, start]) => Array.from({ length: 9 }, (_, i) => {
        const a = start + i * Math.PI / 16;
        return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
      }));
    }
    return rectangle(w, h);
  }
  function pointInside(points, x, y) {
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const a = points[i], b = points[j];
      if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
    return inside;
  }
  function pointSegment(x, y, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const t = clamp(((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1);
    return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy);
  }
  function distanceToEdge(points, x, y) {
    let distance = Infinity;
    for (let i = 0; i < points.length; i++) distance = Math.min(distance,
      pointSegment(x, y, points[i], points[(i + 1) % points.length]));
    return distance;
  }
  function validate(board) {
    const p = outlinePoints(board);
    if (p.length < 3 || p.length > 100 || p.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y) ||
      x < -1e-6 || y < -1e-6 || x > board.w + 1e-6 || y > board.h + 1e-6)) return 'Invalid board outline vertices';
    const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    for (let i = 0; i < p.length; i++) for (let j = i + 2; j < p.length; j++) {
      if (i === 0 && j === p.length - 1) continue;
      const a = p[i], b = p[(i + 1) % p.length], c = p[j], d = p[(j + 1) % p.length];
      if (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0)
        return 'Board outline crosses itself';
    }
    const area = Math.abs(p.reduce((sum, a, i) => { const b = p[(i + 1) % p.length]; return sum + a[0] * b[1] - b[0] * a[1]; }, 0)) / 2;
    if (area < 1) return 'Board outline area is under 1 mm²';
    return '';
  }
  const api = { outlinePoints, pointInside, distanceToEdge, validate };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ElectriCADPcbShape = api;
})(typeof window !== 'undefined' ? window : globalThis);
