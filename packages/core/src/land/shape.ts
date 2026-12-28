/**
 * Shapes of random land. Every kind first paints a sketch: a level for each cell (steps of 256), or
 * rock, water, sea, nothing. The rest is the same for all: caves for the ways out, slopes and bridges
 * until every place can be reached, then real heights.
 */
import { Dice } from '../project/dice.js';
import { rolling, scatter } from './mesh.js';
import { AWAY, CUTS, DIRS, FINE, Kind, LandPlan, SECOND, STEP, corners, cutOf, emptyPlan, halfSlope, standing } from './plan.js';

export const SHAPES = ['valley', 'terraces', 'lake', 'canyon', 'islands', 'courts', 'crater', 'coast', 'mountain'] as const;
/** `plain` is empty land to draw on: only by request, never by chance. `track` is for the two races. */
export type Shape = (typeof SHAPES)[number] | 'plain' | 'track';

const OUT = -9, SEA = -8, VOID = -7, CAVE = -6, WET = -1;
/** Height of level 0, and of the water. */
const BASE = 1024, RISE = 256, WATER = 832;
/** Corners of the shore, of the deep, and where a bridge ends. */
const SHORE = WATER + 36, DEEP = 512, LANDING = 1008;

type Cell = [number, number];

/** A way out: a cave in the rock. */
export interface Gate {
  /** Direction from the cave into the room (index of DIRS). */
  dir: number;
  /** Middle of the deepest part, and where one arrives; in cells, may be between two. */
  end: Cell;
  arrive: Cell;
  level: number;
}

export interface Site {
  plan: LandPlan;
  gates: Gate[];
  /** Where one arrives first. */
  start: Cell;
  /** Steps from there to every cell; −1 = not to be reached. */
  steps: Int16Array;
  /** Places to keep free: in front of caves, slopes, ends of bridges. */
  clear: Uint8Array;
  /** Level of each cell as sketched (negative: no ground). */
  lev: Int8Array;
  built: boolean;
}

export interface ShapeWish {
  shape: Shape;
  /** Cells along a side. */
  size: number;
  gates: number;
  /** So many of these, the first ones, are only places to arrive at: rock without a cave. */
  closed?: number;
  /** Straight walls and stairs instead of slopes. */
  built: boolean;
  /** Whether there is anything to fill lakes with. */
  liquid: boolean;
}

class Sketch {
  lev: Int8Array;
  /** Where the caves have to be, if the kind of land says so; slopes and bridges that come with it. */
  ends?: { at: Cell; dir: number }[];
  slopes: Slope[] = [];
  spans: Bridge[] = [];
  constructor(readonly w: number, readonly h: number, fill: number) { this.lev = new Int8Array(w * h).fill(fill); }
  in(x: number, z: number) { return x >= 0 && z >= 0 && x < this.w && z < this.h; }
  get(x: number, z: number) { return this.in(x, z) ? this.lev[z * this.w + x] : OUT; }
  set(x: number, z: number, v: number) { if (this.in(x, z)) this.lev[z * this.w + x] = v; }
  each(f: (x: number, z: number, v: number) => number | void) {
    for (let z = 0; z < this.h; z++) for (let x = 0; x < this.w; x++) { const v = f(x, z, this.get(x, z)); if (v !== undefined) this.set(x, z, v); }
  }
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const EIGHT: Cell[] = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]];

// ---- the kinds -----------------------------------------------------------------------------------

type Painter = (s: Sketch, d: Dice, wish: ShapeWish) => void;

/** A round piece of land with an uneven edge: 0 in the middle, 1 at the edge. */
function blob(s: Sketch, d: Dice, uneven = 0.3) {
  const n = rolling(d.below(1 << 20)), p = d.pick([2, 2.6, 4]), a = s.w / 2 - 1.5, b = s.h / 2 - 1.5;
  return (x: number, z: number) => (Math.abs((x + 0.5 - s.w / 2) / a) ** p + Math.abs((z + 0.5 - s.h / 2) / b) ** p) ** (1 / p) + uneven * Math.max(-0.4, n(x, z, 5)) + 0.12 * n(x, z, 2);
}

/** A winding valley that climbs, with ledges at its sides and a stream across. */
const valley: Painter = (s, d, wish) => {
  const n = rolling(d.below(1 << 20)), bends = d.between(3, 5), way: Cell[] = [];
  const side = d.below(2) ? 1 : -1;
  for (let i = 0; i <= bends; i++) {
    const across = i === 0 || i === bends ? d.between(-2, 2) : side * (i % 2 ? 1 : -1) * d.between(4, Math.max(5, (s.w >> 1) - 5));
    way.push([s.w / 2 + across, 3 + ((s.h - 7) * i) / bends]);
  }
  const lengths = way.slice(1).map((p, i) => Math.hypot(p[0] - way[i][0], p[1] - way[i][1])), total = lengths.reduce((a, b) => a + b, 0);
  const rise = [d.between(18, 30) / 100, d.between(42, 58) / 100, d.between(70, 84) / 100], up = d.shuffled([1, 1, d.pick([1, -1, 2])]);
  const stream = wish.liquid ? d.between(30, 66) / 100 : -1, wide = d.between(24, 32) / 10;
  s.each((x, z) => {
    let best = Infinity, at = 0, turn = 0, gone = 0;
    lengths.forEach((len, i) => {
      const [ax, az] = way[i], [bx, bz] = way[i + 1], t = clamp(((x - ax) * (bx - ax) + (z - az) * (bz - az)) / (len * len), 0, 1);
      const dist = Math.hypot(x - ax - t * (bx - ax), z - az - t * (bz - az));
      if (dist < best) { best = dist; at = (gone + t * len) / total; turn = (bx - ax) * (z - az) - (bz - az) * (x - ax); }
      gone += len;
    });
    const half = wide + 1.5 * n(at * 40, 3, 6) + 0.9 * n(x, z, 3);
    if (best > half + 1.4) return OUT;
    let level = rise.reduce((l, r, i) => l + (at + 0.03 * n(x, z, 4) > r ? up[i] : 0), 0);
    if (stream > 0 && Math.abs(at - stream + 0.02 * n(x, z, 3)) * total < 1.25) return WET;
    if (best > half - 0.6 && n(x, z, 6) * Math.sign(turn) > 0.05) level += 2;
    return Math.max(0, level);
  });
};

/** A hillside in steps, like fields one above the other. */
const terraces: Painter = (s, d, wish) => {
  const edge = blob(s, d), n = rolling(d.below(1 << 20)), a = (d.below(8) * Math.PI) / 4, steps = d.between(4, 6), pond = wish.liquid && d.below(3) > 0;
  s.each((x, z) => {
    if (edge(x, z) > 1) return OUT;
    const f = 0.5 + (0.46 * ((x - s.w / 2) * Math.cos(a) + (z - s.h / 2) * Math.sin(a))) / (s.w / 2) + 0.3 * n(x, z, 7) + 0.06 * n(x, z, 3);
    if (pond && f < 0.13) return WET;
    return clamp(Math.floor((f - 0.16) * steps), 0, steps - 1);
  });
};

/** A lake with islands; one shore is high. */
const lake: Painter = (s, d) => {
  const edge = blob(s, d, 0.22), n = rolling(d.below(1 << 20)), a = d.below(16) * (Math.PI / 8), off: Cell = [s.w / 2 + 2 * Math.cos(a), s.h / 2 + 2 * Math.sin(a)];
  const isles = Array.from({ length: d.between(1, 3) }, (_, i): [number, number, number, number] => {
    const b = a + (i * 2.2), r = i ? s.w * 0.15 : 0.5;
    return [off[0] + r * Math.cos(b), off[1] + r * Math.sin(b), d.between(14, 25) / 10, d.pick([0, 1, 1, 2])];
  });
  s.each((x, z) => {
    const e = edge(x, z);
    if (e > 1) return OUT;
    const dx = x - off[0], dz = z - off[1], r = Math.hypot(dx, dz) + 1.5 * n(x, z, 4);
    if (r < s.w * 0.27) {
      for (const [ix, iz, ir, level] of isles) if (Math.hypot(x - ix, z - iz) + 0.6 * n(x, z, 2) < ir) return level;
      return WET;
    }
    const high = Math.cos(Math.atan2(dz, dx) - a) + 0.5 * n(x, z, 5);
    return e > 0.62 && high > 0.1 ? (e > 0.84 && high > 0.55 ? 2 : 1) : 0;
  });
};

