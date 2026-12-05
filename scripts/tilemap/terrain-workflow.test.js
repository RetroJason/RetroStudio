const assert = require('assert');
const TerrainWorkflow = require('./terrain-workflow.js');

const generator = {
  generate(options) {
    return {
      cells: new Array(options.width * options.height).fill('grassland'),
      recipe: {
        version: 1,
        generator: 'test',
        seed: options.seed,
        width: options.width,
        height: options.height,
      },
    };
  },
};

function run() {
  const terrain = {
    width: 4,
    height: 3,
    data: ['ocean', '', '', '', '', '', '', '', '', '', '', ''],
    locks: [false, false, false, false, false, true, false, false, false, false, false, false],
  };
  const preview = TerrainWorkflow.createPreview({
    terrain,
    generator,
    bounds: { x: 1, y: 0, width: 2, height: 2 },
    recipe: { seed: 42 },
  });
  assert.deepStrictEqual(preview.bounds, { x: 1, y: 0, width: 2, height: 2 });
  assert.strictEqual(preview.data[0], 'ocean', 'outside selection remains unchanged');
  assert.strictEqual(preview.data[5], '', 'protected cells remain unchanged');
  assert.deepStrictEqual(preview.changed.map(change => change.index), [1, 2, 6]);
  assert.strictEqual(preview.protectedCells, 1);
  assert.deepStrictEqual(preview.recipe.scope, preview.bounds);
  assert.strictEqual(terrain.data[1], '', 'preview does not mutate source terrain');
  assert.strictEqual(preview.recipe.seed, 42);

  const locks = TerrainWorkflow.createLockPreview([], { x: 2, y: 1, width: 2, height: 2 }, 4, 3, true);
  assert.deepStrictEqual(locks.changed.map(change => change.index), [6, 7, 10, 11]);
  assert.ok(locks.locks.every((value, index) => value === locks.changed.some(change => change.index === index)));
  assert.strictEqual(TerrainWorkflow.isInBounds(preview.bounds, 1, 1), true);
  assert.strictEqual(TerrainWorkflow.isInBounds(preview.bounds, 3, 1), false);
  console.log('PASS terrain workflow preview, locks, and selection bounds');
}

run();
