const assert = require('assert');
const Probe = require('./terrain-scale-probe.js');

function run() {
  const fields = { width: 2, height: 2, elevation: [0, 0.5, 0.25, 1] };
  assert.strictEqual(Probe.elevationAt(fields, 0, 0, 100), 0);
  assert.strictEqual(Probe.elevationAt(fields, 100, 0, 100), 0.5);
  assert.strictEqual(Probe.elevationAt(fields, 50, 50, 100), 0.4375);
  const metrics = Probe.worldMetrics({ metersPerCell: 8 }, 256, 192);
  assert.strictEqual(metrics.widthKilometers, 2.048);
  assert.strictEqual(metrics.heightKilometers, 1.536);
  assert.ok(metrics.walkMinutes > metrics.runMinutes);
  assert.strictEqual(
    Probe.worldMetrics({ metersPerCell: 1 }, 1000, 1000).runMinutes,
    1000 / 5.5 / 60
  );
  const coarseScale = Probe.physicalScale({ metersPerCell: 80 }, 128, 1024);
  assert.strictEqual(coarseScale.sourceScale, 8);
  assert.strictEqual(coarseScale.metersPerCell, 640);
  assert.ok(Probe.crossingTimeSeconds(128 * 640, 5.5)
    > Probe.crossingTimeSeconds(128 * 80, 5.5));
  const metricsAtLod = Probe.worldMetrics(coarseScale, 128, 96);
  assert.strictEqual(metricsAtLod.widthKilometers, 81.92);
  const spawn = Probe.chooseGroundSpawn({
    width: 5,
    height: 5,
    elevation: [
      0.2, 0.2, 0.2, 0.2, 0.2,
      0.2, 0.6, 0.6, 0.6, 0.2,
      0.2, 0.6, 0.7, 0.6, 0.2,
      0.2, 0.6, 0.6, 0.6, 0.2,
      0.2, 0.2, 0.2, 0.2, 0.2,
    ],
  }, 0.42);
  assert.deepStrictEqual([spawn.x, spawn.y], [2, 2]);
  assert.ok(spawn.distanceToWater >= 2);
  console.log('PASS physical terrain scale, LOD interpolation, and human travel metrics');
}

run();
