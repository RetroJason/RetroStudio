#!/usr/bin/env node
/**
 * Deterministic generator for the "World 1-Time" (World1Time) RetroStudio watch face.
 *
 * Emits only the RetroStudio *source* project under World1Time/Sources (original 2x pixel-art PNGs,
 * Adobe .act palette, .texture/.frameset/.sprite/.font metadata, package settings; Lua/main.lua is
 * hand-written and left untouched), then builds it with the studio's own pipeline through the
 * headless CLI (scripts/cli/headless-studio.js) into runtime/World1Time.rwa and World1Time.rwp,
 * exactly as the IDE's Export RWP would. Finally refreshes RetroStudio/simulator-bundles.js.
 */

const fs = require('node:fs');
const path = require('node:path');
const { buildProject } = require('../../scripts/cli/headless-studio');
const { encodePngRGBA } = require('../../scripts/cli/node-shims');

const RETROSTUDIO_ROOT = path.resolve(__dirname, '../..');
const PROJECT_DIR = __dirname;
const PROJECT_NAME = 'World1Time';
const SOURCES_DIR = path.join(PROJECT_DIR, PROJECT_NAME, 'Sources');

// ---------------------------------------------------------------------------
// Palette & Pixel Canvas Primitives
// ---------------------------------------------------------------------------
const PALETTE_COLORS = [
  '#ff00ff', // 0: Magenta color key (transparent)
  '#080808', // 1: Crisp black outline / mortar
  '#5c94fc', // 2: Cornflower 8-bit sky
  '#fcfcfc', // 3: Pure white highlight / cloud
  '#a4e4fc', // 4: Cloud pale-sky underside
  '#082048', // 5: Navy cloud/HUD shadow
  '#081838', // 6: HUD text drop shadow
  '#00a800', // 7: Classic hill / warp pipe mid-green
  '#005800', // 8: Hill spot dark green
  '#006800', // 9: Warp pipe right shade green
  '#80f050', // 10: Warp pipe specular lime highlight
  '#58d854', // 11: Bush bright green
  '#081808', // 12: Dark foliage outline
  '#c84c0c', // 13: Masonry brick face orange-brown
  '#fcbcb0', // 14: Masonry brick top-left highlight
  '#7c2800', // 15: Masonry brick bottom-right shadow
  '#1c3c84', // 16: Prize block sky drop-shadow blue
  '#f89818', // 17: Prize block idle amber-gold
  '#ffd84c', // 18: Prize block hit gold / coin gold
  '#fff4b8', // 19: Prize block inner bevel cream
  '#9c4400', // 20: Prize block lower bevel brown
  '#682800', // 21: Prize block rivet dark brown
  '#281000', // 22: Numeral crisp dark-brown outline
  '#783000', // 23: Numeral warm drop shadow
  '#ffffff', // 24: Pure specular white
  '#fff8d0', // 25: Numeral upper gradient cream
  '#ffe478', // 26: Numeral mid gradient gold
  '#ffc830', // 27: Numeral lower gradient rich gold
  '#b86800', // 28: Coin inner groove bronze
  '#e40058', // 29: Spotted chomper crimson
  '#ff78a8', // 30: Chomper lip highlight
  '#e42818', // 31: Runner visor cap & scarf red
  '#ff7058', // 32: Runner cap highlight
  '#fca044', // 33: Runner warm skin tone
  '#2048ec', // 34: Runner explorer tunic/vest royal blue
  '#6898ff', // 35: Runner vest highlight
  '#683800', // 36: Runner boots & hair brown
];

const PALETTE_256 = Array.from({ length: 256 }, (_, i) => PALETTE_COLORS[i] || '#000000');
const HEX_TO_INDEX = new Map();
PALETTE_COLORS.forEach((hex, idx) => HEX_TO_INDEX.set(hex.toLowerCase(), idx));

function hexToRgb(hex) {
  const h = hex.startsWith('#') ? hex.slice(1) : hex;
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

function buildActFile(colors256) {
  // 772-byte Adobe Color Table: 256*3 RGB + uint16BE(256) + uint16BE(0 color key index)
  const buf = Buffer.alloc(772);
  for (let i = 0; i < 256; i++) {
    const [r, g, b] = hexToRgb(colors256[i]);
    buf[i * 3] = r;
    buf[i * 3 + 1] = g;
    buf[i * 3 + 2] = b;
  }
  buf.writeUInt16BE(256, 768);
  buf.writeUInt16BE(0, 770);
  return buf;
}

class IndexedSurface {
  constructor(w, h, fillIndex = 0) {
    this.w = w;
    this.h = h;
    this.indices = new Uint8Array(w * h);
    if (fillIndex !== 0) this.indices.fill(fillIndex);
  }
  idx(col) {
    if (typeof col === 'number') return col;
    const found = HEX_TO_INDEX.get(String(col).toLowerCase());
    if (found === undefined) throw new Error(`Color ${col} not in PALETTE_COLORS`);
    return found;
  }
  pset(x, y, col) {
    const xi = x | 0, yi = y | 0;
    if (xi < 0 || xi >= this.w || yi < 0 || yi >= this.h) return;
    this.indices[yi * this.w + xi] = this.idx(col);
  }
  // Draw at 2x logical pixel scale (logical 224x184 -> physical 448x368)
  pset2(lx, ly, col) {
    this.frect((lx | 0) * 2, (ly | 0) * 2, 2, 2, col);
  }
  frect(x, y, w, h, col) {
    const ci = this.idx(col);
    const x0 = Math.max(0, x | 0), y0 = Math.max(0, y | 0);
    const x1 = Math.min(this.w, (x + w) | 0), y1 = Math.min(this.h, (y + h) | 0);
    for (let py = y0; py < y1; py++) {
      this.indices.fill(ci, py * this.w + x0, py * this.w + x1);
    }
  }
  frect2(lx, ly, lw, lh, col) {
    this.frect(lx * 2, ly * 2, lw * 2, lh * 2, col);
  }
  rbox2(lx, ly, lw, lh, fill, border, innerHi = null) {
    this.frect2(lx + 1, ly, lw - 2, lh, border);
    this.frect2(lx, ly + 1, lw, lh - 2, border);
    if (innerHi) {
      this.frect2(lx + 2, ly + 1, lw - 4, lh - 2, innerHi);
      this.frect2(lx + 1, ly + 2, lw - 2, lh - 4, innerHi);
      this.frect2(lx + 2, ly + 2, lw - 4, lh - 4, fill);
    } else {
      this.frect2(lx + 1, ly + 1, lw - 2, lh - 2, fill);
    }
  }
  circle2(lcx, lcy, lr, fillCol, edgeCol = null) {
    const r2 = lr * lr;
    const ri2 = (lr - 1.15) * (lr - 1.15);
    for (let dy = -lr; dy <= lr; dy++) {
      for (let dx = -lr; dx <= lr; dx++) {
        const d2 = dx * dx + dy * dy;
        if (d2 <= r2) {
          if (edgeCol && d2 >= ri2) this.pset2(lcx + dx, lcy + dy, edgeCol);
          else if (fillCol) this.pset2(lcx + dx, lcy + dy, fillCol);
        }
      }
    }
  }
  sprite2(lx, ly, rows, map, flipX = false) {
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];
      for (let c = 0; c < row.length; c++) {
        const ch = row[flipX ? (row.length - 1 - c) : c];
        if (ch === '.' || !map[ch]) continue;
        this.pset2(lx + c, ly + r, map[ch]);
      }
    }
  }
  blitFrom(src, dstX, dstY, transparentZero = true) {
    for (let y = 0; y < src.h; y++) {
      for (let x = 0; x < src.w; x++) {
        const v = src.indices[y * src.w + x];
        if (transparentZero && v === 0) continue;
        const tx = dstX + x, ty = dstY + y;
        if (tx >= 0 && tx < this.w && ty >= 0 && ty < this.h) {
          this.indices[ty * this.w + tx] = v;
        }
      }
    }
  }
  toRGBA(transparentZero = false) {
    const out = new Uint8Array(this.w * this.h * 4);
    for (let i = 0; i < this.indices.length; i++) {
      const idx = this.indices[i];
      if (transparentZero && idx === 0) {
        out[i * 4] = 255; out[i * 4 + 1] = 0; out[i * 4 + 2] = 255; out[i * 4 + 3] = 0;
      } else {
        const [r, g, b] = hexToRgb(PALETTE_256[idx]);
        out[i * 4] = r; out[i * 4 + 1] = g; out[i * 4 + 2] = b; out[i * 4 + 3] = 255;
      }
    }
    return out;
  }
}

