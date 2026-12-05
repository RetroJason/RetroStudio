const TerrainScaleProbe = (() => {
  function elevationAt(fields, xMeters, yMeters, metersPerCell) {
    if (!fields?.width || !fields?.height || !fields.elevation?.length) {
      throw new Error('Scale probe requires an elevation field');
    }
    const gx = Math.max(0, Math.min(fields.width - 1, xMeters / metersPerCell));
    const gy = Math.max(0, Math.min(fields.height - 1, yMeters / metersPerCell));
    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    const x1 = Math.min(fields.width - 1, x0 + 1);
    const y1 = Math.min(fields.height - 1, y0 + 1);
    const tx = gx - x0;
    const ty = gy - y0;
    const a = fields.elevation[y0 * fields.width + x0];
    const b = fields.elevation[y0 * fields.width + x1];
    const c = fields.elevation[y1 * fields.width + x0];
    const d = fields.elevation[y1 * fields.width + x1];
    return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
  }

  function worldMetrics(scale, terrainWidth, terrainHeight) {
    const metersPerCell = Math.max(0.1, Number(scale?.metersPerCell) || 8);
    return {
      widthMeters: terrainWidth * metersPerCell,
      heightMeters: terrainHeight * metersPerCell,
      widthKilometers: terrainWidth * metersPerCell / 1000,
      heightKilometers: terrainHeight * metersPerCell / 1000,
      walkMinutes: terrainWidth * metersPerCell / 1.4 / 60,
      runMinutes: terrainWidth * metersPerCell / 5.5 / 60,
    };
  }

  function physicalScale(scale, sourceWidth, mapWidth) {
    const outputMetersPerCell = Math.max(0.1, Number(scale?.metersPerCell) || 8);
    const sourceScale = sourceWidth > 0 && Number(mapWidth) > 0
      ? Math.max(1, Number(mapWidth) / sourceWidth)
      : 1;
    return {
      ...scale,
      metersPerCell: outputMetersPerCell * sourceScale,
      outputMetersPerCell,
      sourceScale,
    };
  }

  function crossingTimeSeconds(meters, speedMetersPerSecond) {
    return meters / Math.max(0.01, Number(speedMetersPerSecond) || 0.01);
  }

  function chooseGroundSpawn(fields, seaLevel) {
    if (!fields?.width || !fields?.height || !fields.elevation?.length) {
      throw new Error('Ground spawn requires an elevation field');
    }
    const width = fields.width;
    const height = fields.height;
    const distance = new Array(width * height).fill(-1);
    const queue = [];
    for (let index = 0; index < distance.length; index++) {
      if (Number(fields.elevation[index]) <= seaLevel + 0.025) {
        distance[index] = 0;
        queue.push(index);
      }
    }
    let cursor = 0;
    while (cursor < queue.length) {
      const index = queue[cursor++];
      const x = index % width;
      const y = Math.floor(index / width);
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const neighbor = ny * width + nx;
        if (distance[neighbor] >= 0) continue;
        distance[neighbor] = distance[index] + 1;
        queue.push(neighbor);
      }
    }
    let bestIndex = Math.floor(width / 2) * 0 + Math.floor(height / 2) * width + Math.floor(width / 2);
    let bestScore = -1;
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const index = y * width + x;
        const elevation = Number(fields.elevation[index]) || 0;
        if (elevation <= seaLevel + 0.025) continue;
        const center = 1 - Math.min(1, Math.hypot(
          x / width - 0.5,
          y / height - 0.5
        ) * 2);
        const score = distance[index] + center * 1.5;
        if (score <= bestScore) continue;
        bestScore = score;
        bestIndex = index;
      }
    }
    const x = bestIndex % width;
    const y = Math.floor(bestIndex / width);
    let heading = 0;
    let bestElevation = -Infinity;
    for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
      const nx = Math.max(0, Math.min(width - 1, x + dx));
      const ny = Math.max(0, Math.min(height - 1, y + dy));
      const elevation = Number(fields.elevation[ny * width + nx]) || 0;
      if (elevation <= bestElevation) continue;
      bestElevation = elevation;
      heading = Math.atan2(dx, -dy);
    }
    return { x, y, angle: heading, distanceToWater: distance[bestIndex] };
  }

  return { elevationAt, worldMetrics, physicalScale, crossingTimeSeconds, chooseGroundSpawn };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = TerrainScaleProbe;
if (typeof window !== 'undefined') window.TerrainScaleProbe = TerrainScaleProbe;
