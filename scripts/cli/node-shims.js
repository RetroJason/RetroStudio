'use strict';
/**
 * Narrow browser shims that let RetroStudio's build scripts run under Node.
 *
 * The studio build only needs three browser facilities that Node lacks:
 *
 *   1. Image decoding. image.js turns a PNG into pixels by loading it into an
 *      <img>, drawing that onto a 2D canvas and calling getImageData(). The shim
 *      provides an `Image` that decodes PNG (data: and blob: URLs) and a canvas
 *      whose 2D context implements only drawImage(img, dx, dy), getImageData()
 *      and putImageData(). Any other 2D call throws, so a code path that needs
 *      real rasterisation (e.g. TrueType font atlases, which call fillText) fails
 *      loudly instead of producing a wrong build. WebGL contexts return null.
 *   2. `document.createElement('canvas')` plus the EventTarget surface the
 *      project explorer dispatches file events on.
 *   3. `fetch()` of studio-relative URLs (version.json, templates/...), served
 *      from the studio directory on disk.
 *
 * PNG decoding mirrors what a browser canvas returns for the images RetroStudio
 * authors: 8-bit RGBA, with fully transparent pixels reading back as (0,0,0,0)
 * and partially transparent pixels round-tripped through premultiplied alpha.
 * Colour management (gAMA/iCCP/sRGB chunks) is ignored, interlaced PNGs and
 * non-PNG formats are rejected.
 */

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { resolveObjectURL } = require('node:buffer');

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function pngChunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/** Encode 8-bit RGBA pixels as a non-interlaced PNG. */
function encodePngRGBA(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  const src = Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength);
  for (let y = 0; y < height; y++) {
    src.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([PNG_SIGNATURE, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

/** Decode a PNG into { width, height, rgba: Uint8ClampedArray } (straight alpha). */
function decodePng(input) {
  const buf = Buffer.isBuffer(input)
    ? input
    : Buffer.from(input instanceof ArrayBuffer ? new Uint8Array(input) : new Uint8Array(input.buffer, input.byteOffset, input.byteLength));
  if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error('Headless image decoder only supports PNG');
  }

  let offset = 8;
  let header = null;
  let palette = null;
  let trns = null;
  const idat = [];
  while (offset + 8 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const data = buf.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;
    if (type === 'IHDR') {
      header = {
        width: data.readUInt32BE(0),
        height: data.readUInt32BE(4),
        bitDepth: data[8],
        colorType: data[9],
        interlace: data[12],
      };
    } else if (type === 'PLTE') {
      palette = data;
    } else if (type === 'tRNS') {
      trns = data;
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }

  if (!header) throw new Error('PNG is missing IHDR');
  if (header.interlace !== 0) throw new Error('Interlaced PNGs are not supported by the headless decoder');
  const { width, height, bitDepth, colorType } = header;
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
  if (!channels) throw new Error(`Unsupported PNG color type ${colorType}`);
  if (colorType === 3 && !palette) throw new Error('Indexed PNG is missing PLTE');

  const bitsPerPixel = channels * bitDepth;
  const bpp = Math.max(1, bitsPerPixel >> 3);
  const stride = Math.ceil((width * bitsPerPixel) / 8);
  const inflated = zlib.inflateSync(Buffer.concat(idat));
  if (inflated.length < (stride + 1) * height) throw new Error('PNG image data is truncated');

  const rows = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = inflated[y * (stride + 1)];
    const line = inflated.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = y * stride;
    const prev = y > 0 ? out - stride : -1;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? rows[out + x - bpp] : 0;
      const b = prev >= 0 ? rows[prev + x] : 0;
      const c = (x >= bpp && prev >= 0) ? rows[prev + x - bpp] : 0;
      let v = line[x];
      switch (filter) {
        case 0: break;
        case 1: v += a; break;
        case 2: v += b; break;
        case 3: v += (a + b) >> 1; break;
        case 4: v += paeth(a, b, c); break;
        default: throw new Error(`Invalid PNG filter type ${filter}`);
      }
      rows[out + x] = v & 0xFF;
    }
  }

  const maxSample = (1 << bitDepth) - 1;
  const sample = (rowStart, index) => {
    if (bitDepth === 8) return rows[rowStart + index];
    if (bitDepth === 16) return rows.readUInt16BE(rowStart + index * 2);
    const bitOffset = index * bitDepth;
    const byte = rows[rowStart + (bitOffset >> 3)];
    return (byte >> (8 - bitDepth - (bitOffset & 7))) & maxSample;
  };
  const to8 = (v) => (bitDepth === 8 ? v : bitDepth === 16 ? (v >> 8) : Math.round((v * 255) / maxSample));

  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const rowStart = y * stride;
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      const s = x * channels;
      let r; let g; let b; let a = 255;
      if (colorType === 3) {
        const idx = sample(rowStart, s);
        r = palette[idx * 3]; g = palette[idx * 3 + 1]; b = palette[idx * 3 + 2];
        if (trns && idx < trns.length) a = trns[idx];
      } else if (colorType === 0 || colorType === 4) {
        const raw = sample(rowStart, s);
        r = g = b = to8(raw);
        if (colorType === 4) a = to8(sample(rowStart, s + 1));
        else if (trns && trns.length >= 2 && raw === trns.readUInt16BE(0)) a = 0;
      } else {
        const rr = sample(rowStart, s); const gg = sample(rowStart, s + 1); const bb = sample(rowStart, s + 2);
        r = to8(rr); g = to8(gg); b = to8(bb);
        if (colorType === 6) a = to8(sample(rowStart, s + 3));
        else if (trns && trns.length >= 6 && rr === trns.readUInt16BE(0) && gg === trns.readUInt16BE(2) && bb === trns.readUInt16BE(4)) a = 0;
      }
      rgba[o] = r; rgba[o + 1] = g; rgba[o + 2] = b; rgba[o + 3] = a;
    }
  }
  return { width, height, rgba };
}

