'use strict';

(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ElectriCADPcbViewport = api;
})(typeof window !== 'undefined' ? window : null, function () {
  function windowView(view, rect, canvas) {
    if (![view?.x, view?.y, view?.z, rect?.x1, rect?.y1, rect?.x2, rect?.y2, canvas?.width, canvas?.height]
      .every(Number.isFinite) || view.z <= 0 || canvas.width <= 0 || canvas.height <= 0)
      throw new TypeError('Valid viewport, rectangle and canvas dimensions are required');
    const left = Math.min(rect.x1, rect.x2), top = Math.min(rect.y1, rect.y2);
    const width = Math.abs(rect.x2 - rect.x1), height = Math.abs(rect.y2 - rect.y1);
    if (width < 8 || height < 8) return null;
    const wx = (left - view.x) / view.z, wy = (top - view.y) / view.z;
    const worldW = width / view.z, worldH = height / view.z;
    const z = Math.max(1, Math.min(80, Math.min((canvas.width - 40) / worldW, (canvas.height - 40) / worldH)));
    return { x: (canvas.width - worldW * z) / 2 - wx * z,
      y: (canvas.height - worldH * z) / 2 - wy * z, z };
  }

  function history(limit = 20) {
    const stack = [];
    return {
      push(view) {
        const v = { x: view.x, y: view.y, z: view.z };
        if (!stack.length || ['x', 'y', 'z'].some((key) => stack[stack.length - 1][key] !== v[key])) stack.push(v);
        if (stack.length > limit) stack.shift();
      },
      previous(current) {
        const old = stack.pop();
        return old ? { ...old } : { x: current.x, y: current.y, z: current.z };
      },
      clear() { stack.length = 0; },
      get length() { return stack.length; }
    };
  }

  return { windowView, history };
});
