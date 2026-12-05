const assert = require('assert');
const { CommandHistory } = require('./command-history.js');

function run() {
  const history = new CommandHistory({
    serialize: state => JSON.parse(JSON.stringify(state)),
    deserialize: snapshot => JSON.parse(JSON.stringify(snapshot)),
  });
  const state = { terrain: { data: new Array(65536).fill('ocean') }, layers: [] };
  history.begin('Paint stroke');
  for (let index = 0; index < 100; index++) {
    history.record('terrain.data', index, state.terrain.data[index], 'grassland');
    state.terrain.data[index] = 'grassland';
  }
  history.record('terrain.data', 50, state.terrain.data[50], 'grassland');
  history.commit();
  assert.strictEqual(history.undoStack.length, 1);
  assert.strictEqual(history.undoStack[0].changes.length, 100, 'one sparse entry per changed cell');

  history.undo(state);
  assert.ok(state.terrain.data.slice(0, 100).every(value => value === 'ocean'));
  assert.strictEqual(state.terrain.data[1000], 'ocean');
  history.redo(state);
  assert.ok(state.terrain.data.slice(0, 100).every(value => value === 'grassland'));

  history.pushSnapshot({ terrain: { data: ['legacy'] }, layers: [] }, 'Resize');
  const restored = history.undo(state).state;
  assert.deepStrictEqual(restored, { terrain: { data: ['legacy'] }, layers: [] });
  const redone = history.redo(restored).state;
  assert.strictEqual(redone.terrain.data.length, 65536);
  assert.strictEqual(redone.terrain.data[0], 'grassland');

  const beforeArray = state.terrain.data;
  const afterArray = new Array(1048576).fill('mountain');
  history.reset();
  history.begin('Refine overworld');
  history.recordArray('terrain.data', beforeArray, afterArray);
  state.terrain.data = afterArray;
  history.commit();
  assert.strictEqual(history.undoStack[0].changes.length, 1);
  history.undo(state);
  assert.strictEqual(state.terrain.data, beforeArray);
  history.redo(state);
  assert.strictEqual(state.terrain.data, afterArray);
  console.log('PASS sparse diff history and legacy snapshots');
}

run();