// Browsers keep canvas pixels premultiplied, so getImageData() never returns
// colour for alpha 0 and quantises partially transparent colour.
function applyCanvasReadback(rgba) {
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3];
    if (a === 255) continue;
    if (a === 0) {
      rgba[i] = 0; rgba[i + 1] = 0; rgba[i + 2] = 0;
      continue;
    }
    for (let c = 0; c < 3; c++) {
      const premultiplied = Math.round((rgba[i + c] * a) / 255);
      rgba[i + c] = Math.min(255, Math.round((premultiplied * 255) / a));
    }
  }
  return rgba;
}

class HeadlessImage {
  constructor(width, height) {
    this.onload = null;
    this.onerror = null;
    this.width = width || 0;
    this.height = height || 0;
    this.naturalWidth = 0;
    this.naturalHeight = 0;
    this.complete = false;
    this._src = '';
    this._pixels = null;
  }

  get src() { return this._src; }

  set src(value) {
    this._src = String(value);
    this._load(this._src).then((decoded) => {
      this._pixels = decoded.rgba;
      this.width = this.naturalWidth = decoded.width;
      this.height = this.naturalHeight = decoded.height;
      this.complete = true;
      if (typeof this.onload === 'function') this.onload();
    }, (error) => {
      this.complete = true;
      if (typeof this.onerror === 'function') this.onerror(error);
    });
  }

  async _load(url) {
    if (url.startsWith('data:')) {
      const comma = url.indexOf(',');
      const meta = url.substring(5, comma);
      const payload = url.substring(comma + 1);
      const bytes = meta.endsWith(';base64')
        ? Buffer.from(payload, 'base64')
        : Buffer.from(decodeURIComponent(payload), 'latin1');
      return decodePng(bytes);
    }
    if (url.startsWith('blob:')) {
      const blob = resolveObjectURL(url);
      if (!blob) throw new Error(`Unknown blob URL: ${url}`);
      return decodePng(Buffer.from(await blob.arrayBuffer()));
    }
    throw new Error(`Headless Image only loads data: and blob: URLs (got ${url.substring(0, 40)})`);
  }
}

class HeadlessContext2D {
  constructor(canvas) {
    this.canvas = canvas;
    this._w = 0;
    this._h = 0;
    this._pixels = new Uint8ClampedArray(0);
    this.imageSmoothingEnabled = true;
    this.globalAlpha = 1;
    this.globalCompositeOperation = 'source-over';
  }

  _surface() {
    const w = this.canvas.width | 0;
    const h = this.canvas.height | 0;
    if (w !== this._w || h !== this._h) {
      this._w = w;
      this._h = h;
      this._pixels = new Uint8ClampedArray(w * h * 4);
    }
    return this._pixels;
  }

  drawImage(image, dx, dy, ...rest) {
    if (rest.length > 0) {
      throw new Error('Headless canvas only supports drawImage(image, dx, dy)');
    }
    const src = image?._pixels || image?.getContext?.('2d')?._surface?.();
    if (!src) throw new Error('Headless canvas drawImage: image has no decoded pixels');
    const sw = image.naturalWidth || image.width;
    const sh = image.naturalHeight || image.height;
    const dst = this._surface();
    for (let y = 0; y < sh; y++) {
      const ty = (dy | 0) + y;
      if (ty < 0 || ty >= this._h) continue;
      for (let x = 0; x < sw; x++) {
        const tx = (dx | 0) + x;
        if (tx < 0 || tx >= this._w) continue;
        const s = (y * sw + x) * 4;
        const d = (ty * this._w + tx) * 4;
        const sa = src[s + 3] / 255;
        const da = dst[d + 3] / 255;
        const oa = sa + da * (1 - sa);
        if (oa <= 0) {
          dst[d] = dst[d + 1] = dst[d + 2] = dst[d + 3] = 0;
          continue;
        }
        for (let c = 0; c < 3; c++) {
          dst[d + c] = Math.round((src[s + c] * sa + dst[d + c] * da * (1 - sa)) / oa);
        }
        dst[d + 3] = Math.round(oa * 255);
      }
    }
  }

