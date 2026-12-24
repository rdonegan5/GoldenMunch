// Draws the app icons (PNG) with no dependencies: a burger on gold, like favicon.svg.
// Usage: node scripts/make-icons.mjs   (same approach as Fridgely's and MapMe's icon scripts)
import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const GOLD = hex('#ffc933');
const BUN = hex('#f08c00');
const SEED = hex('#fff3c4');
const LEAF = hex('#4f9d4a');
const PATTY = hex('#6b3a12');

function roundRect(u, v, x0, y0, x1, y1, r) {
  if (u < x0 || u > x1 || v < y0 || v > y1) return false;
  const qx = Math.max(x0 + r - u, u - (x1 - r), 0);
  const qy = Math.max(y0 + r - v, v - (y1 - r), 0);
  return Math.hypot(qx, qy) <= r;
}

// Shapes in a 0..1 square (64-unit favicon / 64). `pad` shrinks the drawing toward the centre.
function colourAt(x, y, { rounded, pad }) {
  if (rounded && !roundRect(x, y, 0, 0, 1, 1, 0.25)) return null;
  const s = 1 - 2 * pad;
  const u = ((x - 0.5) / s + 0.5) * 64;
  const v = ((y - 0.5) / s + 0.5) * 64;
  // top bun: half ellipse centred (32, 30), radii 20 × 17
  if (v <= 30 && ((u - 32) / 20) ** 2 + ((v - 30) / 17) ** 2 <= 1) {
    for (const [cx, cy] of [[24, 21], [33, 18], [41, 23]]) if (Math.hypot(u - cx, v - cy) < 1.6) return SEED;
    return BUN;
  }
  if (roundRect(u, v, 10, 32, 54, 37, 2.5)) return LEAF;
  if (roundRect(u, v, 11, 37, 53, 44, 3.5)) return PATTY;
  if (roundRect(u, v, 12, 44, 52, 52, 5) && v >= 46) return BUN;
  return GOLD;
}

function png(size, opts) {
  const S = 4; // 4×4 samples per pixel for smooth edges
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          const c = colourAt((x + (sx + 0.5) / S) / size, (y + (sy + 0.5) / S) / size, opts);
          if (!c) continue;
          r += c[0]; g += c[1]; b += c[2]; a++;
        }
      }
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = a ? Math.round(r / a) : 0;
      raw[o + 1] = a ? Math.round(g / a) : 0;
      raw[o + 2] = a ? Math.round(b / a) : 0;
      raw[o + 3] = Math.round((a / (S * S)) * 255);
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return c ^ 0xffffffff;
}

mkdirSync(join(root, 'icons'), { recursive: true });
writeFileSync(join(root, 'icons/icon-180.png'), png(180, { rounded: false, pad: 0.04 }));
writeFileSync(join(root, 'icons/icon-192.png'), png(192, { rounded: true, pad: 0.02 }));
writeFileSync(join(root, 'icons/icon-512.png'), png(512, { rounded: true, pad: 0.02 }));
writeFileSync(join(root, 'icons/icon-maskable-512.png'), png(512, { rounded: false, pad: 0.14 }));
// Windows icon for the desktop shortcut: an .ico holding 256 and 48 px PNGs.
const pngs = [png(256, { rounded: true, pad: 0.02 }), png(48, { rounded: true, pad: 0.02 })];
const head = Buffer.alloc(6 + 16 * pngs.length);
head.writeUInt16LE(1, 2);
head.writeUInt16LE(pngs.length, 4);
let offset = head.length;
pngs.forEach((p, i) => {
  const size = i === 0 ? 256 : 48;
  const e = 6 + 16 * i;
  head[e] = size === 256 ? 0 : size;
  head[e + 1] = size === 256 ? 0 : size;
  head.writeUInt16LE(1, e + 4);
  head.writeUInt16LE(32, e + 6);
  head.writeUInt32LE(p.length, e + 8);
  head.writeUInt32LE(offset, e + 12);
  offset += p.length;
});
writeFileSync(join(root, 'icons/goldenmunch.ico'), Buffer.concat([head, ...pngs]));
// The browser extension's toolbar and store-page icons (it can't use files outside its folder).
mkdirSync(join(root, 'extension/icons'), { recursive: true });
for (const size of [16, 32, 48, 128]) writeFileSync(join(root, `extension/icons/icon-${size}.png`), png(size, { rounded: true, pad: size <= 32 ? 0 : 0.02 }));
console.log('Wrote icons/icon-180.png, icon-192.png, icon-512.png, icon-maskable-512.png, goldenmunch.ico, extension/icons/icon-16..128.png');
