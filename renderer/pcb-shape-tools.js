'use strict';

(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ElectriCADPcbShapeTools = api;
})(typeof window !== 'undefined' ? window : null, function () {
  const valid = (p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]);
  function rectangle(a, b) {
    if (!valid(a) || !valid(b)) throw new TypeError('Two finite board points are required');
    const x1 = Math.min(a[0], b[0]), x2 = Math.max(a[0], b[0]);
    const y1 = Math.min(a[1], b[1]), y2 = Math.max(a[1], b[1]);
    if (x2 - x1 < 0.05 || y2 - y1 < 0.05) return null;
    return [[x1, y1], [x2, y1], [x2, y2], [x1, y2]];
  }
  function circle(center, edge, segments = 64) {
    if (!valid(center) || !valid(edge) || !Number.isInteger(segments) || segments < 16 || segments > 256)
      throw new TypeError('A center, edge and 16–256 segments are required');
    const radius = Math.hypot(edge[0] - center[0], edge[1] - center[1]);
    if (radius < 0.05) return null;
    return Array.from({ length: segments }, (_, i) => {
      const angle = i * 2 * Math.PI / segments;
      return [center[0] + radius * Math.cos(angle), center[1] + radius * Math.sin(angle)];
    });
  }
  return { rectangle, circle };
});