  getImageData(sx, sy, sw, sh) {
    const src = this._surface();
    const data = new Uint8ClampedArray(sw * sh * 4);
    for (let y = 0; y < sh; y++) {
      const ty = sy + y;
      if (ty < 0 || ty >= this._h) continue;
      for (let x = 0; x < sw; x++) {
        const tx = sx + x;
        if (tx < 0 || tx >= this._w) continue;
        const s = (ty * this._w + tx) * 4;
        const d = (y * sw + x) * 4;
        data[d] = src[s]; data[d + 1] = src[s + 1]; data[d + 2] = src[s + 2]; data[d + 3] = src[s + 3];
      }
    }
    applyCanvasReadback(data);
    return { width: sw, height: sh, data, colorSpace: 'srgb' };
  }

  putImageData(imageData, dx, dy) {
    const dst = this._surface();
    const { width, height, data } = imageData;
    for (let y = 0; y < height; y++) {
      const ty = dy + y;
      if (ty < 0 || ty >= this._h) continue;
      for (let x = 0; x < width; x++) {
        const tx = dx + x;
        if (tx < 0 || tx >= this._w) continue;
        const s = (y * width + x) * 4;
        const d = (ty * this._w + tx) * 4;
        dst[d] = data[s]; dst[d + 1] = data[s + 1]; dst[d + 2] = data[s + 2]; dst[d + 3] = data[s + 3];
      }
    }
  }
}

function makeStrictContext(canvas) {
  const ctx = new HeadlessContext2D(canvas);
  return new Proxy(ctx, {
    get(target, prop, receiver) {
      if (typeof prop === 'symbol' || prop in target) return Reflect.get(target, prop, receiver);
      throw new Error(`Headless canvas 2D context does not support "${String(prop)}" (RetroStudio CLI shim)`);
    },
  });
}

class HeadlessCanvas {
  constructor() {
    this.width = 300;
    this.height = 150;
    this._ctx = null;
  }

  getContext(type) {
    if (type !== '2d') return null;
    if (!this._ctx) this._ctx = makeStrictContext(this);
    return this._ctx;
  }
}

function createHeadlessDocument() {
  const doc = new EventTarget();
  doc.readyState = 'complete';
  doc.createElement = (tagName) => {
    if (String(tagName).toLowerCase() === 'canvas') return new HeadlessCanvas();
    throw new Error(`document.createElement('${tagName}') is not available in the headless RetroStudio build`);
  };
  return doc;
}

function installFetchShim(studioRoot) {
  const nativeFetch = globalThis.fetch;
  const root = path.resolve(studioRoot);
  globalThis.fetch = async function headlessFetch(resource, init) {
    const url = typeof resource === 'string' ? resource : resource?.url;
    if (typeof url === 'string' && !/^[a-z][a-z0-9+.-]*:/i.test(url)) {
      const relative = url.split(/[?#]/)[0].replace(/^\/+/, '');
      const fullPath = path.resolve(root, relative);
      if (!fullPath.startsWith(root + path.sep) || !fs.existsSync(fullPath)) {
        return new Response(null, { status: 404, statusText: 'Not Found' });
      }
      return new Response(fs.readFileSync(fullPath), { status: 200 });
    }
    if (typeof nativeFetch !== 'function') throw new Error('fetch is not available');
    return nativeFetch(resource, init);
  };
}

/**
 * Install the shims on globalThis. Idempotent; existing globals are kept so a
 * host that already provides a DOM is not overridden.
 */
function installBrowserShims(studioRoot) {
  if (globalThis.__retroStudioNodeShims) return;
  globalThis.__retroStudioNodeShims = true;
  globalThis.window = globalThis;
  globalThis.self = globalThis;
  if (typeof globalThis.Image === 'undefined') globalThis.Image = HeadlessImage;
  if (typeof globalThis.document === 'undefined') globalThis.document = createHeadlessDocument();
  installFetchShim(studioRoot);
}

module.exports = {
  installBrowserShims,
  decodePng,
  encodePngRGBA,
  HeadlessImage,
  HeadlessCanvas,
};
