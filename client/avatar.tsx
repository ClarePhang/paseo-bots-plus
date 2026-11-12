// 移植自上游 oliexe/paseo-bots@0.2.0 shared/avatar.ts + shared/pixel.ts（所需子集）
// + client/Avatar.tsx 的 Avatar/PixelSprite（MIT，登记于 THIRD_PARTY_NOTICES §1）。
// 适配本仓：
// - shared/pixel 打平为本文件内的「pixel 基元」段（本仓 client/pixel/ 是 agent-lobby 快照、
//   已独立登记，不复用其 API；避免第二套约定时引用混淆）。
// - AvatarProps 以 shared/bot-schema avatarSchema 的输出类型为准（seed/palette/shape/imageUrl）。
// - 主题暗色判定 SDK 面缺失（PluginTheme 无 dark 标志）→ dark 走显式 prop，缺省 false（浅色粉底）；
//   调用方统一用 controls/native 的 nativeTokens(colors).dark（surface0 亮度判定，WeakMap 缓存）。
//   vendor 的 AvatarTheme context 与 TeamLogo（依赖 groups/team-logo 模块）本仓无消费方，不移植。
// - 删除本仓未用的 spriteAvatar/grayscaleAvatar/SPLASH_LINEUP/randomSeed（保持最小面）。
// 禁 DOM：react-native 原语；确定性与上游一致（同 seed+palette 出同图）。
import { memo, useEffect, useMemo, useState } from "react";
import { Image, View } from "react-native";
import type { z } from "zod";
import type { avatarSchema } from "../shared/bot-schema.ts";

// ------------------------------------------------------------------ pixel 基元（vendor shared/pixel.ts 子集）

/** A horizontal run of same-coloured pixels; null colour is transparent. */
interface PixelRun {
  x: number;
  width: number;
  color: string | null;
}

/** Run-length encodes rows of pixel colours, top to bottom. */
function toRuns(colors: readonly (readonly (string | null)[])[]): PixelRun[][] {
  return colors.map((line) => {
    const runs: PixelRun[] = [];
    line.forEach((color, x) => {
      const last = runs[runs.length - 1];
      if (last && last.color === color) last.width++;
      else runs.push({ x, width: 1, color });
    });
    return runs;
  });
}

function hslToHex(h: number, s: number, l: number): string {
  const hue = ((h % 360) + 360) % 360;
  const sat = Math.max(0, Math.min(100, s)) / 100;
  const light = Math.max(0, Math.min(100, l)) / 100;
  const k = (n: number) => (n + hue / 30) % 12;
  const a = sat * Math.min(light, 1 - light);
  const f = (n: number) => light - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const hex = (x: number) => Math.round(x * 255).toString(16).padStart(2, "0");
  return `#${hex(f(0))}${hex(f(8))}${hex(f(4))}`;
}

/** Moves a hue toward a target by `amount` degrees the short way round. */
function shiftHue(h: number, target: number, amount: number): number {
  const delta = ((target - h + 540) % 360) - 180;
  return h + Math.sign(delta) * Math.min(Math.abs(delta), amount);
}

interface PaletteDef {
  h: number;
  s: number;
  l: number;
  /** A dark "night" backdrop instead of a pastel one. */
  night?: boolean;
}

// Soft, cute bodies. Shadows lean toward blue-violet and highlights toward yellow.
const PALETTE_DEFS: readonly PaletteDef[] = [
  { h: 150, s: 55, l: 70 }, // mint
  { h: 22, s: 90, l: 76 }, // peach
  { h: 258, s: 70, l: 80 }, // lavender
  { h: 205, s: 80, l: 74 }, // sky
  { h: 46, s: 90, l: 70 }, // butter
  { h: 335, s: 80, l: 80 }, // pink
  { h: 28, s: 50, l: 62 }, // caramel
  { h: 220, s: 14, l: 82 }, // cloud
  { h: 6, s: 85, l: 74 }, // coral
  { h: 176, s: 50, l: 60 }, // teal
  { h: 285, s: 55, l: 76, night: true }, // lilac on night
  { h: 215, s: 70, l: 72, night: true }, // blue on night
];

