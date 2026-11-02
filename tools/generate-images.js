'use strict';

/*
 * Generates the PNG assets required by the Homey app store:
 *
 *   assets/images/small.png                          250 x 175
 *   assets/images/large.png                          500 x 350
 *   assets/images/xlarge.png                        1000 x 700
 *   drivers/prologue_th/assets/images/small.png           75 x 75
 *   drivers/prologue_th/assets/images/large.png          500 x 500
 *   drivers/prologue_th/assets/images/xlarge.png        1000 x 1000
 *
 * App-level images use Homey's 10:7 "card" aspect ratio; driver images stay
 * square. The icon itself is drawn in a square inscribed in the canvas, so
 * the wider app-level images just show it letterboxed on the same background.
 *
 * Usage:  node tools/generate-images.js
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const APP_ROOT = path.resolve(__dirname, '..');

const TARGETS = [
  { file: 'assets/images/small.png', width: 250, height: 175 },
  { file: 'assets/images/large.png', width: 500, height: 350 },
  { file: 'assets/images/xlarge.png', width: 1000, height: 700 },
  { file: 'drivers/prologue_th/assets/images/small.png', width: 75, height: 75 },
  { file: 'drivers/prologue_th/assets/images/large.png', width: 500, height: 500 },
  { file: 'drivers/prologue_th/assets/images/xlarge.png', width: 1000, height: 1000 },
];

/* ------------------------------------------------------------------ *
 * Minimal PNG encoder (truecolour with alpha)
 * ------------------------------------------------------------------ */

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);

  const typeBuffer = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);

  return Buffer.concat([length, typeBuffer, data, crc]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 6;  // colour type: RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter type: none
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const idat = zlib.deflateSync(raw, { level: 9 });

  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ------------------------------------------------------------------ *
 * Drawing helpers (signed distance fields, unit coordinate space 0..1)
 * ------------------------------------------------------------------ */

function clamp01(value) {
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

function sdRoundRect(px, py, cx, cy, halfWidth, halfHeight, radius) {
  const dx = Math.abs(px - cx) - (halfWidth - radius);
  const dy = Math.abs(py - cy) - (halfHeight - radius);
  const ox = Math.max(dx, 0);
  const oy = Math.max(dy, 0);
  return Math.sqrt(ox * ox + oy * oy) + Math.min(Math.max(dx, dy), 0) - radius;
}

function blend(state, red, green, blue, coverage) {
  if (coverage <= 0) return;
  const srcAlpha = coverage;
  const outAlpha = srcAlpha + state.a * (1 - srcAlpha);
  if (outAlpha <= 0) return;

  state.r = (red * srcAlpha + state.r * state.a * (1 - srcAlpha)) / outAlpha;
  state.g = (green * srcAlpha + state.g * state.a * (1 - srcAlpha)) / outAlpha;
  state.b = (blue * srcAlpha + state.b * state.a * (1 - srcAlpha)) / outAlpha;
  state.a = outAlpha;
}

/**
 * Renders the icon into a `width` x `height` canvas.
 *
 * The background (rounded card with the brand gradient) fills the whole
 * canvas. The thermometer icon itself is drawn in unit space (0..1) mapped onto
 * a square inscribed in the canvas - centered, sized to the shorter side -
 * so a wide app-level canvas (e.g. 250x175) simply letterboxes the same
 * icon a square one (e.g. 75x75) would show.
 */
function render(width, height) {
  const rgba = Buffer.alloc(width * height * 4);
  const minDim = Math.min(width, height);
  const iconOffsetX = (width - minDim) / 2;
  const iconOffsetY = (height - minDim) / 2;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const state = { r: 0, g: 0, b: 0, a: 0 };

      // Background: rounded rect filling the whole canvas, vertical brand gradient
      const bgPx = (x + 0.5) / width;
      const bgPy = (y + 0.5) / height;
      const backgroundCoverage = clamp01(0.5 - sdRoundRect(bgPx, bgPy, 0.5, 0.5, 0.5, 0.5, 0.24) * minDim);
      if (backgroundCoverage > 0) {
        const t = bgPy;
        const red = Math.round(40 + (232 - 40) * t);
        const green = Math.round(52 + (105 - 52) * t);
        const blue = Math.round(84 + (45 - 84) * t);
        blend(state, red, green, blue, backgroundCoverage);
      }

      // Icon: thermometer with radio waves, mapped onto the square inscribed in the canvas
      const px = (x - iconOffsetX + 0.5) / minDim;
      const py = (y - iconOffsetY + 0.5) / minDim;

      const tubeSd = sdRoundRect(px, py, 0.44, 0.40, 0.075, 0.23, 0.075);
      const bulbSd = Math.hypot(px - 0.44, py - 0.68) - 0.12;
      const outlineSd = Math.min(tubeSd, bulbSd);
      blend(state, 255, 255, 255, clamp01(0.5 - (Math.abs(outlineSd) - 0.02) * minDim));

      const mercurySd = Math.min(
        sdRoundRect(px, py, 0.44, 0.50, 0.026, 0.19, 0.026),
        Math.hypot(px - 0.44, py - 0.68) - 0.07,
      );
      blend(state, 255, 196, 64, clamp01(0.5 - mercurySd * minDim));

      for (const radius of [0.12, 0.2]) {
        const dx = px - 0.56;
        const dy = py - 0.30;
        const angle = Math.atan2(dy, dx);
        if (Math.abs(angle) < 0.75) {
          const arcSd = Math.abs(Math.hypot(dx, dy) - radius) - 0.018;
          blend(state, 255, 255, 255, clamp01(0.5 - arcSd * minDim));
        }
      }

      const offset = (y * width + x) * 4;
      rgba[offset] = Math.round(state.r);
      rgba[offset + 1] = Math.round(state.g);
      rgba[offset + 2] = Math.round(state.b);
      rgba[offset + 3] = Math.round(clamp01(state.a) * 255);
    }
  }

  return rgba;
}

/* ------------------------------------------------------------------ *
 * Main
 * ------------------------------------------------------------------ */

const cache = new Map();

for (const target of TARGETS) {
  const key = `${target.width}x${target.height}`;
  if (!cache.has(key)) {
    process.stdout.write(`Rendering ${key} ... `);
    cache.set(key, encodePng(target.width, target.height, render(target.width, target.height)));
    process.stdout.write('ok\n');
  }

  const destination = path.join(APP_ROOT, target.file);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, cache.get(key));
  console.log(`Wrote ${target.file} (${key})`);
}

console.log('Klaar.');