// ---------------------------------------------------------------------------
// Glyph Data: NES57 (for HUD .font) & HERO812 (for Beveled Prize Block Digits)
// ---------------------------------------------------------------------------
const NES57 = {
  ' ':['00000','00000','00000','00000','00000','00000','00000'],
  '!':['00100','00100','00100','00100','00100','00000','00100'],
  '%':['11001','11010','00100','00100','01011','10011','00000'],
  '*':['00100','10101','01110','11111','01110','10101','00100'],
  '+':['00000','00100','00100','11111','00100','00100','00000'],
  '-':['00000','00000','00000','11111','00000','00000','00000'],
  '.':['00000','00000','00000','00000','00000','01100','01100'],
  '/':['00001','00010','00100','00100','01000','10000','00000'],
  ':':['00000','00100','00100','00000','00100','00100','00000'],
  '0':['01110','10011','10101','11001','10001','10001','01110'],
  '1':['00100','01100','00100','00100','00100','00100','01110'],
  '2':['01110','10001','00001','00110','01000','10000','11111'],
  '3':['01110','10001','00001','00110','00001','10001','01110'],
  '4':['00010','00110','01010','10010','11111','00010','00010'],
  '5':['11111','10000','11110','00001','00001','10001','01110'],
  '6':['01110','10000','11110','10001','10001','10001','01110'],
  '7':['11111','00001','00010','00100','01000','01000','01000'],
  '8':['01110','10001','10001','01110','10001','10001','01110'],
  '9':['01110','10001','10001','01111','00001','00010','01100'],
  'A':['01110','10001','10001','11111','10001','10001','10001'],
  'B':['11110','10001','10001','11110','10001','10001','11110'],
  'C':['01110','10001','10000','10000','10000','10001','01110'],
  'D':['11100','10010','10001','10001','10001','10010','11100'],
  'E':['11111','10000','10000','11110','10000','10000','11111'],
  'F':['11111','10000','10000','11110','10000','10000','10000'],
  'G':['01110','10001','10000','10111','10001','10001','01111'],
  'H':['10001','10001','10001','11111','10001','10001','10001'],
  'I':['01110','00100','00100','00100','00100','00100','01110'],
  'J':['00111','00010','00010','00010','10010','10010','01100'],
  'K':['10001','10010','10100','11000','10100','10010','10001'],
  'L':['10000','10000','10000','10000','10000','10000','11111'],
  'M':['10001','11011','10101','10101','10001','10001','10001'],
  'N':['10001','11001','10101','10011','10001','10001','10001'],
  'O':['01110','10001','10001','10001','10001','10001','01110'],
  'P':['11110','10001','10001','11110','10000','10000','10000'],
  'Q':['01110','10001','10001','10001','10101','10010','01101'],
  'R':['11110','10001','10001','11110','10100','10010','10001'],
  'S':['01111','10000','10000','01110','00001','00001','11110'],
  'T':['11111','00100','00100','00100','00100','00100','00100'],
  'U':['10001','10001','10001','10001','10001','10001','01110'],
  'V':['10001','10001','10001','10001','10001','01010','00100'],
  'W':['10001','10001','10001','10101','10101','11011','10001'],
  'X':['10001','10001','01010','00100','01010','10001','10001'],
  'Y':['10001','10001','01010','00100','00100','00100','00100'],
  'Z':['11111','00001','00010','00100','01000','10000','11111'],
};

const HERO812 = {
  '0':['01111110','11111111','11100111','11100111','11100111','11100111','11100111','11100111','11100111','11100111','11111111','01111110'],
  '1':['00011100','00111100','01111100','00011100','00011100','00011100','00011100','00011100','00011100','00011100','01111111','01111111'],
  '2':['01111110','11111111','11100111','00000111','00001111','00111110','01111000','11100000','11100000','11100111','11111111','11111111'],
  '3':['01111110','11111111','11100111','00000111','00011110','00011110','00000111','00000111','00000111','11100111','11111111','01111110'],
  '4':['00001110','00011110','00111110','01110110','11100110','11100110','11111111','11111111','00000110','00000110','00001111','00001111'],
  '5':['11111111','11111111','11100000','11100000','11111110','11111111','00000111','00000111','00000111','11100111','11111111','01111110'],
  '6':['01111110','11111111','11100000','11100000','11111110','11111111','11100111','11100111','11100111','11100111','11111111','01111110'],
  '7':['11111111','11111111','11100111','00000111','00001110','00011100','00011100','00111000','00111000','00111000','00111000','00111000'],
  '8':['01111110','11111111','11100111','11100111','01111110','01111110','11100111','11100111','11100111','11100111','11111111','01111110'],
  '9':['01111110','11111111','11100111','11100111','11100111','11111111','01111111','00000111','00000111','11100111','11111111','01111110'],
};

