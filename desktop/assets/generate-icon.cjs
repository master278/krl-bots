// Generates desktop/assets/icon.png (256x256) without any image dependency.
// A dark tile with a lime agent-network motif.
// Run: node desktop/assets/generate-icon.cjs [size] [output]
// Example: node desktop/assets/generate-icon.cjs 512 public/icon-512.png
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const SIZE = Number(process.argv[2]) || 256;
const SCALE = 4; // supersampling factor for smooth edges
const W = SIZE * SCALE;

const table = (() => {
  const values = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    values[n] = c >>> 0;
  }
  return values;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = table[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const typeData = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeData));
  return Buffer.concat([length, typeData, crc]);
}

// High-res RGBA canvas
const pixels = new Float32Array(W * W * 4);

function setPixel(x, y, [r, g, b, a]) {
  const index = (y * W + x) * 4;
  pixels[index] = r;
  pixels[index + 1] = g;
  pixels[index + 2] = b;
  pixels[index + 3] = a;
}

function disc(cx, cy, radius, color) {
  const r2 = radius * radius;
  for (let y = Math.floor(cy - radius); y <= cy + radius; y += 1) {
    for (let x = Math.floor(cx - radius); x <= cx + radius; x += 1) {
      if (x < 0 || y < 0 || x >= W || y >= W) continue;
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy <= r2) setPixel(x, y, color);
    }
  }
}

function line(x0, y0, x1, y1, thickness, color) {
  const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 2);
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    disc(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, thickness / 2, color);
  }
}

// The motif is authored in a 256px design space; map it onto any output size.
const s = (value) => Math.round((value * W) / 256);
const bg = [7, 8, 11, 255];
const lime = [200, 248, 90, 255];
const violet = [139, 124, 255, 255];
const soft = [200, 248, 90, 120];

// Rounded dark tile
const radius = s(56);
for (let y = 0; y < W; y += 1) {
  for (let x = 0; x < W; x += 1) {
    const rx = Math.max(radius - x, x - (W - radius), 0);
    const ry = Math.max(radius - y, y - (W - radius), 0);
    const inside = rx * rx + ry * ry <= radius * radius;
    setPixel(x, y, inside ? bg : [0, 0, 0, 0]);
  }
}

// Agent network motif
line(s(92), s(128), s(168), s(84), s(8), soft);
line(s(92), s(128), s(168), s(172), s(8), soft);
line(s(168), s(84), s(168), s(172), s(5), [139, 124, 255, 70]);
disc(s(92), s(128), s(30), lime);
disc(s(168), s(84), s(19), lime);
disc(s(168), s(172), s(19), violet);
disc(s(92), s(128), s(12), bg);
disc(s(168), s(84), s(7), bg);
disc(s(168), s(172), s(7), bg);

// Downsample with box filter
const out = Buffer.alloc((SIZE * 4 + 1) * SIZE);
for (let y = 0; y < SIZE; y += 1) {
  out[y * (SIZE * 4 + 1)] = 0;
  for (let x = 0; x < SIZE; x += 1) {
    let r = 0;
    let g = 0;
    let b = 0;
    let a = 0;
    for (let sy = 0; sy < SCALE; sy += 1) {
      for (let sx = 0; sx < SCALE; sx += 1) {
        const i = ((y * SCALE + sy) * W + (x * SCALE + sx)) * 4;
        r += pixels[i];
        g += pixels[i + 1];
        b += pixels[i + 2];
        a += pixels[i + 3];
      }
    }
    const n = SCALE * SCALE;
    const offset = y * (SIZE * 4 + 1) + 1 + x * 4;
    out[offset] = Math.round(r / n);
    out[offset + 1] = Math.round(g / n);
    out[offset + 2] = Math.round(b / n);
    out[offset + 3] = Math.round(a / n);
  }
}

const header = Buffer.alloc(13);
header.writeUInt32BE(SIZE, 0);
header.writeUInt32BE(SIZE, 4);
header[8] = 8; // bit depth
header[9] = 6; // RGBA
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk("IHDR", header),
  chunk("IDAT", zlib.deflateSync(out, { level: 9 })),
  chunk("IEND", Buffer.alloc(0))
]);

const target = process.argv[3] ? path.resolve(process.argv[3]) : path.join(__dirname, "icon.png");
fs.writeFileSync(target, png);
console.log(`Wrote ${target} (${png.length} bytes)`);
