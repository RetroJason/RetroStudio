const TerrainGenerator = (() => {
  const TYPES = [
    { id: 'ocean', name: 'Ocean', color: '#2456a6', index: 1 },
    { id: 'shallow', name: 'Shallow Water', color: '#3f91c9', index: 2 },
    { id: 'grassland', name: 'Grassland', color: '#5f9f45', index: 3 },
    { id: 'forest', name: 'Forest', color: '#267044', index: 4 },
    { id: 'desert', name: 'Desert', color: '#c9a85a', index: 5 },
    { id: 'swamp', name: 'Swamp', color: '#526b4a', index: 6 },
    { id: 'mountain', name: 'Mountain', color: '#7d7f83', index: 7 },
    { id: 'snow', name: 'Snow / Peak', color: '#d7dce0', index: 8 },
    { id: 'river', name: 'River', color: '#3983c4', index: 9 },
    { id: 'city', name: 'City', color: '#d98b55', index: 10 },
    { id: 'castle', name: 'Castle', color: '#b6b0a5', index: 11 },
    { id: 'dungeon', name: 'Dungeon', color: '#76516f', index: 12 },
    { id: 'cave', name: 'Cave', color: '#3f4650', index: 13 },
  ];

  const TYPE_BY_ID = new Map(TYPES.map(type => [type.id, type]));

  function hash2d(x, y, seed) {
    let value = (Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed | 0, 1442695041)) | 0;
    value = Math.imul(value ^ (value >>> 13), 1274126177);
    value ^= value >>> 16;
    return (value >>> 0) / 0xFFFFFFFF;
  }

  function smoothstep(value) {
    return value * value * (3 - 2 * value);
  }

  function valueNoise(x, y, seed) {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const tx = smoothstep(x - x0);
    const ty = smoothstep(y - y0);
    const a = hash2d(x0, y0, seed);
    const b = hash2d(x0 + 1, y0, seed);
    const c = hash2d(x0, y0 + 1, seed);
    const d = hash2d(x0 + 1, y0 + 1, seed);
    return (a + (b - a) * tx) + ((c + (d - c) * tx) - (a + (b - a) * tx)) * ty;
  }

  function fbm(x, y, seed, octaves = 4) {
    let total = 0;
    let amplitude = 1;
    let frequency = 1;
    let normalization = 0;
    for (let octave = 0; octave < octaves; octave++) {
      total += valueNoise(x * frequency, y * frequency, seed + octave * 7919) * amplitude;
      normalization += amplitude;
      amplitude *= 0.5;
      frequency *= 2;
    }
    return total / normalization;
  }

  function ridgedFbm(x, y, seed, octaves = 4) {
    let total = 0;
    let amplitude = 1;
    let frequency = 1;
    let normalization = 0;
    let previous = 1;
    for (let octave = 0; octave < octaves; octave++) {
      const ridge = 1 - Math.abs(valueNoise(x * frequency, y * frequency, seed + octave * 7919) * 2 - 1);
      const weight = ridge * ridge * previous;
      total += weight * amplitude;
      normalization += amplitude;
      previous = Math.max(0.12, weight);
      amplitude *= 0.52;
      frequency *= 2.05;
    }
    return total / normalization;
  }

  function coastDistance(width, height, x, y, shape) {
    const nx = (x + 0.5) / width * 2 - 1;
    const ny = (y + 0.5) / height * 2 - 1;
    if (shape === 'continent') {
      const dx = nx * 0.82 + 0.08;
      const dy = ny * 0.82;
      return Math.sqrt(dx * dx + dy * dy);
    }
    if (shape === 'archipelago') {
      return Math.sqrt(nx * nx * 0.65 + ny * ny * 0.85);
    }
    return Math.sqrt(nx * nx + ny * ny);
  }

  function classifyBase(elevation, moisture, seaLevel) {
    if (elevation < seaLevel - 0.055) return 'ocean';
    if (elevation < seaLevel) return 'shallow';
    if (elevation > 0.84) return 'snow';
    if (elevation > 0.72) return 'mountain';
    if (moisture < 0.28) return 'desert';
    if (moisture > 0.76 && elevation < seaLevel + 0.15) return 'swamp';
    if (moisture > 0.62) return 'forest';
    return 'grassland';
  }

  function findCandidates(cells, width, height, predicate) {
    const found = [];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const index = y * width + x;
        if (predicate(cells[index], x, y, index)) found.push(index);
      }
    }
    return found;
  }

  function placeFeatures(cells, width, height, options, elevations) {
    const seed = options.seed | 0;
    const density = Number(options.featureDensity ?? 50) / 100;
    const siteCounts = {
      city: density > 0 ? Math.max(1, Math.round(width * height * density * 0.0018)) : 0,
      castle: density > 0 ? Math.max(1, Math.round(width * height * density * 0.0009)) : 0,
      dungeon: density > 0 ? Math.max(1, Math.round(width * height * density * 0.0007)) : 0,
      cave: density > 0 ? Math.max(1, Math.round(width * height * density * 0.0022)) : 0,
    };
    const featureRules = {
      city: type => type === 'grassland' || type === 'forest',
      castle: type => type === 'grassland' || type === 'mountain',
      dungeon: type => type === 'mountain' || type === 'forest' || type === 'swamp',
      cave: (type, index) => type === 'mountain' || (elevations[index] > 0.64 && type !== 'snow'),
    };
    const occupied = new Set();
    for (const [feature, requested] of Object.entries(siteCounts)) {
      const candidates = findCandidates(cells, width, height, (type, x, y, index) => {
        if (occupied.has(index) || !featureRules[feature](type, index)) return false;
        return x > 1 && y > 1 && x < width - 2 && y < height - 2;
      });
      candidates.sort((a, b) => {
        const ah = hash2d(a % width, Math.floor(a / width), seed ^ feature.length * 104729);
        const bh = hash2d(b % width, Math.floor(b / width), seed ^ feature.length * 104729);
        return ah - bh;
      });
      for (let index = 0; index < Math.min(requested, candidates.length); index++) {
        const candidate = candidates[index];
        cells[candidate] = feature;
        occupied.add(candidate);
      }
    }
  }

  function generate(options = {}) {
    const width = Math.max(1, Math.floor(Number(options.width) || 32));
    const height = Math.max(1, Math.floor(Number(options.height) || 24));
    const seed = Math.floor(Number(options.seed) || 1) >>> 0;
    const scale = Math.max(4, Number(options.scale) || 36);
    const seaLevel = Math.max(0.1, Math.min(0.75, Number(options.seaLevel) || 0.42));
    const shape = options.shape || 'islands';
    const cells = new Array(width * height);
    const elevations = new Float64Array(width * height);
    const moistures = new Float64Array(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const index = y * width + x;
        let elevation = fbm(x / scale, y / scale, seed + 17, 5);
        const detail = fbm(x / (scale * 0.35), y / (scale * 0.35), seed + 8191, 2);
        elevation = elevation * 0.78 + detail * 0.22;
        const edge = coastDistance(width, height, x, y, shape);
        if (shape === 'islands' || shape === 'continent' || shape === 'archipelago') {
          const edgeStrength = shape === 'archipelago' ? 0.48 : 0.58;
          elevation -= Math.max(0, edge - 0.35) * edgeStrength;
          if (shape === 'archipelago') {
            const islandNoise = fbm(x / Math.max(3, scale * 0.42), y / Math.max(3, scale * 0.42), seed + 4241, 3);
            elevation += islandNoise * 0.35 - 0.12;
          }
        }
        const moisture = fbm(x / (scale * 0.82), y / (scale * 0.82), seed + 2749, 4);
        elevations[index] = elevation;
        moistures[index] = moisture;
        cells[index] = classifyBase(elevation, moisture, seaLevel);
      }
    }
    if (options.smoothingPasses > 0) smoothBiomes(cells, width, height, Number(options.smoothingPasses));
    if (options.placeFeatures !== false) placeFeatures(cells, width, height, options, elevations);
    return {
      width,
      height,
      cells,
      recipe: {
        version: 1,
        generator: 'fbm-biomes',
        seed,
        scale,
        seaLevel,
        shape,
        featureDensity: Number(options.featureDensity ?? 50),
        smoothingPasses: Number(options.smoothingPasses || 1),
        placeFeatures: options.placeFeatures !== false,
      },
    };
  }

  function sampleBilinear(values, width, height, x, y) {
    const sampleX = Math.max(0, Math.min(width - 1, x));
    const sampleY = Math.max(0, Math.min(height - 1, y));
    const x0 = Math.floor(sampleX);
    const y0 = Math.floor(sampleY);
    const x1 = Math.min(width - 1, x0 + 1);
    const y1 = Math.min(height - 1, y0 + 1);
    const tx = sampleX - x0;
    const ty = sampleY - y0;
    const top = values[y0 * width + x0] * (1 - tx) + values[y0 * width + x1] * tx;
    const bottom = values[y1 * width + x0] * (1 - tx) + values[y1 * width + x1] * tx;
    return top * (1 - ty) + bottom * ty;
  }

  function minDistanceToEdge(width, height, x, y) {
    return Math.min(x, y, width - 1 - x, height - 1 - y);
  }

  function normalizedEdgeDistance(width, height, x, y) {
    return Math.min(
      (x + 0.5) / width,
      (y + 0.5) / height,
      (width - 0.5 - x) / width,
      (height - 0.5 - y) / height
    );
  }

  function applyOrganicOceanEnvelope(elevation, width, height, seaLevel, shape, seed) {
    if (shape === 'inland') return;
    const baseEnvelope = Math.min(0.08, Math.max(0.035, 8 / Math.min(width, height)));
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const index = y * width + x;
        const distance = normalizedEdgeDistance(width, height, x, y);
        const boundaryWarp = (
          fbm(x / Math.max(5, width * 0.045), y / Math.max(5, height * 0.045), seed + 17171, 3)
          - 0.5
        ) * baseEnvelope * 0.9;
        const envelope = baseEnvelope + boundaryWarp;
        if (distance >= envelope) continue;
        const depth = smoothstep(Math.max(0, 1 - distance / Math.max(0.012, envelope)));
        elevation[index] -= depth * 0.56;
        if (distance < 1 / Math.max(width, height)) {
          elevation[index] = Math.min(elevation[index], seaLevel - 0.08);
        }
      }
    }
  }

  function generateContinentFields(options = {}) {
    const mapWidth = Math.max(1, Math.floor(Number(options.width) || 1024));
    const mapHeight = Math.max(1, Math.floor(Number(options.height) || 768));
    const requestedLodScale = Math.max(2, Math.floor(
      Number(options.lodScale) || Math.max(4, Math.ceil(Math.max(mapWidth, mapHeight) / 160))
    ));
    const lodScale = Math.max(requestedLodScale, Math.ceil(Math.max(mapWidth, mapHeight) / 256));
    const width = Math.max(2, Math.ceil(mapWidth / lodScale));
    const height = Math.max(2, Math.ceil(mapHeight / lodScale));
    const seed = Math.floor(Number(options.seed) || 1) >>> 0;
    const scale = Math.max(4, Number(options.continentScale) || Math.max(8, Math.max(width, height) / 3));
    const seaLevel = Math.max(0.1, Math.min(0.75, Number(options.seaLevel) || 0.42));
    const shape = options.shape || 'continent';
    const elevation = new Array(width * height);
    const moisture = new Array(width * height);
    const temperature = new Array(width * height);
    const ridge = new Array(width * height);
    const pass = new Array(width * height).fill(0);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const index = y * width + x;
        const longitude = ((x + 0.5) / width - 0.5) * Math.PI * 1.55;
        const latitude = ((y + 0.5) / height - 0.5) * Math.PI * 0.92;
        const globeX = Math.cos(latitude) * Math.sin(longitude);
        const globeY = Math.sin(latitude);
        const globeZ = Math.cos(latitude) * Math.cos(longitude);
        const warpX = fbm(globeX * 1.8 + 3, globeY * 1.8 + 7, seed + 3571, 3) - 0.5;
        const warpY = fbm(globeZ * 1.8 + 9, globeY * 1.8 + 11, seed + 6131, 3) - 0.5;
        const warpedX = globeX * Math.max(5, width / scale) * 0.48 + warpX * 0.9;
        const warpedY = globeY * Math.max(5, height / scale) * 0.68 + warpY * 0.9;
        let value = fbm(warpedX, warpedY, seed + 17, 4);
        const globeBand = fbm(
          (globeX + globeZ) * Math.max(5, width / scale) * 0.42,
          globeY * Math.max(5, height / scale) * 0.58,
          seed + 71237,
          3
        );
        value = value * 0.82 + globeBand * 0.18;
        const broadRidge = ridgedFbm(
          x / (scale * 1.45),
          y / (scale * 1.45),
          seed + 613,
          5
        );
        const mountainMask = fbm(x / (scale * 0.9), y / (scale * 0.9), seed + 9187, 3);
        const ridges = Math.max(0, broadRidge - 0.54) * 0.56 * Math.max(0.2, mountainMask);
        value = value * 0.72 + broadRidge * 0.28 + ridges + (shape === 'continent' ? 0.11 : 0.05);
        const edge = coastDistance(width, height, x, y, shape);
        if (shape !== 'inland') {
          value -= Math.max(0, edge - 0.3) * (shape === 'archipelago' ? 0.58 : shape === 'continent' ? 0.5 : 0.56);
        }
        elevation[index] = Math.max(0, Math.min(1, value));
        ridge[index] = Math.max(0, Math.min(1, (broadRidge - 0.42) / 0.56));
        const humidity = fbm(x / (scale * 0.72), y / (scale * 0.72), seed + 2749, 3);
        const aridity = fbm(x / (scale * 1.15), y / (scale * 1.15), seed + 15401, 2);
        const latitudeAmount = Math.abs((y + 0.5) / height * 2 - 1);
        moisture[index] = Math.max(0, Math.min(1,
          humidity + (aridity - 0.5) * 0.72 - Math.max(0, edge - 0.42) * 0.18
        ));
        temperature[index] = Math.max(0, Math.min(1, 1 - latitudeAmount * 0.58 - value * 0.46));
      }
    }
    applyOrganicOceanEnvelope(elevation, width, height, seaLevel, shape, seed);
    const ridgeCandidates = [];
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const index = y * width + x;
        if (elevation[index] <= seaLevel + 0.08 || ridge[index] < 0.42) continue;
        ridgeCandidates.push(index);
      }
    }
    ridgeCandidates.sort((a, b) => {
      const ah = hash2d(a % width, Math.floor(a / width), seed ^ 0x51f15e);
      const bh = hash2d(b % width, Math.floor(b / width), seed ^ 0x51f15e);
      return ah - bh;
    });
    const desiredPasses = Math.max(1, Math.min(8, Math.round(ridgeCandidates.length / 1200)));
    const selectedPassIndexes = [];
    for (let i = 0, selected = 0; i < ridgeCandidates.length && selected < desiredPasses; i++) {
      const index = ridgeCandidates[i];
      const x = index % width;
      const y = Math.floor(index / width);
      if (selectedPassIndexes.some(other => Math.hypot(
        x - (other % width),
        y - Math.floor(other / width)
      ) < Math.max(4, scale * 0.55))) continue;
      pass[index] = 1;
      selectedPassIndexes.push(index);
      elevation[index] = Math.max(seaLevel + 0.055, elevation[index] - 0.16);
      selected++;
    }
    return { mapWidth, mapHeight, width, height, elevation, moisture, temperature, ridge, pass, seaLevel, shape, seed, lodScale, scale };
  }

  function applyWeather(fields, options = {}) {
    const strength = Math.max(0, Number(options.weatherStrength ?? 45) / 100);
    const windX = Math.max(-1, Math.min(1, Number(options.windX ?? 1)));
    const windY = Math.max(-1, Math.min(1, Number(options.windY ?? 0.1)));
    const moisture = new Array(fields.moisture.length);
    const temperature = new Array(fields.temperature.length);
    for (let y = 0; y < fields.height; y++) {
      for (let x = 0; x < fields.width; x++) {
        const index = y * fields.width + x;
        const upwindX = Math.max(0, Math.min(fields.width - 1, Math.round(x - windX * 2)));
        const upwindY = Math.max(0, Math.min(fields.height - 1, Math.round(y - windY * 2)));
        const rainShadow = Math.max(0, fields.elevation[upwindY * fields.width + upwindX] - fields.elevation[index]);
        moisture[index] = Math.max(0, Math.min(1, fields.moisture[index] + strength * (0.16 - rainShadow * 0.72)));
        temperature[index] = Math.max(0, Math.min(1,
          fields.temperature[index] + (hash2d(x, y, fields.seed + 12011) - 0.5) * 0.06 * strength
        ));
      }
    }
    return { ...fields, moisture, temperature };
  }

  function traceDrainage(fields, options = {}) {
    const count = fields.width * fields.height;
    const receiver = new Int32Array(count);
    receiver.fill(-1);
    const seaLevel = Number(fields.seaLevel);
    const accumulation = new Float64Array(count);
    const channel = new Uint8Array(count);
    const outlets = [];
    const visited = new Uint8Array(count);
    const queue = [];
    const flooded = new Float64Array(fields.elevation);
    const push = value => {
      queue.push(value);
      let child = queue.length - 1;
      while (child > 0) {
        const parent = (child - 1) >> 1;
        if (queue[parent].level <= value.level) break;
        queue[child] = queue[parent];
        child = parent;
      }
      queue[child] = value;
    };
    const pop = () => {
      const first = queue[0];
      const last = queue.pop();
      if (queue.length) {
        let parent = 0;
        while (true) {
          const left = parent * 2 + 1;
          if (left >= queue.length) break;
          const right = left + 1;
          const child = right < queue.length && queue[right].level < queue[left].level
            ? right
            : left;
          if (queue[child].level >= last.level) break;
          queue[parent] = queue[child];
          parent = child;
        }
        queue[parent] = last;
      }
      return first;
    };
    for (let index = 0; index < count; index++) {
      if (fields.elevation[index] > seaLevel) continue;
      visited[index] = 1;
      outlets.push(index);
      push({ index, level: fields.elevation[index] });
    }
    const order = [];
    while (queue.length) {
      const current = pop();
      order.push(current.index);
      const x = current.index % fields.width;
      const y = Math.floor(current.index / fields.width);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= fields.width || ny >= fields.height) continue;
          const next = ny * fields.width + nx;
          if (visited[next]) continue;
          visited[next] = 1;
          receiver[next] = current.index;
          flooded[next] = Math.max(fields.elevation[next], current.level);
          push({ index: next, level: flooded[next] });
        }
      }
    }
    for (let index = 0; index < count; index++) {
      accumulation[index] = Math.max(0.2, fields.moisture[index] + fields.ridge[index] * 0.35);
    }
    for (let position = order.length - 1; position >= 0; position--) {
      const index = order[position];
      const next = receiver[index];
      if (next >= 0) accumulation[next] += accumulation[index];
    }
    const requested = Math.max(0, Math.floor(
      Number.isFinite(Number(options.riverCount)) && Number(options.riverCount) !== 0
        ? Number(options.riverCount)
        : Math.max(4, Math.round(count / 1500))
    ));
    const candidates = [];
    for (let index = 0; index < count; index++) {
      if (fields.elevation[index] <= fields.seaLevel + 0.04) continue;
      if (accumulation[index] > 2.5) candidates.push(index);
    }
    candidates.sort((a, b) => accumulation[b] - accumulation[a]
      || fields.elevation[b] - fields.elevation[a] || a - b);
    const trunkSpacing = Math.max(3, Math.floor(Math.sqrt(count) / 16));
    const starts = [];
    for (const candidate of candidates) {
      if (starts.some(start => Math.hypot(
        candidate % fields.width - start % fields.width,
        Math.floor(candidate / fields.width) - Math.floor(start / fields.width)
      ) < trunkSpacing)) continue;
      starts.push(candidate);
      if (starts.length >= requested) break;
    }
    const reachesOutlet = (start) => {
      let current = start;
      const visited = new Set();
      while (current >= 0 && !visited.has(current)) {
        visited.add(current);
        if (fields.elevation[current] <= seaLevel) return true;
        current = receiver[current];
      }
      return false;
    };
    const markRiverPath = start => {
      let current = start;
      let previous = -1;
      for (let length = 0; length < count && current >= 0 && current !== previous; length++) {
        channel[current] = 1;
        const next = receiver[current];
        if (next < 0 || next === current) break;
        // Keep the receiver's actual diagonal step. Inserting an orthogonal
        // bridge creates the conspicuous L-shaped river artifacts visible in
        // overview maps. The editor renders diagonal receiver links directly.
        previous = current;
        current = next;
      }
    };
    starts.filter(reachesOutlet).forEach(markRiverPath);
    return {
      flow: Array.from(channel, value => value),
      discharge: Array.from(accumulation),
      receiver: Array.from(receiver),
      channel: Array.from(channel),
      outlets,
    };
  }

  function applyRiparianBiomass(fields) {
    const count = fields.width * fields.height;
    const distance = new Int16Array(count);
    distance.fill(-1);
    const queue = [];
    for (let index = 0; index < count; index++) {
      if (!fields.channel[index]) continue;
      distance[index] = 0;
      queue.push(index);
    }
    const maxDistance = 6;
    for (let cursor = 0; cursor < queue.length; cursor++) {
      const index = queue[cursor];
      if (distance[index] >= maxDistance) continue;
      const x = index % fields.width;
      const y = Math.floor(index / fields.width);
      const neighbors = [];
      if (x > 0) neighbors.push(index - 1);
      if (x < fields.width - 1) neighbors.push(index + 1);
      if (y > 0) neighbors.push(index - fields.width);
      if (y < fields.height - 1) neighbors.push(index + fields.width);
      for (const neighbor of neighbors) {
        if (distance[neighbor] >= 0) continue;
        distance[neighbor] = distance[index] + 1;
        queue.push(neighbor);
      }
    }
    const moisture = Array.from(fields.moisture);
    for (let index = 0; index < count; index++) {
      if (fields.elevation[index] <= fields.seaLevel || distance[index] < 0) continue;
      const proximity = 1 - distance[index] / (maxDistance + 1);
      const lowland = Math.max(0, Math.min(1, (
        fields.seaLevel + 0.3 - fields.elevation[index]
      ) / 0.24));
      moisture[index] = Math.min(1, moisture[index] + proximity * (0.16 + lowland * 0.28));
    }
    return { ...fields, moisture, riverDistance: Array.from(distance) };
  }

  function classifyOverworld(elevation, moisture, temperature, flow, seaLevel, ridge = 0) {
    if (elevation < seaLevel - 0.055) return 'ocean';
    if (elevation < seaLevel) return 'shallow';
    if (flow > 0.015 && elevation < seaLevel + 0.32) return 'river';
    if (temperature < 0.2 && elevation > seaLevel + 0.24) return 'snow';
    if (elevation > 0.9) return temperature < 0.5 ? 'snow' : 'mountain';
    if (elevation > seaLevel + 0.085 && ridge > 0.43) return temperature < 0.25 ? 'snow' : 'mountain';
    if (moisture < 0.29 && temperature > 0.34) return 'desert';
    if (moisture > 0.76 && elevation < seaLevel + 0.18) return 'swamp';
    if (moisture > 0.58) return 'forest';
    return 'grassland';
  }

  function generateOverworldContinent(options = {}) {
    const weathered = applyWeather(generateContinentFields(options), options);
    const drainage = traceDrainage(weathered, options);
    const fields = applyRiparianBiomass({ ...weathered, ...drainage });
    const cells = new Array(fields.width * fields.height);
    for (let index = 0; index < cells.length; index++) {
      cells[index] = classifyOverworld(
        fields.elevation[index],
        fields.moisture[index],
        fields.temperature[index],
        fields.flow[index],
        fields.seaLevel,
        fields.ridge[index]
      );
    }
    return {
      width: fields.width,
      height: fields.height,
      mapWidth: fields.mapWidth,
      mapHeight: fields.mapHeight,
      cells,
      fields: {
        width: fields.width,
        height: fields.height,
        elevation: Array.from(fields.elevation),
        moisture: Array.from(fields.moisture),
        temperature: Array.from(fields.temperature),
        flow: Array.from(fields.flow),
        ridge: Array.from(fields.ridge),
        pass: Array.from(fields.pass),
        discharge: Array.from(fields.discharge),
        receiver: Array.from(fields.receiver),
        channel: Array.from(fields.channel),
        outlets: Array.from(fields.outlets),
        riverDistance: Array.from(fields.riverDistance),
      },
      recipe: {
        version: 4,
        generator: 'overworld-lod',
        stage: 'continent',
        seed: fields.seed,
        shape: fields.shape,
        seaLevel: fields.seaLevel,
        continentScale: fields.scale,
        lodScale: fields.lodScale,
        weatherStrength: Number(options.weatherStrength ?? 45),
        windX: Number(options.windX ?? 1),
        windY: Number(options.windY ?? 0.1),
        riverCount: Number(options.riverCount ?? 0),
        mapWidth: fields.mapWidth,
        mapHeight: fields.mapHeight,
        passes: ['globe-domain', 'continent', 'mountain-passes', 'weather', 'drainage', 'riparian-climate'],
        placeFeatures: false,
      },
    };
  }

  function refineOverworld(options = {}) {
    const base = options.fields;
    if (!base?.width || !base?.height) throw new Error('Refinement requires an accepted continent field grid');
    const width = Math.max(base.width, Math.floor(Number(options.width) || base.width));
    const height = Math.max(base.height, Math.floor(Number(options.height) || base.height));
    const detail = Math.max(0, Math.min(1, Number(options.detailStrength ?? 35) / 100));
    const detailScale = Math.max(2, Number(options.detailScale || 24));
    const seed = Math.floor(Number(options.seed) || 1) >>> 0;
    const seaLevel = Number(options.seaLevel ?? 0.42);
    const cells = new Array(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const sx = x / Math.max(1, width - 1) * (base.width - 1);
        const sy = y / Math.max(1, height - 1) * (base.height - 1);
        const coarseElevation = sampleBilinear(base.elevation, base.width, base.height, sx, sy);
        const coarseMoisture = sampleBilinear(base.moisture, base.width, base.height, sx, sy);
        const coarseTemperature = sampleBilinear(base.temperature, base.width, base.height, sx, sy);
        const coarseChannelX = Math.max(0, Math.min(base.width - 1, Math.round(sx)));
        const coarseChannelY = Math.max(0, Math.min(base.height - 1, Math.round(sy)));
        const flow = Array.isArray(base.channel) && base.channel.length === base.width * base.height
          ? Number(base.channel[coarseChannelY * base.width + coarseChannelX] || 0)
          : sampleBilinear(base.flow, base.width, base.height, sx, sy);
        const ridge = sampleBilinear(base.ridge || base.elevation, base.width, base.height, sx, sy);
        const localElevation = fbm(x / detailScale, y / detailScale, seed + 8191, 2) - 0.5;
        const localMoisture = fbm(x / (detailScale * 0.8), y / (detailScale * 0.8), seed + 2749, 2) - 0.5;
        const elevation = Math.max(0, Math.min(1, coarseElevation + localElevation * detail * 0.22 - flow * 0.025));
        const moisture = Math.max(0, Math.min(1, coarseMoisture + localMoisture * detail * 0.18));
        const temperature = Math.max(0, Math.min(1, coarseTemperature - localElevation * detail * 0.08));
        const edgeDistance = normalizedEdgeDistance(width, height, x, y);
        const boundaryNoise = fbm(
          x / Math.max(5, width * 0.045),
          y / Math.max(5, height * 0.045),
          seed + 17171,
          3
        );
        const envelope = 0.055 + boundaryNoise * 0.025;
        const edgePenalty = edgeDistance < envelope
          ? smoothstep((envelope - edgeDistance) / envelope) * 0.56
          : 0;
        const safeElevation = elevation - edgePenalty;
        cells[y * width + x] = classifyOverworld(safeElevation, moisture, temperature, flow, seaLevel, ridge);
      }
    }
    return {
      width,
      height,
      cells,
      recipe: {
        version: 4,
        generator: 'overworld-lod',
        stage: 'refined',
        seed,
        seaLevel,
        detailScale,
        detailStrength: Number(options.detailStrength ?? 35),
        width,
        height,
        passes: ['continent', 'mountain-passes', 'weather', 'drainage', 'refinement'],
        placeFeatures: false,
      },
    };
  }

  function smoothBiomes(cells, width, height, passes) {
    for (let pass = 0; pass < passes; pass++) {
      const next = Array.from(cells);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const counts = new Map();
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              const nx = x + dx;
              const ny = y + dy;
              if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
              const type = cells[ny * width + nx];
              if (['city', 'castle', 'dungeon', 'cave'].includes(type)) continue;
              counts.set(type, (counts.get(type) || 0) + 1);
            }
          }
          let best = cells[y * width + x];
          let bestCount = 0;
          for (const [type, count] of counts) {
            if (count > bestCount) {
              best = type;
              bestCount = count;
            }
          }
          const current = cells[y * width + x];
          if (bestCount >= 5 && !['city', 'castle', 'dungeon', 'cave'].includes(current)) {
            next[y * width + x] = best;
          }
        }
      }
      cells.splice(0, cells.length, ...next);
    }
    return cells;
  }

  return {
    TYPES,
    TYPE_BY_ID,
    generate,
    smoothBiomes,
    generateOverworldContinent,
    refineOverworld,
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = TerrainGenerator;
}

if (typeof globalThis !== 'undefined') {
  globalThis.TerrainGenerator = TerrainGenerator;
}

if (typeof window !== 'undefined') {
  window.TerrainGenerator = TerrainGenerator;
}
