/**
 * The plan of a room with land of its own: a map of 512-unit cells. Heights count upwards from
 * the bottom of the room (game y = −height).
 */
export const CELL = 512;
/** Blocks rise in steps of this. */
export const STEP = 128;
/** Ground heights are kept in steps of this. */
export const FINE = 16;

/** What is in a cell. */
export const enum Kind {
  /** Open ground, following the heights at the corners. */
  ground = 0,
  /** Ground under water or lava. */
  liquid = 1,
  /** Nothing: whoever goes there falls out of the room. */
  empty = 2,
  /** A block with a flat top to walk on. */
  block = 3,
  /** Rock around the room, too high for everyone. */
  rim = 4,
  /** A slope between two heights: from `top` − 256 up to `top`. */
  ramp = 5,
  /** A bridge; what is below it goes on. */
  bridge = 6,
  /** Nothing to see, but nobody gets through (out at sea). */
  fence = 7,
  /** A way into the rock: ground below, rock above (`ceiling`); `top` as for the rock around. */
  cave = 8,
}
/** Directions: towards +z, −x, −z, +x, as the game counts them for slopes. */
export const DIRS: readonly [number, number][] = [[0, 1], [-1, 0], [0, -1], [1, 0]];
/** Cut corners of a block: which half is solid (1–4 = game shapes 0x26–0x29): x+z ≥ 0, x−z ≥ 0, −x−z ≥ 0, z−x ≥ 0. */
export const CUTS: readonly [number, number][] = [[1, 1], [1, -1], [-1, -1], [-1, 1]];

export interface LandPlan {
  w: number;
  h: number;
  /** (w + 1) × (h + 1) heights of the ground, in units. */
  ground: Int16Array;
  kind: Uint8Array;
  /** Height of the top of blocks, slopes, bridges and rim, in steps of 128. */
  top: Uint8Array;
  /** Bits 0–1 direction of a slope or bridge (0 = along z, 1 = along x), or bits 0–2 cut corner of a block; bits 4–5 which picture is on top; bit 6 something stands here; bit 7 path points stay away. */
  look: Uint8Array;
  /** (w + 1) × (h + 1): bit 7 = the second ground; bits 0–6 how much darker, in 1/127. */
  paint: Uint8Array;
  /** Height of the water or lava; 0 = none. */
  liquid: number;
  /** Fall height below which one is lost; 0 = none. */
  pit: number;
  /** Cells where monkeys start (x, z), in order: the first path points. */
  homes: [number, number][];
}

export const BUSY = 0x40, AWAY = 0x80, SECOND = 0x80;
export const cutOf = (look: number) => look & 7;
export const dirOf = (look: number) => look & 3;

/** Next to a cut corner: heights of the ground at the outer corner of the open half, and at the two ends of the cut. */
function openHalf(p: LandPlan, x: number, z: number, cut: number): [number, number, number] {
  const [sx, sz] = CUTS[cut - 1], a = sx > 0 ? 0 : 1, b = sz > 0 ? 0 : 1, at = (i: number, j: number) => p.ground[(z + j) * (p.w + 1) + x + i];
  return [at(a, b), at(1 - a, b), at(a, 1 - b)];
}
/** How far the ground of that half rises on 512. */
export function halfSlope(p: LandPlan, x: number, z: number, cut: number): number {
  const [outer, one, other] = openHalf(p, x, z, cut);
  return Math.hypot(one - outer, other - outer);
}
/**
 * Height of the ground in the middle of a cell. Next to a cut corner it is on the plane of the open half: the corner
 * inside the block, which can be far lower, has no say in it. (It once had: a funnel, too narrow to get out of.)
 */
export function groundMiddle(p: LandPlan, x: number, z: number): number {
  const i = z * p.w + x, cut = p.kind[i] === Kind.block ? cutOf(p.look[i]) : 0;
  if (cut) { const [, one, other] = openHalf(p, x, z, cut); return (one + other) / 2; }
  const a = z * (p.w + 1) + x, b = a + p.w + 1;
  return (p.ground[a] + p.ground[a + 1] + p.ground[b] + p.ground[b + 1]) / 4;
}
export const coverOf = (look: number) => (look >> 4) & 3;

export function emptyPlan(w: number, h: number): LandPlan {
  const n = w * h, c = (w + 1) * (h + 1);
  return { w, h, ground: new Int16Array(c), kind: new Uint8Array(n), top: new Uint8Array(n), look: new Uint8Array(n), paint: new Uint8Array(c), liquid: 0, pit: 0, homes: [] };
}

