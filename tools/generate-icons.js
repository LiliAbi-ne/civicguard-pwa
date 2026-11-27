/**
 * Generador de íconos PNG para CivicGuard PWA.
 * Sin dependencias externas: dibuja en memoria y codifica PNG con zlib.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.join(__dirname, '..', 'icons');
fs.mkdirSync(OUT_DIR, { recursive: true });

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePNG(width, height, rgba) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bits por canal
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  const source = Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filtro "none"
    source.copy(raw, y * (stride + 1) + 1, y * stride, y * stride + stride);
  }

  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const BG_TOP = [11, 21, 36];
const BG_BOTTOM = [4, 7, 13];
const GLOW = [34, 211, 238];
const MARK_A = [94, 234, 212];
const MARK_B = [37, 99, 235];
const INK = [5, 14, 24];

const clamp255 = (v) => Math.max(0, Math.min(255, Math.round(v)));
const mix = (a, b, t) => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

function insideRoundedRect(u, v, hw, hh, r) {
  const dx = Math.abs(u - 0.5) - hw + r;
  const dy = Math.abs(v - 0.5) - hh + r;
  const ox = Math.max(dx, 0);
  const oy = Math.max(dy, 0);
  return Math.hypot(ox, oy) - r <= 0;
}

// Prueba de punto en el triángulo del logo (signos consistentes).
function inTriangle(px, py) {
  const ax = 0, ay = -0.30;
  const bx = -0.28, by = 0.26;
  const cx = 0.28, cy = 0.26;
  const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
  const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
  const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNeg && hasPos);
}

function insideCapsule(px, py, x1, y1, x2, y2, radius) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  let t = lenSq === 0 ? 0 : ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const nx = x1 + t * dx;
  const ny = y1 + t * dy;
  return Math.hypot(px - nx, py - ny) <= radius;
}

function background(u, v) {
  const t = Math.max(0, Math.min(1, u * 0.55 + v * 0.45));
  let c = mix(BG_TOP, BG_BOTTOM, t);
  const glow = Math.max(0, 1 - Math.hypot(u - 0.32, v - 0.12) / 0.8) ** 2 * 0.32;
  if (glow > 0) c = mix(c, GLOW, glow);
  return c;
}

function markColor(x, y) {
  const t = Math.max(0, Math.min(1, (y + 0.30) / 0.56));
  return mix(MARK_A, MARK_B, t);
}

/** Escena del ícono: fondo + triángulo de alerta + signo de exclamación. */
function sceneFor({ maskable = false, logoScale = 1 } = {}) {
  return (u, v) => {
    if (!maskable && !insideRoundedRect(u, v, 0.5, 0.5, 0.235)) return [0, 0, 0, 0];
    let [r, g, b] = background(u, v);

    const x = (u - 0.5) / logoScale;
    const y = (v - 0.5) / logoScale;

    if (inTriangle(x, y)) {
      [r, g, b] = markColor(x, y);
      if (insideCapsule(x, y, 0, -0.145, 0, 0.06, 0.036)) [r, g, b] = INK;
      else if (Math.hypot(x, y - 0.145) <= 0.038) [r, g, b] = INK;
    }

    return [r, g, b, 255];
  };
}

function render(size, opts) {
  const ss = size <= 256 ? 4 : 3;
  const shade = sceneFor(opts);
  const data = new Uint8Array(size * size * 4);
  const n = ss * ss;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let R = 0, G = 0, B = 0, A = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (x + (sx + 0.5) / ss) / size;
          const v = (y + (sy + 0.5) / ss) / size;
          const [r, g, b, a] = shade(u, v);
          const af = a / 255;
          R += r * af;
          G += g * af;
          B += b * af;
          A += af;
        }
      }
      const alpha = A / n;
      const idx = (y * size + x) * 4;
      if (alpha > 0) {
        data[idx] = clamp255(R / A);
        data[idx + 1] = clamp255(G / A);
        data[idx + 2] = clamp255(B / A);
        data[idx + 3] = clamp255(alpha * 255);
      }
    }
  }
  return data;
}

function renderSplash(width, height) {
  const minDim = Math.min(width, height);
  const factor = minDim * 0.20;
  const ss = 2;
  const data = new Uint8Array(width * height * 4);
  const n = ss * ss;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let R = 0, G = 0, B = 0, A = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (x + (sx + 0.5) / ss) / width;
          const v = (y + (sy + 0.5) / ss) / height;
          const [r, g, b] = background(u, v);
          R += r; G += g; B += b; A += 1;

          const lx = ((u - 0.5) * width) / factor;
          const ly = ((v - 0.46) * height) / factor;
          if (inTriangle(lx, ly)) {
            const [mr, mg, mb] = markColor(lx * 0.62, ly * 0.62);
            R = R - r + mr; G = G - g + mg; B = B - b + mb;
            if (insideCapsule(lx, ly, 0, -0.145, 0, 0.06, 0.036) || Math.hypot(lx, ly - 0.145) <= 0.038) {
              R = R - (mr - INK[0]); G = G - (mg - INK[1]); B = B - (mb - INK[2]);
            }
          }
        }
      }
      const idx = (y * width + x) * 4;
      data[idx] = clamp255(R / n);
      data[idx + 1] = clamp255(G / n);
      data[idx + 2] = clamp255(B / n);
      data[idx + 3] = 255;
    }
  }
  return data;
}

function write(file, width, height, data) {
  const png = encodePNG(width, height, data);
  fs.writeFileSync(path.join(OUT_DIR, file), png);
  console.log(`✓ icons/${file} (${width}x${height}, ${(png.length / 1024).toFixed(1)} KB)`);
}

console.log('Generando íconos de CivicGuard...');
write('icon-192.png', 192, 192, render(192, { maskable: false }));
write('icon-512.png', 512, 512, render(512, { maskable: false }));
write('maskable-192.png', 192, 192, render(192, { maskable: true, logoScale: 0.78 }));
write('maskable-512.png', 512, 512, render(512, { maskable: true, logoScale: 0.78 }));
write('apple-touch-icon.png', 180, 180, render(180, { maskable: true, logoScale: 0.82 }));
write('favicon-32.png', 32, 32, render(32, { maskable: true, logoScale: 0.9 }));
write('splash-1170x2532.png', 1170, 2532, renderSplash(1170, 2532));
write('splash-2048x2732.png', 2048, 2732, renderSplash(2048, 2732));
console.log('Listo.');