/** Flat-topped hills with narrow ways between them, and bridges high above. */
const canyon: Painter = (s, d, wish) => {
  const edge = blob(s, d, 0.16), n = rolling(d.below(1 << 20)), seeds: { x: number; z: number; level: number; turn: number }[] = [];
  const each = 7.4, nx = Math.round(s.w / each), nz = Math.round(s.h / each);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    seeds.push({ x: ((i + 0.5 + 0.28 * scatter(d.below(9999), i, j)) * s.w) / nx, z: ((j + 0.5 + 0.28 * scatter(d.below(9999), j, i)) * s.h) / nz, level: d.pick([0, 3, 3, 3, 4]), turn: d.below(4) });
  }
  const high = seeds.filter((q) => q.level).length;
  if (high < 3) seeds.slice(0, 3).forEach((q) => { q.level = 3; });
  const river = wish.liquid && d.below(2) > 0;
  s.each((x, z) => {
    if (edge(x, z) > 1.02) return OUT;
    const wx = x + 0.9 * n(x, z, 4), wz = z + 0.9 * n(z, x, 4), by = seeds.map((q) => ({ q, r: Math.hypot(q.x - wx, q.z - wz) })).sort((a, b) => a.r - b.r);
    const gap = by[1].r - by[0].r, { q } = by[0];
    if (gap < 2.1 || !q.level) return river && gap < 0.9 && q.level && by[1].q.level ? WET : 0;
    // One corner of every hill is lower, as a way up.
    const side = Math.floor(((Math.atan2(wz - q.z, wx - q.x) / Math.PI + 1) * 4) % 8), from = (side - q.turn * 2 + 8) % 8;
    if (by[0].r > 1 && from < 3 && gap > 2.1) return from === 0 ? 1 : 2;
    return q.level;
  });
};

/** Pieces of land floating in the air. */
const islands: Painter = (s, d) => {
  const n = rolling(d.below(1 << 20)), all: { x: number; z: number; r: number; level: number }[] = [];
  for (let tries = 0; tries < 300 && all.length < Math.round((s.w * s.h) / 62); tries++) {
    const r = d.between(20, all.length < 3 ? 44 : 34) / 10, x = d.between(20, s.w * 10 - 30) / 10, z = d.between(20, s.h * 10 - 30) / 10;
    if (x < r + 0.6 || z < r + 0.6 || x > s.w - r - 1.6 || z > s.h - r - 1.6) continue;
    const near = all.map((o) => ({ o, gap: Math.hypot(o.x - x, o.z - z) - o.r - r })).sort((a, b) => a.gap - b.gap)[0];
    if (near && (near.gap < 1.3 || near.gap > 4.5)) continue;
    all.push({ x, z, r, level: near ? clamp(near.o.level + d.between(-2, 2), 0, 5) : 1 });
  }
  s.each((x, z) => {
    for (const o of all) {
      const r = Math.hypot(x - o.x, z - o.z) + 0.55 * n(x, z, 2);
      if (r < o.r) return o.r > 3.2 && r < o.r * 0.42 ? o.level + 1 : o.level;
    }
    return VOID;
  });
};

/** Courts with straight walls, one behind the other. */
const courts: Painter = (s, d, wish) => {
  const wall = 4;
  type Yard = { x0: number; z0: number; x1: number; z1: number; level: number };
  const yards: Yard[] = [], split = (x0: number, z0: number, x1: number, z1: number, depth: number) => {
    const w = x1 - x0 + 1, h = z1 - z0 + 1, along = w > h + 2 ? true : h > w + 2 ? false : d.below(2) > 0, long = along ? w : h;
    if (long < 11 || (depth > 1 && long < 14 && d.below(4) === 0)) { yards.push({ x0, z0, x1, z1, level: d.pick([0, 0, 0, 1, 1, 2]) }); return; }
    const at = d.between(5, long - 6);
    if (along) { split(x0, z0, x0 + at - 1, z1, depth + 1); split(x0 + at + 1, z0, x1, z1, depth + 1); } else { split(x0, z0, x1, z0 + at - 1, depth + 1); split(x0, z0 + at + 1, x1, z1, depth + 1); }
  };
  split(1, 1, s.w - 2, s.h - 2, 0);
  // Without some of the corners the outline is not a mere square.
  const gone = new Set(d.shuffled(yards.filter((y) => (y.x0 === 1 || y.x1 === s.w - 2) && (y.z0 === 1 || y.z1 === s.h - 2))).slice(0, yards.length > 5 ? d.between(0, 2) : 0));
  const inner = yards.filter((y) => !gone.has(y));
  for (const y of inner) {
    for (let z = y.z0 - 1; z <= y.z1 + 1; z++) for (let x = y.x0 - 1; x <= y.x1 + 1; x++) if (x > 0 && z > 0 && x < s.w - 1 && z < s.h - 1 && s.get(x, z) === OUT) s.set(x, z, wall);
    for (let z = y.z0; z <= y.z1; z++) for (let x = y.x0; x <= y.x1; x++) s.set(x, z, y.level);
  }
  // Only walls between two yards stay walls; at the outside there is rock or a higher wall.
  s.each((x, z, v) => (v === wall && EIGHT.some(([a, b]) => s.get(x + a, z + b) === OUT) && ![[1, 0], [0, 1]].some(([a, b]) => { const p = s.get(x + a, z + b), q = s.get(x - a, z - b); return p >= 0 && p < wall && q >= 0 && q < wall; }) ? OUT : undefined));
  // Gateways: two cells wide, in every wall between neighbours.
  inner.forEach((a, i) => inner.slice(i + 1).forEach((b) => {
    const open = (fixed: number, lo: number, hi: number, up: boolean) => {
      if (hi - lo < 2) return;
      const wide = hi - lo > 5 && d.below(3) === 0 ? 3 : 2, at = d.between(lo, hi - wide + 1), level = Math.min(a.level, b.level);
      for (let k = 0; k < wide; k++) s.set(up ? fixed : at + k, up ? at + k : fixed, level);
    };
    if (a.x1 + 2 === b.x0 || b.x1 + 2 === a.x0) open(a.x1 + 2 === b.x0 ? a.x1 + 1 : b.x1 + 1, Math.max(a.z0, b.z0), Math.min(a.z1, b.z1), true);
    else if (a.z1 + 2 === b.z0 || b.z1 + 2 === a.z0) open(a.z1 + 2 === b.z0 ? a.z1 + 1 : b.z1 + 1, Math.max(a.x0, b.x0), Math.min(a.x1, b.x1), false);
  }));
  for (const y of inner) {
    const w = y.x1 - y.x0 + 1, h = y.z1 - y.z0 + 1, cx = (y.x0 + y.x1) / 2, cz = (y.z0 + y.z1) / 2;
    if (Math.min(w, h) < 6) continue;
    const what = d.pick(wish.liquid ? ['pool', 'pool', 'stage', 'pillars', 'corner'] : ['stage', 'pillars', 'corner', 'stage']);
    for (let z = y.z0; z <= y.z1; z++) for (let x = y.x0; x <= y.x1; x++) {
      const a = Math.abs(x - cx), b = Math.abs(z - cz);
      if (what === 'pool' && a < w / 2 - 2 && b < h / 2 - 2) s.set(x, z, a < 0.6 && b < 0.6 && Math.min(w, h) > 8 ? y.level + 1 : y.level ? y.level : WET);
      if (what === 'stage' && a <= w / 2 - 2.4 && b <= h / 2 - 2.4) s.set(x, z, y.level + (a <= w / 2 - 3.4 && b <= h / 2 - 3.4 ? 2 : 1));
      if (what === 'pillars' && x > y.x0 && z > y.z0 && x < y.x1 && z < y.z1 && (x - y.x0) % 3 === 1 && (z - y.z0) % 3 === 1) s.set(x, z, y.level + d.pick([2, 3, 3]));
      if (what === 'corner' && x < y.x0 + w / 2 - 1 && z < y.z0 + h / 2 - 1) s.set(x, z, y.level + 2);
    }
  }
};

