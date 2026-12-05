const assert = require('assert');
const TerrainGenerator = require('./terrain-generator.js');

const tests = [];
function test(name, run) {
  tests.push({ name, run });
}

test('generation is deterministic for a fixed recipe', () => {
  const options = {
    width: 48,
    height: 32,
    seed: 8675309,
    scale: 18,
    seaLevel: 0.43,
    shape: 'islands',
    featureDensity: 65,
    smoothingPasses: 2,
  };
  const first = TerrainGenerator.generate(options);
  const second = TerrainGenerator.generate(options);
  assert.deepStrictEqual(first.cells, second.cells);
  assert.deepStrictEqual(first.recipe, second.recipe);
});

test('different seeds produce different terrain', () => {
  const common = { width: 40, height: 28, scale: 16, featureDensity: 0, placeFeatures: false };
  assert.notDeepStrictEqual(
    TerrainGenerator.generate({ ...common, seed: 11 }).cells,
    TerrainGenerator.generate({ ...common, seed: 12 }).cells
  );
});

test('all generated cells use known placeholder terrain ids', () => {
  const generated = TerrainGenerator.generate({
    width: 64,
    height: 48,
    seed: 123,
    scale: 14,
    featureDensity: 100,
  });
  const known = new Set(TerrainGenerator.TYPES.map(type => type.id));
  assert.strictEqual(generated.cells.length, 64 * 48);
  for (const type of generated.cells) assert.ok(known.has(type), `unknown terrain id: ${type}`);
});

test('island generation creates ocean around the map edges', () => {
  const generated = TerrainGenerator.generate({
    width: 64,
    height: 48,
    seed: 7,
    shape: 'islands',
    scale: 20,
    featureDensity: 0,
    smoothingPasses: 0,
    placeFeatures: false,
  });
  const corners = [
    0,
    generated.width - 1,
    (generated.height - 1) * generated.width,
    generated.cells.length - 1,
  ];
  assert.ok(corners.every(index => ['ocean', 'shallow'].includes(generated.cells[index])));
});

test('feature density controls authored location placeholders', () => {
  const base = {
    width: 96,
    height: 72,
    seed: 42,
    shape: 'inland',
    scale: 22,
    smoothingPasses: 1,
  };
  const withoutFeatures = TerrainGenerator.generate({ ...base, featureDensity: 0, placeFeatures: false });
  const withFeatures = TerrainGenerator.generate({ ...base, featureDensity: 100, placeFeatures: true });
  const featureTypes = new Set(['city', 'castle', 'dungeon', 'cave']);
  assert.strictEqual(withoutFeatures.cells.filter(type => featureTypes.has(type)).length, 0);
  assert.ok(withFeatures.cells.some(type => featureTypes.has(type)));
});

test('smoothing preserves special site placeholders', () => {
  const cells = new Array(25).fill('ocean');
  cells[12] = 'city';
  TerrainGenerator.smoothBiomes(cells, 5, 5, 2);
  assert.strictEqual(cells[12], 'city');
});

test('large maps generate the full requested region grid', () => {
  const generated = TerrainGenerator.generate({
    width: 256,
    height: 256,
    seed: 314159,
    scale: 64,
    featureDensity: 35,
  });
  assert.strictEqual(generated.cells.length, 256 * 256);
  assert.strictEqual(generated.width, 256);
  assert.strictEqual(generated.height, 256);
});

test('overworld continent generation previews a much larger world at a coarse LOD', () => {
  const continent = TerrainGenerator.generateOverworldContinent({
    width: 2048,
    height: 1536,
    lodScale: 16,
    seed: 20261203,
    shape: 'continent',
    weatherStrength: 55,
    riverCount: 12,
  });
  assert.strictEqual(continent.mapWidth, 2048);
  assert.strictEqual(continent.mapHeight, 1536);
  assert.strictEqual(continent.width, 128);
  assert.strictEqual(continent.height, 96);
  assert.strictEqual(continent.cells.length, 128 * 96);
  assert.strictEqual(continent.cells.includes('city'), false);
  assert.strictEqual(continent.cells.includes('dungeon'), false);
  assert.strictEqual(continent.recipe.placeFeatures, false);
  assert.deepStrictEqual(
    TerrainGenerator.generateOverworldContinent({
      width: 2048,
      height: 1536,
      lodScale: 16,
      seed: 20261203,
      shape: 'continent',
      weatherStrength: 55,
      riverCount: 12,
    }).cells,
    continent.cells
  );
  const massive = TerrainGenerator.generateOverworldContinent({
    width: 8192,
    height: 8192,
    lodScale: 8,
    seed: 9,
    shape: 'continent',
  });
  assert.ok(Math.max(massive.width, massive.height) <= 256);
  assert.strictEqual(massive.recipe.lodScale, 32);
});

test('overworld refinement is deterministic and expands accepted intent without sites', () => {
  const continent = TerrainGenerator.generateOverworldContinent({
    width: 256,
    height: 192,
    lodScale: 8,
    seed: 4141,
    shape: 'continent',
    riverCount: 5,
  });
  const options = {
    width: 256,
    height: 192,
    seed: continent.recipe.seed,
    seaLevel: continent.recipe.seaLevel,
    detailScale: 20,
    detailStrength: 40,
    fields: continent.fields,
  };
  const first = TerrainGenerator.refineOverworld(options);
  const second = TerrainGenerator.refineOverworld(options);
  assert.deepStrictEqual(first.cells, second.cells);
  assert.strictEqual(first.cells.length, 256 * 192);
  assert.strictEqual(first.cells.includes('city'), false);
  assert.ok(first.recipe.passes.includes('refinement'));
  assert.ok(!first.recipe.passes.includes('erosion'), 'do not claim a full erosion pass');
});

