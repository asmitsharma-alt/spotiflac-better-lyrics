// Renders the extension icon (128x128 PNG) matching logo.svg,
// with 4x supersampling for antialiasing. Pure Node, no deps.
const zlib = require("zlib");
const fs = require("fs");

const OUT = 128, SS = 4, S = OUT * SS; // render 512, downsample to 128

// colors
const purple = [0x7c, 0x3a, 0xed], pink = [0xec, 0x48, 0x99];

function lerp(a, b, t) { return a + (b - a) * t; }

// geometry helpers in 0..128 coordinate space
function inRoundRect(x, y, w, h, r, px, py) {
  const dx = Math.max(r - px, px - (w - r), 0);
  const dy = Math.max(r - py, py - (h - r), 0);
  return dx * dx + dy * dy <= r * r;
}
function inCircle(cx, cy, r, px, py) {
  const dx = px - cx, dy = py - cy;
  return dx * dx + dy * dy <= r * r;
}
function inRect(x0, y0, w, h, px, py) {
  return px >= x0 && px <= x0 + w && py >= y0 && py <= y0 + h;
}
function inCapsule(x0, y0, w, h, px, py) { // rounded-end bar
  const r = h / 2, cy = y0 + r;
  if (px >= x0 + r && px <= x0 + w - r) return py >= y0 && py <= y0 + h;
  return inCircle(x0 + r, cy, r, px, py) || inCircle(x0 + w - r, cy, r, px, py);
}
// note flag: triangle-ish (matches the SVG path closely enough at icon size)
function inFlag(px, py) {
  // triangle (50.6,38.4) (70.4,51.2) (50.6,51.2)
  const x1 = 50.6, y1 = 38.4, x2 = 70.4, y2 = 51.2, x3 = 50.6, y3 = 51.2;
  const d = (y2 - y3) * (x1 - x3) + (x3 - x2) * (y1 - y3);
  const a = ((y2 - y3) * (px - x3) + (x3 - x2) * (py - y3)) / d;
  const b = ((y3 - y1) * (px - x3) + (x1 - x3) * (py - y3)) / d;
  const c = 1 - a - b;
  return a >= 0 && b >= 0 && c >= 0;
}

const raw = Buffer.alloc(S * S * 4);
for (let j = 0; j < S; j++) {
  for (let i = 0; i < S; i++) {
    const px = (i + 0.5) / SS, py = (j + 0.5) / SS; // 0..128 space
    let r = 0, g = 0, b = 0, a = 0;
    if (inRoundRect(0, 0, 128, 128, 28, px, py)) {
      const t = (px + py) / 256;
      r = lerp(purple[0], pink[0], t);
      g = lerp(purple[1], pink[1], t);
      b = lerp(purple[2], pink[2], t);
      a = 255;
      let white = 0; // white overlay opacity
      if (inCircle(38.4, 92.2, 10.9, px, py)) white = 1;
      else if (inRect(46.7, 38.4, 3.9, 53.8, px, py)) white = 1;
      else if (inFlag(px, py)) white = 1;
      else if (inCapsule(60.2, 39.7, 46.1, 7.7, px, py)) white = 0.95;
      else if (inCapsule(60.2, 57.6, 35.8, 7.7, px, py)) white = 0.70;
      else if (inCapsule(60.2, 75.5, 40.9, 7.7, px, py)) white = 0.45;
      if (white > 0) {
        r = lerp(r, 255, white);
        g = lerp(g, 255, white);
        b = lerp(b, 255, white);
      }
    }
    const o = (j * S + i) * 4;
    raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = a;
  }
}

// box-downsample SS x SS -> OUT
const img = Buffer.alloc(OUT * OUT * 4);
for (let j = 0; j < OUT; j++) {
  for (let i = 0; i < OUT; i++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let dj = 0; dj < SS; dj++) {
      for (let di = 0; di < SS; di++) {
        const o = ((j * SS + dj) * S + i * SS + di) * 4;
        r += raw[o]; g += raw[o + 1]; b += raw[o + 2]; a += raw[o + 3];
      }
    }
    const n = SS * SS, o = (j * OUT + i) * 4;
    img[o] = r / n; img[o + 1] = g / n; img[o + 2] = b / n; img[o + 3] = a / n;
  }
}

// PNG encode
function crc32(buf) {
  let c, table = crc32.table;
  if (!table) {
    table = crc32.table = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c;
    }
  }
  c = -1;
  for (let i = 0; i < buf.length; i++) c = table[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(OUT, 0); ihdr.writeUInt32BE(OUT, 4);
ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
const scan = Buffer.alloc(OUT * (OUT * 4 + 1));
for (let j = 0; j < OUT; j++) {
  scan[j * (OUT * 4 + 1)] = 0;
  img.copy(scan, j * (OUT * 4 + 1) + 1, j * OUT * 4, (j + 1) * OUT * 4);
}
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk("IHDR", ihdr),
  chunk("IDAT", zlib.deflateSync(scan, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);
fs.writeFileSync(process.argv[2] || "icon.png", png);
console.log("wrote", (process.argv[2] || "icon.png"), png.length, "bytes");