/** A ring around a lake, climbing all the way; a peak in the middle. */
const crater: Painter = (s, d, wish) => {
  const n = rolling(d.below(1 << 20)), R = s.w / 2 - 1.2, a = d.below(16) * (Math.PI / 8), turn = d.below(2) ? 1 : -1, parts = d.between(4, 5), moat = wish.liquid ? WET : 0;
  s.each((x, z) => {
    const dx = x + 0.5 - s.w / 2, dz = z + 0.5 - s.h / 2, r = Math.hypot(dx, dz) + 0.9 * n(x, z, 4);
    if (r > R) return OUT;
    if (r < R * 0.2) return 3;
    if (r < R * 0.32) return 2;
    if (r < R * 0.53) return moat;
    const t = (((Math.atan2(dz, dx) * turn + a) / (2 * Math.PI)) % 1 + 1) % 1;
    const level = Math.min(parts - 1, Math.floor(t * parts));
    return r > R * 0.84 && n(x, z, 5) > 0.15 ? level + 1 : level;
  });
};

/** A beach: the sea on one side, higher land behind, small islands. */
const coast: Painter = (s, d) => {
  const n = rolling(d.below(1 << 20)), line = s.h * (d.between(52, 60) / 100), isles = Array.from({ length: d.between(2, 4) }, (_, i): [number, number, number] => [((i + 0.5 + 0.3 * scatter(d.below(999), i, 1)) * s.w) / 4 + 2, line + d.between(4, 6), d.between(12, 19) / 10]);
  s.each((x, z) => {
    const c = line + 2.6 * n(x, 1, 6) + 1.2 * n(x, 9, 3), far = z - c;
    if (z >= s.h - 1 || (far > 0 && (x < 1 || x >= s.w - 1))) return SEA;
    if (far > 0) {
      if (isles.some(([ix, iz, r]) => Math.hypot(x - ix, z - iz) + 0.4 * n(x, z, 2) < r)) return d.below(6) === 0 ? 1 : 0;
      return far > 8.5 ? SEA : WET;
    }
    const side = Math.min(x, s.w - 1 - x) + 1.4 * n(z, 5, 4);
    if (z < 1.6 + 1.3 * n(x, 3, 4) || side < 1.4) return OUT;
    return clamp(Math.floor(-far / 3.6 - 0.75 + 0.9 * n(x, z, 6)), 0, 3);
  });
};

/** One mountain with a way winding up to its top. */
const mountain: Painter = (s, d, wish) => {
  const edge = blob(s, d, 0.18), n = rolling(d.below(1 << 20)), a = d.below(16) * (Math.PI / 8), turn = d.below(2) ? 1 : -1, R = s.w * 0.33, water = wish.liquid && d.below(3) > 0;
  const mx = s.w / 2 + d.between(-1, 1), mz = s.h / 2 + d.between(-1, 1);
  s.each((x, z) => {
    if (edge(x, z) > 1) return OUT;
    const dx = x + 0.5 - mx, dz = z + 0.5 - mz, r = Math.hypot(dx, dz) + 0.5 * n(x, z, 3), t = (((Math.atan2(dz, dx) * turn + a) / (2 * Math.PI)) % 1 + 1) % 1;
    if (r < 1.7) return 7;
    if (r < R * 0.6) return 4 + Math.min(2, Math.floor(t * 3));
    if (r < R) return Math.floor(t * 4);
    if (water && r < R + 1.7 && t > 0.3) return WET;
    return n(x, z, 6) > 0.35 && edge(x, z) > 0.8 ? 1 : 0;
  });
};

/** Level land with rock around it. */
const plain: Painter = (s, d) => {
  const n = rolling(d.below(1 << 20));
  s.each((x, z) => { const far = Math.min(x, z, s.w - 1 - x, s.h - 1 - z); return far < 2 || (far === 2 && n(x, z, 3) > 0.25) ? OUT : 0; });
};

/** Side of a piece of the track, and of the net the pieces lie in. */
const WIDE = 4, PITCH = 6;
/** A long winding way from one cave to another, between rocks: up and down slopes, over bridges. */
const track: Painter = (s, d, wish) => {
  const nx = Math.floor(s.w / PITCH), nz = Math.floor(s.h / PITCH), ox = (s.w - nx * PITCH + PITCH - WIDE) >> 1, oz = (s.h - nz * PITCH + PITCH - WIDE) >> 1;
  // The longest of some walks that never cross themselves; the caves are in its first and last piece.
  let way: Cell[] = [];
  for (let t = 0; t < 40; t++) {
    const one: Cell[] = [[d.below(nx), d.below(nz)]], been = new Set([one[0].join()]);
    for (;;) {
      const [x, z] = one[one.length - 1], next = DIRS.map(([a, b]): Cell => [x + a, z + b]).filter(([a, b]) => a >= 0 && b >= 0 && a < nx && b < nz && !been.has(`${a},${b}`));
      if (!next.length) break;
      one.push(d.pick(next));
      been.add(one[one.length - 1].join());
    }
    if (one.length > way.length) way = one;
  }
  const last = way.length - 1, dirTo = (i: number, k: number) => DIRS.findIndex(([a, b]) => way[i][0] + a === way[k][0] && way[i][1] + b === way[k][1]);
  const corner = (i: number): Cell => [ox + way[i][0] * PITCH, oz + way[i][1] * PITCH];
  const straight = (i: number) => i > 1 && i < last - 1 && dirTo(i - 1, i) === dirTo(i, i + 1);
  // Water to cross on straight pieces, not two one after the other.
  const fords: number[] = [];
  if (wish.liquid) for (const i of d.shuffled(way.map((_, k) => k).filter((k) => k > 2 && k < last - 2 && straight(k)))) if (fords.length < 2 && fords.every((f) => Math.abs(f - i) > 3)) fords.push(i);
  const level: number[] = [];
  way.forEach((_, i) => { level.push(i < 3 ? (i ? level[0] : d.between(0, 2)) : i >= last - 1 ? level[i - 1] : clamp(level[i - 1] + d.pick([0, 0, 1, 1, 1, -1, -1, 2, -2]), 0, 5)); });
  way.forEach((_, i) => fords.forEach((f) => { level[i] = Math.min(level[i], 2 * Math.max(0, Math.abs(i - f) - 1)); }));
  level[last] = level[last - 1];
  level[0] = level[1];
  const n = rolling(d.below(1 << 20));
  for (let i = 1; i < last; i++) {
    const [x0, z0] = corner(i), before = dirTo(i, i - 1), after = dirTo(i, i + 1);
    for (let b = 0; b < WIDE; b++) for (let a = 0; a < WIDE; a++) {
      // Round corners, and walls that are not quite straight.
      const out = DIRS.map(([p, q], k) => (p > 0 ? a === WIDE - 1 : p < 0 ? a === 0 : q > 0 ? b === WIDE - 1 : b === 0) && k !== before && k !== after);
      if (out.filter(Boolean).length > 1 || (!wish.built && i > 1 && i < last - 1 && out[(after + 1) & 3] && n(x0 + a, z0 + b, 2) > 0.3 && !fords.includes(i))) continue;
      s.set(x0 + a, z0 + b, level[i]);
    }
  }
  for (let i = 1; i < last - 1; i++) {
    // Two rows of cells join each piece to the next.
    const dir = dirTo(i, i + 1), [dx, dz] = DIRS[dir], [x0, z0] = corner(i), from = level[i], to = level[i + 1], up = to > from, rise = Math.abs(to - from);
    const at = (row: number, k: number): Cell => (dx ? [dx > 0 ? x0 + WIDE + row : x0 - 1 - row, z0 + k] : [x0 + k, dz > 0 ? z0 + WIDE + row : z0 - 1 - row]);
    for (let row = 0; row < PITCH - WIDE; row++) for (let k = 0; k < WIDE; k++) s.set(...at(row, k), Math.min(from, to) + (rise === 1 && (up ? row > 1 : row < 0) ? 1 : 0));
    if (!rise) continue;
    // From the top one down: behind the last row when the way climbs, before the first one when it falls.
    const rows = up ? [1, 0] : [0, 1], cells: Cell[] = [];
    for (let k = 0; k < WIDE; k++) for (let r = 0; r < rise; r++) cells.push(at(rows[r], k));
    s.slopes.push({ cells, dir: up ? dir : (dir + 2) & 3, from: Math.min(from, to), to: Math.max(from, to), soft: !wish.built, ends: up ? [at(2, 1), at(1 - rise, 1)] : [at(-1, 1), at(rise, 1)] });
  }
  for (const i of fords) {
    const dir = dirTo(i, i + 1), [dx, dz] = DIRS[dir], [x0, z0] = corner(i), more = d.below(2);
    const at = (row: number, k: number): Cell => (dx ? [dx > 0 ? x0 + row : x0 + WIDE - 1 - row, z0 + k] : [x0 + k, dz > 0 ? z0 + row : z0 + WIDE - 1 - row]);
    for (let k = 0; k < WIDE; k++) for (let row = -more; row < WIDE + more; row++) s.set(...at(row, k), WET);
    for (const k of [1, 2]) s.spans.push({ cells: Array.from({ length: WIDE + more * 2 }, (_, r) => ({ at: at(r - more, k), level: 0 })), dir, ends: [at(-more - 1, k), at(WIDE + more, k)] });
  }
  const cave = (i: number, next: number) => {
    const dir = dirTo(i, next), [x0, z0] = corner(i);
    return { dir, at: [[x0 + 1, z0 + WIDE - 1], [x0, z0 + 1], [x0 + 1, z0], [x0 + WIDE - 1, z0 + 1]][dir] as Cell };
  };
  // What lies between a cave and the first piece belongs to the open place in front of the cave.
  for (const [i, next] of [[0, 1], [last, last - 1]]) blockCells(cave(i, next).at, dirTo(i, next), -2, -1).forEach(([x, z]) => s.set(x, z, level[next]));
  s.ends = [cave(0, 1), cave(last, last - 1)];
};