test('review seeds preserve oceans, readable drainage, and biome variety', () => {
  for (const seed of [424242, 131206, 8675309, 20261203, 7331, 104729, 314159, 271828, 161803, 9001]) {
    const generated = TerrainGenerator.generateOverworldContinent({
      width: 1024,
      height: 768,
      lodScale: 4,
      continentScale: 48,
      seed,
      shape: 'continent',
      seaLevel: 0.42,
      weatherStrength: 55,
      riverCount: 24,
    });
    const counts = new Map();
    for (const type of generated.cells) counts.set(type, (counts.get(type) || 0) + 1);
    const land = generated.cells.length - (counts.get('ocean') || 0) - (counts.get('shallow') || 0);
    assert.ok(land > generated.cells.length * 0.3, `seed ${seed} needs a substantial continental interior`);
    assert.ok(land < generated.cells.length * 0.75, `seed ${seed} needs meaningful surrounding ocean`);
    assert.ok((counts.get('river') || 0) >= 100, `seed ${seed} needs readable drainage`);
    assert.ok((counts.get('mountain') || 0) > 0, `seed ${seed} needs mountain ridges`);
    assert.ok(counts.size >= 6, `seed ${seed} needs biome variety`);
    assert.strictEqual(generated.fields.ridge.length, generated.cells.length);
    assert.strictEqual(generated.recipe.version, 4);
    assert.ok(generated.recipe.passes.includes('globe-domain'));
    assert.strictEqual(generated.fields.riverDistance.length, generated.cells.length);
    for (let x = 0; x < generated.width; x++) {
      assert.ok(['ocean', 'shallow'].includes(generated.cells[x]), `seed ${seed} north edge must be water`);
      assert.ok(['ocean', 'shallow'].includes(
        generated.cells[(generated.height - 1) * generated.width + x]
      ), `seed ${seed} south edge must be water`);
    }
    for (let y = 0; y < generated.height; y++) {
      assert.ok(['ocean', 'shallow'].includes(generated.cells[y * generated.width]), `seed ${seed} west edge must be water`);
      assert.ok(['ocean', 'shallow'].includes(
        generated.cells[y * generated.width + generated.width - 1]
      ), `seed ${seed} east edge must be water`);
    }
  }
});

test('rivers increase nearby land biomass without watering all interiors', () => {
  for (const seed of [7331, 104729, 314159]) {
    const generated = TerrainGenerator.generateOverworldContinent({
      width: 1024,
      height: 768,
      lodScale: 4,
      continentScale: 48,
      seed,
      shape: 'continent',
      riverCount: 24,
    });
    let nearRiverMoisture = 0;
    let nearRiverCells = 0;
    let distantDryCells = 0;
    for (let index = 0; index < generated.cells.length; index++) {
      const distance = generated.fields.riverDistance[index];
      if (generated.fields.elevation[index] <= generated.recipe.seaLevel) continue;
      if (distance >= 0 && distance <= 3) {
        nearRiverMoisture += generated.fields.moisture[index];
        nearRiverCells++;
      } else if (distance < 0 && generated.fields.moisture[index] < 0.4) {
        distantDryCells++;
      }
    }
    assert.ok(nearRiverCells > 0, `seed ${seed} should have riparian land`);
    assert.ok(nearRiverMoisture / nearRiverCells > 0.55, `seed ${seed} river corridors should carry biomass`);
    assert.ok(distantDryCells > 0, `seed ${seed} should retain non-riparian dry regions`);
  }
});

test('selected drainage channels follow receivers to water', () => {
  const generated = TerrainGenerator.generateOverworldContinent({
    width: 384,
    height: 288,
    lodScale: 3,
    continentScale: 32,
    seed: 7331,
    shape: 'continent',
    riverCount: 16,
  });
  const receivers = generated.fields.receiver;
  for (let index = 0; index < generated.fields.channel.length; index++) {
    if (!generated.fields.channel[index]) continue;
    const visited = new Set();
    let current = index;
    while (current >= 0 && !visited.has(current)) {
      visited.add(current);
      if (generated.fields.elevation[current] <= generated.recipe.seaLevel) break;
      current = receivers[current];
    }
    assert.ok(
      current >= 0 && generated.fields.elevation[current] <= generated.recipe.seaLevel,
      `channel ${index} must reach water through its receiver graph`
    );
  }
});

test('refinement falls back to legacy flow when channel metadata is absent', () => {
  const continent = TerrainGenerator.generateOverworldContinent({
    width: 256,
    height: 192,
    lodScale: 8,
    seed: 7331,
    riverCount: 8,
  });
  const withChannels = TerrainGenerator.refineOverworld({
    width: 384,
    height: 288,
    seed: continent.recipe.seed,
    seaLevel: continent.recipe.seaLevel,
    fields: continent.fields,
  });
  const legacy = {
    ...continent.fields,
    channel: [],
  };
  const refinedLegacy = TerrainGenerator.refineOverworld({
    width: 384,
    height: 288,
    seed: continent.recipe.seed,
    seaLevel: continent.recipe.seaLevel,
    fields: legacy,
  });
  assert.ok(withChannels.cells.includes('river'));
  assert.ok(refinedLegacy.cells.includes('river'));
});

let failed = 0;
for (const { name, run } of tests) {
  try {
    run();
    console.log(`PASS ${name}`);
  } catch (error) {
    failed++;
    console.error(`FAIL ${name}`);
    console.error(error.stack || error.message);
  }
}

console.log(`${tests.length - failed} passed, ${failed} failed, ${tests.length} total`);
process.exitCode = failed ? 1 : 0;
