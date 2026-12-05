const TerrainWaterTools = (() => {
  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function hash2d(x, y, seed) {
    let value = (Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed | 0, 1442695041)) | 0;
    value = Math.imul(value ^ (value >>> 13), 1274126177);
    return ((value ^ (value >>> 16)) >>> 0) / 0xFFFFFFFF;
  }

  function drawGuide(points, width, height, pathWidth, weight) {
    const influence = new Float32Array(width * height);
    const line = (a, b) => {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy)));
      for (let step = 0; step <= steps; step++) {
        const x = Math.round(a.x + dx * step / steps);
        const y = Math.round(a.y + dy * step / steps);
        for (let oy = -pathWidth; oy <= pathWidth; oy++) {
          for (let ox = -pathWidth; ox <= pathWidth; ox++) {
            const px = x + ox;
            const py = y + oy;
            if (px < 0 || py < 0 || px >= width || py >= height) continue;
            const distance = Math.hypot(ox, oy);
            if (distance > pathWidth) continue;
            const index = py * width + px;
            influence[index] = Math.max(influence[index], weight * (1 - distance / (pathWidth + 1)));
          }
        }
      }
    };
    for (let index = 1; index < points.length; index++) line(points[index - 1], points[index]);
    if (points.length === 1) line(points[0], points[0]);
    return influence;
  }

  function nearestGuideCell(source, paths, width, height) {
    let best = source;
    let bestDistance = Infinity;
    for (const path of paths) {
      for (const point of path.points || []) {
        const distance = Math.hypot(point.x - source.x, point.y - source.y);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = point;
        }
      }
    }
    return {
      x: clamp(Math.round(best.x), 0, width - 1),
      y: clamp(Math.round(best.y), 0, height - 1),
      distance: bestDistance,
    };
  }

  function carveRiver(fields, terrain, water, seaLevel) {
    if (!fields?.width || !fields?.height || !fields.elevation?.length) {
      throw new Error('River tools require an accepted height field');
    }
    const width = fields.width;
    const height = fields.height;
    const elevation = Array.from(fields.elevation);
    const channel = Array.from(fields.channel || new Array(width * height).fill(0));
    const flow = Array.from(fields.flow || new Array(width * height).fill(0));
    const paths = Array.isArray(water?.paths) ? water.paths : [];
    const sources = Array.isArray(water?.sources) ? water.sources : [];
    const guide = new Float32Array(width * height);
    for (const path of paths) {
      const pathGuide = drawGuide(
        path.points || [],
        width,
        height,
        Math.max(0, Number(path.width) || 1),
        clamp(Number(path.weight) || 0.6, 0.05, 1)
      );
      for (let index = 0; index < guide.length; index++) guide[index] = Math.max(guide[index], pathGuide[index]);
    }

    for (const source of sources) {
      const start = nearestGuideCell(source, paths, width, height);
      if (!Number.isFinite(start.distance) || (paths.length && start.distance > width * 0.35)) continue;
      const startIndex = start.y * width + start.x;
      const cost = new Float64Array(width * height);
      const previous = new Int32Array(width * height);
      const settled = new Uint8Array(width * height);
      cost.fill(Infinity);
      previous.fill(-1);
      cost[startIndex] = 0;
      const heap = [];
      const heapPush = (index) => {
        heap.push(index);
        let current = heap.length - 1;
        while (current > 0) {
          const parent = Math.floor((current - 1) / 2);
          if (cost[heap[parent]] <= cost[heap[current]]) break;
          [heap[parent], heap[current]] = [heap[current], heap[parent]];
          current = parent;
        }
      };
      const heapPop = () => {
        if (heap.length === 0) return -1;
        const result = heap[0];
        const last = heap.pop();
        if (heap.length === 0) return result;
        heap[0] = last;
        let current = 0;
        while (true) {
          const left = current * 2 + 1;
          if (left >= heap.length) break;
          const right = left + 1;
          const next = right < heap.length && cost[heap[right]] < cost[heap[left]] ? right : left;
          if (cost[heap[next]] >= cost[heap[current]]) break;
          [heap[next], heap[current]] = [heap[current], heap[next]];
          current = next;
        }
        return result;
      };
      heapPush(startIndex);
      let target = -1;
      while (heap.length) {
        let current = heapPop();
        while (current >= 0 && settled[current]) current = heapPop();
        if (current < 0) break;
        const currentCost = cost[current];
        settled[current] = 1;
        if (current !== startIndex && (elevation[current] <= seaLevel || !flowIsInland(current, width, height))) {
          target = current;
          break;
        }
        const x = current % width;
        const y = Math.floor(current / width);
        for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const next = ny * width + nx;
          if (settled[next]) continue;
          const uphill = Math.max(0, elevation[next] - elevation[current]);
          const guideCost = (1 - guide[next]) * (Number(source.weight ?? 0.75) * 5.5);
          const roughness = hash2d(nx, ny, Number(source.seed ?? 1)) * 0.08;
          const nextCost = currentCost + 1 + uphill * 16 + guideCost + roughness;
          if (nextCost >= cost[next]) continue;
          cost[next] = nextCost;
          previous[next] = current;
          heapPush(next);
        }
      }
      if (target < 0) continue;
      let current = target;
      while (current >= 0) {
        channel[current] = 1;
        flow[current] = Math.max(flow[current], 0.16 + Number(source.strength || 1) * 0.84);
        elevation[current] = Math.min(elevation[current], seaLevel - 0.018);
        current = previous[current];
      }
    }

    const cells = Array.from(terrain.data || []);
    for (let index = 0; index < cells.length; index++) {
      if (!channel[index]) continue;
      cells[index] = 'river';
    }
    return { elevation, channel, flow, cells };
  }

  function flowIsInland(index, width, height) {
    const x = index % width;
    const y = Math.floor(index / width);
    return x > 0 && y > 0 && x < width - 1 && y < height - 1;
  }

  function growLake(fields, terrain, lake) {
    if (!fields?.width || !fields?.height || !fields.elevation?.length) {
      throw new Error('Lake tools require an accepted height field');
    }
    const width = fields.width;
    const height = fields.height;
    const elevation = Array.from(fields.elevation);
    const x = clamp(Math.round(Number(lake.x) || 0), 0, width - 1);
    const y = clamp(Math.round(Number(lake.y) || 0), 0, height - 1);
    const growth = clamp(Number(lake.growth) || 1, 1, 200);
    const base = elevation[y * width + x];
    const radius = Math.max(1, Math.sqrt(growth) * 1.45);
    const level = clamp(base + 0.008 + growth * 0.0011, 0.05, 0.94);
    const cells = Array.from(terrain.data || []);
    const selected = [];
    for (let py = Math.max(0, Math.floor(y - radius - 2));
      py <= Math.min(height - 1, Math.ceil(y + radius + 2));
      py++) {
      for (let px = Math.max(0, Math.floor(x - radius - 2));
        px <= Math.min(width - 1, Math.ceil(x + radius + 2));
        px++) {
        const distance = Math.hypot(px - x, py - y);
        if (distance > radius) continue;
        const index = py * width + px;
        const organic = hash2d(px, py, Number(lake.seed) || 1) * 0.025
          + Math.sin(px * 0.37 + py * 0.21 + lake.seed) * 0.012;
        if (elevation[index] + organic > level + Math.max(0, radius - distance) * 0.0015) continue;
        selected.push(index);
      }
    }
    for (const index of selected) {
      elevation[index] = level - 0.018;
      cells[index] = 'shallow';
      if (elevation[index] < base - 0.01) cells[index] = 'ocean';
    }
    return { elevation, cells, selected, level, center: { x, y }, radius };
  }

  return { drawGuide, carveRiver, growLake };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = TerrainWaterTools;
if (typeof window !== 'undefined') window.TerrainWaterTools = TerrainWaterTools;