const PAINTERS: Record<Shape, Painter> = { plain, track, valley, terraces, lake, canyon, islands, courts, crater, coast, mountain };

// ---- tidying up ----------------------------------------------------------------------------------

/** No ways only one cell wide, no single cells. */
function tidy(s: Sketch, built: boolean): void {
  const walk = (v: number) => v >= 0;
  if (!built) {
    for (let round = 0; round < 2; round++) {
      const old = s.lev.slice(), at = (x: number, z: number) => (s.in(x, z) ? old[z * s.w + x] : OUT);
      s.each((x, z, v) => {
        const around = DIRS.map(([a, b]) => at(x + a, z + b));
        const other = around.filter((q) => q !== v);
        if (other.length < 3) return;
        // What most neighbours are.
        return other.sort((p, q) => other.filter((k) => k === q).length - other.filter((k) => k === p).length || q - p)[0];
      });
    }
    s.each((x, z, v) => {
      if (!walk(v)) return;
      const wide = [[0, 0], [-1, 0], [0, -1], [-1, -1]].some(([a, b]) => [[0, 0], [1, 0], [0, 1], [1, 1]].every(([p, q]) => { const o = s.get(x + a + p, z + b + q); return walk(o) || o === WET; }));
      if (wide) return;
      const around = DIRS.map(([a, b]) => s.get(x + a, z + b)).filter((q) => !walk(q));
      return around[0] ?? v;
    });
  }
}

/** Groups of cells one can get about in with jumps. */
function groups(s: Sketch, bridges: Map<number, number>, solid: (i: number) => boolean): { of: Int16Array; sizes: number[] } {
  const of = new Int16Array(s.w * s.h).fill(-1), sizes: number[] = [];
  const at = (x: number, z: number) => { const i = z * s.w + x; return s.in(x, z) ? bridges.get(i) ?? s.lev[i] : OUT; };
  for (let z = 0; z < s.h; z++) for (let x = 0; x < s.w; x++) {
    if (at(x, z) < 0 || of[z * s.w + x] >= 0 || !solid(z * s.w + x)) continue;
    const id = sizes.length, todo: Cell[] = [[x, z]];
    of[z * s.w + x] = id;
    for (const [cx, cz] of todo) for (const [a, b] of DIRS) {
      const nx = cx + a, nz = cz + b, v = at(nx, nz);
      if (v < 0 || of[nz * s.w + nx] >= 0 || Math.abs(v - at(cx, cz)) > 1 || !solid(nz * s.w + nx)) continue;
      of[nz * s.w + nx] = id;
      todo.push([nx, nz]);
    }
    sizes.push(todo.length);
  }
  return { of, sizes };
}

/** A slope: cells from the top one down, all as wide as `side` says. */
interface Slope { cells: Cell[]; dir: number; from: number; to: number; soft: boolean; ends: [Cell, Cell] }
interface Bridge { cells: { at: Cell; level: number }[]; dir: number; ends: [Cell, Cell] }

// ---- putting it together --------------------------------------------------------------------------