// ---------------------------------------------------------------------------
// 1. Draw Background Surface (448x368, 2x logical 224x184)
// ---------------------------------------------------------------------------
function makeBackgroundSurface() {
  const s = new IndexedSurface(448, 368, HEX_TO_INDEX.get('#5c94fc'));

  // Distant spotted green hills
  s.circle2(38, 162, 32, '#00a800', '#081808');
  s.circle2(152, 168, 26, '#00a800', '#081808');
  s.frect2(34, 142, 4, 6, '#005800');
  s.frect2(44, 148, 4, 6, '#005800');
  s.frect2(148, 152, 4, 5, '#005800');

  // Triple lime bush
  s.circle2(88, 156, 11, '#58d854', '#081808');
  s.circle2(100, 154, 13, '#58d854', '#081808');
  s.circle2(112, 156, 11, '#58d854', '#081808');
  s.frect2(80, 156, 41, 6, '#58d854');

  // Two rows of 3D-shaded masonry ground bricks (logical y = 156..184 -> y = 312..368)
  s.frect2(0, 156, 224, 28, '#080808');
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 15; col++) {
      const bx = col * 16 - (row % 2) * 8;
      const by = 157 + row * 14;
      s.frect2(bx + 1, by, 14, 12, '#c84c0c');
      s.frect2(bx + 1, by, 14, 2, '#fcbcb0');
      s.frect2(bx + 1, by + 2, 2, 10, '#fcbcb0');
      s.frect2(bx + 13, by + 2, 2, 10, '#7c2800');
      s.frect2(bx + 3, by + 10, 12, 2, '#7c2800');
    }

  }
  return s;
}

