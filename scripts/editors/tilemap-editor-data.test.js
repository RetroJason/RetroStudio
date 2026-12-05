const assert = require('assert');
const fs = require('fs');
const path = require('path');

function loadTilemapData() {
  const source = fs.readFileSync(path.resolve(__dirname, 'tilemap-editor.js'), 'utf8');
  class EditorBase {
    static registerComponent() {}
  }
  const factory = new Function(
    'window', 'EditorBase', 'console',
    `${source}\n;return TilemapData;`
  );
  return factory({}, EditorBase, { log() {}, warn() {}, error() {} });
}

function run() {
  const TilemapData = loadTilemapData();
  const source = {
    schema: 'retrostudio-map-v1',
    app: 'RetroStudio',
    mapData: {
      map: { width: 3, height: 2, tileWidth: 16, tileHeight: 16, orientation: 'orthogonal' },
      layers: [{ name: 'Ground', width: 3, height: 2, data: [1, 2, 3, 4, 5, 6] }],
      tilesets: [{ firstGid: 1, tileCount: 6 }],
    },
  };
  const legacy = TilemapData.fromJSON(source);
  assert.deepStrictEqual(legacy.layers[0].data, [1, 2, 3, 4, 5, 6], 'raw GIDs survive migration');
  assert.deepStrictEqual(legacy.terrain.data, []);
  assert.deepStrictEqual(legacy.terrain.locks, []);
  assert.strictEqual(legacy.buildProfile, 'firmware-static');

  const blank = new TilemapData();
  assert.strictEqual(blank.layers.length, 0, 'new documents do not create a default raw tile layer');
  assert.ok(blank.map.width >= 1024, 'new documents reserve a large world coordinate space');
  assert.strictEqual(blank.terrain.scale.characterHeightMeters, 1.8288);
  assert.ok(blank.terrain.scale.metersPerCell > 0);

  legacy.terrain.data[1] = 'grassland';
  legacy.terrain.locks[1] = true;
  legacy.terrain.selection = { x: 1, y: 0, width: 2, height: 1 };
  legacy.terrain.recipe = {
    version: 1,
    generator: 'fbm-biomes',
    seed: 8675309,
    scope: { x: 1, y: 0, width: 2, height: 1 },
  };
  legacy.terrain.recipes.push({ ...legacy.terrain.recipe, scope: { ...legacy.terrain.recipe.scope } });
  const reopened = TilemapData.fromJSON(JSON.parse(JSON.stringify(legacy.toJSON())));
  assert.deepStrictEqual(reopened.layers[0].data, [1, 2, 3, 4, 5, 6]);
  assert.strictEqual(reopened.terrain.data[1], 'grassland');
  assert.strictEqual(reopened.terrain.locks[1], true);
  assert.deepStrictEqual(reopened.terrain.selection, legacy.terrain.selection);
  assert.deepStrictEqual(reopened.terrain.recipe, legacy.terrain.recipe);
  assert.deepStrictEqual(reopened.terrain.recipes, legacy.terrain.recipes);
  assert.deepStrictEqual(reopened.terrain.scale, legacy.terrain.scale);
  console.log('PASS tilemap source round trip preserves raw GIDs, terrain intent, locks, recipes, and selection');
}

run();