/** Land of the wanted kind, or nothing if this throw of the dice does not work out. */
export function sketchLand(wish: ShapeWish, d: Dice): Site | undefined {
  const s = new Sketch(wish.size, wish.size, wish.shape === 'islands' ? VOID : OUT), { w, h } = s, seed = d.below(1 << 20), n = rolling(seed);
  PAINTERS[wish.shape](s, d, wish);
  s.each((x, z, v) => ((x === 0 || z === 0 || x === w - 1 || z === h - 1) && v >= WET ? (wish.shape === 'islands' ? VOID : OUT) : undefined));
  tidy(s, wish.shape === 'courts');
  // Another way round: turned and mirrored.
  const flip = s.ends ? 0 : d.below(8), old = s.lev.slice();
  if (flip) s.each((x, z) => {
    let [a, b] = flip & 1 ? [w - 1 - x, z] : [x, z];
    if (flip & 2) b = h - 1 - b;
    if (flip & 4) [a, b] = [b, a];
    return old[b * w + a];
  });
  const id = (x: number, z: number) => z * w + x;
  const clear = new Uint8Array(w * h), yards = new Set<number>();

  // --- caves ---
  const gates: Gate[] = [];
  const far = (a: Cell, b: Cell) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const spots: { at: Cell; dir: number; score: number }[] = [];
  if (s.ends) s.ends.forEach((e, i) => spots.push({ ...e, score: -i }));
  else for (let dir = 0; dir < 4; dir++) for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) {
    // `at` is the middle of the front row of a block of rock four cells wide and deep; before it three rows stay open.
    const rock = blockCells([x, z], dir, 0, 3), yard = blockCells([x, z], dir, -3, -1);
    if (!rock.every(([a, b]) => s.in(a, b)) || !yard.every(([a, b]) => a > 0 && b > 0 && a < w - 1 && b < h - 1)) continue;
    const open = yard.filter(([a, b]) => s.get(a, b) >= 0).length, away = rock.filter(([a, b]) => s.get(a, b) < 0 && s.get(a, b) !== WET).length;
    if (open < 9 || away < (wish.shape === 'islands' ? 6 : 8)) continue;
    const levels = new Set(yard.map(([a, b]) => s.get(a, b)));
    // Looking out of the cave one should see the land, not a wall.
    let view = 0;
    for (let k = 4; k < 12; k++) { const [a, b] = towards([x, z], dir, -k), v = s.get(a, b); if (v > Math.min(...levels) + 1 || v === OUT) break; view++; }
    spots.push({ at: [x, z], dir, score: open + away - levels.size * 2 + view * 0.8 + d.below(6) });
  }
  spots.sort((a, b) => b.score - a.score);
  const wanted = Math.max(1, wish.gates);
  for (let room = Math.round(w * 0.55); gates.length < wanted && room >= (s.ends ? 0 : 6); room--) {
    for (const spot of spots) {
      if (gates.length >= wanted) break;
      const front = towards(spot.at, spot.dir, -1);
      if (gates.some((g) => (s.ends ? g.dir === spot.dir && far(g.arrive, front) < 2 : far(g.arrive, front) < room))) continue;
      const yard = blockCells(spot.at, spot.dir, -3, -1), rock = blockCells(spot.at, spot.dir, 0, 3);
      if (rock.concat(yard).some(([a, b]) => clear[id(a, b)])) continue;
      const count = new Map<number, number>();
      yard.forEach(([a, b]) => { const v = s.get(a, b); if (v >= 0) count.set(v, (count.get(v) ?? 0) + 1); });
      const level = Math.min(4, [...count].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0]);
      const shut = gates.length < (wish.closed ?? 0);
      rock.forEach(([a, b], k) => { s.set(a, b, !shut && (k % 4 === 1 || k % 4 === 2) && k < 12 ? CAVE : OUT); clear[id(a, b)] = 1; });
      yard.forEach(([a, b]) => { s.set(a, b, level); clear[id(a, b)] = 1; yards.add(id(a, b)); });
      const [ox, oz] = DIRS[spot.dir], half: Cell = ox ? [0, 0.5] : [0.5, 0];
      const at = (deep: number): Cell => [spot.at[0] - ox * deep + half[0], spot.at[1] - oz * deep + half[1]];
      gates.push({ dir: spot.dir, end: at(2), arrive: at(shut ? -2.7 : -1.6), level }); // the camera starts two cells behind
    }
  }
  if (gates.length < wanted) return undefined;

  // --- slopes and bridges until everything hangs together ---
  const bridges = new Map<number, number>(), spans: Bridge[] = [], slopes: Slope[] = [], onSlope = new Map<number, Slope>();
  const flat = new Uint8Array(w * h);
  const solid = (i: number) => !onSlope.has(i);
  const top = (x: number, z: number) => (s.in(x, z) ? bridges.get(id(x, z)) ?? s.lev[id(x, z)] : OUT);
  /** Not at an edge: the ground may rise and fall here. */
  const inner = (x: number, z: number) => {
    const v = s.get(x, z);
    return v >= 0 && !bridges.has(id(x, z)) && EIGHT.every(([a, b]) => { const o = s.get(x + a, z + b); return o === OUT || o === CAVE || o >= v; });
  };
  const slopesFor = (x: number, z: number, dir: number): Slope | undefined => {
    const [dx, dz] = DIRS[dir], from = s.get(x, z), to = top(x + dx, z + dz), rise = to - from;
    if (from < 0 || rise < 1 || rise > 4 || onSlope.has(id(x, z))) return undefined;
    const side: Cell = [dz, dx].map(Math.abs) as Cell;
    const lane = (k: number): Cell[] | undefined => {
      const out: Cell[] = [];
      for (let r = 0; r < rise; r++) out.push([x - dx * r + side[0] * k, z - dz * r + side[1] * k]);
      const foot: Cell = [x - dx * rise + side[0] * k, z - dz * rise + side[1] * k], head: Cell = [x + dx + side[0] * k, z + dz + side[1] * k];
      const fine = out.every(([a, b]) => s.get(a, b) === from && !bridges.has(id(a, b)) && !clear[id(a, b)] && !onSlope.has(id(a, b)))
        && s.get(...foot) === from && !onSlope.has(id(...foot)) && top(...head) === to && !onSlope.has(id(...head));
      return fine ? out : undefined;
    };
    const one = lane(0);
    if (!one) return undefined;
    const two = lane(1);
    const ends: [Cell, Cell] = [[x + dx, z + dz], [x - dx * rise, z - dz * rise]];
    if (two && !wish.built) {
      // Earth heaped against the wall: all the ground around must be able to follow.
      const follows = (a: number, b: number, least: number) => {
        const v = s.get(a, b);
        return v === OUT || (!bridges.has(id(a, b)) && !onSlope.has(id(a, b)) && ((v === from && inner(a, b) && !clear[id(a, b)]) || v >= least));
      };
      const fits = [-1, 0, 1, 2].every((k) => Array.from({ length: rise + 2 }, (_, r) => r - 1).every((r) => follows(x - dx * r + side[0] * k, z - dz * r + side[1] * k, to - Math.max(0, r))));
      if (fits) return { cells: [...one, ...two], dir, from, to, soft: true, ends };
    }
    return { cells: two ? [...one, ...two] : one, dir, from, to, soft: false, ends };
  };
  const bridgeFor = (x: number, z: number, dir: number): Bridge | undefined => {
    const [dx, dz] = DIRS[dir], from = s.get(x, z);
    if (from < 0 || onSlope.has(id(x, z))) return undefined;
    for (let len = 1; len <= 7; len++) {
      const ex = x + dx * (len + 1), ez = z + dz * (len + 1), under = s.get(x + dx * len, z + dz * len), to = s.get(ex, ez);
      if (bridges.has(id(x + dx * len, z + dz * len)) || under === OUT || under === SEA || under === CAVE || onSlope.has(id(x + dx * len, z + dz * len))) return undefined;
      if (under >= 0 && under > from - 3) return undefined;
      if (to < 0 || onSlope.has(id(ex, ez)) || (under >= 0 && under > to - 3) || Math.abs(to - from) > len + 1) continue;
      if (to < from - 2 && under >= 0) continue;
      const cells = Array.from({ length: len }, (_, k) => ({ at: [x + dx * (k + 1), z + dz * (k + 1)] as Cell, level: Math.round(from + ((to - from) * (k + 1)) / (len + 1)) }));
      if (cells.some(({ at: [a, b] }) => yards.has(id(a, b)))) return undefined; // not across a cave's mouth
      if (cells.some(({ at: [a, b], level }) => s.get(a, b) >= 0 && s.get(a, b) > level - 3)) return undefined;
      return { cells, dir, ends: [[x, z], [ex, ez]] };
    }
    return undefined;
  };
  const candidates = () => {
    const out: { slope?: Slope; bridge?: Bridge; cost: number; a: number; b: number }[] = [];
    const { of } = groups(s, bridges, solid);
    for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) for (let dir = 0; dir < 4; dir++) {
      const slope = slopesFor(x, z, dir);
      if (slope) out.push({ slope, cost: (slope.to - slope.from) * 2 + (slope.soft || wish.built ? 0 : 7) - (slope.cells.length > slope.to - slope.from ? 2 : 0) + d.below(4), a: of[id(...slope.ends[0])], b: of[id(...slope.ends[1])] });
      if (dir > 1) continue;
      const bridge = bridgeFor(x, z, dir) ?? undefined;
      if (bridge) out.push({ bridge, cost: bridge.cells.length * 1.5 + 2 + d.below(6), a: of[id(...bridge.ends[0])], b: of[id(...bridge.ends[1])] });
    }
    return { of, list: out.sort((p, q) => p.cost - q.cost) };
  };
  const use = (c: { slope?: Slope; bridge?: Bridge }) => {
    if (c.slope) {
      slopes.push(c.slope);
      for (const [x, z] of c.slope.cells) onSlope.set(id(x, z), c.slope);
      c.slope.ends.forEach(([x, z]) => { clear[id(x, z)] = 1; flat[id(x, z)] = 1; });
      c.slope.cells.forEach(([x, z]) => { clear[id(x, z)] = 1; });
    }
    if (c.bridge) {
      spans.push(c.bridge);
      for (const { at: [x, z], level } of c.bridge.cells) { bridges.set(id(x, z), level); clear[id(x, z)] = 1; }
      c.bridge.ends.forEach(([x, z]) => { clear[id(x, z)] = 1; });
    }
  };
  s.slopes.forEach((slope) => use({ slope }));
  s.spans.forEach((bridge) => use({ bridge }));
  // Tiny leftovers become part of what is around them.
  for (let round = 0; round < 3; round++) {
    const { of, sizes } = groups(s, bridges, solid);
    s.each((x, z, v) => {
      if (v < 0 || clear[id(x, z)] || sizes[of[id(x, z)]] > 3 || wish.shape === 'courts') return;
      const next = DIRS.map(([a, b]) => s.get(x + a, z + b)).filter((q) => q !== v && q !== CAVE);
      return next.length ? next[d.below(next.length)] : v;
    });
  }
  const joined = new Map<number, number>(), root = (g: number): number => { const p = joined.get(g); return p === undefined || p === g ? g : root(p); };
  /** Which groups are linked already. Groups keep their names while slopes only take cells away. */
  const link = () => {
    for (let round = 0; round < 60; round++) {
      const { of, list } = candidates();
      joined.clear();
      for (const e of [...slopes, ...spans]) { const [a, b] = e.ends.map(([x, z]) => of[id(x, z)]); if (a >= 0 && b >= 0) joined.set(root(a), root(b)); }
      const next = list.find((c) => c.a >= 0 && c.b >= 0 && root(c.a) !== root(c.b));
      if (!next) return;
      use(next);
    }
  };
  link();
  // Not every step should need a jump: slopes at some of the low ones, too; and a few more ways round.
  const spare = candidates();
  let low = d.between(3, 5), more = d.between(1, 2);
  if (s.ends) low = more = 0;
  for (const c of spare.list) {
    if (low <= 0 && more <= 0) break;
    const cells = c.slope?.cells ?? c.bridge!.cells.map((b) => b.at);
    if (cells.some(([x, z]) => near(x, z, (a, b) => onSlope.has(id(a, b)) || bridges.has(id(a, b))))) continue;
    if (c.slope && c.slope.to - c.slope.from === 1 && low > 0 && (c.slope.soft || wish.built) && slopesFor(...c.slope.cells[0], c.slope.dir)) { use({ slope: c.slope }); low--; } else if (c.bridge && more > 0 && c.bridge.cells.length > 1) { use(c); more--; }
  }
  function near(x: number, z: number, f: (x: number, z: number) => boolean) { return EIGHT.some(([a, b]) => s.in(x + a, z + b) && f(x + a, z + b)); }

  const hilly = wish.built ? 14 : wish.shape === 'plain' ? 24 : wish.shape === 'islands' ? 40 : d.between(60, 110);
  const arrive = gates[0].arrive, start: Cell = [Math.floor(arrive[0]), Math.floor(arrive[1])];
  let plan = build();
  // Whoever falls into a hollow or a pool has to get out of it again.
  for (let round = 0, stuck = pitfalls(plan, start); stuck.length; stuck = pitfalls(plan, start)) {
    if (++round > 16 || !wayOut(stuck, reach(plan, start))) return undefined;
    plan = build();
  }
  if (gutters(plan).length) return undefined;
  const steps = reach(plan, start);
  const lost = steps.reduce((c, v, i) => c + (v < 0 && standing(plan, i % w, Math.floor(i / w)) !== undefined && !(s.lev[i] === CAVE) && s.lev[i] >= 0 ? 1 : 0), 0), found = steps.reduce((c, v) => c + (v >= 0 ? 1 : 0), 0);
  if (gates.some((g, k) => [g.arrive, ...(k < (wish.closed ?? 0) ? [] : [g.end])].some(([x, z]) => steps[id(Math.floor(x), Math.floor(z))] < 0)) || found < w * h * 0.24 || lost > found * 0.12) return undefined;
  steps.forEach((v, i) => { if (v < 0) plan.look[i] |= AWAY; });
  return { plan, gates, start, steps, clear, lev: s.lev, built: wish.built };

  /**
   * Steps along the wall, from the lowest bank down into every place one could not get out of; where there
   * is no room for them, all of it is raised. False if neither works.
   */
  function wayOut(stuck: Pitfall[], home: Int16Array): boolean {
    const left = new Set(stuck.map(({ cell: [x, z] }) => id(x, z))), usable = (x: number, z: number) => { const i = id(x, z); return !bridges.has(i) && !onSlope.has(i) && !clear[i] && !near(x, z, (a, b) => onSlope.has(id(a, b))); };
    let changed = false;
    while (left.size) {
      const first = left.values().next().value!, hole: number[] = [first], inHole = new Set(hole);
      left.delete(first);
      for (const i of hole) for (const [a, b] of DIRS) { const x = (i % w) + a, z = Math.floor(i / w) + b, k = id(x, z); if (s.in(x, z) && left.delete(k)) { hole.push(k); inHole.add(k); } }
      const bank = (x: number, z: number) => (s.in(x, z) && !inHole.has(id(x, z)) && home[id(x, z)] >= 0 && !bridges.has(id(x, z)) && !onSlope.has(id(x, z)) ? s.get(x, z) : -1);
      let best: { cells: Cell[]; top: number; score: number } | undefined, lowest = Infinity;
      for (const i of hole.sort((a, b) => a - b)) for (const [a, b] of DIRS) {
        const x = i % w, z = Math.floor(i / w), top = bank(x + a, z + b), from = s.lev[i], count = top - from - 1;
        if (top < 0 || count < 1) continue;
        lowest = Math.min(lowest, top);
        if (best && count > best.cells.length) continue;
        const walk = (cells: Cell[]): void => {
          const [cx, cz] = cells[cells.length - 1], on = DIRS.map(([p, q]) => [cx + p, cz + q] as Cell).filter(([p, q]) => inHole.has(id(p, q)) && s.get(p, q) === from && !cells.some((c) => c[0] === p && c[1] === q));
          if (cells.length < count) { for (const c of on) if (usable(...c)) walk([...cells, c]); return; }
          if (!on.length) return;
          const score = cells.reduce((sum, [p, q]) => sum + DIRS.filter(([e, f]) => { const v = s.get(p + e, q + f); return v === OUT || (v >= 0 && !inHole.has(id(p + e, q + f))); }).length, 0) - (cells.some(([p, q]) => near(p, q, (e, f) => bridges.has(id(e, f)))) ? 1 : 0);
          if (!best || count < best.cells.length || score > best.score) best = { cells, top, score };
        };
        if (usable(x, z)) walk([[x, z]]);
      }
      if (best) { best.cells.forEach(([x, z], k) => s.set(x, z, best!.top - 1 - k)); changed = true; continue; }
      if (lowest === Infinity) continue;
      for (const i of hole) if (!onSlope.has(i) && !clear[i] && s.lev[i] < lowest - 1 && (bridges.get(i) ?? Infinity) >= lowest) { s.lev[i] = lowest - 1; changed = true; }
    }
    return changed;
  }

  function build(): LandPlan {
  const plan = emptyPlan(w, h), corner = (i: number, j: number) => j * (w + 1) + i, height = (level: number) => BASE + level * RISE;
  plan.liquid = [...s.lev].some((v) => v === WET || v === SEA) ? WATER : 0;
  plan.pit = [...s.lev].some((v) => v === VOID) ? 1 : 0;
  s.each((x, z, v) => {
    const i = id(x, z);
    if (bridges.has(i)) { plan.kind[i] = Kind.bridge; plan.top[i] = height(bridges.get(i)!) / STEP; plan.look[i] = spans.find((b) => b.cells.some((c) => c.at[0] === x && c.at[1] === z))!.dir & 1; return; }
    const slope = onSlope.get(i);
    if (slope && !slope.soft) {
      const down = slope.cells.findIndex((c) => c[0] === x && c[1] === z) % (slope.to - slope.from);
      plan.kind[i] = Kind.ramp; plan.top[i] = height(slope.to - down) / STEP; plan.look[i] = slope.dir;
      return;
    }
    if (v === OUT) {
      let level = 0;
      for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) level = Math.max(level, s.get(x + a, z + b));
      plan.kind[i] = Kind.rim;
      plan.top[i] = Math.round((height(level) + 560 + 420 * (0.5 + 0.5 * n(x, z, 4)) + 160 * scatter(seed, x, z)) / (wish.built ? 0.92 : 0.68) / STEP);
    } else if (v === CAVE) { plan.kind[i] = Kind.cave; plan.look[i] = AWAY; } else if (v === SEA) plan.kind[i] = Kind.fence;
    else if (v === VOID) plan.kind[i] = Kind.empty;
    else if (v === WET) plan.kind[i] = Kind.liquid;
    else if (v > 0 && !inner(x, z)) { plan.kind[i] = Kind.block; plan.top[i] = height(v) / STEP; } else plan.kind[i] = Kind.ground;
  });
  // A cave is as high above its floor as its rock.
  s.each((x, z, v) => { if (v === CAVE) plan.top[id(x, z)] = Math.max(...EIGHT.map(([a, b]) => (s.get(x + a, z + b) === OUT ? plan.top[id(clamp(x + a, 0, w - 1), clamp(z + b, 0, h - 1))] : 0))); });

  // --- heights at the corners ---
  const free: { at: number; i: number; j: number; rim: boolean }[] = [], fixed = new Uint8Array((w + 1) * (h + 1)).fill(1);
  for (let j = 0; j <= h; j++) for (let i = 0; i <= w; i++) {
    const around = FOUR.map(([a, b]) => [i + a, j + b] as Cell).filter(([x, z]) => s.in(x, z));
    const kinds = around.map(([x, z]) => plan.kind[id(x, z)]);
    const levels = around.filter(([x, z], k) => kinds[k] === Kind.ground || kinds[k] === Kind.cave || kinds[k] === Kind.ramp).map(([x, z]) => (s.get(x, z) === CAVE ? gates.reduce((p, g) => (far(g.end, [x, z]) < far(p.end, [x, z]) ? g : p)).level : s.get(x, z)));
    const wet = around.some(([x, z]) => s.get(x, z) === WET || s.get(x, z) === SEA), land = levels.length > 0;
    let y = land ? height(Math.min(...levels)) : BASE;
    if (wet) {
      y = !land || Math.min(...levels) > 0 ? DEEP : around.some(([x, z]) => bridges.has(id(x, z))) ? LANDING : SHORE;
      if (!land && EIGHT.every(([a, b]) => { const v = s.get(i + a, j + b); return v === WET || v === SEA; })) y = DEEP - 160;
      // At the edge of the map, out of reach, the bed comes up to the surface: else one looks past its end, through the water into nothing.
      if (!land && (i === 0 || j === 0 || i === w || j === h) && around.every(([x, z]) => s.get(x, z) === SEA)) y = WATER - FINE;
    } else if (land && kinds.every((k) => k === Kind.ground || k === Kind.rim) && around.every(([x, z]) => !flat[id(x, z)] && !(clear[id(x, z)] && s.get(x, z) >= 0 && !onSlope.has(id(x, z))))) {
      free.push({ at: corner(i, j), i, j, rim: kinds.includes(Kind.rim) });
      fixed[corner(i, j)] = 0;
    }
    plan.ground[corner(i, j)] = Math.round(y / FINE) * FINE;
  }
  // Hills, but softly from where the ground has to stay as it is.
  for (const { at, i, j, rim } of free) {
    let room = 3;
    for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) if (i + a >= 0 && j + b >= 0 && i + a <= w && j + b <= h && fixed[corner(i + a, j + b)] && !(kindsAt(i + a, j + b).every((k) => k === Kind.rim))) room = Math.min(room, Math.max(Math.abs(a), Math.abs(b)));
    const y = (hilly * (0.75 * n(i, j, 5) + 0.35 * n(i, j, 3)) + (rim && !wish.built ? 70 + 50 * scatter(seed + 9, i, j) : 0)) * [0, 0.3, 0.7, 1][room];
    plan.ground[at] = Math.round((plan.ground[at] + y) / FINE) * FINE;
  }
  function kindsAt(i: number, j: number) { return FOUR.filter(([a, b]) => s.in(i + a, j + b)).map(([a, b]) => plan.kind[id(i + a, j + b)]); }
  // Earth heaped up as a slope: one step lower for each row.
  for (const slope of slopes.filter((q) => q.soft)) {
    const rise = slope.to - slope.from, [dx, dz] = DIRS[slope.dir];
    slope.cells.forEach(([x, z], k) => {
      const down = k % rise;
      for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const up = dx * (a * 2 - 1) + dz * (b * 2 - 1) > 0;
        plan.ground[corner(x + a, z + b)] = height(slope.to - down - (up ? 0 : 1));
      }
    });
  }

  // Ground too steep to climb must not run down against a wall. Its foot is raised, unless something else needs it there.
  const movable = (i: number, j: number) => kindsAt(i, j).every((k) => k === Kind.ground || k === Kind.rim || k === Kind.block)
    && FOUR.every(([a, b]) => !s.in(i + a, j + b) || !(clear[id(i + a, j + b)] || flat[id(i + a, j + b)]));
  for (let round = 0, bad = gutters(plan); bad.length && round < 4; bad = gutters(plan), round++) for (const { cell: [x, z], low } of bad) for (const [a, b] of low) {
    if (!movable(x + a, z + b)) continue;
    const at = corner(x + a, z + b), head = Math.max(plan.ground[corner(x + 1 - a, z + b)], plan.ground[corner(x + a, z + 1 - b)]);
    plan.ground[at] = Math.max(plan.ground[at], Math.ceil((head - GENTLE) / FINE) * FINE);
  }

  // --- blocks without sharp corners, where nobody needs them ---
  if (wish.shape !== 'courts') s.each((x, z, v) => {
    const i = id(x, z);
    if (plan.kind[i] !== Kind.block || clear[i]) return;
    const lower = DIRS.map(([a, b]) => { const o = id(x + a, z + b); return s.in(x + a, z + b) && plan.kind[o] === Kind.ground && s.get(x + a, z + b) < v && !onSlope.has(o); });
    const same = DIRS.map(([a, b]) => s.get(x + a, z + b) >= v || s.get(x + a, z + b) === OUT);
    CUTS.forEach(([sx, sz], k) => {
      const sides = DIRS.map(([a, b]) => a * sx + b * sz > 0);
      const between = s.get(x - sx, z - sz);
      if (sides.every((solidSide, q) => (solidSide ? same[q] : lower[q])) && between < v && between >= 0 && halfSlope(plan, x, z, k + 1) <= STEEP) plan.look[i] = (plan.look[i] & ~7) | (k + 1);
    });
  });
  return plan;
  }
}

