// 応援の演出（足元のアイテム・背後の炎）を PNG に書き出す検査用スクリプト
// 使い方: node tools/render-fx.mjs <倍率> <出力.png>
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

class FakeCtx {
  constructor(c) { this.c = c; this.px = null; }
  _ensure() { if (!this.px) this.px = new Uint8ClampedArray(this.c.width * this.c.height * 4); this.c.data = this.px; }
  set fillStyle(v) { this._f = v; }
  fillRect(x, y, w, h) {
    this._ensure();
    const m = /^#([0-9a-f]{6})$/i.exec(this._f);
    const n = parseInt(m[1], 16);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const X = x + i, Y = y + j;
      if (X < 0 || Y < 0 || X >= this.c.width || Y >= this.c.height) continue;
      const o = (Y * this.c.width + X) * 4;
      this.px[o] = (n >> 16) & 255; this.px[o + 1] = (n >> 8) & 255; this.px[o + 2] = n & 255; this.px[o + 3] = 255;
    }
  }
}
globalThis.document = { createElement: () => { const c = { width: 0, height: 0, data: null }; c.getContext = () => (c._ctx ||= new FakeCtx(c)); return c; } };

const { itemCanvas, flameCanvas, ITEM_STEPS } = await import('../js/art/effects.js');
const [, , scaleArg = '4', out = 'fx.png'] = process.argv;
const scale = Number(scaleArg);

const cells = [];
for (const tier of [1, 2, 3]) for (const f of [0, 1]) cells.push(flameCanvas(tier, f));
for (const s of ITEM_STEPS) cells.push(itemCanvas(s.id));

const pad = 8;
const cw = Math.max(...cells.map((c) => c.width)) * scale + pad * 2;
const ch = Math.max(...cells.map((c) => c.height)) * scale + pad * 2;
const cols = 6, rows = Math.ceil(cells.length / cols);
const W = cols * cw, H = rows * ch;
const buf = new Uint8Array(W * H * 4);
for (let i = 0; i < W * H; i++) { buf[i * 4] = 0x1c; buf[i * 4 + 1] = 0x1f; buf[i * 4 + 2] = 0x23; buf[i * 4 + 3] = 255; }
cells.forEach((c, k) => {
  const ox = (k % cols) * cw + pad, oy = Math.floor(k / cols) * ch + pad + (Math.max(...cells.map((q) => q.height)) - c.height) * scale;
  const d = c.data; if (!d) return;
  for (let y = 0; y < c.height * scale; y++) for (let x = 0; x < c.width * scale; x++) {
    const si = (Math.floor(y / scale) * c.width + Math.floor(x / scale)) * 4;
    if (!d[si + 3]) continue;
    const di = ((oy + y) * W + ox + x) * 4;
    buf[di] = d[si]; buf[di + 1] = d[si + 1]; buf[di + 2] = d[si + 2];
  }
});
const crcT = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (t, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(t), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
const raw = Buffer.alloc((W * 4 + 1) * H);
for (let y = 0; y < H; y++) { raw[y * (W * 4 + 1)] = 0; Buffer.from(buf.buffer, y * W * 4, W * 4).copy(raw, y * (W * 4 + 1) + 1); }
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 6;
writeFileSync(out, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
console.log(`wrote ${out} ${W}x${H}`);
