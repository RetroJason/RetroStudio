const assert = require('assert');
const fs = require('fs');
const path = require('path');
const TilemapCompiler = require('./tilemap-compiler.js');

function loadBuilder(compiler) {
  const source = fs.readFileSync(
    path.resolve(__dirname, '..', 'builders', 'tilemap-builder.js'),
    'utf8'
  );
  const win = {
    serviceContainer: {
      has: () => true,
      get: () => ({
        registerBuilder() {},
        getAllResourceFilePaths: () => [],
      }),
      addEventListener() {},
    },
  };
  const factory = new Function(
    'window', 'BaseBuilder', 'console', 'TextEncoder', 'setInterval', 'clearInterval', 'TilemapCompiler',
    `${source}\n;return TilemapBuilder;`
  );
  return factory(
    win,
    class BaseBuilder {},
    { log() {}, warn() {}, error() {} },
    TextEncoder,
    () => 0,
    () => {},
    compiler
  );
}

function run() {
  const source = {
    buildProfile: 'firmware-static',
    map: { width: 2, height: 2, tileWidth: 16, tileHeight: 16, orientation: 'orthogonal' },
    layers: [{ name: 'Ground', data: [1, 2, 3, 4] }],
    tilesets: [{
      firstGid: 1,
      name: 'test',
      tileWidth: 16,
      tileHeight: 16,
      columns: 2,
      tileCount: 4,
    }],
    terrain: {
      width: 2,
      height: 2,
      data: ['ocean', 'grassland', '', 'forest'],
      locks: [false, true, false, false],
      recipes: [{ seed: 7, scope: { x: 0, y: 0, width: 2, height: 2 } }],
    },
  };
  const compiled = TilemapCompiler.compile(source);
  assert.strictEqual(compiled.profile.representation, 'static-raw-gids');
  assert.deepStrictEqual(compiled.layers[0].data, source.layers[0].data);
  assert.notStrictEqual(compiled.layers[0].data, source.layers[0].data);
  assert.strictEqual(compiled.report.rawGidCells, 4);
  assert.strictEqual(compiled.report.terrainCells, 3);
  assert.strictEqual(compiled.report.lockedCells, 1);
  assert.strictEqual(compiled.report.compiledTerrain, false);
  assert.deepStrictEqual(compiled.sourceIntent.terrain.recipes, source.terrain.recipes);
  assert.throws(() => TilemapCompiler.compile(source, { profileId: 'unknown' }), /Unknown tilemap build profile/);

  const BuilderWithCompiler = loadBuilder(TilemapCompiler);
  const BuilderWithoutCompiler = loadBuilder(undefined);
  const compiledNormalized = new BuilderWithCompiler().normalizeMap(source, 'Maps/test.tilemap');
  const rawNormalized = new BuilderWithoutCompiler().normalizeMap(source, 'Maps/test.tilemap');
  assert.deepStrictEqual(
    Array.from(new BuilderWithCompiler().buildD2M(compiledNormalized)),
    Array.from(new BuilderWithoutCompiler().buildD2M(rawNormalized)),
    'the compiler scaffold must preserve existing D2M bytes for raw GID maps'
  );
  assert.strictEqual(compiledNormalized.compilerReport.compiledTerrain, false);
  console.log('PASS firmware-static compiler preserves raw gids and separates terrain intent');
}

run();
