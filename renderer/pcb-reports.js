(function (root) {
  'use strict';

  function inspect(layout, net, pcb) {
    const analysis = pcb.analyze(layout, net, layout.rules);
    const names = new Set((net.nets || []).map((item) => item.name));
    const reports = {
      shapeIslands: [], unassignedShapes: [], danglingTraces: [], danglingVias: []
    };
    const add = (kind, message, x, y) => reports[kind].push({ message, x, y });
    const endpointTouches = (x, y, source, netName) => analysis.items.some((item) => {
      if (item === source || item.net !== netName || !item.layers.some((layer) => source.layers.includes(layer))) return false;
      return pcb.gap({ seg: [x, y, x, y], r: 0.001 }, item.shape) <= 0.001;
    });
    const zoneTouches = (x, y, source, netName) => analysis.zones.some((zone) => {
      if (zone.net !== netName || !source.layers.includes(zone.layer) || !zone.fill) return false;
      const fill = zone.fill;
      const col = Math.floor(x / fill.res), row = Math.floor(y / fill.res);
      return col >= 0 && row >= 0 && col < fill.nx && row < fill.ny && fill.grid[row * fill.nx + col] === 1;
    });
    const connectedAt = (x, y, source) => endpointTouches(x, y, source, source.net) || zoneTouches(x, y, source, source.net);

    for (const zone of analysis.zones) {
      const first = zone.poly[0] || [null, null];
      const label = `${zone.src === 'plane' ? 'Plane' : 'Pour'} on ${pcb.layerLabel(zone.layer)}`;
      if (!zone.net || !names.has(zone.net) || (zone.src === 'pour' && !zone.onBoard)) {
        const reason = !zone.net ? 'no net assigned' : !names.has(zone.net) ? `net ${zone.net} is absent from the wiring canvas` : 'layer is absent from this board';
        add('unassignedShapes', `${label}: ${reason}`, first[0], first[1]);
      }
      if (!zone.fill) continue;
      const firstCell = new Int32Array(zone.fill.sizes.length).fill(-1);
      for (let cell = 0; cell < zone.fill.lab.length; cell++) {
        const island = zone.fill.lab[cell];
        if (island >= 0 && firstCell[island] < 0) firstCell[island] = cell;
      }
      for (let i = 0; i < zone.fill.sizes.length; i++) {
        const area = zone.fill.sizes[i] * zone.fill.res * zone.fill.res;
        if (zone.used[i] || area <= 0.5) continue;
        const cell = firstCell[i];
        if (cell < 0) continue;
        const x = ((cell % zone.fill.nx) + 0.5) * zone.fill.res;
        const y = (Math.floor(cell / zone.fill.nx) + 0.5) * zone.fill.res;
        add('shapeIslands', `${label}${zone.net ? ` (${zone.net})` : ''}: ${area.toFixed(1)} mm² has no connected pad, trace or via`, x, y);
      }
    }

    for (const item of analysis.items) {
      if (item.kind === 'trace') {
        const trace = (layout.traces || [])[item.ti];
        if (!trace || !Array.isArray(trace.pts) || !trace.pts.length) continue;
        if (!item.net) {
          if (item.seg === 0) add('danglingTraces', `Trace ${item.ti + 1}: no net assigned`, trace.pts[0][0], trace.pts[0][1]);
          continue;
        }
        const ends = [];
        if (item.seg === 0) ends.push(trace.pts[0]);
        if (item.seg === trace.pts.length - 2) ends.push(trace.pts[trace.pts.length - 1]);
        for (const [x, y] of ends) if (!connectedAt(x, y, item))
          add('danglingTraces', `Trace ${item.ti + 1} (${item.net}): free end at ${x.toFixed(2)}, ${y.toFixed(2)} mm`, x, y);
      }
      if (item.kind === 'via') {
        const [x, y] = [item.via.x, item.via.y];
        if (!item.net || !connectedAt(x, y, item))
          add('danglingVias', `Via ${item.vi + 1}${item.net ? ` (${item.net})` : ''}: ${item.net ? 'no connected copper' : 'no net assigned'}`, x, y);
      }
    }
    return reports;
  }

  const api = { inspect };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ElectriCADPcbReports = api;
})(typeof window !== 'undefined' ? window : globalThis);
