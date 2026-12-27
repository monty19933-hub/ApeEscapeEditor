/**
 * Pictures for random land (project/…, docs/re/land.md): 64 × 64 pixels with 16 colours, as every
 * ground and wall picture of the game is. Some are taken as they are, others are put together
 * from two of them, such as the ragged edge between grass and sand.
 */
import { Vram } from '../formats/texturePack.js';

export const SIDE = 64;
/** A picture as it lies in video memory: 16 words a row, and its palette. */
export interface Tile { words: Uint16Array; clut: Uint16Array }
/** Pixels as 15-bit colours of the PlayStation (bit 15 = may be see-through). */
type Pixels = Uint16Array;

/** Where a picture is: texture page and palette as in a polygon, and its corner on the page. */
export interface PictureAt { tpage: number; clut: number; u: number; v: number }

export function readPixels(vram: Vram, at: PictureAt): Pixels {
  const depth = Math.min(2, (at.tpage >> 7) & 3), px = (at.tpage & 15) * 64, py = ((at.tpage >> 4) & 1) * 256;
  const word = (x: number, y: number) => vram.words[(y & 511) * 1024 + (x & 1023)];
  const cx = (at.clut & 63) * 16, cy = (at.clut >> 6) & 511;
  const out = new Uint16Array(SIDE * SIDE);
  for (let y = 0; y < SIDE; y++) {
    for (let x = 0; x < SIDE; x++) {
      const u = at.u + x, v = at.v + y;
      if (depth === 2) { out[y * SIDE + x] = word(px + u, py + v); continue; }
      const bits = depth ? 8 : 4, per = depth ? 2 : 4;
      const i = (word(px + Math.floor(u / per), py + v) >> ((u % per) * bits)) & (depth ? 255 : 15);
      out[y * SIDE + x] = word(cx + i, cy);
    }
  }
  return out;
}

const rgb = (c: number): [number, number, number] => [c & 31, (c >> 5) & 31, (c >> 10) & 31];
const join = (r: number, g: number, b: number) => r | (g << 5) | (b << 10);

/** Give the pixels a palette of at most 16 colours. */
export function toTile(pixels: Pixels): Tile {
  const count = new Map<number, number>();
  for (const p of pixels) count.set(p, (count.get(p) ?? 0) + 1);
  let palette = [...count.keys()];
  if (palette.length > 16) palette = fewer([...count]);
  const near = new Map<number, number>();
  const index = (p: number) => {
    let i = near.get(p);
    if (i !== undefined) return i;
    i = palette.indexOf(p);
    if (i < 0) {
      let best = Infinity;
      palette.forEach((q, k) => { const d = distance(rgb(p), rgb(q)); if (d < best) { best = d; i = k; } });
    }
    near.set(p, i!);
    return i!;
  };
  const words = new Uint16Array(16 * SIDE);
  pixels.forEach((p, k) => { words[k >> 2] |= index(p) << ((k & 3) * 4); });
  const clut = new Uint16Array(16);
  palette.forEach((c, i) => { clut[i] = c; });
  return { words, clut };
}

const distance = (a: number[], b: number[]) => 2 * (a[0] - b[0]) ** 2 + 4 * (a[1] - b[1]) ** 2 + 3 * (a[2] - b[2]) ** 2;

/** 16 colours for many: boxes of colours cut in half, then moved to the middle of what they stand for. */
function fewer(colours: [number, number][]): number[] {
  type Box = { c: [number, number, number]; n: number; see: number }[];
  let boxes: Box[] = [colours.map(([p, n]) => ({ c: rgb(p), n, see: p & 0x8000 }))];
  const spread = (b: Box) => {
    let best = 0, axis = 0;
    for (const k of [0, 1, 2]) {
      const vs = b.map((x) => x.c[k]), s = (Math.max(...vs) - Math.min(...vs)) * [2, 3, 2][k];
      if (s > best) { best = s; axis = k; }
    }
    return { size: best * Math.sqrt(b.reduce((s, x) => s + x.n, 0)), axis };
  };
  while (boxes.length < 16) {
    const at = boxes.map((b, i) => ({ i, ...spread(b), many: b.length > 1 })).filter((x) => x.many && x.size > 0).sort((a, b) => b.size - a.size || a.i - b.i)[0];
    if (!at) break;
    const b = [...boxes[at.i]].sort((p, q) => p.c[at.axis] - q.c[at.axis] || distance(p.c, [0, 0, 0]) - distance(q.c, [0, 0, 0]));
    const half = b.reduce((s, x) => s + x.n, 0) / 2;
    let n = 0, cut = 0;
    while (cut < b.length - 1 && n + b[cut].n / 2 < half) n += b[cut++].n;
    cut = Math.max(1, cut);
    boxes.splice(at.i, 1, b.slice(0, cut), b.slice(cut));
  }
  const mean = (b: Box): [number, number, number] => {
    const n = b.reduce((s, x) => s + x.n, 0) || 1;
    return [0, 1, 2].map((k) => b.reduce((s, x) => s + x.c[k] * x.n, 0) / n) as [number, number, number];
  };
  let mids = boxes.map(mean);
  const all = boxes.flat();
  for (let round = 0; round < 6; round++) {
    boxes = mids.map(() => []);
    for (const x of all) {
      let best = Infinity, at = 0;
      mids.forEach((m, i) => { const d = distance(x.c, m); if (d < best) { best = d; at = i; } });
      boxes[at].push(x);
    }
    mids = boxes.map((b, i) => (b.length ? mean(b) : mids[i]));
  }
  const see = all.every((x) => x.see) ? 0x8000 : 0;
  return mids.map((m) => solid(join(Math.round(m[0]), Math.round(m[1]), Math.round(m[2]))) | see);
}