/** Cells of a block four wide, from row `a` to row `b` behind its front. */
function blockCells([x, z]: Cell, dir: number, a: number, b: number): Cell[] {
  const [dx, dz] = DIRS[dir], side: Cell = [Math.abs(dz), Math.abs(dx)], out: Cell[] = [];
  for (let r = a; r <= b; r++) for (let k = -1; k <= 2; k++) out.push([x - dx * r + side[0] * k, z - dz * r + side[1] * k]);
  return out;
}
const towards = ([x, z]: Cell, dir: number, r: number): Cell => [x - DIRS[dir][0] * r, z - DIRS[dir][1] * r];

/** How many cells one has to cross from `from` to every other one, there and back without falling. */
export function reach(plan: LandPlan, from: Cell): Int16Array {
  const { w, h } = plan, steps = new Int16Array(w * h).fill(-1), todo: Cell[] = [from];
  steps[from[1] * w + from[0]] = 0;
  for (const [x, z] of todo) {
    DIRS.forEach((_, dir) => {
      const next = across(plan, x, z, dir);
      if (!next || steps[next[1] * w + next[0]] >= 0) return;
      steps[next[1] * w + next[0]] = steps[z * w + x] + 1;
      todo.push(next);
    });
  }
  return steps;
}

/** The next cell in a direction, if one can walk or jump there and back. */
export function across(plan: LandPlan, x: number, z: number, dir: number): Cell | undefined {
  const [dx, dz] = DIRS[dir], nx = x + dx, nz = z + dz;
  if (standing(plan, x, z) === undefined || standing(plan, nx, nz) === undefined) return undefined;
  const i = nz * plan.w + nx;
  if (plan.kind[i] === Kind.block && cutOf(plan.look[i])) return undefined;
  const mine = side(plan, x, z, dir), theirs = side(plan, nx, nz, (dir + 2) & 3);
  return Math.abs(mine - theirs) <= RISE + 8 ? [nx, nz] : undefined;
}
/** Which two of a cell's corners (as `corners` gives them) are at each side. */
const SIDES: readonly [number, number][] = [[2, 3], [0, 2], [0, 1], [1, 3]];
/** Height of a cell in the middle of one of its sides. */
export function side(plan: LandPlan, x: number, z: number, dir: number): number {
  const i = z * plan.w + x;
  if (plan.kind[i] === Kind.bridge) return plan.top[i] * STEP;
  const c = corners(plan, x, z), [a, b] = SIDES[dir];
  return (c[a] + c[b]) / 2;
}

