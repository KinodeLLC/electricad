'use strict';

(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ElectriCADPcbMeasure = api;
})(typeof window !== 'undefined' ? window : null, function () {
  function measure(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length < 2 || b.length < 2 ||
        ![a[0], a[1], b[0], b[1]].every(Number.isFinite)) throw new TypeError('Two finite board points are required');
    const dx = b[0] - a[0], dy = b[1] - a[1];
    return { a: [a[0], a[1]], b: [b[0], b[1]], dx, dy,
      distance: Math.hypot(dx, dy), angle: Math.atan2(dy, dx) * 180 / Math.PI };
  }

  function format(result, unit = 'mm') {
    if (!result || !Number.isFinite(result.distance)) throw new TypeError('A measurement is required');
    if (unit !== 'mm' && unit !== 'mil') throw new RangeError('Unit must be mm or mil');
    const scale = unit === 'mil' ? 1000 / 25.4 : 1;
    const digits = unit === 'mil' ? 2 : 3;
    const fixed = (value) => (value * scale).toFixed(digits);
    return `${fixed(result.distance)} ${unit} · ΔX ${fixed(result.dx)} · ΔY ${fixed(result.dy)} · ${result.angle.toFixed(1)}°`;
  }

  return { measure, format };
});