/** Middle of a cell in the room's own coordinates. */
export const middle = (p: Pick<LandPlan, 'w' | 'h'>, x: number, z: number): [number, number] => [x * CELL - p.w * 256 + 256, z * CELL - p.h * 256 + 256];
/** Cell at a point. */
export const cellAt = (p: Pick<LandPlan, 'w' | 'h'>, x: number, z: number): [number, number] => [Math.floor((x + p.w * 256) / CELL), Math.floor((z + p.h * 256) / CELL)];

/** Height someone stands at in the middle of a cell, or undefined if nobody can. */
export function standing(p: LandPlan, x: number, z: number): number | undefined {
  if (x < 0 || z < 0 || x >= p.w || z >= p.h) return undefined;
  const i = z * p.w + x, a = z * (p.w + 1) + x, b = a + p.w + 1;
  switch (p.kind[i]) {
    case Kind.cave:
    case Kind.ground: return (p.ground[a] + p.ground[a + 1] + p.ground[b] + p.ground[b + 1]) / 4;
    case Kind.block: return cutOf(p.look[i]) ? undefined : p.top[i] * STEP;
    case Kind.bridge: return p.top[i] * STEP;
    case Kind.ramp: return p.top[i] * STEP - 128;
    default: return undefined;
  }
}

/** How high the rock begins above the floor of a cave. */
export function ceiling(p: LandPlan, x: number, z: number): number {
  return Math.ceil((standing(p, x, z)! + 960) / CELL) * CELL;
}

/** Heights of a cell's own surface at its corners (0,0), (1,0), (0,1), (1,1). */
export function corners(p: LandPlan, x: number, z: number): [number, number, number, number] {
  const i = z * p.w + x, a = z * (p.w + 1) + x, b = a + p.w + 1;
  const k = p.kind[i], t = p.top[i] * STEP;
  if (k === Kind.block || k === Kind.rim) return [t, t, t, t];
  if (k === Kind.ramp) {
    const [dx, dz] = DIRS[dirOf(p.look[i])];
    return [[0, 0], [1, 0], [0, 1], [1, 1]].map(([cx, cz]) => (dx * (cx * 2 - 1) + dz * (cz * 2 - 1) > 0 ? t : t - 256)) as [number, number, number, number];
  }
  return [p.ground[a], p.ground[a + 1], p.ground[b], p.ground[b + 1]];
}

const FORMAT = 1;

/** The plan as text for the project file. */
export function packPlan(p: LandPlan): string {
  const out: number[] = [FORMAT, p.w, p.h, p.liquid & 255, p.liquid >> 8, p.pit & 255, p.pit >> 8, p.homes.length];
  for (const [x, z] of p.homes) out.push(x, z);
  const heights = Array.from(p.ground, (g) => Math.round(g / FINE));
  if (heights.some((g) => g < 0 || g > 255)) throw new Error('The ground of a room is too high or too low.');
  for (const part of [heights, p.kind, p.top, p.look, p.paint]) runs(Array.from(part), out);
  let s = '';
  for (const b of out) s += String.fromCharCode(b);
  return btoa(s);
}

export function unpackPlan(text: string): LandPlan {
  const b = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  if (b[0] !== FORMAT) throw new Error('This random level was made with a newer version of the editor.');
  const p = emptyPlan(b[1], b[2]);
  p.liquid = b[3] | (b[4] << 8);
  p.pit = b[5] | (b[6] << 8);
  let at = 8;
  for (let i = 0; i < b[7]; i++, at += 2) p.homes.push([b[at], b[at + 1]]);
  const heights = new Uint8Array(p.ground.length);
  for (const part of [heights, p.kind, p.top, p.look, p.paint]) at = unruns(b, at, part);
  heights.forEach((g, i) => { p.ground[i] = g * FINE; });
  return p;
}

/** Runs of equal bytes: n < 128 = n + 1 bytes as they are, else (n − 126) times the next one. */
function runs(from: number[], out: number[]): void {
  for (let i = 0; i < from.length;) {
    let n = 1;
    while (i + n < from.length && n < 129 && from[i + n] === from[i]) n++;
    if (n > 2) {
      out.push(n + 126, from[i]);
      i += n;
      continue;
    }
    const start = i;
    while (i < from.length && i - start < 128 && !(from[i] === from[i + 1] && from[i] === from[i + 2])) i++;
    out.push(i - start - 1, ...from.slice(start, i));
  }
}
function unruns(b: Uint8Array, at: number, to: Uint8Array): number {
  for (let i = 0; i < to.length;) {
    if (at >= b.length) throw new Error('The plan of a random level is damaged.');
    const n = b[at++];
    if (n < 128) {
      to.set(b.subarray(at, at + n + 1), i);
      at += n + 1;
      i += n + 1;
    } else {
      to.fill(b[at++], i, i + n - 126);
      i += n - 126;
    }
  }
  return at;
}