/** Pure black without its top bit is a hole in the picture. */
const solid = (c: number) => (c & 0x7fff) === 0 ? 0x8000 : c;
const shaded = (c: number, f: number) => {
  const [r, g, b] = rgb(c);
  return solid(join(...([r, g, b].map((x) => Math.max(0, Math.min(31, Math.round(x * f)))) as [number, number, number])) | (c & 0x8000));
};

/** A smooth wave that repeats after `period`, between −1 and 1, different for each seed. */
function wave(seed: number, period = SIDE): (x: number) => number {
  const parts = [1, 2, 3, 5, 8].map((k, i) => ({ k, a: 1 / (i + 1.2), p: (((seed * 7919 + i * 104729) >>> 0) % 628) / 100 }));
  const all = parts.reduce((s, q) => s + q.a, 0);
  return (x) => parts.reduce((s, q) => s + q.a * Math.sin((x / period) * Math.PI * 2 * q.k + q.p), 0) / all;
}

/** The four ways two grounds can meet in a cell; the number is the corners (bit 0: 0,0; 1: 63,0; 2: 0,63; 3: 63,63) that have the second one. */
export const MEETINGS = [0b0001, 0b0011, 0b0111, 0b1001] as const;

/** Two grounds that meet in one cell with a ragged edge. `corners` says where `b` is. */
export function meet(a: Pixels, b: Pixels, corners: number, seed: number): Pixels {
  const out = new Uint16Array(SIDE * SIDE), at = (i: number) => (corners >> i) & 1;
  const wu = wave(seed), wv = wave(seed + 11);
  const field = (x: number, y: number) => {
    const u = x / (SIDE - 1), v = y / (SIDE - 1);
    const f = (at(0) * (1 - u) + at(1) * u) * (1 - v) + (at(2) * (1 - u) + at(3) * u) * v;
    // No waves at the rim, where the next cell has to go on.
    const calm = Math.min(1, 6 * Math.min(u, 1 - u, 0.5)) * Math.min(1, 6 * Math.min(v, 1 - v, 0.5));
    return f - 0.5 + calm * 0.16 * (wu(x + y * 0.4) + wv(y - x * 0.3)) + (((x * 31 + y * 17) * 97) % 13 - 6) * 0.004;
  };
  for (let y = 0; y < SIDE; y++) {
    for (let x = 0; x < SIDE; x++) {
      const k = y * SIDE + x, f = field(x, y);
      // The first ground lies on top of the second one: a line of shade next to it.
      out[k] = solid(f <= 0 ? a[k] : f < 0.05 ? shaded(b[k], 0.72) : b[k]);
    }
  }
  return out;
}

/** The top of a wall: what grows above hangs over it. */
export function overhang(wall: Pixels, top: Pixels, depth: number, seed: number): Pixels {
  const out = wall.slice(), w = wave(seed), fine = wave(seed + 5);
  for (let x = 0; x < SIDE; x++) {
    const end = depth * (1 + 0.45 * w(x)) + 3 * fine(x * 3);
    for (let y = 0; y < SIDE; y++) {
      const k = y * SIDE + x;
      if (y < end) out[k] = shaded(top[k], y > end - 3 ? 0.7 : 0.95);
      else if (y < end + 4) out[k] = shaded(wall[k], 0.6);
    }
  }
  return out.map(solid);
}

/** The top of a built wall: a course of lighter stone. */
export function capped(wall: Pixels, depth: number): Pixels {
  const out = wall.slice();
  for (let x = 0; x < SIDE; x++) {
    for (let y = 0; y < depth + 2; y++) {
      const k = y * SIDE + x;
      out[k] = shaded(wall[k], y < 2 ? 1.5 : y < depth ? 1.25 : 0.45);
    }
  }
  return out.map(solid);
}

/** Mean colour of a picture, 0–255. */
export function meanColour(p: Pixels): [number, number, number] {
  const s = [0, 0, 0];
  for (const c of p) rgb(c).forEach((x, k) => { s[k] += x; });
  return s.map((x) => (x / p.length) * 8) as [number, number, number];
}
