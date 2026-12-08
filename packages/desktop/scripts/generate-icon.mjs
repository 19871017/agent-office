import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outPath = path.resolve(__dirname, '..', 'build', 'icon.png');

const SIZE = 1024;
const SS = 3; // 3x3 超采样抗锯齿

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePngRgba(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function sdRoundedRect(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - hw + r;
  const qy = Math.abs(py - cy) - hh + r;
  return (
    Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) +
    Math.min(Math.max(qx, qy), 0) -
    r
  );
}

function distSegment(px, py, x1, y1, x2, y2) {
  const vx = x2 - x1;
  const vy = y2 - y1;
  const wx = px - x1;
  const wy = py - y1;
  const c1 = vx * wx + vy * wy;
  if (c1 <= 0) return Math.hypot(px - x1, py - y1);
  const c2 = vx * vx + vy * vy;
  if (c2 <= c1) return Math.hypot(px - x2, py - y2);
  const t = c1 / c2;
  return Math.hypot(px - (x1 + t * vx), py - (y1 + t * vy));
}

function pointInPoly(px, py, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    const intersect =
      yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function distPolyOutline(px, py, pts) {
  let minD = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    minD = Math.min(minD, distSegment(px, py, x1, y1, x2, y2));
  }
  return minD;
}

// 将 TopBar.tsx viewBox="0 0 28 28" 中的几何图形映射至归一化坐标 [-0.5, 0.5]
const toNorm = ([x, y]) => [(x - 14) / 28, (y - 14) / 28];

const hexPts = [
  [14, 5.2],
  [21.5, 9.5],
  [21.5, 18.5],
  [14, 22.8],
  [6.5, 18.5],
  [6.5, 9.5],
].map(toNorm);

const letterAPts = [
  [14, 7.6],
  [19.7, 18.9],
  [16.6, 18.9],
  [14, 13.1],
  [11.4, 18.9],
  [8.3, 18.9],
].map(toNorm);

const [dotX, dotY] = toNorm([14, 17.9]);
const dotR = 2.2 / 28;
const hexStrokeHalf = (1.35 / 28) * 0.5;

function blend(dstR, dstG, dstB, dstA, srcR, srcG, srcB, srcA) {
  const inv = 1 - srcA;
  const outA = srcA + dstA * inv;
  if (outA <= 0) return [0, 0, 0, 0];
  return [
    (srcR * srcA + dstR * dstA * inv) / outA,
    (srcG * srcA + dstG * dstA * inv) / outA,
    (srcB * srcA + dstB * dstA * inv) / outA,
    outA,
  ];
}

function sampleColor(nx, ny) {
  // 留出 Apple macOS 标准 9.5% 外缘留白（828/1024）以融入系统 Dock
  const scale = 1 / 0.84;
  const ux = nx * scale;
  const uy = ny * scale;

  const dCard = sdRoundedRect(ux, uy, 0, 0, 0.5, 0.5, 0.22);
  if (dCard > 0.004) {
    return [0, 0, 0, 0];
  }

  // 底色渐变：深邃黑曜蓝 (#0d111a -> #182032) + 顶部天青环境光晕
  const tGrad = Math.min(1, Math.max(0, uy + 0.5));
  let r = 13 + tGrad * 11;
  let g = 17 + tGrad * 15;
  let b = 26 + tGrad * 24;

  const radialGlow = Math.exp(-((ux * ux + (uy + 0.12) * (uy + 0.12)) * 5.2));
  r += 16 * radialGlow;
  g += 38 * radialGlow;
  b += 62 * radialGlow;

  const cardAlpha = Math.min(1, Math.max(0, (-dCard + 0.002) / 0.004));
  let col = [r, g, b, cardAlpha];

  // 内侧 1px 玻璃高光描边
  const dBorder = Math.abs(dCard + 0.006);
  if (dBorder < 0.0055) {
    const ba = (1 - dBorder / 0.0055) * 0.16 * cardAlpha;
    col = blend(col[0], col[1], col[2], col[3], 255, 255, 255, ba);
  }

  // 六边形天青色描边 (#38BDF8)
  const dHex = distPolyOutline(ux, uy, hexPts);
  if (dHex < hexStrokeHalf + 0.004) {
    const ha = Math.min(1, Math.max(0, (hexStrokeHalf + 0.004 - dHex) / 0.004)) * 0.88;
    col = blend(col[0], col[1], col[2], col[3], 56, 189, 248, ha);
  }

  // 几何 A 实体 (#F8FAFC)
  if (pointInPoly(ux, uy, letterAPts)) {
    col = blend(col[0], col[1], col[2], col[3], 248, 250, 252, 0.98);
  }

  // 翡翠圆点核心 (#10B981)
  const dDot = Math.hypot(ux - dotX, uy - dotY) - dotR;
  if (dDot < 0.003) {
    const da = Math.min(1, Math.max(0, (-dDot + 0.003) / 0.003));
    col = blend(col[0], col[1], col[2], col[3], 16, 185, 129, da);
  }

  return col;
}

fs.mkdirSync(path.dirname(outPath), { recursive: true });
const rgba = Buffer.alloc(SIZE * SIZE * 4);

for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    let sr = 0;
    let sg = 0;
    let sb = 0;
    let sa = 0;
    for (let sy = 0; sy < SS; sy++) {
      for (let sx = 0; sx < SS; sx++) {
        const px = (x + (sx + 0.5) / SS) / SIZE - 0.5;
        const py = (y + (sy + 0.5) / SS) / SIZE - 0.5;
        const [r, g, b, a] = sampleColor(px, py);
        sr += r * a;
        sg += g * a;
        sb += b * a;
        sa += a;
      }
    }
    const n = SS * SS;
    const outA = sa / n;
    const idx = (y * SIZE + x) * 4;
    if (outA > 0) {
      rgba[idx] = Math.round(Math.min(255, sr / sa));
      rgba[idx + 1] = Math.round(Math.min(255, sg / sa));
      rgba[idx + 2] = Math.round(Math.min(255, sb / sa));
      rgba[idx + 3] = Math.round(Math.min(255, outA * 255));
    }
  }
}

const png = encodePngRgba(SIZE, SIZE, rgba);
fs.writeFileSync(outPath, png);
console.log(`[icon] 已生成 1024x1024 高清应用图标: ${outPath} (${(png.length / 1024).toFixed(1)} KB)`);