interface Palette {
  outline: string;
  deep: string;
  shade: string;
  body: string;
  light: string;
  highlight: string;
  belly: string;
  background: string;
}

function buildPalette({ h, s, l, night }: PaletteDef): Palette {
  return {
    outline: hslToHex(shiftHue(h, 260, 25), Math.min(s, 45), 24),
    deep: hslToHex(shiftHue(h, 250, 18), s * 0.8, l - 19),
    shade: hslToHex(shiftHue(h, 250, 10), s * 0.9, l - 9),
    body: hslToHex(h, s, l),
    light: hslToHex(shiftHue(h, 55, 8), s, Math.min(l + 8, 92)),
    highlight: hslToHex(shiftHue(h, 55, 10), Math.max(s - 25, 10), Math.min(l + 20, 97)),
    belly: hslToHex(shiftHue(h, 55, 10), Math.max(s - 20, 10), Math.min(l + 13, 94)),
    background: night ? hslToHex(232, 35, 16) : hslToHex(shiftHue(h, 55, 25), 70, 93),
  };
}

const PALETTES: readonly Palette[] = PALETTE_DEFS.map(buildPalette);

/** 色板数量（avatar-editor 的色板选项 0..N-1 与此一致）。 */
export const PALETTE_COUNT = PALETTES.length;

