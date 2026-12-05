/** Bots Plus 图标生成器：512×512 truecolor PNG，无依赖（node 内置 zlib）。
 * 设计：蓝→紫对角渐变圆角方底 + 白色极简机器人头（圆眼）+ 天线顶端「+」——"bots plus" 单一母题。
 * 2× 超采样 + 距离场平滑边缘，与生态惯例（trail/superagent：渐变圆角方 + 白色图形）对齐。
 * 运行：node scripts/make-icon.mjs（输出 assets/icon.png）。
 */
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SIZE = 512;
const SS = 2; // 超采样倍数
const N = SIZE * SS;

// --- 调色：三段对角渐变（左上→右下），与生态渐变风协调 ---
const STOPS = [
  [0.0, [59, 130, 246]], // #3B82F6 blue-500
  [0.5, [99, 102, 241]], // #6366F1 indigo-500
  [1.0, [139, 92, 246]], // #8B5CF6 violet-500
];
function grad(x, y) {
  const t = Math.min(1, Math.max(0, (x + y) / (2 * SIZE)));
  let a = STOPS[0], b = STOPS[STOPS.length - 1];
  for (let i = 0; i < STOPS.length - 1; i++) {
    if (t >= STOPS[i][0] && t <= STOPS[i + 1][0]) { a = STOPS[i]; b = STOPS[i + 1]; break; }
  }
  const k = (t - a[0]) / (b[0] - a[0] || 1);
  return [0, 1, 2].map((c) => a[1][c] + (b[1][c] - a[1][c]) * k);
}

// --- 几何：符号距离，负值在形内。坐标均以 512 空间表达，计算时乘 SS ---
function sdRoundRect(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - (hw - r);
  const dy = Math.abs(py - cy) - (hh - r);
  const ox = Math.max(dx, 0), oy = Math.max(dy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(dx, dy), 0) - r;
}
function sdCircle(px, py, cx, cy, r) { return Math.hypot(px - cx, py - cy) - r; }
function sdSeg(px, py, ax, ay, bx, by, r) {
  const vx = bx - ax, vy = by - ay;
  const t = Math.min(1, Math.max(0, ((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy || 1)));
  return Math.hypot(px - (ax + vx * t), py - (ay + vy * t)) - r;
}

const smooth = (d) => Math.min(1, Math.max(0, 0.5 - d * SS * 0.5)); // 1px AA（SS 空间）

// 图形层：cover<1 为背景。返回 [alpha, colorOverride|null]
function glyph(x, y) {
  // 头：圆角矩形 200×150 @ (256,272)，r=44
  const head = sdRoundRect(x, y, 256, 272, 100, 75, 44);
  // 耳（两侧小圆角块）：48×28 @ 头两侧
  const earL = sdRoundRect(x, y, 256 - 108, 272, 24, 15, 10);
  const earR = sdRoundRect(x, y, 256 + 108, 272, 24, 15, 10);
  // 天线杆：从头顶到加号下缘
  const rod = sdSeg(x, y, 256, 197, 256, 168, 7);
  // 「+」：两根圆头杆 @ (256,140)，臂长 34，粗 14
  const plusH = sdSeg(x, y, 256 - 22, 140, 256 + 22, 140, 8.5);
  const plusV = sdSeg(x, y, 256, 140 - 22, 256, 140 + 22, 8.5);
  // 眼睛：r=17 @ (214,268)/(298,268)；嘴：80×12 圆角条 @ (256,318)
  const eyeL = sdCircle(x, y, 214, 268, 17);
  const eyeR = sdCircle(x, y, 298, 268, 17);
  const mouth = sdRoundRect(x, y, 256, 316, 40, 7, 7);

  const white = Math.min(head, earL, earR, rod, plusH, plusV); // 并集（SDF 形内为负）
  const cut = Math.min(eyeL, eyeR, mouth); // 面部挖孔：透出底色
  const aWhite = smooth(white);
  const aCut = smooth(cut);
  if (aWhite <= 0) return [0, null];
  return [aWhite * (1 - aCut), null];
}

// --- 渲染：2× 超采样 → 盒式降采样（按覆盖度累加 alpha，圆角外透明） ---
const acc = new Float64Array(SIZE * SIZE * 3);
const cov = new Float64Array(SIZE * SIZE); // alpha 覆盖度累加，圆角外保持 0
for (let sy = 0; sy < N; sy++) {
  for (let sx = 0; sx < N; sx++) {
    const x = (sx + 0.5) / SS, y = (sy + 0.5) / SS;
    // 底：圆角方 r=112
    const bg = smooth(sdRoundRect(x, y, 256, 256, 256, 256, 112));
    if (bg <= 0) continue;
    const [ga, over] = glyph(x, y);
    const c = grad(x, y);
    const r = over ? over[0] : c[0], g = over ? over[1] : c[1], b = over ? over[2] : c[2];
    const i = ((sy / SS) | 0) * SIZE + ((sx / SS) | 0);
    acc[i * 3] += bg * (ga * 255 + (1 - ga) * r);
    acc[i * 3 + 1] += bg * (ga * 255 + (1 - ga) * g);
    acc[i * 3 + 2] += bg * (ga * 255 + (1 - ga) * b);
    cov[i] += bg;
  }
}
const SSS = SS * SS;
const rgba = Buffer.alloc(SIZE * SIZE * 4);
for (let i = 0; i < SIZE * SIZE; i++) {
  const a = cov[i];
  if (a <= 0) continue; // 圆角外：alpha=0（全透明，避免浅色底出现黑角）
  rgba[i * 4] = Math.round(acc[i * 3] / a); // 未预乘颜色：按覆盖度归一
  rgba[i * 4 + 1] = Math.round(acc[i * 3 + 1] / a);
  rgba[i * 4 + 2] = Math.round(acc[i * 3 + 2] / a);
  rgba[i * 4 + 3] = Math.round((a / SSS) * 255);
}

// --- 最小 truecolor PNG 编码（filter 0 + zlib） ---
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([len, body, crc]);
}
let CRC_TABLE;
function crc32(buf) {
  if (!CRC_TABLE) {
    CRC_TABLE = new Int32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; CRC_TABLE[n] = c; }
  }
  let c = -1;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return ~c;
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0); ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
const raw = Buffer.alloc(SIZE * (SIZE * 4 + 1));
for (let y = 0; y < SIZE; y++) {
  raw[y * (SIZE * 4 + 1)] = 0;
  rgba.copy(raw, y * (SIZE * 4 + 1) + 1, y * SIZE * 4, (y + 1) * SIZE * 4);
}
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);
const outDir = join(dirname(fileURLToPath(import.meta.url)), "..", "assets");
mkdirSync(outDir, { recursive: true });