/** Whoever slides against more than this stays there: he can neither jump nor climb while he slides. */
const LEDGE = 24;
/** The four corners of a cell, in the order of `corners`. */
const ENDS: readonly Cell[] = [[0, 0], [1, 0], [0, 1], [1, 1]];

/**
 * Where ground one slides down from ends at a wall, or in a corner between walls: down there Spike would be wedged
 * for ever. `low`: the corners of the cell that would have to be higher.
 */
export function gutters(plan: LandPlan): { cell: Cell; low: Cell[] }[] {
  const { w, h } = plan, out: { cell: Cell; low: Cell[] }[] = [];
  /** Whether nobody gets from height `y` into a cell that is `high` where they meet. */
  const shut = (x: number, z: number, y: number, high: () => number) => {
    const k = x < 0 || z < 0 || x >= w || z >= h ? Kind.rim : plan.kind[z * w + x];
    return k === Kind.rim || k === Kind.fence || ((k === Kind.block || k === Kind.ramp) && high() > y + LEDGE);
  };
  for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) {
    if (plan.kind[z * w + x] !== Kind.ground) continue;
    const c = corners(plan, x, z), mid = (c[0] + c[1] + c[2] + c[3]) / 4;
    // Ground is four triangles around the middle, each with a slope of its own.
    const steep = SIDES.map(([p, q]) => Math.hypot(c[p] + c[q] - 2 * mid, c[p] - c[q]) > STEEP);
    SIDES.forEach(([p, q], dir) => {
      const foot = (c[p] + c[q]) / 2, nx = x + DIRS[dir][0], nz = z + DIRS[dir][1];
      if (steep[dir] && foot < mid && shut(nx, nz, foot, () => side(plan, nx, nz, (dir + 2) & 3))) out.push({ cell: [x, z], low: [ENDS[p], ENDS[q]] });
    });
    ENDS.forEach(([a, b], e) => {
      if (!SIDES.every((s, dir) => !s.includes(e) || steep[dir]) || c.some((y, k) => k !== e && y <= c[e])) return;
      const [u, v] = [a * 2 - 1, b * 2 - 1];
      if ([[u, 0], [0, v], [u, v]].every(([p, q]) => shut(x + p, z + q, c[e], () => corners(plan, x + p, z + q)[(p ? 1 - a : a) + 2 * (q ? 1 - b : b)]))) out.push({ cell: [x, z], low: [[a, b]] });
    });
  }
  return out;
}