function hash(seed: string): number {
  // FNV-1a
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function rng(seed: string): () => number {
  // mulberry32
  let a = hash(seed);
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(next: () => number, items: readonly T[]): T {
  return items[Math.floor(next() * items.length)]!;
}

function hexRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function luminance(hex: string): number {
  const [r, g, b] = hexRgb(hex);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/** `weight` of `a` blended with `b`, as #rrggbb. */
function blend(a: string, b: string, weight: number): string {
  const x = hexRgb(a);
  const y = hexRgb(b);
  return "#" + x.map((channel, i) => Math.round(channel * weight + y[i]! * (1 - weight)).toString(16).padStart(2, "0")).join("");
}

/** Dark-theme background: a quiet tint of the body over near-black. Night palettes are already dark. */
const DARK_BASE = "#121416";
function darkBackground(palette: { body: string; background: string }): string {
  return luminance(palette.background) < 0.5 ? palette.background : blend(palette.body, DARK_BASE, 0.24);
}

// ------------------------------------------------------------------ 生成器（vendor shared/avatar.ts 原文）

export const SPRITE_SIZE = 24;
const CENTER = SPRITE_SIZE / 2;

// ------------------------------------------------------------------ silhouettes

/** Mask legend: "." empty, "#" body, "a" accent (inner ears, feet, antenna). */
interface BodyDef {
  /** Left halves (12 columns) keyed by row; mirrored to 24 columns. */
  rows: Record<number, string>;
  /** Left eye's left column; the right eye mirrors it. */
  eyeX: number;
  eyeY: number;
  mouthY: number;
  blushY: number;
  /** Row where accessories sit. */
  top: number;
  accessories: AccessoryName[];
  /** Lighter belly or muzzle: centre row and radii. */
  patch?: { y: number; rx: number; ry: number };
  accent: "pink" | "orange" | "seeded";
  mouths?: MouthName[];
  eyes?: EyeName[];
}

const BODIES = {
  slime: {
    rows: {
      5: "........####",
      6: "......######",
      7: ".....#######",
      8: "....########",
      9: "...#########",
      10: "...#########",
      11: "..##########",
      12: "..##########",
      13: "..##########",
      14: ".###########",
      15: ".###########",
      16: ".###########",
      17: ".###########",
      18: ".###########",
      19: ".###########",
      20: "..##########",
    },
    eyeX: 7,
    eyeY: 11,
    mouthY: 15,
    blushY: 14,
    top: 5,
    accessories: ["sprout", "bow", "flower", "crown"],
    accent: "pink",
  },
  cat: {
    rows: {
      2: "...#........",
      3: "...##.......",
      4: "...#a#......",
      5: "...#aa#.....",
      6: "...#aaa#####",
      7: "...#########",
      8: "..##########",
      9: "..##########",
      10: ".###########",
      11: ".###########",
      12: ".###########",
      13: ".###########",
      14: ".###########",
      15: ".###########",
      16: "..##########",
      17: "..##########",
      18: "...#########",
      19: "....########",
      20: "......######",
    },
    eyeX: 6,
    eyeY: 11,
    mouthY: 15,
    blushY: 14,
    top: 6,
    accessories: ["bow", "flower"],
    patch: { y: 16, rx: 3.5, ry: 1.8 },
    accent: "pink",
    mouths: ["cat", "cat", "smile", "open", "tiny"],
  },
  bunny: {
    rows: {
      1: "....##......",
      2: "...####.....",
      3: "...#aa#.....",
      4: "...#aa#.....",
      5: "...#aa#.....",
      6: "...#aa#.....",
      7: "...#aa#.....",
      8: "....##......",
      9: "....########",
      10: "..##########",
      11: ".###########",
      12: ".###########",
      13: ".###########",
      14: ".###########",
      15: ".###########",
      16: ".###########",
      17: ".###########",
      18: "..##########",
      19: "..##########",
      20: "...#########",
      21: ".....#######",
    },
    eyeX: 6,
    eyeY: 13,
    mouthY: 17,
    blushY: 16,
    top: 9,
    accessories: ["bow", "flower"],
    patch: { y: 18, rx: 3.5, ry: 1.8 },
    accent: "pink",
  },
  bear: {
    rows: {
      2: "..####......",
      3: ".#aaaa#.....",
      4: ".#aa########",
      5: ".###########",
      6: ".###########",
      7: ".###########",
      8: ".###########",
      9: ".###########",
      10: ".###########",
      11: ".###########",
      12: ".###########",
      13: ".###########",
      14: ".###########",
      15: "..##########",
      16: "..##########",
      17: "...#########",
      18: "....########",
      19: "......######",
    },
    eyeX: 5,
    eyeY: 9,
    mouthY: 14,
    blushY: 12,
    top: 4,
    accessories: ["bow", "flower", "crown"],
    patch: { y: 14.5, rx: 4.2, ry: 2.6 },
    accent: "pink",
    mouths: ["smile", "tiny", "open", "cat"],
  },
  frog: {
    rows: {
      5: "...###......",
      6: "..#####.....",
      7: "..#####.....",
      8: "..##########",
      9: ".###########",
      10: ".###########",
      11: ".###########",
      12: ".###########",
      13: ".###########",
      14: ".###########",
      15: "..##########",
      16: "..##########",
      17: "...#########",
      18: ".....#######",
    },
    eyeX: 3,
    eyeY: 6,
    mouthY: 11,
    blushY: 10,
    top: 8,
    accessories: ["crown", "flower"],
    patch: { y: 15.5, rx: 5.5, ry: 2 },
    accent: "pink",
    mouths: ["wide", "wide", "smile", "open"],
    eyes: ["round", "big", "dot", "happy"],
  },
  chick: {
    rows: {
      1: "..........#.",
      2: "...........#",
      3: "........####",
      4: "......######",
      5: ".....#######",
      6: "....########",
      7: "...#########",
      8: "...#########",
      9: "..##########",
      10: "..##########",
      11: "..##########",
      12: ".###########",
      13: ".###########",
      14: ".###########",
      15: ".###########",
      16: ".###########",
      17: "..##########",
      18: "..##########",
      19: "...#########",
      20: ".....#######",
      21: ".......aa...",
    },
    eyeX: 7,
    eyeY: 10,
    mouthY: 13,
    blushY: 13,
    top: 3,
    accessories: ["flower", "bow"],
    patch: { y: 17, rx: 4.5, ry: 2.2 },
    accent: "orange",
    mouths: ["beak"],
  },
  ghost: {
    rows: {
      3: "........####",
      4: "......######",
      5: ".....#######",
      6: "....########",
      7: "...#########",
      8: "...#########",
      9: "..##########",
      10: "..##########",
      11: "..##########",
      12: ".###########",
      13: ".###########",
      14: "..##########",
      15: "..##########",
      16: "..##########",
      17: "..##########",
      18: "..##########",
      19: "..##########",
      20: "..####...###",
      21: "...##.....##",
    },
    eyeX: 7,
    eyeY: 9,
    mouthY: 13,
    blushY: 12,
    top: 3,
    accessories: ["bow", "crown", "flower"],
    accent: "pink",
    mouths: ["ooh", "smile", "open", "tiny"],
  },
  robot: {
    rows: {
      1: "...........a",
      2: "...........a",
      3: "...........#",
      4: "...#########",
      5: "..##########",
      6: "..##########",
      7: "..##########",
      8: "..##########",
      9: ".a##########",
      10: ".a##########",
      11: ".a##########",
      12: "..##########",
      13: "..##########",
      14: "..##########",
      15: "..##########",
      16: "...#########",
      17: ".......#####",
      18: ".....#######",
      19: "....######aa",
      20: "....########",
      21: "....########",
    },
    eyeX: 6,
    eyeY: 8,
    mouthY: 12,
    blushY: 11,
    top: 4,
    accessories: [],
    accent: "seeded",
    mouths: ["smile", "tiny", "open", "wide"],
    eyes: ["big", "round", "tall", "happy", "wink"],
  },
} satisfies Record<string, BodyDef>;

export type SpriteName = keyof typeof BODIES;
export const SPRITE_NAMES = Object.keys(BODIES) as SpriteName[];

// ------------------------------------------------------------------ faces

/** Legend: e eye, w shine, W soft glint. Both eyes use the same drawing so the shine sits top-left on each. */
const EYES = {
  round: ["we", "ee", "ee"],
  big: ["wee", "eee", "eeW"],
  tall: ["we", "ee", "ee", "eW"],
  happy: [".e.", "e.e"],
  dot: ["we", "ee"],
  wink: ["we", "ee", "ee"],
} as const;
type EyeName = keyof typeof EYES;
const DEFAULT_EYES: EyeName[] = ["round", "round", "big", "big", "tall", "happy", "happy", "dot", "wink"];

/** Legend: m mouth, t tongue, k beak, K beak shade. */
const MOUTHS = {
  smile: ["m..m", ".mm."],
  cat: ["m.mm.m", ".m..m."],
  open: ["mmmm", "mttm", ".mm."],
  tiny: ["mm"],
  ooh: [".mm.", "m..m", ".mm."],
  wide: ["m......m", ".mmmmmm."],
  beak: ["kkkk", ".KK."],
} as const;
type MouthName = keyof typeof MOUTHS;
const DEFAULT_MOUTHS: MouthName[] = ["smile", "smile", "cat", "open", "tiny", "ooh"];

// ------------------------------------------------------------------ accessories

/** Legend: G leaf, g leaf shade, r ribbon, R ribbon shade, p petal, y gold, Y gold shade. */
const ACCESSORIES = {
  sprout: { art: ["GG.GG", ".GgG.", "..g.."], place: "top" },
  bow: { art: ["rr.rr", "rRRRr", "rr.rr"], place: "side" },
  flower: { art: [".p.", "pyp", ".p."], place: "side" },
  crown: { art: ["y.y.y", "yyyyy", "YYYYY"], place: "top" },
} as const;
type AccessoryName = keyof typeof ACCESSORIES;

// ------------------------------------------------------------------ colour

const ACCENT_HUES = [345, 20, 48, 140, 190, 230, 285];
const FIXED = {
  eye: "#2B2438",
  shine: "#FFFFFF",
  glint: "#CFC8E8",
  mouth: "#4A2A3C",
  tongue: "#FF7F9C",
  blush: "#FF8FAB",
  pink: "#FFB3C7",
  pinkShade: "#F08BA6",
  orange: "#FFB347",
  orangeShade: "#E8892B",
  leaf: "#7CD67C",
  leafShade: "#3E9A4E",
  ribbon: "#FF6FA0",
  ribbonShade: "#D94A7C",
  petal: "#FFFFFF",
  gold: "#FFD54A",
  goldShade: "#E0A82E",
};

// ------------------------------------------------------------------ output

/** A horizontal run of same-coloured pixels; null colour is transparent. */
export interface PixelAvatar {
  sprite: SpriteName;
  background: string;
  body: string;
  /** Runs per row, top to bottom. */
  rows: PixelRun[][];
}

interface Traits {
  sprite: SpriteName;
  palette: Palette;
  accent: string;
  accentShade: string;
  eyes: EyeName;
  mouth: MouthName;
  blush: boolean;
  accessory: AccessoryName | null;
}

type Cell = { kind: "empty" } | { kind: "body" } | { kind: "accent" } | { kind: "paint"; color: string };

function draw(traits: Traits): PixelAvatar {
  const body: BodyDef = BODIES[traits.sprite];
  const grid: Cell[][] = Array.from({ length: SPRITE_SIZE }, () => Array.from({ length: SPRITE_SIZE }, (): Cell => ({ kind: "empty" })));
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < SPRITE_SIZE && y < SPRITE_SIZE;
  const kindAt = (x: number, y: number) => (inside(x, y) ? grid[y]![x]!.kind : "empty");
  const solid = (x: number, y: number) => kindAt(x, y) !== "empty";

  // Silhouette, mirrored.
  for (const [rowKey, half] of Object.entries(body.rows)) {
    const y = Number(rowKey);
    const full = half + half.split("").reverse().join("");
    for (let x = 0; x < SPRITE_SIZE; x++) {
      if (full[x] === "#") grid[y]![x] = { kind: "body" };
      else if (full[x] === "a") grid[y]![x] = { kind: "accent" };
    }
  }

  // Accessory, placed before outlining so it gets an outline too.
  if (traits.accessory) {
    const { art, place } = ACCESSORIES[traits.accessory];
    const width = art[0]!.length;
    const originX = place === "top" ? CENTER - Math.ceil(width / 2) : CENTER + 3;
    const originY = place === "top" ? body.top - art.length : body.top - 1;
    const paints: Record<string, string> = {
      G: FIXED.leaf,
      g: FIXED.leafShade,
      r: FIXED.ribbon,
      R: FIXED.ribbonShade,
      p: FIXED.petal,
      y: FIXED.gold,
      Y: FIXED.goldShade,
    };
    art.forEach((line, dy) =>
      line.split("").forEach((char, dx) => {
        const color = paints[char];
        if (color && inside(originX + dx, originY + dy)) grid[originY + dy]![originX + dx] = { kind: "paint", color };
      }),
    );
  }

  let minY = SPRITE_SIZE;
  let maxY = 0;
  grid.forEach((line, y) => {
    if (line.some((cell) => cell.kind === "body")) {
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
  });
  const midY = (minY + maxY) / 2;

  // Shading, lit from the top-left.
  const { palette } = traits;
  const colors: (string | null)[][] = grid.map((line, y) =>
    line.map((cell, x) => {
      if (cell.kind === "empty") return null;
      if (cell.kind === "paint") return cell.color;
      if (cell.kind === "accent") return !solid(x, y + 1) || !solid(x + 1, y) ? traits.accentShade : traits.accent;
      const bottom = !solid(x, y + 1);
      if (bottom && y >= midY) return palette.deep;
      if (bottom || !solid(x + 1, y) || (y >= midY && !solid(x, y + 2))) return palette.shade;
      if (!solid(x, y - 1) || !solid(x - 1, y)) return palette.light;
      if (body.patch) {
        const dx = (x + 0.5 - CENTER) / body.patch.rx;
        const dy = (y - body.patch.y) / body.patch.ry;
        if (dx * dx + dy * dy <= 1) return palette.belly;
      }
      return palette.body;
    }),
  );

  // Specular highlight: a small cluster near the top-left of the head.
  for (let y = minY + 1; y < maxY; y++) {
    const line = grid[y]!;
    if (line.filter((cell) => cell.kind === "body").length < 10) continue;
    const hx = line.findIndex((cell) => cell.kind === "body") + 2;
    for (const [sx, sy] of [
      [hx, y + 1],
      [hx + 1, y + 1],
      [hx, y + 2],
    ] as const) {
      if (kindAt(sx, sy) === "body" && solid(sx, sy - 1) && solid(sx - 1, sy)) colors[sy]![sx] = palette.highlight;
    }
    break;
  }

  // Face, painted only onto the body.
  const paintFace = (art: readonly string[], originX: number, originY: number, map: Record<string, string>) =>
    art.forEach((line, dy) =>
      line.split("").forEach((char, dx) => {
        const color = map[char];
        const px = originX + dx;
        const py = originY + dy;
        if (color && inside(px, py) && grid[py]![px]!.kind === "body") colors[py]![px] = color;
      }),
    );
  const eyeMap = { e: FIXED.eye, w: FIXED.shine, W: FIXED.glint };
  const rightArt = EYES[traits.eyes];
  const leftArt = traits.eyes === "wink" ? EYES.happy : rightArt;
  const eyeWidth = rightArt[0]!.length;
  const leftX = body.eyeX;
  const rightX = SPRITE_SIZE - body.eyeX - eyeWidth;
  paintFace(leftArt, leftX + eyeWidth - leftArt[0]!.length, body.eyeY + rightArt.length - leftArt.length, eyeMap);
  paintFace(rightArt, rightX, body.eyeY, eyeMap);

  const mouth = MOUTHS[traits.mouth];
  paintFace(mouth, Math.floor(CENTER - mouth[0]!.length / 2), body.mouthY, { m: FIXED.mouth, t: FIXED.tongue, k: FIXED.orange, K: FIXED.orangeShade });

  if (traits.blush) {
    paintFace(["cc"], leftX - 1, body.blushY, { c: FIXED.blush });
    paintFace(["cc"], rightX + eyeWidth - 1, body.blushY, { c: FIXED.blush });
  }

  // Outline: every empty pixel touching the shape.
  grid.forEach((line, y) =>
    line.forEach((cell, x) => {
      if (cell.kind === "empty" && (solid(x + 1, y) || solid(x - 1, y) || solid(x, y + 1) || solid(x, y - 1))) colors[y]![x] = palette.outline;
    }),
  );

  return { sprite: traits.sprite, background: palette.background, body: palette.body, rows: toRuns(colors) };
}

function traitsFor(sprite: SpriteName, palette: Palette, accentHue: number, next: () => number): Traits {
  const body: BodyDef = BODIES[sprite];
  const accent =
    body.accent === "orange"
      ? { accent: FIXED.orange, accentShade: FIXED.orangeShade }
      : body.accent === "pink"
        ? { accent: FIXED.pink, accentShade: FIXED.pinkShade }
        : { accent: hslToHex(accentHue, 85, 72), accentShade: hslToHex(shiftHue(accentHue, 250, 14), 80, 58) };
  const eyes = pick(next, body.eyes ?? DEFAULT_EYES);
  const mouth = pick(next, body.mouths ?? DEFAULT_MOUTHS);
  const blush = next() < 0.75;
  const accessory = next() < 0.45 && body.accessories.length > 0 ? pick(next, body.accessories) : null;
  return { sprite, palette, ...accent, eyes, mouth, blush, accessory };
}

// ------------------------------------------------------------------ public API

export interface AvatarOptions {
  /** Drawn on a dark theme: pastel backgrounds become a deep tint of the body colour so they don't glare. */
  dark?: boolean;
}

function withTheme(avatar: PixelAvatar, palette: Palette, options: AvatarOptions): PixelAvatar {
  return options.dark ? { ...avatar, background: darkBackground(palette) } : avatar;
}

export function pixelAvatar(seed: string, palette: number | null = null, options: AvatarOptions = {}): PixelAvatar {
  const next = rng(seed);
  const sprite = pick(next, SPRITE_NAMES);
  const seeded = pick(next, PALETTES);
  const colors = palette === null ? seeded : PALETTES[((palette % PALETTES.length) + PALETTES.length) % PALETTES.length]!;
  const accentHue = pick(next, ACCENT_HUES);
  return withTheme(draw(traitsFor(sprite, colors, accentHue, next)), colors, options);
}

// ------------------------------------------------------------------ 渲染组件（vendor client/Avatar.tsx 子集）

/** bot.avatar 字段结构（= shared/bot-schema avatarSchema 的 z.input 侧——bots.list 投影经
 * SDK RpcOutput 是 z.input，default 字段可缺省；渲染侧 ?? 兜底，bots.get 全量同样兼容）。 */
type AvatarSpec = z.input<typeof avatarSchema>;

function radiusFor(shape: AvatarSpec["shape"], size: number): number {
  return shape === "square" ? size * 0.12 : shape === "rounded" ? size * 0.28 : size / 2;
}

/**
 * bot 头像渲染：imageUrl 优先（加载失败回退 seed sprite——R 批 ④c，失败态随 imageUrl
 * 变更复位）；否则确定性 seed sprite。`dark` 由调用方按主题明暗传入（PluginTheme 无
 * 明暗字段；调用方用 controls/native 的 nativeTokens(colors).dark，即 surface0 亮度判定）。
 */
export function Avatar({ avatar, size, dark = false }: { avatar: AvatarSpec; size: number; dark?: boolean }) {
  const palette = avatar.palette ?? null;
  const sprite = useMemo(() => pixelAvatar(avatar.seed, palette, { dark }), [avatar.seed, palette, dark]);
  const radius = radiusFor(avatar.shape, size);
  // R 批 ④c：imageUrl 加载失败 → 回退 seed sprite；换链接（含清除）时重试。
  const [imageFailed, setImageFailed] = useState(false);
  useEffect(() => {
    setImageFailed(false);
  }, [avatar.imageUrl]);
  if (avatar.imageUrl && !imageFailed) {
    return (
      <Image
        accessibilityIgnoresInvertColors
        source={{ uri: avatar.imageUrl }}
        style={{ width: size, height: size, borderRadius: radius }}
        onError={() => setImageFailed(true)}
      />
    );
  }
  return <PixelSprite sprite={sprite} size={size} radius={radius} />;
}

/**
 * Draws a generated sprite: one View per same-coloured run on a rounded background. Avatars
 * sit inset in their frame except when small; `inset` false fills it (team logos).
 * R 批 ④b：memo 化——位图（sprite 对象引用）与尺寸原语均不变时不重渲染（列表滚动/轮询
 * 重排不再逐帧重建像素行）；sprite 由 Avatar 侧 useMemo 按 seed/palette/dark 稳定持有。
 */
export const PixelSprite = memo(function PixelSprite({
  sprite,
  size,
  radius = size / 2,
  grid = SPRITE_SIZE,
  inset = true,
}: {
  sprite: PixelAvatar;
  size: number;
  radius?: number;
  grid?: number;
  inset?: boolean;
}) {
  // Small avatars (list rows) use the full frame so each sprite pixel stays about one point.
  const inner = !inset || size <= 24 ? size : size * 0.82;
  const pixel = inner / grid;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size, borderRadius: radius, backgroundColor: sprite.background, alignItems: "center", justifyContent: "center", overflow: "hidden" }}
    >
      <View style={{ width: inner, height: inner }}>
        {sprite.rows.map((runs, y) =>
          runs.map((run) =>
            run.color ? (
              <View
                key={`${y}-${run.x}`}
                style={{
                  position: "absolute",
                  left: run.x * pixel,
                  top: y * pixel,
                  // Overlap by a hair so fractional pixel sizes don't leave seams.
                  width: run.width * pixel + 0.3,
                  height: pixel + 0.3,
                  backgroundColor: run.color,
                }}
              />
            ) : null,
          ),
        )}
      </View>
    </View>
  );
});
