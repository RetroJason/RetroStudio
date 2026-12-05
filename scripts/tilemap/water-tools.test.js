const assert = require('assert');
const Water = require('./water-tools.js');

const fields = {
  width: 5,
  height: 5,
  elevation: [
    .8, .75, .65, .55, .4,
    .78, .7, .55, .45, .35,
    .7, .6, .5, .38, .3,
    .62, .52, .45, .34, .28,
    .5, .45, .4, .3, .25,
  ],
};
const terrain = { width: 5, height: 5, data: new Array(25).fill('grassland') };
const river = Water.carveRiver(fields, terrain, {
  paths: [{ points: [{ x: 1, y: 0 }, { x: 1, y: 2 }, { x: 2, y: 3 }], width: 1, weight: 1 }],
  sources: [{ x: 1, y: 0, weight: 1, strength: 1, seed: 3 }],
}, 0.42);
assert.ok(river.cells.includes('river'));
assert.ok(river.channel.some(Boolean));
assert.ok(river.elevation.some((value, index) => value < fields.elevation[index]));

const lake = Water.growLake(fields, terrain, { x: 1, y: 2, growth: 14, seed: 7 });
assert.ok(lake.selected.length > 1);
assert.ok(lake.cells.some(value => value === 'shallow'));
assert.ok(lake.elevation[lake.selected[0]] <= lake.level);
console.log('PASS guided river erosion and organic lake basin growth');
