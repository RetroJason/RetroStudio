const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { loadStudioScripts } = require('../scripts/cli/headless-studio');

const RETROSTUDIO_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(RETROSTUDIO_ROOT, '../../..');
const CLI_PATH = path.join(RETROSTUDIO_ROOT, 'scripts', 'cli', 'build-project.js');
const WORLD1_DIR = path.join(REPO_ROOT, 'lua', 'watchfaces', 'World1Time');
const PROJECT_DIR = path.join(WORLD1_DIR, 'World1Time');
const CHECKED_IN_RWA_PATH = path.join(WORLD1_DIR, 'runtime', 'World1Time.rwa');
const CHECKED_IN_RWP_PATH = path.join(WORLD1_DIR, 'World1Time.rwp');
const LUA_PATH = path.join(PROJECT_DIR, 'Sources', 'Lua', 'main.lua');
const CLI_OUT_DIR = path.join(WORLD1_DIR, '.test-out');
const RWA_PATH = path.join(CLI_OUT_DIR, 'runtime', 'World1Time.rwa');
const RWP_PATH = path.join(CLI_OUT_DIR, 'World1Time.rwp');

const origLog = console.log;
console.log = () => {};
loadStudioScripts(['scripts/vendor/jszip.min.js', 'scripts/graphics/d2-sprite.js']);
const luaMod = require(path.join(RETROSTUDIO_ROOT, 'scripts/external/lua-vm/lua.vm.js'));
console.log = origLog;

let cliRun = null;
test.before(() => {
  fs.rmSync(CLI_OUT_DIR, { recursive: true, force: true });
  cliRun = spawnSync(process.execPath, [CLI_PATH, PROJECT_DIR, '--out', CLI_OUT_DIR], { encoding: 'utf8' });
});
test.after(() => {
  fs.rmSync(CLI_OUT_DIR, { recursive: true, force: true });
});

async function zipEntries(filePath) {
  const zip = await global.JSZip.loadAsync(fs.readFileSync(filePath));
  const entries = new Map();
  for (const entry of Object.values(zip.files)) {
    if (!entry.dir) entries.set(entry.name, Buffer.from(await entry.async('uint8array')));
  }
  return entries;
}

async function ensureLuaReady() {
  for (let i = 0; i < 40; i++) {
    if (global.Lua?.State) return global.Lua;
    if (luaMod?.Lua?.State) return luaMod.Lua;
    await new Promise(r => setTimeout(r, 25));
  }
  throw new Error('Lua.State did not initialize');
}

test('build-project CLI builds World1Time into .rwa and .rwp', () => {
  assert.equal(cliRun.status, 0, `CLI failed:\n${cliRun.stdout}\n${cliRun.stderr}`);
  assert.match(cliRun.stdout, /Built World1Time: 52 build output\(s\)/);
  assert.ok(fs.existsSync(RWA_PATH), 'CLI must write runtime/World1Time.rwa');
  assert.ok(fs.existsSync(RWP_PATH), 'CLI must write World1Time.rwp');
  assert.ok(!fs.existsSync(path.join(PROJECT_DIR, 'build')), 'CLI must clean intermediate build/ by default');

  const usage = spawnSync(process.execPath, [CLI_PATH], { encoding: 'utf8' });
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /Usage: node build-project\.js <projectDir>/);
});