// --- PNG（栅格版，manifest icon 用） ---
writeFileSync(join(outDir, "icon.png"), png);
console.log(`written ${join(outDir, "icon.png")} (${(png.length / 1024).toFixed(0)}KB)`);

// --- SVG（矢量母版，与 PNG 同几何参数；README/任意尺寸场景用） ---
// 渐变 userSpaceOnUse 对角铺满 512；眼/口用渐变填充复现 PNG 的「挖孔透底」观感。
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <defs>
    <linearGradient id="g" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="512" y2="512">
      <stop offset="0" stop-color="#3B82F6"/>
      <stop offset="0.5" stop-color="#6366F1"/>
      <stop offset="1" stop-color="#8B5CF6"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="112" fill="url(#g)"/>
  <g fill="#FFFFFF" stroke="#FFFFFF" stroke-linecap="round">
    <rect x="156" y="197" width="200" height="150" rx="44" stroke="none"/>
    <rect x="124" y="257" width="48" height="30" rx="10" stroke="none"/>
    <rect x="340" y="257" width="48" height="30" rx="10" stroke="none"/>
    <path d="M256 197 V168" stroke-width="14" fill="none"/>
    <path d="M234 140 H278" stroke-width="17" fill="none"/>
    <path d="M256 118 V162" stroke-width="17" fill="none"/>
  </g>
  <circle cx="214" cy="268" r="17" fill="url(#g)"/>
  <circle cx="298" cy="268" r="17" fill="url(#g)"/>
  <rect x="216" y="309" width="80" height="14" rx="7" fill="url(#g)"/>
</svg>
`;
writeFileSync(join(outDir, "icon.svg"), svg);
console.log(`written ${join(outDir, "icon.svg")} (${(svg.length / 1024).toFixed(1)}KB)`);
