'use strict';
// Deterministic pure-Node generator for Amadeus Desktop high-res icon (PNG + multi-size ICO).
// Zero external dependencies. Produces assets/icon.png (256x256) and assets/icon.ico (16..256px).
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const ROOT = path.resolve(__dirname, '..');
const OUT_PNG = path.join(ROOT, 'assets', 'icon.png');
const OUT_ICO = path.join(ROOT, 'assets', 'icon.ico');

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function distToSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  if (len2 <= 1e-8) return Math.hypot(px - x1, py - y1);
  const t = clamp(((px - x1) * dx + (py - y1) * dy) / len2, 0, 1);
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

// Signed distance to rounded rectangle (squircle-like macOS/Win11 icon silhouette)
function sdRoundedBox(px, py, bx, by, r) {
  const qx = Math.abs(px) - bx + r;
  const qy = Math.abs(py) - by + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function samplePixel(nx, ny, aa) {
  // Circle emblem matching the tray icon identity, refined with rich depth, warm rim & clean "A"
  const rOuter = 0.90;
  const dCircle = Math.hypot(nx, ny) - rOuter;
  const alphaOuter = 1 - smoothstep(-aa, aa, dCircle);
  if (alphaOuter <= 0.001) return [0, 0, 0, 0];

  // Rich crimson-burgundy radial shading (lit softly from top-left)
  const lit = Math.hypot((nx + 0.24) * 0.85, (ny + 0.30) * 0.85);
  const gradT = clamp(lit / 1.35, 0, 1);
  let r = 198 + (134 - 198) * gradT;
  let g = 91 + (47 - 91) * gradT;
  let b = 98 + (56 - 98) * gradT;

  // Subtle darker outer bezel ring
  const rimBand = smoothstep(-0.085 - aa, -0.085 + aa, dCircle);
  r = r * (1 - rimBand * 0.24) + 92 * (rimBand * 0.24);
  g = g * (1 - rimBand * 0.24) + 34 * (rimBand * 0.24);
  b = b * (1 - rimBand * 0.24) + 42 * (rimBand * 0.24);

  // Delicate warm-gold inner hairline ring (adds precision & Amadeus aesthetic)
  const ringDist = Math.abs(Math.hypot(nx, ny) - 0.775);
  const ringA = (1 - smoothstep(0.011 - aa, 0.011 + aa, ringDist)) * 0.34;
  r = r + (248 - r) * ringA;
  g = g + (226 - g) * ringA;
  b = b + (210 - b) * ringA;

  // Subtle soft drop shadow under the "A" monogram
  const sdx = nx - 0.015;
  const sdy = ny - 0.032;
  const sdl = distToSeg(sdx, sdy, 0.0, -0.45, -0.35, 0.41);
  const sdr = distToSeg(sdx, sdy, 0.0, -0.45, 0.35, 0.41);
  const sdb = distToSeg(sdx, sdy, -0.21, 0.13, 0.21, 0.13);
  const shadowA = (1 - smoothstep(0.078, 0.145, Math.min(sdl, sdr, sdb))) * 0.34;
  r = r * (1 - shadowA) + 48 * shadowA;
  g = g * (1 - shadowA) + 16 * shadowA;
  b = b * (1 - shadowA) + 22 * shadowA;

  // Crisp warm-ivory "A" monogram with subtle tapered crossbar
  const strokeW = 0.078;
  const dl = distToSeg(nx, ny, 0.0, -0.45, -0.35, 0.41) - strokeW;
  const dr = distToSeg(nx, ny, 0.0, -0.45, 0.35, 0.41) - strokeW;
  const db = distToSeg(nx, ny, -0.21, 0.13, 0.21, 0.13) - (strokeW * 0.76);
  const dGlyph = Math.min(dl, dr, db);
  const glyphA = 1 - smoothstep(-aa, aa, dGlyph);

  // Subtle warm-ivory top-to-bottom sheen on the "A"
  const gSheen = clamp((ny + 0.48) / 0.96, 0, 1);
  const gr = 255 + (242 - 255) * gSheen;
  const gg = 250 + (228 - 250) * gSheen;
  const gb = 244 + (218 - 244) * gSheen;

  r = r + (gr - r) * glyphA;
  g = g + (gg - g) * glyphA;
  b = b + (gb - b) * glyphA;

  return [
    clamp(Math.round(r), 0, 255),
    clamp(Math.round(g), 0, 255),
    clamp(Math.round(b), 0, 255),
    clamp(Math.round(alphaOuter * 255), 0, 255),
  ];
}

function renderIconPng(size) {
  const raw = Buffer.alloc(size * (1 + size * 4));
  const half = size * 0.5;
  const aa = 2.1 / size;
  // 2x2 supersampling for razor-sharp edges at every size including 16x16 & 32x32
  const offsets = [-0.25, 0.25];
  for (let y = 0; y < size; y++) {
    const rowStart = y * (1 + size * 4);
    raw[rowStart] = 0;
    for (let x = 0; x < size; x++) {
      let sr = 0, sg = 0, sb = 0, sa = 0;
      for (const oy of offsets) {
        for (const ox of offsets) {
          const nx = ((x + 0.5 + ox) - half) / half;
          const ny = ((y + 0.5 + oy) - half) / half;
          const [r, g, b, a] = samplePixel(nx, ny, aa);
          const wf = a / 255;
          sr += r * wf;
          sg += g * wf;
          sb += b * wf;
          sa += a;
        }
      }
      const idx = rowStart + 1 + x * 4;
      const avgA = Math.round(sa / 4);
      if (avgA === 0) {
        raw[idx] = 0; raw[idx + 1] = 0; raw[idx + 2] = 0; raw[idx + 3] = 0;
      } else {
        const wSum = sa / 255;
        raw[idx] = clamp(Math.round(sr / wSum), 0, 255);
        raw[idx + 1] = clamp(Math.round(sg / wSum), 0, 255);
        raw[idx + 2] = clamp(Math.round(sb / wSum), 0, 255);
        raw[idx + 3] = avgA;
      }
    }
  }
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6; // RGBA
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

function buildIco(sizes) {
  const images = sizes.map((size) => ({ size, png: renderIconPng(size) }));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: ICO
  header.writeUInt16LE(images.length, 4);

  const entries = [];
  let offset = 6 + images.length * 16;
  for (const { size, png } of images) {
    const dir = Buffer.alloc(16);
    dir[0] = size >= 256 ? 0 : size;
    dir[1] = size >= 256 ? 0 : size;
    dir[2] = 0;
    dir[3] = 0;
    dir.writeUInt16LE(1, 4); // color planes
    dir.writeUInt16LE(32, 6); // bits per pixel
    dir.writeUInt32LE(png.length, 8);
    dir.writeUInt32LE(offset, 12);
    entries.push(dir);
    offset += png.length;
  }
  return Buffer.concat([header, ...entries, ...images.map((i) => i.png)]);
}

if (require.main === module) {
  fs.mkdirSync(path.dirname(OUT_PNG), { recursive: true });
  const png256 = renderIconPng(256);
  fs.writeFileSync(OUT_PNG, png256);
  const ico = buildIco([16, 24, 32, 48, 64, 128, 256]);
  fs.writeFileSync(OUT_ICO, ico);
  console.log(`Generated ${OUT_PNG} (${png256.length} B) and ${OUT_ICO} (${ico.length} B)`);
}

module.exports = { renderIconPng, buildIco };