function buildBackgroundTilemap(tileWidth = 16, tileHeight = 16) {
  if (tileWidth !== 16 || tileHeight !== 16) {
    throw new Error('World1Time background is authored for 16x16 tiles');
  }

  const mapWidth = 28;
  const mapHeight = 23;
  const groundRow = 20;
  const SKY = 2, MORTAR = 1, HILL = 7, SPOT = 8, BUSH = 11;
  const OUTLINE = 12, BRICK = 13, BRICK_HI = 14, BRICK_SH = 15;
  const tiles = [];
  const tileKeys = new Map();
  const addSurfaceTile = (surface, cellX, cellY) => {
    const pixels = new Uint8Array(tileWidth * tileHeight);
    for (let y = 0; y < tileHeight; y++) {
      const source = (cellY * tileHeight + y) * surface.w + cellX * tileWidth;
      pixels.set(surface.indices.subarray(source, source + tileWidth), y * tileWidth);
    }
    const key = pixels.toString();
    let index = tileKeys.get(key);
    if (index === undefined) {
      index = tiles.length + 1;
      tileKeys.set(key, index);
      tiles.push(pixels);
    }
    return index;
  };
  const isSkyCell = (surface, cellX, cellY) => {
    for (let y = 0; y < tileHeight; y++) {
      const row = (cellY * tileHeight + y) * surface.w + cellX * tileWidth;
      for (let x = 0; x < tileWidth; x++) {
        if (surface.indices[row + x] !== SKY) return false;
      }
    }
    return true;
  };

  const silhouette = (cols, rows, inside, fillIndex) => {
    const logicalWidth = cols * 8;
    const logicalHeight = rows * 8;
    const surface = new IndexedSurface(cols * tileWidth, rows * tileHeight, SKY);
    const at = (x, y) => x >= 0 && x < logicalWidth
      && (y >= logicalHeight ? inside(x, logicalHeight - 1) : y >= 0 && inside(x, y));
    for (let y = 0; y < logicalHeight; y++) {
      for (let x = 0; x < logicalWidth; x++) {
        if (!at(x, y)) continue;
        const edge = !at(x - 1, y) || !at(x + 1, y)
          || !at(x, y - 1) || !at(x, y + 1);
        surface.pset2(x, y, edge ? OUTLINE : fillIndex);
      }
    }
    return surface;
  };

  const dome = silhouette(
    8, 4,
    (x, y) => (x + 0.5 - 32) ** 2 + (y + 0.5 - 38) ** 2 <= 31.8 * 31.8,
    HILL
  );
  dome.frect2(28, 16, 4, 6, SPOT);
  dome.frect2(36, 24, 4, 6, SPOT);

  const lobes = [[16, 23], [32, 19], [48, 23]];
  const bush = silhouette(8, 3, (x, y) => lobes.some(([cx, cy]) => (
    (x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= 100
    || (y + 0.5 >= cy && Math.abs(x + 0.5 - cx) <= 10)
  )), BUSH);

  const ground = new IndexedSurface(32, 48, MORTAR);
  const brick = (x, y) => {
    ground.frect(x, y, 28, 20, BRICK);
    ground.frect(x, y, 28, 4, BRICK_HI);
    ground.frect(x, y + 4, 4, 16, BRICK_HI);
    ground.frect(x + 24, y + 4, 4, 16, BRICK_SH);
    ground.frect(x + 4, y + 16, 24, 4, BRICK_SH);
  };
  for (const x of [-30, 2, 34]) brick(x, 2);
  for (const x of [-14, 18]) brick(x, 26);

  const skyTile = addSurfaceTile(new IndexedSurface(tileWidth, tileHeight, SKY), 0, 0);

  const data = new Array(mapWidth * mapHeight).fill(skyTile);
  const set = (x, y, gid) => {
    if (x >= 0 && y >= 0 && x < mapWidth && y < mapHeight) {
      data[y * mapWidth + x] = gid;
    }
  };
  const stamp = (surface, originX, firstRow = 0, lastRow = surface.h / tileHeight) => {
    const top = groundRow - (lastRow - firstRow);
    for (let cy = firstRow; cy < lastRow; cy++) {
      for (let cx = 0; cx < surface.w / tileWidth; cx++) {
        if (!isSkyCell(surface, cx, cy)) {
          set(originX + cx, top + cy - firstRow, addSurfaceTile(surface, cx, cy));
        }
      }
    }
  };
  stamp(dome, 0);
  stamp(bush, 8);
  stamp(dome, 16, 0, 3);
  for (let y = groundRow; y < mapHeight; y++) {
    for (let x = 0; x < mapWidth; x++) set(x, y, addSurfaceTile(ground, x & 1, y - groundRow));
  }

  const columns = 8;
  const rows = Math.ceil(tiles.length / columns);
  const atlas = new IndexedSurface(columns * tileWidth, rows * tileHeight, 0);
  tiles.forEach((pixels, index) => {
    const x = (index % columns) * tileWidth;
    const y = Math.floor(index / columns) * tileHeight;
    for (let row = 0; row < tileHeight; row++) {
      const target = (y + row) * atlas.w + x;
      atlas.indices.set(pixels.subarray(row * tileWidth, (row + 1) * tileWidth), target);
    }
  });

  return {
    atlas,
    map: {
      schema: 'retrostudio-map-v1',
      app: 'RetroStudio',
      mapData: {
        map: {
          width: mapWidth,
          height: mapHeight,
          tileWidth,
          tileHeight,
          orientation: 'orthogonal',
        },
        layers: [{
          name: 'Background',
          width: mapWidth,
          height: mapHeight,
          visible: true,
          opacity: 1,
          data,
        }],
        tilesets: [{
          firstGid: 1,
          name: 'world1_bg_tiles',
          tileWidth,
          tileHeight,
          columns,
          tileCount: tiles.length,
          sourceTexturePath: 'Sources/Images/world1_bg_tiles.texture',
        }],
      },
    },
  };
}

function renderBackgroundFromTilemap({ atlas, map }) {
  const info = map.mapData.map;
  const layer = map.mapData.layers[0];
  const tileset = map.mapData.tilesets[0];
  const surface = new IndexedSurface(info.width * info.tileWidth, info.height * info.tileHeight, 0);
  layer.data.forEach((gid, cell) => {
    const localId = gid - 1;
    const sourceX = (localId % tileset.columns) * info.tileWidth;
    const sourceY = Math.floor(localId / tileset.columns) * info.tileHeight;
    const targetX = (cell % info.width) * info.tileWidth;
    const targetY = Math.floor(cell / info.width) * info.tileHeight;
    for (let y = 0; y < info.tileHeight; y++) {
      surface.indices.set(
        atlas.indices.subarray((sourceY + y) * atlas.w + sourceX, (sourceY + y) * atlas.w + sourceX + info.tileWidth),
        (targetY + y) * surface.w + targetX
      );
    }
  });
  return surface;
}

// ---------------------------------------------------------------------------
// 2. Build Individual Sprite Frame Surfaces (2x crisp pixel art)
// ---------------------------------------------------------------------------
function makeBlockFrame(isHit) {
  const s = new IndexedSurface(72, 80, 0);
  s.rbox2(0, 0, 36, 40, isHit ? '#ffd84c' : '#f89818', '#080808', isHit ? '#ffffff' : '#fff4b8');
  s.frect2(3, 36, 30, 2, '#9c4400');
  const rivCol = isHit ? '#9c4400' : '#682800';
  [[4, 4], [30, 4], [4, 34], [30, 34]].forEach(([rx, ry]) => s.frect2(rx, ry, 2, 2, rivCol));
  return s;
}

function makeBlockShadowFrame() {
  const s = new IndexedSurface(72, 80, 0);
  s.rbox2(0, 0, 36, 40, '#1c3c84', '#1c3c84');
  return s;
}

function makeBeveledDigitFrame(digitChar) {
  // 20x28 logical = 40x56 physical pixels
  const lw = 20, lh = 28;
  const s = new IndexedSurface(lw * 2, lh * 2, 0);
  const g = HERO812[digitChar];
  const scale = 2; // 8x12 * 2 = 16x24 logical -> 32x48 physical
  const mask = Array.from({ length: lh }, () => new Uint8Array(lw));
  const ox = 2, oy = 2;
  for (let r = 0; r < 12; r++) {
    for (let c = 0; c < 8; c++) {
      if (g[r][c] === '1') {
        for (let sy = 0; sy < scale; sy++) {
          for (let sx = 0; sx < scale; sx++) {
            mask[oy + r * scale + sy][ox + c * scale + sx] = 1;
          }
        }
      }
    }
  }
  // Drop shadow (+1, +2 logical)
  for (let y = 0; y < lh; y++) {
    for (let x = 0; x < lw; x++) {
      if (mask[y][x] && x + 1 < lw && y + 2 < lh) s.pset2(x + 1, y + 2, '#783000');
    }
  }
  // 1-logical-px dark outline
  for (let y = 1; y < lh - 1; y++) {
    for (let x = 1; x < lw - 1; x++) {
      if (mask[y][x]) continue;
      if (
        mask[y - 1][x] || mask[y + 1][x] || mask[y][x - 1] || mask[y][x + 1] ||
        mask[y - 1][x - 1] || mask[y - 1][x + 1] || mask[y + 1][x - 1] || mask[y + 1][x + 1]
      ) {
        s.pset2(x, y, '#281000');
      }
    }
  }
  // Gradient + top/left specular shine
  for (let y = 1; y < lh - 1; y++) {
    const t = (y - oy) / 23;
    const fill = t < 0.25 ? '#ffffff' : t < 0.55 ? '#fff8d0' : t < 0.8 ? '#ffe478' : '#ffc830';
    for (let x = 1; x < lw - 1; x++) {
      if (!mask[y][x]) continue;
      if (!mask[y - 1][x] || (!mask[y][x - 1] && t < 0.6)) s.pset2(x, y, '#ffffff');
      else s.pset2(x, y, fill);
    }
  }
  return s;
}

function makeColonFrame(phase) {
  // 8x26 logical = 16x52 physical
  const s = new IndexedSurface(16, 52, 0);
  const fill = phase === 1 ? '#fff4b8' : '#ffd84c';
  const hi = '#ffffff';
  for (const ly of [0, 16]) {
    s.rbox2(0, ly, 8, 10, fill, '#080808', hi);
    if (phase !== 2) s.frect2(3, ly + 3, 2, 4, '#b86800');
  }
  return s;
}

function makeHudCoinFrame(phase) {
  // 6x7 logical = 12x14 physical
  const s = new IndexedSurface(12, 14, 0);
  const widths = [5, 3, 1, 3];
  const w = widths[phase % 4];
  const x = Math.floor((6 - w) / 2);
  s.frect2(x, 0, w, 7, '#081838');
  s.frect2(x, 1, w, 5, phase === 2 ? '#ffffff' : '#ffd84c');
  if (w >= 3) s.frect2(x + 1, 2, 1, 3, '#fff4b8');
  return s;
}

function makeCloudFrame() {
  // 38x20 logical = 76x40 physical
  const s = new IndexedSurface(76, 40, 0);
  s.circle2(10, 11, 7, '#fcfcfc', '#082048');
  s.circle2(19, 8, 8, '#fcfcfc', '#082048');
  s.circle2(28, 11, 7, '#fcfcfc', '#082048');
  s.frect2(5, 11, 28, 6, '#fcfcfc');
  s.frect2(6, 15, 26, 2, '#a4e4fc');
  s.frect2(5, 17, 28, 1, '#082048');
  return s;
}

function makePipeFrame() {
  // 34x34 logical = 68x68 physical
  const s = new IndexedSurface(68, 68, 0);
  s.frect2(2, 11, 30, 23, '#081808');
  s.frect2(4, 11, 26, 23, '#00a800');
  s.frect2(7, 11, 6, 23, '#80f050');
  s.frect2(23, 11, 5, 23, '#006800');
  s.frect2(0, 0, 34, 12, '#081808');
  s.frect2(2, 2, 30, 8, '#00a800');
  s.frect2(5, 2, 7, 8, '#80f050');
  s.frect2(24, 2, 5, 8, '#006800');
  return s;
}

function makeGroundCapFrame() {
  // 34x28 logical = 68x56 physical (placed at x=366, y=312 to mask retracted chomper)
  const bg = makeBackgroundSurface();
  const s = new IndexedSurface(68, 56, 0);
  for (let y = 0; y < 56; y++) {
    for (let x = 0; x < 68; x++) {
      s.indices[y * 68 + x] = bg.indices[(312 + y) * 448 + (366 + x)];
    }
  }
  return s;
}

function makeChomperFrame(mouthOpen) {
  // 19x24 logical = 38x48 physical
  const s = new IndexedSurface(38, 48, 0);
  // Stem + leaves
  s.frect2(8, 13, 3, 11, '#081808');
  s.frect2(9, 13, 2, 11, '#00a800');
  s.frect2(4, 17, 4, 3, '#58d854');
  s.frect2(11, 17, 4, 3, '#58d854');
  // Crimson spotted head
  s.circle2(9, 9, 8, '#e40058', '#080808');
  s.pset2(5, 11, '#fcfcfc');
  s.pset2(13, 10, '#fcfcfc');
  s.pset2(9, 14, '#fcfcfc');
  if (mouthOpen) {
    // V-shaped open jaws with white teeth!
    for (let dy = 0; dy < 7; dy++) {
      const half = Math.max(1, 5 - Math.floor(dy * 0.7));
      s.frect2(9 - half, 1 + dy, half * 2 + 1, 1, 0);
    }
    s.pset2(6, 4, '#fcfcfc'); s.pset2(12, 4, '#fcfcfc');
    s.pset2(7, 6, '#fcfcfc'); s.pset2(11, 6, '#fcfcfc');
  } else {
    s.frect2(7, 2, 5, 2, '#ff78a8');
    s.frect2(8, 2, 3, 6, '#080808');
  }
  return s;
}

function makePopCoinFrame(phase) {
  // 10x14 logical = 20x28 physical
  const s = new IndexedSurface(20, 28, 0);
  const widths = [10, 6, 2, 6];
  const lw = widths[phase % 4];
  const lx = Math.floor((10 - lw) / 2);
  if (lw === 2) {
    s.frect2(lx, 0, 2, 14, '#080808');
    s.frect2(lx, 1, 2, 12, '#ffffff');
  } else {
    s.rbox2(lx, 0, lw, 14, '#ffd84c', '#080808', '#fff4b8');
    if (lw >= 6) s.frect2(4, 3, 2, 8, '#b86800');
  }
  return s;
}

function makeSparkleFrame(phase) {
  // 22x18 logical = 44x36 physical
  const s = new IndexedSurface(44, 36, 0);
  const cx = 11, cy = 9;
  const dist = 2 + phase * 2;
  const col = phase % 2 === 0 ? '#ffffff' : '#ffd84c';
  [[0, -dist], [0, dist], [-dist, 0], [dist, 0], [-dist + 1, -dist + 1], [dist - 1, -dist + 1], [-dist + 1, dist - 1], [dist - 1, dist - 1]].forEach(([dx, dy]) => {
    s.frect2(cx + dx, cy + dy, phase < 2 ? 2 : 1, phase < 2 ? 2 : 1, col);
  });
  if (phase === 0) s.frect2(cx - 1, cy - 1, 3, 3, '#fff4b8');
  return s;
}

// Original Capped Pixel Runner (16x16 logical = 32x32 physical)
const HERO_PAL = {
  '0': '#080808',
  '1': '#e42818', // Red visor cap & scarf
  '2': '#ff7058', // Cap highlight
  '3': '#ffffff', // Cap emblem & glove
  '4': '#fca044', // Skin
  '5': '#683800', // Hair & boots
  '6': '#2048ec', // Explorer tunic/vest
  '7': '#6898ff', // Vest highlight
  '8': '#ffd84c', // Belt buckle
};

const HERO_IDLE_0 = [
  '....000000......',
  '...01221310.....',
  '..01111111110...',
  '..055444040.....',
  '..0544444440....',
  '...00444440.....',
  '..011066600.....',
  '..0066768660....',
  '..03066666030...',
  '..00066666000...',
  '....0660660.....',
  '....0660660.....',
  '...055505550....',
  '..05555055550...',
  '..00000.00000...',
  '................',
];

const HERO_IDLE_1 = [
  '................',
  '....000000......',
  '...01221310.....',
  '..01111111110...',
  '..055444040.....',
  '..0544444440....',
  '...00444440.....',
  '..011066600.....',
  '..0066768660....',
  '..03066666030...',
  '..00066666000...',
  '....0660660.....',
  '...055505550....',
  '..05555055550...',
  '..00000.00000...',
  '................',
];

const HERO_RUN_0 = [
  '....000000......',
  '...01221310.....',
  '..01111111110...',
  '..055444040.....',
  '..0544444440....',
  '.0110444440.....',
  '.000667686030...',
  '...0366666000...',
  '...00666660.....',
  '..06660.06660...',
  '.0550....06650..',
  '.0550.....0550..',
  '..00.......00...',
  '................',
  '................',
  '................',
];

const HERO_RUN_1 = [
  '....000000......',
  '...01221310.....',
  '..01111111110...',
  '..055444040.....',
  '..0544444440....',
  '..011044440.....',
  '...066768660....',
  '..03066666030...',
  '..00066666000...',
  '....066660......',
  '...055606550....',
  '...0550.0550....',
  '....00...00.....',
  '................',
  '................',
  '................',
];

const HERO_RUN_2 = [
  '....000000......',
  '...01221310.....',
  '..01111111110...',
  '..055444040.....',
  '..0544444440....',
  '.0100444440.030.',
  '..0066768660030.',
  '...06666666000..',
  '..030666660.....',
  '..0006606660....',
  '....0550.0550...',
  '...05550..0550..',
  '...0000....00...',
  '................',
  '................',
  '................',
];

const HERO_JUMP = [
  '..........0330..',
  '....0000000330..',
  '...01221310660..',
  '..011111111160..',
  '..05544404060...',
  '..0544444440....',
  '.0110444440.....',
  '.01066768660....',
  '..0366666660....',
  '..0066666660....',
  '...0666006660...',
  '..05550..06650..',
  '..0550....0550..',
  '...00......00...',
  '................',
  '................',
];

function makeHeroFrame(rows, flipX, dy = 0) {
  const s = new IndexedSurface(32, 32, 0);
  s.sprite2(0, dy, rows, HERO_PAL, flipX);
  return s;
}

// ---------------------------------------------------------------------------
// 3. Pack per-character sprite atlases (PNG + frameset + texture + sprite)
// ---------------------------------------------------------------------------
function buildSpriteAtlas() {
  const rawFrames = [];
  const animations = new Map();

  function addAnim(spriteName, name, surfaces, frameDuration = 120, loop = true) {
    if (name.length > 11) throw new Error(`Animation name exceeds 11 chars: ${name}`);
    const frameIds = [];
    surfaces.forEach((surf, idx) => {
      const id = rawFrames.length;
      rawFrames.push({ id, spriteName, name: `${name}_${idx}`, surf });
      frameIds.push(`0:${id}`);
    });
    if (!animations.has(spriteName)) animations.set(spriteName, []);
    animations.get(spriteName).push({ name, frameIds, frameDuration, loop });
  }

  addAnim('w1_prize_block', 'blk_idle', [makeBlockFrame(false)], 200, false);
  addAnim('w1_prize_block', 'blk_hit', [makeBlockFrame(true)], 200, false);
  addAnim('w1_block_shadow', 'blk_shdw', [makeBlockShadowFrame()], 200, false);

  for (let d = 0; d <= 9; d++) {
    addAnim('w1_digit', `dig_${d}`, [makeBeveledDigitFrame(String(d))], 200, false);
  }

  addAnim('w1_colon', 'colon_idle', [makeColonFrame(0), makeColonFrame(1), makeColonFrame(2), makeColonFrame(1)], 220, true);
  addAnim('w1_hud_coin', 'hud_coin', [makeHudCoinFrame(0), makeHudCoinFrame(1), makeHudCoinFrame(2), makeHudCoinFrame(3)], 140, true);
  addAnim('w1_cloud', 'cloud', [makeCloudFrame()], 250, false);
  addAnim('w1_pipe', 'pipe_fg', [makePipeFrame()], 250, false);
  addAnim('w1_chomper', 'chomper', [makeChomperFrame(true), makeChomperFrame(false)], 190, true);
  addAnim('w1_coin_pop', 'coin_pop', [makePopCoinFrame(0), makePopCoinFrame(1), makePopCoinFrame(2), makePopCoinFrame(3)], 60, true);
  addAnim('w1_sparkle', 'sparkle', [makeSparkleFrame(0), makeSparkleFrame(1), makeSparkleFrame(2), makeSparkleFrame(3)], 75, false);

  addAnim('w1_hero', 'h_idl_r', [makeHeroFrame(HERO_IDLE_0, false), makeHeroFrame(HERO_IDLE_1, false)], 450, true);
  addAnim('w1_hero', 'h_idl_l', [makeHeroFrame(HERO_IDLE_0, true), makeHeroFrame(HERO_IDLE_1, true)], 450, true);
  addAnim('w1_hero', 'h_run_r', [makeHeroFrame(HERO_RUN_0, false, 2), makeHeroFrame(HERO_RUN_1, false, 2), makeHeroFrame(HERO_RUN_2, false, 2), makeHeroFrame(HERO_RUN_1, false, 2)], 85, true);
  addAnim('w1_hero', 'h_run_l', [makeHeroFrame(HERO_RUN_0, true, 2), makeHeroFrame(HERO_RUN_1, true, 2), makeHeroFrame(HERO_RUN_2, true, 2), makeHeroFrame(HERO_RUN_1, true, 2)], 85, true);
  addAnim('w1_hero', 'h_jmp_r', [makeHeroFrame(HERO_JUMP, false)], 200, false);
  addAnim('w1_hero', 'h_jmp_l', [makeHeroFrame(HERO_JUMP, true)], 200, false);

  const spriteAssets = Array.from(animations, ([name, spriteAnimations]) => {
    const assetFrames = rawFrames.filter(frame => frame.spriteName === name);
    const oldToNew = new Map(assetFrames.map((frame, index) => [frame.id, index]));
    const atlasW = 256;
    let cx = 2, cy = 2, rowH = 0;
    const placements = [];
    for (const rf of assetFrames) {
      const w = rf.surf.w, h = rf.surf.h;
      if (cx + w + 2 > atlasW) {
        cy += rowH + 2;
        cx = 2;
        rowH = 0;
      }
      placements.push({ ...rf, localId: oldToNew.get(rf.id), x: cx, y: cy, w, h });
      cx += w + 2;
      if (h > rowH) rowH = h;
    }
    const atlasH = Math.ceil((cy + rowH + 4) / 4) * 4;
    const atlas = new IndexedSurface(atlasW, atlasH, 0);
    for (const pl of placements) atlas.blitFrom(pl.surf, pl.x, pl.y, false);

    const framesetJson = {
      name,
      imagePath: `${name}.png`,
      imageWidth: atlasW,
      imageHeight: atlasH,
      frames: placements.map(pl => ({
        id: pl.localId,
        name: pl.name,
        x: pl.x,
        y: pl.y,
        w: pl.w,
        h: pl.h,
      })),
      metadata: { autoGenerated: false },
    };
    const spriteJson = {
      name,
      framesets: [{ path: `Sources/Images/${name}.frameset` }],
      animations: spriteAnimations.map(animation => ({
        ...animation,
        frameIds: animation.frameIds.map(frameId => {
          const globalId = Number(frameId.split(':')[1]);
          return `0:${oldToNew.get(globalId)}`;
        }),
      })),
    };
    return { name, atlas, framesetJson, spriteJson };
  });

  return { spriteAssets };
}

// ---------------------------------------------------------------------------
// 4. Build 2x NES57 Bitmap Font Atlas (nes_hud.png + nes_hud.font; FontBuilder emits .d2 + .fnt)
// ---------------------------------------------------------------------------
function buildBitmapHudFont() {
  const cols = 16, cellW = 16, cellH = 16, firstCode = 32, lastCode = 95;
  const rows = Math.ceil((lastCode - firstCode + 1) / cols);
  const atlasW = cols * cellW;
  const atlasH = rows * cellH;
  const rgba = new Uint8Array(atlasW * atlasH * 4);

  for (let code = firstCode; code <= lastCode; code++) {
    const ch = String.fromCharCode(code);
    const glyph = NES57[ch] || NES57[' '];
    const index = code - firstCode;
    const cellX = (index % cols) * cellW;
    const cellY = Math.floor(index / cols) * cellH;

    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 5; c++) {
        if (glyph[r][c] === '1') {
          for (let sy = 0; sy < 2; sy++) {
            for (let sx = 0; sx < 2; sx++) {
              const px = cellX + c * 2 + sx;
              const py = cellY + r * 2 + sy;
              const off = (py * atlasW + px) * 4;
              rgba[off] = 255; rgba[off + 1] = 255; rgba[off + 2] = 255; rgba[off + 3] = 255;
            }
          }
        }
      }
    }
  }

  const fontJson = {
    type: 'retrowatch-font',
    source: 'bitmap',
    fontFamily: 'nes_hud',
    fontSize: 14,
    sourceAtlasPath: 'Sources/Fonts/nes_hud.png',
    outputPixelFormat: 'd2_mode_alpha8',
    lineHeight: 16,
    base: 14,
    atlas: { columns: cols, cellWidth: cellW, cellHeight: cellH, firstCode },
    ranges: [{ first: firstCode, last: lastCode, width: 10, height: 14, xadvance: 12 }],
  };

  return { pngBytes: encodePngRGBA(atlasW, atlasH, rgba), fontJson };
}

