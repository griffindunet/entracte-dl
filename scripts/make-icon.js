'use strict';
// Dessine build/icon.png (512x512) sans dépendance.
const zlib = require('zlib'), fs = require('fs'), path = require('path');
const N = 512, S = 3;
const rr = (x, y, cx, cy, w, h, r) => { const a = Math.max(Math.abs(x - cx) - w + r, 0), b = Math.max(Math.abs(y - cy) - h + r, 0); return Math.hypot(a, b) <= r; };
function at(x, y) {
  if (!rr(x, y, 256, 256, 240, 240, 104)) return [0, 0, 0, 0];
  // Les deux barres de la pause forment le corps de la flèche de téléchargement.
  const shaft = rr(x, y, 218, 172, 24, 76, 12) || rr(x, y, 294, 172, 24, 76, 12);
  const head = y >= 262 && y <= 346 && Math.abs(x - 256) <= (346 - y) * 1.15;
  const tray = rr(x, y, 256, 396, 112, 20, 20);
  if (shaft || head) return [255, 184, 77, 255];
  if (tray) return [79, 209, 184, 255];
  const t = y / N;
  return [32 - 10 * t, 44 - 14 * t, 46 - 14 * t, 255];
}
const raw = Buffer.alloc(N * (N * 4 + 1));
for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
  const c = [0, 0, 0, 0];
  for (let i = 0; i < S; i++) for (let j = 0; j < S; j++) { const p = at(x + (i + .5) / S, y + (j + .5) / S); for (let k = 0; k < 3; k++) c[k] += p[k] * p[3] / 255; c[3] += p[3]; }
  const o = y * (N * 4 + 1) + 1 + x * 4, a = c[3] / 255;
  for (let k = 0; k < 3; k++) raw[o + k] = a ? Math.round(c[k] / a) : 0;
  raw[o + 3] = Math.round(c[3] / (S * S));
}
const chunk = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), o = Buffer.alloc(b.length + 8); o.writeUInt32BE(d.length); b.copy(o, 4); o.writeUInt32BE(zlib.crc32(b), b.length + 4); return o; };
const h = Buffer.alloc(13); h.writeUInt32BE(N, 0); h.writeUInt32BE(N, 4); h[8] = 8; h[9] = 6;
fs.writeFileSync(path.join(__dirname, '../build/icon.png'), Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', h), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