/** A place one gets into by falling or swimming, but not out of. `low`: in the water or below a bridge. */
export interface Pitfall { cell: Cell; low: boolean }

/** How high above the water Spike gets with a jump (measured: 414). */
export const OUT_OF_WATER = 320;
/** Room somebody needs above the ground. */
const BODY = 200;
/** Steeper ground than this, from one corner to the next, one slides down (measured: 512 can be climbed, 576 not). */
export const STEEP = 527;
/** How far the foot of raised ground may lie below its head. */
const GENTLE = 448;
/** The cells around a corner. */
const FOUR: readonly Cell[] = [[-1, -1], [0, -1], [-1, 0], [0, 0]];

/**
 * Every place where whoever comes from `from` would be stuck. Falling out of the room does not count: that takes one back to the start.
 * `tight`: cells with something in them that one may or may not get past. `rides`: pairs of cells a platform goes to and fro between.
 */
export function pitfalls(plan: LandPlan, from: Cell, tight: ReadonlySet<number> = new Set(), rides: readonly (readonly [number, number])[] = []): Pitfall[] {
  const { w, h } = plan, n = w * h, inside = (x: number, z: number) => x >= 0 && z >= 0 && x < w && z < h;
  // Two places in every cell: on top (i), and in the water or below a bridge (n + i).
  const top = new Uint8Array(n), low = new Float64Array(n).fill(NaN), wet = new Uint8Array(n), steep = new Float64Array(n).fill(NaN);
  /** Below a bridge, at one of its sides: whether there is room between the ground and the bridge, which is solid down to a multiple of 512. */
  const through = (x: number, z: number, dir: number) => {
    const i = z * w + x;
    if (plan.kind[i] !== Kind.bridge) return true;
    const a = z * (w + 1) + x, [p, q] = [[w + 1, w + 2], [0, w + 1], [0, 1], [1, w + 2]][dir], g = (plan.ground[a + p] + plan.ground[a + q]) / 2;
    return (wet[i] === 1 && g < plan.liquid - 100) || g + BODY <= beneath(plan.top[i] * STEP);
  };
  for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) {
    const i = z * w + x, k = plan.kind[i], a = z * (w + 1) + x, g = [a, a + 1, a + w + 1, a + w + 2].map((c) => plan.ground[c]);
    top[i] = standing(plan, x, z) !== undefined || k === Kind.block ? 1 : 0;
    if (k === Kind.liquid) { low[i] = plan.liquid; wet[i] = 1; }
    if (k === Kind.ground && Math.max(Math.abs(g[0] - g[1]), Math.abs(g[2] - g[3]), Math.abs(g[0] - g[2]), Math.abs(g[1] - g[3])) > STEEP) steep[i] = (g[0] + g[1] + g[2] + g[3]) / 4;
    if (k !== Kind.bridge || DIRS.some(([p, q]) => inside(x + p, z + q) && plan.kind[(z + q) * w + x + p] === Kind.empty)) continue;
    const mean = (g[0] + g[1] + g[2] + g[3]) / 4;
    if (plan.liquid && Math.min(...g) < plan.liquid - 60) { low[i] = plan.liquid; wet[i] = 1; } else if (mean + BODY <= beneath(plan.top[i] * STEP)) low[i] = mean;
  }
  const on: number[][] = Array.from({ length: n * 2 }, () => []), back: number[][] = Array.from({ length: n * 2 }, () => []);
  for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) for (let dir = 0; dir < 4; dir++) {
    const nx = x + DIRS[dir][0], nz = z + DIRS[dir][1], i = z * w + x, j = nz * w + nx;
    if (!inside(nx, nz)) continue;
    const mine = [top[i] ? side(plan, x, z, dir) : NaN, low[i]], theirs = [top[j] ? side(plan, nx, nz, (dir + 2) & 3) : NaN, low[j]];
    for (const a of [0, 1]) for (const b of [0, 1]) {
      if (Number.isNaN(mine[a]) || Number.isNaN(theirs[b])) continue;
      const swims = a === 1 && wet[i] === 1, up = theirs[b] - mine[a];
      if (b === 1 && !wet[j] && up > RISE + 8) continue;
      if ((a === 1 && !through(x, z, dir)) || (b === 1 && !through(nx, nz, (dir + 2) & 3))) continue;
      if (b === 1 && plan.kind[j] === Kind.bridge && mine[a] > beneath(plan.top[j] * STEP)) continue; // he walks onto it, not under it
      if ((a === 0 && mine[0] > steep[i]) || (b === 0 && theirs[0] < steep[j])) continue; // down such ground, never up
      if (b === 0 && up > (swims ? OUT_OF_WATER : RISE + 8)) continue;
      on[a * n + i].push(b * n + j);
      if (!tight.has(i) && !tight.has(j)) back[b * n + j].push(a * n + i);
    }
  }
  for (const [i, j] of rides) for (const ways of [on, back]) { ways[i].push(j); ways[j].push(i); }
  const all = (ways: number[][]) => { const seen = new Uint8Array(n * 2), todo = [from[1] * w + from[0]]; seen[todo[0]] = 1; for (const k of todo) for (const q of ways[k]) if (!seen[q]) { seen[q] = 1; todo.push(q); } return seen; };
  const there = all(on), home = all(back), out: Pitfall[] = [];
  for (let k = 0; k < n * 2; k++) if (there[k] && !home[k] && !tight.has(k % n)) out.push({ cell: [(k % n) % w, Math.floor((k % n) / w)], low: k >= n });
  return out;
}
/** Where a bridge ends below. */
const beneath = (top: number) => ((top - 1) >> 9) * 512;
export { SECOND };