// ---------------------------------------------------------------------------
// 5. Build Package Icon (32x32) & Showcase Screenshot (448x368)
// ---------------------------------------------------------------------------
function makeIcon32Surface() {
  const s = new IndexedSurface(32, 32, 0);
  // Crisp 32x32 golden prize block with '1' hero numeral
  s.rbox2(0, 0, 16, 16, '#ffd84c', '#080808', '#ffffff');
  s.frect2(2, 13, 12, 1, '#9c4400');
  [[2, 2], [13, 2], [2, 13], [13, 13]].forEach(([rx, ry]) => s.pset2(rx, ry, '#682800'));
  const g = NES57['1'];
  for (let r = 0; r < 7; r++) {
    for (let c = 0; c < 5; c++) {
      if (g[r][c] === '1') {
        s.pset2(6 + c, 5 + r, '#783000');
        s.pset2(5 + c, 4 + r, '#ffffff');
      }
    }
  }
  return s;
}

function makeShowcaseScreenshot(bgSurf) {
  const shot = new IndexedSurface(448, 368, 0);
  shot.blitFrom(bgSurf, 0, 0, false);

  const cloud = makeCloudFrame();
  shot.blitFrom(cloud, 96, 54, true);
  shot.blitFrom(cloud, 348, 56, true);

  // Pipe & chomper
  shot.blitFrom(makeChomperFrame(true), 381, 212, true);
  shot.blitFrom(makePipeFrame(), 366, 252, true);
  // The tiled ground already supplies the pipe's footing.

  // 4 Prize blocks: 0 8 : 4 2 with block #3 bumped up mid-punch!
  const xs = [24, 108, 236, 320];
  const digs = ['0', '8', '4', '2'];
  xs.forEach((bx, idx) => {
    const bump = idx === 2 ? -16 : 0;
    shot.blitFrom(makeBlockShadowFrame(), bx + 4, 96 + 6 + (bump >> 1), true);
    shot.blitFrom(makeBlockFrame(idx === 2), bx, 96 + bump, true);
    shot.blitFrom(makeBeveledDigitFrame(digs[idx]), bx + 16, 96 + 12 + bump, true);
  });
  shot.blitFrom(makeColonFrame(0), 200, 112, true);
  shot.blitFrom(makePopCoinFrame(0), 262, 42, true);
  shot.blitFrom(makeSparkleFrame(1), 250, 34, true);
  shot.blitFrom(makeHeroFrame(HERO_JUMP, false), 256, 184, true);

  // HUD text
  const drawHud = (lx, ly, str, fgHex) => {
    for (let i = 0; i < str.length; i++) {
      const g = NES57[str[i]] || NES57[' '];
      for (let r = 0; r < 7; r++) {
        for (let c = 0; c < 5; c++) {
          if (g[r][c] === '1') {
            shot.pset2(lx + i * 6 + c + 1, ly + r + 1, '#081838');
            shot.pset2(lx + i * 6 + c, ly + r, fgHex);
          }
        }
      }
    }
  };
  drawHud(10, 6, 'STEPS', '#fcfcfc');
  drawHud(10, 15, '006840', '#fcfcfc');
  drawHud(92, 6, 'COIN', '#ffd84c');
  shot.blitFrom(makeHudCoinFrame(0), 184, 30, true);
  drawHud(100, 15, '88%', '#fcfcfc');
  drawHud(154, 6, 'WORLD', '#fcfcfc');
  drawHud(158, 15, '11-26', '#fcfcfc');
  return shot;
}

