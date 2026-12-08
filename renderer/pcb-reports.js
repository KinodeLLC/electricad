(function (root) {
  'use strict';

  function inspect(layout, net, pcb) {
    const analysis = pcb.analyze(layout, net, layout.rules);
    const names = new Set((net.nets || []).map((item) => item.name));
    const reports = {
      shapeIslands: [], unassignedShapes: [], danglingTraces: [], danglingVias: [],
      unplacedParts: [], singlePinNets: [], noPinNets: [], drillSummary: [],
      viasByNet: [], unroutedNets: []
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

    for (const comp of net.comps || []) if (!layout.place?.[comp.ref])
      add('unplacedParts', `${comp.ref}${comp.value || comp.name ? ` · ${comp.value || comp.name}` : ''}: not placed on the board`);

    for (const namedNet of net.nets || []) {
      const pinCount = (namedNet.nodes || []).length;
      if (pinCount === 0) add('noPinNets', `${namedNet.name}: net has no pins`);
      else if (pinCount === 1) {
        const pin = namedNet.nodes[0];
        const pad = analysis.items.find((item) => item.kind === 'pad' && item.ref === pin.ref && String(item.num) === String(pin.pad));
        add('singlePinNets', `${namedNet.name}: only ${pin.ref}.${pin.pad} is connected`, pad?.pad.x, pad?.pad.y);
      }
    }

    const drills = new Map();
    const countDrill = (type, diameter, x, y) => {
      const d = Number(diameter);
      if (!(d > 0)) return;
      const size = d.toFixed(3), key = `${type}|${size}`;
      if (!drills.has(key)) drills.set(key, { type, size, count: 0, x, y });
      drills.get(key).count++;
    };
    for (const item of analysis.items) {
      if (item.kind === 'pad') countDrill('Plated pad', item.pad.drill, item.pad.x, item.pad.y);
      if (item.kind === 'via') countDrill('Via', item.via.drill, item.via.x, item.via.y);
    }
    for (const hole of analysis.holes) countDrill('Unplated hole', hole.d, hole.x, hole.y);
    for (const drill of [...drills.values()].sort((a, b) => a.type.localeCompare(b.type) || Number(a.size) - Number(b.size)))
      add('drillSummary', `${drill.type}: ${drill.count} × ${drill.size} mm drill`, drill.x, drill.y);

    const vias = new Map();
    for (const via of layout.vias || []) {
      const name = via.net || '(unassigned)';
      if (!vias.has(name)) vias.set(name, { count: 0, x: via.x, y: via.y });
      vias.get(name).count++;
    }
    for (const [name, value] of [...vias].sort(([a], [b]) => a.localeCompare(b)))
      add('viasByNet', `${name}: ${value.count} via${value.count === 1 ? '' : 's'}`, value.x, value.y);

    const unrouted = new Map();
    for (const airwire of pcb.ratsnest(layout, net, layout.rules)) {
      if (!unrouted.has(airwire.net)) unrouted.set(airwire.net, { count: 0, estimate: 0, x: airwire.x1, y: airwire.y1 });
      const row = unrouted.get(airwire.net);
      row.count++;
      row.estimate += Math.hypot(airwire.x2 - airwire.x1, airwire.y2 - airwire.y1);
    }
    for (const [name, value] of [...unrouted].sort(([a], [b]) => a.localeCompare(b)))
      add('unroutedNets', `${name}: ${value.count} open connection${value.count === 1 ? '' : 's'}; ${value.estimate.toFixed(2)} mm minimum straight-line span`, value.x, value.y);
    return reports;
  }

  const api = { inspect };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ElectriCADPcbReports = api;
})(typeof window !== 'undefined' ? window : globalThis);