test('World1Time.rwa and World1Time.rwp have valid watch manifests, binary headers, and copyright-safe assets', async () => {
  assert.ok(fs.existsSync(RWA_PATH), 'World1Time.rwa must exist');
  assert.ok(fs.existsSync(RWP_PATH), 'World1Time.rwp must exist');

  const rwaZip = await global.JSZip.loadAsync(fs.readFileSync(RWA_PATH));
  const expectedRwaFiles = [
    'app.ini',
    'palette_map.pmap',
    'Palettes/world1_256.act',
    'Images/world1_bg_tiles.d2',
    'Maps/world1_bg.d2m',
    'Fonts/nes_hud.d2',
    'Fonts/nes_hud.fnt',
    'Lua/main.lua',
  ];
  const spriteNames = [
    'w1_block_shadow', 'w1_chomper', 'w1_cloud', 'w1_coin_pop',
    'w1_colon', 'w1_digit', 'w1_hero',
    'w1_hud_coin', 'w1_pipe', 'w1_prize_block', 'w1_sparkle',
  ];
  for (const name of spriteNames) {
    expectedRwaFiles.push(`Images/${name}.d2`, `Images/${name}.d2fs`);
    expectedRwaFiles.push(`Sprites/${name}.d2f`, `Sprites/${name}.d2s`);
  }
  for (const f of expectedRwaFiles) {
    assert.ok(rwaZip.file(f), `Missing ${f} in World1Time.rwa`);
  }

  const appIni = await rwaZip.file('app.ini').async('string');
  assert.match(appIni, /^type = watch$/m);
  assert.doesNotMatch(appIni, /^icon32 = /m);

  // Check D2TX, D2FA, D2SP, BMF, and PMAP binary headers
  const pmap = await rwaZip.file('palette_map.pmap').async('uint8array');
  assert.equal(Buffer.from(pmap.subarray(0, 4)).toString('ascii'), 'PMAP');

  const bgD2 = await rwaZip.file('Images/world1_bg_tiles.d2').async('uint8array');
  assert.equal(Buffer.from(bgD2.subarray(0, 4)).toString('ascii'), 'D2TX');

  const d2Paths = Object.keys(rwaZip.files)
    .filter(name => name.endsWith('.d2') && !rwaZip.files[name].dir)
    .sort();
  for (const spriteName of spriteNames) {
    const d2f = await rwaZip.file(`Sprites/${spriteName}.d2f`).async('uint8array');
    const parsedD2f = global.D2Sprite.parseD2F(d2f);
    assert.equal(
      parsedD2f.header.textureIndex,
      d2Paths.indexOf(`Images/${spriteName}.d2`),
      `${spriteName} must target its own texture`
    );
    assert.equal(parsedD2f.header.version, 2, `${spriteName} must use preprocessed frame coordinates`);
    assert.equal(parsedD2f.header.flags & 0x01, 0x01, `${spriteName} frames must be in texture storage space`);
    assert.ok(parsedD2f.frames.length > 0, `${spriteName} must contain frames`);

    const d2s = await rwaZip.file(`Sprites/${spriteName}.d2s`).async('uint8array');
    const parsedD2s = global.D2Sprite.parseD2S(d2s);
    assert.equal(parsedD2s.header.name, spriteName);
    assert.ok(parsedD2s.animations.length > 0, `${spriteName} must contain animations`);
    for (const anim of parsedD2s.animations) {
      assert.ok(anim.name.length <= 11, `Anim name too long: ${anim.name}`);
    }
  }

  const fnt = await rwaZip.file('Fonts/nes_hud.fnt').async('uint8array');
  assert.equal(Buffer.from(fnt.subarray(0, 3)).toString('ascii'), 'BMF');
  assert.equal(fnt[3], 3);
  const fontD2 = await rwaZip.file('Fonts/nes_hud.d2').async('uint8array');
  assert.equal(fontD2.readUInt16LE ? fontD2.readUInt16LE(6) : new DataView(fontD2.buffer).getUint16(6, true), 64);
  assert.equal(fontD2[13] & 0x02, 0x02, 'font atlas must be pre-rotated');

  let bmfPos = 4;
  let glyphA = null;
  while (bmfPos + 5 <= fnt.length) {
    const blockType = fnt[bmfPos];
    const blockSize = new DataView(fnt.buffer, fnt.byteOffset + bmfPos + 1, 4).getUint32(0, true);
    const block = bmfPos + 5;
    if (blockType === 4) {
      for (let off = 0; off < blockSize; off += 20) {
        const record = new DataView(fnt.buffer, fnt.byteOffset + block + off, 20);
        if (record.getUint32(0, true) === 65) {
          glyphA = { x: record.getUint16(4, true), y: record.getUint16(6, true) };
        }
      }
    }
    bmfPos = block + blockSize;
  }
  assert.deepEqual(glyphA, { x: 18, y: 16 }, 'font glyph UVs must use texture storage coordinates');

  // Validate World1Time.rwp ordering (Palettes & Images before Fonts & Sprites) and copyright-safe text
  const rwpZip = await global.JSZip.loadAsync(fs.readFileSync(RWP_PATH));
  const pkgIni = await rwpZip.file('package.ini').async('string');
  assert.match(pkgIni, /^category=watch$/m);

  const rwpManifest = JSON.parse(await rwpZip.file('rwp.json').async('string'));
  const paths = rwpManifest.files.map(f => f.path);
  const sprTexPos = paths.indexOf('World1Time/Sources/Images/w1_cloud.texture');
  for (const spriteName of spriteNames) {
    const ownTexturePos = paths.indexOf(`World1Time/Sources/Images/${spriteName}.texture`);
    const sprAssetPos = paths.indexOf(`World1Time/Sources/Sprites/${spriteName}.sprite`);
    assert.ok(ownTexturePos >= 0 && sprAssetPos > ownTexturePos, `Each texture must precede ${spriteName}.sprite in rwp.json`);
  }
  assert.ok(paths.includes('World1Time/Sources/Maps/world1_bg.tilemap'), 'World1Time must include its tilemap');
  assert.ok(paths.includes('World1Time/Sources/Images/world1_bg_tiles.texture'), 'World1Time must include its tileset texture');

  // Ensure no source .d2 leaked into .rwp
  assert.ok(!paths.some(p => p.endsWith('.d2')), '.rwp must omit source .d2 files');

  // Every authored .texture must carry the D2TX pre-rotate flag (byte 13, bit 0x02).
  let textureD2Count = 0;
  for (const entry of Object.values(rwaZip.files)) {
    if (entry.dir || !entry.name.endsWith('.d2')) continue;
    const texturePath = `World1Time/Sources/${entry.name.replace(/\.d2$/, '.texture')}`;
    if (!paths.includes(texturePath)) continue;
    const d2 = await entry.async('uint8array');
    assert.equal(Buffer.from(d2.subarray(0, 4)).toString('ascii'), 'D2TX');
    assert.equal(d2[13] & 0x02, 0x02, `${entry.name} must be pre-rotated (D2TX flags=0x${d2[13].toString(16)})`);
    textureD2Count++;
  }
  assert.equal(textureD2Count, 12, 'Expected the background and 11 separate sprite texture outputs');
  const tileset = JSON.parse(fs.readFileSync(path.join(PROJECT_DIR, 'Sources', 'Maps', 'world1_bg.tilemap'), 'utf8'));
  assert.ok(tileset.mapData.tilesets[0].tileCount <= 48, 'Background must use a compact authored tileset');

  // The checked-in artifacts must be exactly what the studio build produces from the sources.
  const freshRwa = await zipEntries(RWA_PATH);
  const checkedInRwa = await zipEntries(CHECKED_IN_RWA_PATH);
  assert.deepEqual([...checkedInRwa.keys()].sort(), [...freshRwa.keys()].sort());
  for (const [name, bytes] of freshRwa) {
    assert.ok(bytes.equals(checkedInRwa.get(name)), `runtime/World1Time.rwa ${name} is stale; rerun generate_world1time.js`);
  }
  const checkedInRwp = await zipEntries(CHECKED_IN_RWP_PATH);
  const checkedInManifest = JSON.parse(checkedInRwp.get('rwp.json').toString('utf8'));
  assert.deepEqual(checkedInManifest.files.map(f => f.path), paths);
  for (const sourcePath of paths) {
    assert.ok(rwpZip.file(sourcePath), `Fresh .rwp is missing ${sourcePath}`);
    const fresh = Buffer.from(await rwpZip.file(sourcePath).async('uint8array'));
    assert.ok(fresh.equals(checkedInRwp.get(sourcePath)), `World1Time.rwp ${sourcePath} is stale; rerun generate_world1time.js`);
  }

  const forbidden = /\b(mario|luigi|nintendo|mushroom\s*kingdom|piranha\s*plant|goomba|koopa)\b/i;
  const luaSrc = fs.readFileSync(LUA_PATH, 'utf8');
  assert.doesNotMatch(luaSrc, forbidden);
  assert.doesNotMatch(pkgIni, forbidden);
});