function makeTextureJson(imageFileName, w, h, useColorKey, relFolder = 'Sources/Images') {
  return {
    // Project-relative, the form the studio rewrites asset references to on import.
    sourceImage: `${relFolder}/${imageFileName}`,
    name: imageFileName.replace(/\.png$/i, ''),
    width: w,
    height: h,
    colorDepth: 8,
    useColorKey,
    transparentColor: '#ff00ff',
    // Pre-rotate to match the panel scan order; un-rotated textures miss
    // Dave2D's texture cache on almost every pixel (~1 fps on hardware).
    rotation: 90,
    compressionType: 'none',
    palette: PALETTE_256,
    metadata: {
      sourceImagePath: `${relFolder}/${imageFileName}`,
      palettePath: 'Sources/Palettes/world1_256.act',
      outputPixelFormat: 'd2_mode_i8',
      scale: 1.0,
      paletteOffset: 0,
      compressionType: 'none',
    },
  };
}

function makeSingleFramesetJson(name, imageFileName, w, h) {
  return {
    name,
    imagePath: imageFileName,
    imageWidth: w,
    imageHeight: h,
    frames: [{ id: 0, name: 'frame_0', x: 0, y: 0, w, h }],
    metadata: { autoGenerated: true },
  };
}

// ---------------------------------------------------------------------------
// 6. Main Generation Pipeline: write the source project, then build it with
//    RetroStudio's own pipeline (headless), then refresh simulator bundles.
// ---------------------------------------------------------------------------
async function main() {
  const dirs = [
    path.join(SOURCES_DIR, 'Palettes'),
    path.join(SOURCES_DIR, 'Images'),
    path.join(SOURCES_DIR, 'Maps'),
    path.join(SOURCES_DIR, 'Sprites'),
    path.join(SOURCES_DIR, 'Fonts'),
    path.join(SOURCES_DIR, 'Lua'),
    path.join(SOURCES_DIR, 'Package', 'icons'),
    path.join(SOURCES_DIR, 'Package', 'screenshots'),
  ];
  dirs.forEach(d => fs.mkdirSync(d, { recursive: true }));

  // Build outputs are produced by the studio build, never stored as sources.
  for (const stale of ['world1_bg.d2', 'w1_sprites.d2']) {
    fs.rmSync(path.join(SOURCES_DIR, 'Images', stale), { force: true });
  }

  const actBytes = buildActFile(PALETTE_256);

  const backgroundTilemap = buildBackgroundTilemap(16, 16);
  const bgTileTexJson = makeTextureJson(
    'world1_bg_tiles.png',
    backgroundTilemap.atlas.w,
    backgroundTilemap.atlas.h,
    false
  );

  const { spriteAssets } = buildSpriteAtlas();

  const hudFont = buildBitmapHudFont();

  const iconSurf = makeIcon32Surface();
  const iconTexJson = makeTextureJson('icon32.png', 32, 32, false, 'Sources/Package/icons');
  const iconFsJson = makeSingleFramesetJson('icon32', 'icon32.png', 32, 32);

  const shotSurf = makeShowcaseScreenshot(renderBackgroundFromTilemap(backgroundTilemap));
  const shotTexJson = makeTextureJson('default.png', 448, 368, false, 'Sources/Package/screenshots');
  const shotFsJson = makeSingleFramesetJson('default', 'default.png', 448, 368);

  const configJson = {
    version: '1.0',
    project: {
      defaultPalette: 'Sources/Palettes/world1_256.act',
      createdAt: '2026-11-26T00:00:00.000Z',
      modifiedAt: '2026-11-26T00:00:00.000Z',
    },
  };

  const packageSettings = {
    formatVersion: 1,
    projectName: PROJECT_NAME,
    uniqueId: 'world-1-time',
    packageKind: 'rwa',
    category: 'watch',
    targetDeviceSlug: 'retrowatch-classic',
    title: 'World 1-Time',
    author: 'RetroWatch Studio',
    version: '1.0.0',
    versionCode: 1,
    shortDescription: '8-bit platformer watch face where a runner punches golden prize blocks to flip the time.',
    description: 'Original 8-bit platformer watch face for RetroWatch. Four riveted golden prize blocks display HH:MM while a capped runner leaps up to punch changing digits with coin bursts, drifting clouds, and a warp-pipe chomper.',
    icons: {
      icon32: 'Sources/Package/icons/icon32.png',
      icon128: '',
    },
    screenshots: ['Sources/Package/screenshots/default.png'],
    videos: [],
  };

  // Write the source project in the studio layout (Lua/main.lua is hand-written).
  const writeJson = (p, obj) => fs.writeFileSync(p, JSON.stringify(obj, null, 2) + '\n', 'utf8');

  fs.writeFileSync(path.join(SOURCES_DIR, 'Palettes', 'world1_256.act'), actBytes);
  // The IDE backfills this template default into every project it opens; shipping it keeps
  // the IDE build and the headless build identical.
  fs.copyFileSync(
    path.join(RETROSTUDIO_ROOT, 'templates', 'defaults', 'retrowatch_256.act'),
    path.join(SOURCES_DIR, 'Palettes', 'retrowatch_256.act')
  );
  for (const stale of ['world1_bg.png', 'world1_bg.texture', 'world1_bg.frameset']) {
    fs.rmSync(path.join(SOURCES_DIR, 'Images', stale), { force: true });
  }
  for (const extension of ['png', 'texture', 'frameset']) {
    fs.rmSync(path.join(SOURCES_DIR, 'Images', `w1_ground_cap.${extension}`), { force: true });
  }
  fs.writeFileSync(
    path.join(SOURCES_DIR, 'Images', 'world1_bg_tiles.png'),
    encodePngRGBA(
      backgroundTilemap.atlas.w,
      backgroundTilemap.atlas.h,
      backgroundTilemap.atlas.toRGBA(false)
    )
  );
  writeJson(path.join(SOURCES_DIR, 'Images', 'world1_bg_tiles.texture'), bgTileTexJson);
  writeJson(path.join(SOURCES_DIR, 'Maps', 'world1_bg.tilemap'), backgroundTilemap.map);

  for (const stale of ['w1_sprites.png', 'w1_sprites.texture', 'w1_sprites.frameset']) {
    fs.rmSync(path.join(SOURCES_DIR, 'Images', stale), { force: true });
  }
  for (const asset of spriteAssets) {
    fs.writeFileSync(
      path.join(SOURCES_DIR, 'Images', `${asset.name}.png`),
      encodePngRGBA(asset.atlas.w, asset.atlas.h, asset.atlas.toRGBA(true))
    );
    writeJson(
      path.join(SOURCES_DIR, 'Images', `${asset.name}.texture`),
      makeTextureJson(`${asset.name}.png`, asset.atlas.w, asset.atlas.h, true)
    );
    writeJson(path.join(SOURCES_DIR, 'Images', `${asset.name}.frameset`), asset.framesetJson);
  }

  for (const entry of fs.readdirSync(path.join(SOURCES_DIR, 'Sprites'))) {
    if (entry.endsWith('.sprite')) fs.rmSync(path.join(SOURCES_DIR, 'Sprites', entry));
  }
  for (const asset of spriteAssets) {
    writeJson(path.join(SOURCES_DIR, 'Sprites', `${asset.name}.sprite`), asset.spriteJson);
  }

  fs.writeFileSync(path.join(SOURCES_DIR, 'Fonts', 'nes_hud.png'), hudFont.pngBytes);
  writeJson(path.join(SOURCES_DIR, 'Fonts', 'nes_hud.font'), hudFont.fontJson);

  fs.writeFileSync(path.join(SOURCES_DIR, 'Package', 'icons', 'icon32.png'), encodePngRGBA(32, 32, iconSurf.toRGBA(false)));
  writeJson(path.join(SOURCES_DIR, 'Package', 'icons', 'icon32.texture'), iconTexJson);
  writeJson(path.join(SOURCES_DIR, 'Package', 'icons', 'icon32.frameset'), iconFsJson);

  fs.writeFileSync(path.join(SOURCES_DIR, 'Package', 'screenshots', 'default.png'), encodePngRGBA(448, 368, shotSurf.toRGBA(false)));
  writeJson(path.join(SOURCES_DIR, 'Package', 'screenshots', 'default.texture'), shotTexJson);
  writeJson(path.join(SOURCES_DIR, 'Package', 'screenshots', 'default.frameset'), shotFsJson);

  writeJson(path.join(SOURCES_DIR, 'Package', 'app.package'), packageSettings);
  writeJson(path.join(SOURCES_DIR, 'config.json'), configJson);

  // Build with the studio pipeline: runtime/World1Time.rwa + World1Time.rwp.
  const built = await buildProject(path.join(PROJECT_DIR, PROJECT_NAME), { outDir: PROJECT_DIR });

  // Keep the unpacked .rwp manifest files next to the archive in sync with it.
  const rwpZip = await global.JSZip.loadAsync(built.rwpBytes);
  fs.writeFileSync(path.join(PROJECT_DIR, 'rwp.json'), await rwpZip.file('rwp.json').async('nodebuffer'));
  fs.writeFileSync(path.join(PROJECT_DIR, 'package.ini'), await rwpZip.file('package.ini').async('nodebuffer'));

  console.log(`[World1Time] Built ${built.rwaPath} (${built.rwaBytes.length}B) and ${built.rwpPath} (${built.rwpBytes.length}B)`);
  const bundleScript = path.resolve(RETROSTUDIO_ROOT, '..', '..', 'build_simulator_bundles.js');
  if (fs.existsSync(bundleScript)) {
    require(bundleScript);
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
