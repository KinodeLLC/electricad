(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ElectriCADPcbEdit = factory();
})(typeof window === 'object' ? window : globalThis, function () {
  'use strict';
  const keys = { trace: 'traces', via: 'vias', hole: 'holes', text: 'texts', pour: 'pours', keepout: 'keepouts' };
  const clone = (value) => JSON.parse(JSON.stringify(value));

  function copy(layout, selection) {
    const key = selection && keys[selection.kind];
    const item = key && layout[key] && layout[key][selection.i];
    return item ? { kind: selection.kind, data: clone(item) } : null;
  }

  function paste(layout, clipboard, dx, dy) {
    const key = clipboard && keys[clipboard.kind];
    if (!key || !clipboard.data || !Number.isFinite(dx) || !Number.isFinite(dy)) return null;
    const item = clone(clipboard.data);
    if (clipboard.kind === 'keepout' && Array.isArray(item.rect)) {
      if (item.rect.length !== 4 || item.rect.some((n) => !Number.isFinite(n))) return null;
      item.rect = [item.rect[0] + dx, item.rect[1] + dy, item.rect[2] + dx, item.rect[3] + dy];
    } else if (clipboard.kind === 'trace' || clipboard.kind === 'pour' || clipboard.kind === 'keepout') {
      if (!Array.isArray(item.pts) || !item.pts.length) return null;
      item.pts = item.pts.map((point) => [point[0] + dx, point[1] + dy]);
    } else {
      if (!Number.isFinite(item.x) || !Number.isFinite(item.y)) return null;
      item.x += dx; item.y += dy;
    }
    const arr = layout[key] = layout[key] || [];
    arr.push(item);
    return { kind: clipboard.kind, i: arr.length - 1 };
  }

  function bounds(clipboard) {
    if (!clipboard || !clipboard.data) return null;
    const item = clipboard.data;
    const pts = clipboard.kind === 'keepout' && Array.isArray(item.rect) ?
      [[item.rect[0], item.rect[1]], [item.rect[2], item.rect[3]]] :
      ['trace', 'pour', 'keepout'].includes(clipboard.kind) ? item.pts : [[item.x, item.y]];
    if (!Array.isArray(pts) || !pts.length || pts.some((p) => !Array.isArray(p) || p.length < 2 || !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) return null;
    return {
      x1: Math.min(...pts.map((p) => p[0])), y1: Math.min(...pts.map((p) => p[1])),
      x2: Math.max(...pts.map((p) => p[0])), y2: Math.max(...pts.map((p) => p[1]))
    };
  }

  function offset(layout, clipboard, step, repeat) {
    const b = bounds(clipboard), board = layout && layout.board;
    if (!b || !board || !(board.w > 0) || !(board.h > 0)) return null;
    const unit = Math.max(0.1, Number(step) || 0.635);
    const count = Math.max(1, Math.floor(Number(repeat) || 1));
    for (let ring = count; ring <= count + 20; ring++) {
      const d = unit * 4 * ring;
      for (const [dx, dy] of [[d, d], [-d, d], [d, -d], [-d, -d]]) {
        if (b.x1 + dx >= 0 && b.y1 + dy >= 0 && b.x2 + dx <= board.w && b.y2 + dy <= board.h) return [dx, dy];
      }
    }
    return null;
  }

  return { copy, paste, bounds, offset };
});
