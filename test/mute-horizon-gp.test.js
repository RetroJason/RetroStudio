const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { loadStudioScripts } = require('../scripts/cli/headless-studio');
const { decodePng } = require('../scripts/cli/node-shims');

const STUDIO = path.resolve(__dirname, '..');
const REPO = path.resolve(STUDIO, '../../..');
const ROOT = path.join(REPO, 'lua', 'watchfaces', 'MuteHorizonGP');
const PROJECT = path.join(ROOT, 'MuteHorizonGP');
const LUA = path.join(PROJECT, 'Sources', 'Lua', 'main.lua');
const OUT = path.join(ROOT, '.test-out');
const CLI = path.join(STUDIO, 'scripts', 'cli', 'build-project.js');

const savedLog = console.log;
console.log = () => {};
loadStudioScripts(['scripts/vendor/jszip.min.js', 'scripts/graphics/d2-sprite.js']);
const luaModule = require(path.join(STUDIO, 'scripts/external/lua-vm/lua.vm.js'));
console.log = savedLog;

async function zip(pathname) {
  return global.JSZip.loadAsync(fs.readFileSync(pathname));
}

async function luaReady() {
  for (let i = 0; i < 40; i++) {
    if (global.Lua?.State) return global.Lua;
    if (luaModule?.Lua?.State) return luaModule.Lua;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error('Lua.State did not initialize');
}

test.before(() => {
  fs.rmSync(OUT, { recursive: true, force: true });
});
test.after(() => {
  fs.rmSync(OUT, { recursive: true, force: true });
});

test('headless studio builds Mute Horizon GP into a complete watch archive', async () => {
  const run = spawnSync(process.execPath, [CLI, PROJECT, '--out', OUT], { encoding: 'utf8' });
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  assert.match(run.stdout, /Built MuteHorizonGP:/);
  const archive = await zip(path.join(OUT, 'runtime', 'MuteHorizonGP.rwa'));
  const required = [
    'app.ini', 'palette_map.pmap', 'Fonts/horizon_hud.d2', 'Fonts/horizon_hud.fnt',
    'Lua/main.lua', 'Images/mh_scene.d2', 'Images/mh_racer.d2', 'Images/mh_needle.d2',
    'Sprites/mh_scene.d2s', 'Sprites/mh_racer.d2s', 'Sprites/mh_needle.d2s', 'Sprites/mh_energy.d2s',
  ];
  required.forEach(name => assert.ok(archive.file(name), `missing ${name}`));
  const app = await archive.file('app.ini').async('string');
  assert.match(app, /^type = watch$/m);
  const pmap = await archive.file('palette_map.pmap').async('uint8array');
  assert.equal(Buffer.from(pmap.subarray(0, 4)).toString('ascii'), 'PMAP');
  const scene = await archive.file('Images/mh_scene.d2').async('uint8array');
  assert.equal(Buffer.from(scene.subarray(0, 4)).toString('ascii'), 'D2TX');
  assert.equal(scene[13] & 0x02, 0x02);

  const project = await zip(path.join(ROOT, 'MuteHorizonGP.rwp'));
  const manifest = JSON.parse(await project.file('rwp.json').async('string'));
  assert.ok(manifest.files.some(file => file.path.endsWith('Sources/Lua/main.lua')));
  assert.ok(manifest.files.some(file => file.path.endsWith('Sources/Images/mh_needle.texture')));
  assert.equal(manifest.runtimePackage.path, 'runtime/MuteHorizonGP.rwa');
  const packageIni = await project.file('package.ini').async('string');
  assert.match(packageIni, /^category=watch$/m);
  assert.doesNotMatch(packageIni, /Nintendo|Mario|F-Zero|Wipeout/i);
});

test('Lua uses actual time, exact-minute tachometer, and simulated steering interactions', async () => {
  const Lua = await luaReady();
  const state = new Lua.State();
  const clock = { h: 9, m: 54, s: 28, month: 11, day: 26 };
  const sprites = new Map();
  const images = new Map();
  const textboxes = new Map();
  let next = 1;
  let keys = 0;
  let touch = [0, 0, false];
  let battery = { battery_percent: 88, charging: false };
  let lastNeedle = '';

  global.__mhMock = {
    clear(color) { assert.equal(typeof color, 'number'); },
    image(name) {
      const handle = next++;
      images.set(handle, { name });
      return handle;
    },
    imageXYZ(handle, x, y, z) {
      assert.ok(images.has(Number(handle)));
      assert.ok([x, y, z].every(Number.isFinite));
    },
    sprite(name) {
      const handle = next++;
      sprites.set(handle, { name, x: 0, y: 0, visible: true });
      return handle;
    },
    animate(handle, name) {
      assert.ok(sprites.has(Number(handle)));
      assert.match(name, /^(drive|rival|dash|boost|road_\d|n\d\d)$/);
      if (name.startsWith('n')) lastNeedle = name;
      sprites.get(Number(handle)).animation = name;
    },
    play(handle, name) { if (name) this.animate(handle, name); },
    stop(handle) { assert.ok(sprites.has(Number(handle))); },
    xyz(handle, x, y, z) {
      assert.ok(sprites.has(Number(handle)));
      assert.ok([x, y, z].every(Number.isFinite));
      Object.assign(sprites.get(Number(handle)), { x, y, z });
    },
    visible(handle, value) {
      assert.ok(sprites.has(Number(handle)));
      assert.equal(typeof value, 'boolean');
      sprites.get(Number(handle)).visible = value;
    },
    textbox(font, x, y, z, color, value) {
      assert.equal(font, 'horizon_hud');
      assert.ok([x, y, z, color].every(Number.isFinite));
      const handle = next++;
      textboxes.set(handle, { value });
      return handle;
    },
    textboxText(handle, value) {
      assert.ok(textboxes.has(Number(handle)));
      assert.equal(typeof value, 'string');
      textboxes.get(Number(handle)).value = value;
    },
    hour: () => clock.h, minute: () => clock.m, second: () => clock.s,
    month: () => clock.month, day: () => clock.day,
    battery: () => battery,
    key: code => (keys & code) !== 0,
    touchX: () => touch[0], touchY: () => touch[1], touchDown: () => touch[2],
  };

  state.execute(`
    local M = js.global.__mhMock
    System = { SetClearColor = function(c) M:clear(c) end }
    Image = {
      Create = function(n) return M:image(n) end,
      SetXYZ = function(h,x,y,z) M:imageXYZ(h,x,y,z) end,
    }
    Sprite = {
      Create = function(n) return M:sprite(n) end,
      SetAnimation = function(h,a) M:animate(h,a) end,
      Play = function(h,a) M:play(h,a) end,
      Stop = function(h) M:stop(h) end,
      SetXYZ = function(h,x,y,z) M:xyz(h,x,y,z) end,
      SetVisible = function(h,v) M:visible(h,v) end,
      SetScale = function(h,x,y) assert(x > 0 and y > 0) end,
      SetCenter = function(h,x,y) assert(x == 0 and y == 0) end,
    }
    TextBox = {
      Create = function(f,x,y,z,c,t) return M:textbox(f,x,y,z,c,t) end,
      SetText = function(h,t) M:textboxText(h,t) end,
      SetScale = function(h,x,y) assert(x > 0 and y > 0) end,
    }
    Time = {
      Hours = function() return M:hour() end,
      Minutes = function() return M:minute() end,
      Seconds = function() return M:second() end,
      Month = function() return M:month() end,
      Day = function() return M:day() end,
    }
    Battery = { GetChargeState = function() return M:battery() end }
    Keys = { Left=32, Right=64, A=256, B=1, Start=8, Select=4 }
    Input = {
      IsKeyPressed = function(k) return M:key(k) end,
      GetTouch = function() return M:touchDown(), M:touchX(), M:touchY() end,
    }
  `);
  state.execute(fs.readFileSync(LUA, 'utf8'));
  state.execute('Setup()');
  assert.equal(lastNeedle, 'n54');

  const debug = () => {
    const [value] = state.execute(`
      local s = GetWatchDebugState()
      return string.format('{"carX":%d,"steer":%d,"minute":%d,"seconds":%d,"time":%q,"date":%q,"battery":%q}',
        s.carX,s.steer,s.minute,s.seconds,s.timeText,s.dateText,s.batteryText)
    `);
    return JSON.parse(value);
  };
  let value = debug();
  assert.equal(value.time, '09\'54"');
  assert.equal(value.date, '11/26');
  assert.equal(value.battery, '88%');
  const energy = () => [...sprites.values()].filter(s => s.name === 'mh_energy').map(s => s.visible);
  assert.deepEqual(energy(), [true, true, true, true, true]);
  const scene = [...sprites.values()].find(s => s.name === 'mh_scene');
  assert.equal(scene.animation, 'road_0');
  state.execute('Update(100); Update(100)');
  assert.equal(scene.animation, 'road_1', 'the roadway advances with elapsed time');
  state.execute('SetSteering(1); Update(100)');
  assert.equal(scene.animation, 'road_3', 'boost speeds up the roadway');
  state.execute('SetSteering(0)');
  for (let frame = 0; frame < 8; frame++) state.execute('Update(100)');
  assert.notEqual(scene.animation, 'road_3', 'road motion continues across the loop');

  keys = 64;
  state.execute('Update(16)');
  keys = 0;
  for (let frame = 0; frame < 8; frame++) state.execute('Update(16)');
  assert.ok(debug().carX > 184, 'right input must steer the racer');

  touch = [20, 180, true];
  state.execute('Update(16)');
  assert.equal(debug().steer, -1, 'left-side tap must steer left');
  touch[2] = false;
  state.execute('Update(16)');
  assert.equal(debug().steer, 0, 'touch release must center steering');

  clock.m = 59; clock.s = 1;
  state.execute('Update(16)');
  assert.equal(lastNeedle, 'n59');
  assert.equal(debug().time, '09\'59"');
  assert.equal(debug().seconds, 1);
  battery = { battery_percent: 41, charging: true };
  clock.s = 2;
  state.execute('Update(16)');
  assert.equal(debug().battery, '41%');
  assert.deepEqual(energy(), [true, true, true, false, false]);
  clock.s = 3;
  state.execute('Update(16)');
  assert.deepEqual(energy(), [true, true, false, false, false]);
  battery = { battery_percent: 0, charging: false };
  clock.s = 4;
  state.execute('Update(16)');
  assert.deepEqual(energy(), [false, false, false, false, false]);
  delete global.__mhMock;
});

test('road frames move the surface, curb and surroundings while keeping the HUD fixed', () => {
  const png = decodePng(fs.readFileSync(path.join(PROJECT, 'Sources', 'Images', 'mh_scene.png')));
  const frames = JSON.parse(fs.readFileSync(path.join(PROJECT, 'Sources', 'Images', 'mh_scene.frameset'), 'utf8')).frames;
  assert.equal(frames.length, 8);
  const pixel = (frame, x, y) => {
    const offset = ((frame.y + y) * png.width + frame.x + x) * 4;
    return png.rgba.subarray(offset, offset + 4).toString('hex');
  };
  let roadChanges = 0;
  let vergeChanges = 0;
  for (let y = 80; y < 175; y++) {
    for (let x = 70; x < 145; x++) if (pixel(frames[0], x, y) !== pixel(frames[1], x, y)) roadChanges++;
    for (let x = 0; x < 30; x++) if (pixel(frames[0], x, y) !== pixel(frames[1], x, y)) vergeChanges++;
  }
  assert.ok(roadChanges > 100, 'the roadway must visibly change between frames');
  assert.ok(vergeChanges > 100, 'the roadside must move as well as the road');
  assert.equal(pixel(frames[0], 20, 10), pixel(frames[1], 20, 10), 'the HUD remains stationary');
});

test('generator output and editable project contain original assets and no foreign marks', async () => {
  const generator = fs.readFileSync(path.join(ROOT, 'generate_mute_horizon_gp.js'), 'utf8');
  const lua = fs.readFileSync(LUA, 'utf8');
  assert.doesNotMatch(`${generator}\n${lua}`, /Nintendo|Mario|F-Zero|Wipeout|Mode-7 trademark/i);
  assert.match(lua, /SetSteering/);
  assert.match(lua, /Time\.Hours\(\)/);
  assert.ok(fs.existsSync(path.join(ROOT, 'runtime', 'MuteHorizonGP.rwa')));
  assert.ok(fs.existsSync(path.join(ROOT, 'MuteHorizonGP.rwp')));
  const secondRun = spawnSync(process.execPath, [path.join(ROOT, 'generate_mute_horizon_gp.js')], {
    encoding: 'utf8',
  });
  assert.equal(secondRun.status, 0, `${secondRun.stdout}\n${secondRun.stderr}`);
  assert.match(secondRun.stdout, /Built .*MuteHorizonGP\.rwa/);
});