test('main.lua executes strictly under Lua.State with minute-rollover block punches, cascade, and zero invalid calls', async () => {
  const LuaVM = await ensureLuaReady();
  const luaSrc = fs.readFileSync(LUA_PATH, 'utf8');
  const L = new LuaVM.State();

  let mockTime = { h: 8, m: 41, s: 58, month: 11, day: 26 };
  let mockBatteryState = { battery_percent: 88 };
  let pressedMask = 0;
  let mockTouch = [0, 0, false];

  const sprites = new Map();
  const images = new Map();
  const textboxes = new Map();
  const tilemaps = new Map();
  const spriteAssets = new Set([
    'w1_block_shadow', 'w1_chomper', 'w1_cloud', 'w1_coin_pop',
    'w1_colon', 'w1_digit', 'w1_hero',
    'w1_hud_coin', 'w1_pipe', 'w1_prize_block', 'w1_sparkle',
  ]);
  let nextHandle = 1;

  function reqFinite(v, fn) {
    const n = Number(v);
    assert.ok(Number.isFinite(n), `${fn} expected finite number, got ${v}`);
    return n;
  }

  global.__w1Mock = {
    clearColor: null,
    setClearColor(c) { this.clearColor = reqFinite(c, 'System.SetClearColor'); },
    imgCreate(name) {
      assert.equal(typeof name, 'string');
      const h = nextHandle++;
      images.set(h, { name, x: 0, y: 0, z: 0 });
      return h;
    },
    imgSetXYZ(h, x, y, z) {
      const im = images.get(Number(h));
      assert.ok(im, `Invalid image handle ${h}`);
      im.x = reqFinite(x, 'Image.SetXYZ');
      im.y = reqFinite(y, 'Image.SetXYZ');
      im.z = reqFinite(z, 'Image.SetXYZ');
    },
    tileMapLoad(name) {
      assert.equal(name, 'Maps/world1_bg.d2m');
      const h = nextHandle++;
      tilemaps.set(h, { name, layers: 1 });
      return h;
    },
    tileMapDrawLayer(handle, layer, x, y, z) {
      assert.ok(tilemaps.has(Number(handle)), `Invalid tilemap handle ${handle}`);
      assert.equal(Number(layer), 0);
      reqFinite(x, 'TileMap.DrawLayer');
      reqFinite(y, 'TileMap.DrawLayer');
      reqFinite(z, 'TileMap.DrawLayer');
    },
    sprCreate(name) {
      assert.ok(spriteAssets.has(name), `Unknown logical sprite asset ${name}`);
      const h = nextHandle++;
      sprites.set(h, { anim: '', playing: false, visible: true, x: 0, y: 0, z: 0 });
      return h;
    },
    sprSetAnim(h, anim) {
      const sp = sprites.get(Number(h));
      assert.ok(sp, `Invalid sprite handle ${h}`);
      assert.ok(typeof anim === 'string' && anim.length > 0 && anim.length <= 11, `Invalid anim ${anim}`);
      sp.anim = anim;
    },
    sprPlay(h, anim) {
      const sp = sprites.get(Number(h));
      assert.ok(sp, `Invalid sprite handle ${h}`);
      if (anim !== undefined) assert.ok(typeof anim === 'string' && anim.length <= 11);
      if (anim) sp.anim = anim;
      sp.playing = true;
    },
    sprStop(h) {
      const sp = sprites.get(Number(h));
      assert.ok(sp, `Invalid sprite handle ${h}`);
      sp.playing = false;
    },
    sprSetXYZ(h, x, y, z) {
      const sp = sprites.get(Number(h));
      assert.ok(sp, `Invalid sprite handle ${h}`);
      sp.x = reqFinite(x, 'Sprite.SetXYZ');
      sp.y = reqFinite(y, 'Sprite.SetXYZ');
      sp.z = reqFinite(z, 'Sprite.SetXYZ');
    },
    sprSetVis(h, vis) {
      const sp = sprites.get(Number(h));
      assert.ok(sp, `Invalid sprite handle ${h}`);
      assert.equal(typeof vis, 'boolean', 'Sprite.SetVisible requires boolean');
      sp.visible = vis;
    },
    tbCreate(font, x, y, z, col, txt) {
      assert.equal(font, 'nes_hud');
      reqFinite(x, 'TextBox.Create');
      reqFinite(y, 'TextBox.Create');
      reqFinite(z, 'TextBox.Create');
      reqFinite(col, 'TextBox.Create');
      assert.equal(typeof txt, 'string');
      const h = nextHandle++;
      textboxes.set(h, { txt, x, y });
      return h;
    },
    tbSetText(h, txt) {
      const tb = textboxes.get(Number(h));
      assert.ok(tb, `Invalid textbox handle ${h}`);
      assert.equal(typeof txt, 'string');
      tb.txt = txt;
    },
    hours: () => mockTime.h,
    minutes: () => mockTime.m,
    seconds: () => mockTime.s,
    month: () => mockTime.month,
    day: () => mockTime.day,
    battery: () => mockBatteryState,
    keyPressed: (mask) => (pressedMask & reqFinite(mask, 'Input.IsKeyPressed')) !== 0,
    touchX: () => mockTouch[0],
    touchY: () => mockTouch[1],
    touchDown: () => mockTouch[2],
  };

  L.execute(`
    local M = js.global.__w1Mock
    System = { SetClearColor = function(c) M:setClearColor(c) end }
    Image = {
      Create = function(n) return M:imgCreate(n) end,
      SetXYZ = function(h, x, y, z) M:imgSetXYZ(h, x, y, z) end,
    }
    TileMap = {
      Load = function(n) return M:tileMapLoad(n) end,
      DrawLayer = function(h, l, x, y, z) M:tileMapDrawLayer(h, l, x, y, z) end,
    }
    Sprite = {
      Create = function(n) return M:sprCreate(n) end,
      SetAnimation = function(h, a) M:sprSetAnim(h, a) end,
      Play = function(h, a) M:sprPlay(h, a) end,
      Stop = function(h) M:sprStop(h) end,
      SetXYZ = function(h, x, y, z) M:sprSetXYZ(h, x, y, z) end,
      SetVisible = function(h, v) M:sprSetVis(h, v) end,
    }
    TextBox = {
      Create = function(f, x, y, z, c, t) return M:tbCreate(f, x, y, z, c, t) end,
      SetText = function(h, t) M:tbSetText(h, t) end,
    }
    Time = {
      Hours = function() return M:hours() end,
      Minutes = function() return M:minutes() end,
      Seconds = function() return M:seconds() end,
      Month = function() return M:month() end,
      Day = function() return M:day() end,
    }
    Battery = {
      GetChargeState = function() return M:battery() end,
    }
    Keys = { A = 0x0100, B = 0x0001, Select = 0x0004, Start = 0x0008, Up = 0x0010, Left = 0x0020, Right = 0x0040 }
    Input = {
      IsKeyPressed = function(k) return M:keyPressed(k) end,
      GetTouch = function() return M:touchX(), M:touchY(), M:touchDown() end,
    }
  `);

  L.execute(luaSrc);
  L.execute('Setup()');

  const getState = () => {
    const [jsonStr] = L.execute(`
      local s = GetWatchDebugState()
      return string.format(
        '{"heroState":%q,"heroX":%.2f,"chomperY":%.2f,"sel":%d,"d":[%d,%d,%d,%d],"q":%d,"bonus":%d,"coin":%s,"spark":%s,"bat":%d,"batTxt":%q,"world":%q}',
        s.heroState, s.heroX, s.chomperY, s.selectedBlock,
        s.d1, s.d2, s.d3, s.d4, s.queueLength, s.bonusScore,
        tostring(s.coinPopActive), tostring(s.sparkleActive), s.battery, s.batteryText, s.worldText
      )
    `);
    return JSON.parse(jsonStr);
  };

  let st = getState();
  assert.deepEqual(st.d, [0, 8, 4, 1]);
  assert.equal(st.world, '11-26');
  assert.equal(st.batTxt, '88%', 'HUD battery text next to spinning coin sprite must not include redundant *');
  assert.equal(global.__w1Mock.clearColor, 0x5C94FC);

  // Advance to 08:42 — block #4 must stay '1' until hero runs & punches apex, then flip to '2' + coin pop!
  mockTime = { h: 8, m: 42, s: 0, month: 11, day: 26 };
  L.execute('Update(16)');
  st = getState();
  assert.equal(st.d[3], 1, 'Digit 4 must remain old value until hero punches block');
  assert.equal(st.heroState, 'RUN_TO_BLOCK');

  // Mid-air / in-flight coalescing: if minute ticks again to 08:43 while hero is still running to block #4,
  // it must coalesce into activePunch rather than queueing a duplicate jump!
  mockTime = { h: 8, m: 43, s: 1, month: 11, day: 26 };
  L.execute('Update(16)');
  st = getState();
  assert.equal(st.q, 0, 'Rapid same-block update during RUN_TO_BLOCK must coalesce into activePunch');

  let sawCoinPop = false;
  let sawSparkle = false;
  let prevChomperY = st.chomperY;
  for (let frame = 0; frame < 150; frame++) {
    L.execute('Update(20)');
    st = getState();
    assert.ok(Math.abs(st.chomperY - prevChomperY) <= 5.0, 'Chomper must duck/peek smoothly without teleporting');
    prevChomperY = st.chomperY;
    if (st.coin) sawCoinPop = true;
    if (st.spark) sawSparkle = true;
  }
  assert.deepEqual(st.d, [0, 8, 4, 3], 'Digit 4 must flip directly to coalesced digit 3 after block punch');
  assert.ok(sawCoinPop, 'Coin pop animation must trigger on block punch');
  assert.ok(sawSparkle, 'Sparkle burst must trigger after coin arc');
  assert.equal(st.bonus, 100);

  // Battery clamp edge cases: >100 -> 100%, <0 -> 0%, nil/missing -> 88% fallback
  mockBatteryState = { battery_percent: 145 };
  mockTime.s = 2;
  L.execute('Update(16)');
  assert.equal(getState().batTxt, '100%');

  mockBatteryState = { battery_percent: -12 };
  mockTime.s = 3;
  L.execute('Update(16)');
  assert.equal(getState().batTxt, '0%');

  mockBatteryState = null;
  mockTime.s = 4;
  L.execute('Update(16)');
  assert.equal(getState().batTxt, '88%');

  mockBatteryState = undefined;
  mockTime.s = 5;
  L.execute('Update(16)');
  assert.equal(getState().batTxt, '88%');

  mockBatteryState = { battery_percent: 100 };
  mockTime.s = 6;
  L.execute('Update(16)');
  assert.equal(getState().batTxt, '100%');

  mockBatteryState = { battery_percent: 0 };
  mockTime.s = 7;
  L.execute('Update(16)');
  assert.equal(getState().batTxt, '0%');

  // Floating-point seconds resilience across IDLE -> PATROL transition
  mockTime.s = 17.75;
  for (let frame = 0; frame < 120; frame++) L.execute('Update(25)');

  // Key inputs: Keys.Left selects block 3 from block 4, Keys.Select queues all 4 blocks
  pressedMask = 0x0020; // Keys.Left
  L.execute('Update(16)');
  pressedMask = 0;
  st = getState();
  assert.equal(st.sel, 3, 'Keys.Left must step selection left from 4 to 3');
  for (let frame = 0; frame < 120; frame++) L.execute('Update(20)');
  assert.equal(getState().bonus, 200);

  pressedMask = 0x0004; // Keys.Select -> 4-block cascade
  L.execute('Update(16)');
  pressedMask = 0;
  for (let frame = 0; frame < 360; frame++) L.execute('Update(25)');
  assert.equal(getState().bonus, 600, 'Select cascade must punch all 4 blocks (+400 bonus)');

  // Touch input: tap directly on block #2 (x=140, y=130) — edge-triggered while held
  mockTouch = [140, 130, true];
  L.execute('Update(16)');
  assert.equal(getState().sel, 2, 'Tapping block #2 bounds must target block #2');
  L.execute('Update(16)'); // still held: must not double-queue
  assert.equal(getState().q, 0, 'Held touch must not repeatedly enqueue punches');
  mockTouch = [140, 130, false];
  for (let frame = 0; frame < 120; frame++) L.execute('Update(20)');
  assert.equal(getState().bonus, 700);

  // Midnight 4-digit rollover + date rollover: 23:59 (11-26) -> 00:00 (11-27)
  mockTime = { h: 23, m: 59, s: 59, month: 11, day: 26 };
  for (let frame = 0; frame < 380; frame++) L.execute('Update(25)');
  assert.deepEqual(getState().d, [2, 3, 5, 9]);

  mockTime = { h: 0, m: 0, s: 0, month: 11, day: 27 };
  for (let frame = 0; frame < 420; frame++) L.execute('Update(25)');
  st = getState();
  assert.deepEqual(st.d, [0, 0, 0, 0], 'Midnight 23:59 -> 00:00 must roll over all 4 digits sequentially');
  assert.equal(st.world, '11-27', 'WORLD HUD must advance on midnight date rollover');
  assert.equal(st.heroState === 'IDLE' || st.heroState === 'PATROL', true);

  delete global.__w1Mock;
});
