/**
 * New tracks for the two races against Jake (docs/re/races.md). A race has no laps: whoever is first in the box
 * at the finish wins. Jake is the room's only "monkey"; he runs along a chain of one-way path points.
 */
import type { Level, Vec3 } from '../formats/level.js';
import { type PackRecord, parsePack, rebuildPack } from '../formats/texturePack.js';
import { AWAY, BUSY, CELL, DIRS, Kind, type LandPlan, cellAt, cutOf, middle, standing } from './plan.js';
import { side } from './shape.js';

/** The rooms of the races, and where the middle of the room is on their little map, in dots of 256 units. */
export const RACES: Readonly<Record<number, { middle: [number, number] }>> = { 0x13: { middle: [32, 68] }, 0x24: { middle: [40, 40] } };
export const isRace = (area: number): boolean => area in RACES;

/** The finish: a box on the ground. */
export interface Finish { pos: Vec3; half: [number, number] }

/** Differences he just walks over, steps he jumps up, and steps he goes down. */
const SMOOTH = 48, JUMP = 300, DROP = 1100;
/** Beside whom he starts, and where he waits after the race. */
const BESIDE = 768, WAITING = 288;
/** Path points of the originals are up to 1600 apart. */
const LONGEST = 1100;

const EIGHT: readonly [number, number][] = [[0, 1], [-1, 0], [0, -1], [1, 0], [1, 1], [-1, 1], [-1, -1], [1, -1]];

export interface Course {
  /** From the start to the finish; the last one is where he waits. */
  points: Vec3[];
  /** Cells on the way. */
  cells: [number, number][];
  length: number;
}

/** Jake's way from the start to the finish, or undefined if there is none he can take. */
export function raceCourse(plan: LandPlan, start: { pos: Vec3; angle: number }, finish: Finish): Course | undefined {
  const { w, h } = plan, open = (x: number, z: number) => standing(plan, x, z) !== undefined && !(plan.look[z * w + x] & AWAY) && !(plan.kind[z * w + x] === Kind.block && cutOf(plan.look[z * w + x]));
  /** How much higher the next cell begins, or undefined if he cannot go there. */
  const step = (x: number, z: number, dir: number): number | undefined => {
    const [dx, dz] = DIRS[dir];
    if (!open(x, z) || !open(x + dx, z + dz)) return undefined;
    const up = side(plan, x + dx, z + dz, (dir + 2) & 3) - side(plan, x, z, dir);
    return up > JUMP || up < -DROP ? undefined : up;
  };
  const smooth = (x: number, z: number, dir: number) => Math.abs(step(x, z, dir) ?? Infinity) <= SMOOTH;
  const a = (start.angle * Math.PI) / 2048, across: [number, number] = [Math.round(Math.cos(a)), -Math.round(Math.sin(a))];
  const from = [BESIDE, -BESIDE, CELL, -CELL, 0].map((k): Vec3 => [start.pos[0] + across[0] * k, start.pos[1], start.pos[2] + across[1] * k])
    .find((p) => { const y = standing(plan, ...cellAt(plan, p[0], p[2])); return y !== undefined && Math.abs(y + start.pos[1]) <= SMOOTH * 2; });
  const goal = cellAt(plan, finish.pos[0], finish.pos[2]);
  if (!from || !open(...goal)) return undefined;

  // Dijkstra; not along the walls where there is room, and round what stands in the way.
  const full = (x: number, z: number) => x >= 0 && z >= 0 && x < w && z < h && (plan.look[z * w + x] & BUSY) !== 0;
  const id = (x: number, z: number) => z * w + x, cost = new Float64Array(w * h).fill(Infinity), back = new Int32Array(w * h).fill(-1), done = new Uint8Array(w * h);
  const tight = Float64Array.from({ length: w * h }, (_, i) => (open(i % w, Math.floor(i / w)) ? DIRS.reduce((n, _d, dir) => n + (smooth(i % w, Math.floor(i / w), dir) ? 0 : 0.35), 0) + (full(i % w, Math.floor(i / w)) ? 16 : EIGHT.some(([dx, dz]) => full((i % w) + dx, Math.floor(i / w) + dz)) ? 0.6 : 0) : 9));
  const [sx, sz] = cellAt(plan, from[0], from[2]);
  cost[id(sx, sz)] = 0;
  for (;;) {
    let i = -1;
    for (let k = 0; k < cost.length; k++) if (!done[k] && cost[k] < Infinity && (i < 0 || cost[k] < cost[i])) i = k;
    if (i < 0) return undefined;
    done[i] = 1;
    const x = i % w, z = Math.floor(i / w);
    if (x === goal[0] && z === goal[1]) break;
    EIGHT.forEach(([dx, dz], dir) => {
      const nx = x + dx, nz = z + dz;
      if (nx < 0 || nz < 0 || nx >= w || nz >= h || !open(nx, nz)) return;
      let far = 1;
      if (dir < 4) {
        const up = step(x, z, dir);
        if (up === undefined) return;
        far += up > SMOOTH ? 3 : up < -SMOOTH ? 1 : 0;
      } else {
        const b = dx > 0 ? 3 : 1, c = dz > 0 ? 0 : 2;
        if (!(smooth(x, z, b) && smooth(x + dx, z, c) && smooth(x, z, c) && smooth(x, z + dz, b))) return;
        far = Math.SQRT2;
      }
      const all = cost[i] + far * (1 + (tight[i] + tight[id(nx, nz)]) / 2);
      if (all < cost[id(nx, nz)]) { cost[id(nx, nz)] = all; back[id(nx, nz)] = i; }
    });
  }
  const cells: [number, number][] = [];
  for (let i = id(...goal); i >= 0; i = back[i]) cells.unshift([i % w, Math.floor(i / w)]);

  const on = (x: number, z: number): Vec3 => { const [a1, b1] = middle(plan, x, z); return [a1, -Math.round(standing(plan, x, z)!), b1]; };
  const list: { p: Vec3; must: boolean }[] = [{ p: [Math.round(from[0]), start.pos[1], Math.round(from[2])], must: true }];
  cells.slice(1, -1).forEach(([x, z], k) => {
    const [px, pz] = cells[k], dir = DIRS.findIndex(([dx, dz]) => px + dx === x && pz + dz === z), up = dir < 0 ? 0 : step(px, pz, dir)!, here = on(x, z);
    if (up > SMOOTH) {
      // A point in the air above the edge: like the originals do it, he jumps up along it.
      const [ox, oz] = middle(plan, px, pz);
      list[list.length - 1].must = true;
      list.push({ p: [ox + DIRS[dir][0] * 192, -Math.round(side(plan, x, z, (dir + 2) & 3)) - 224, oz + DIRS[dir][1] * 192], must: true });
    }
    list.push({ p: here, must: Math.abs(up) > SMOOTH });
  });
  const end: Vec3 = [Math.round(finish.pos[0]), -Math.round(standing(plan, ...goal)!), Math.round(finish.pos[2])];
  list.push({ p: end, must: true });
  // As few as describe the way.
  for (let i = 1; i < list.length - 1;) {
    const [p, q, r] = [list[i - 1].p, list[i].p, list[i + 1].p], far = Math.hypot(r[0] - p[0], r[2] - p[2]), t = Math.hypot(q[0] - p[0], q[2] - p[2]) / (far || 1);
    const off = Math.abs((r[0] - p[0]) * (q[2] - p[2]) - (r[2] - p[2]) * (q[0] - p[0])) / (far || 1);
    if (!list[i].must && far <= LONGEST && off < 16 && Math.abs(p[1] + (r[1] - p[1]) * t - q[1]) < 24) list.splice(i, 1); else i++;
  }
  const points = list.map((q) => q.p), last = points[points.length - 2], dx = end[0] - last[0], dz = end[2] - last[2], far = Math.hypot(dx, dz) || 1;
  // Out of the way of whoever comes in after him.
  const aside = [1, -1].map((s): Vec3 => [Math.round(end[0] - (dz / far) * WAITING * s), end[1], Math.round(end[2] + (dx / far) * WAITING * s)]).find((p) => open(...cellAt(plan, p[0], p[2])));
  points.push(aside ?? [end[0] + 32, end[1], end[2]]);
  const length = points.slice(1, -1).reduce((n, p, i) => n + Math.hypot(p[0] - points[i][0], p[2] - points[i][2]), 0);
  return { points, cells, length };
}

const POINTS = 0x488, POINT = 24, OTHER_PLACES = 0x88, EDGE = 12;
const OUT = 0x4000, IN = 0x8000, WAITS = 8;
/** How he gets from one point to the next: on the level, up or down a slope, with a jump. */
const LEVEL = 2, SLOPE = 3, LEAP = 0x22;

/** His way in the game's format: he starts at the first point; the last but one is his goal (first entry of the other places). */
export function courseBlock({ points }: Course): Uint8Array {
  const n = points.length, links: number[][] = points.map((_, i) => {
    if (i === n - 1) return [(n - 2) | IN | OUT];
    return [...(i ? [(i - 1) | IN] : []), (i + 1) | OUT | (i === n - 2 ? IN : 0)];
  });
  const linksAt = POINTS + n * POINT, edgesAt = (linksAt + links.reduce((s, l) => s + l.length, 0) * 2 + 3) & ~3;
  const b = new Uint8Array(edgesAt + (n - 1) * EDGE), v = new DataView(b.buffer);
  v.setUint16(0, 5, true);
  v.setInt16(2, linksAt, true);
  v.setUint16(4, n - 1, true);
  v.setInt16(6, edgesAt, true);
  for (let i = 8; i < POINTS; i += 2) v.setInt16(i, -1, true);
  v.setInt16(8, 0, true);
  v.setInt16(OTHER_PLACES, n - 2, true);
  let at = linksAt;
  points.forEach((p, i) => {
    const o = POINTS + i * POINT;
    v.setUint32(o, i >= n - 2 ? WAITS : 0, true);
    p.forEach((c, k) => v.setInt16(o + 4 + k * 2, c, true));
    b[o + 10] = links[i].length;
    b[o + 11] = links[i].filter((l) => l & OUT).length;
    for (const l of links[i]) { v.setUint16(at, l, true); at += 2; }
    if (i === n - 1) return;
    const up = p[1] - points[i + 1][1], far = Math.hypot(p[0] - points[i + 1][0], p[2] - points[i + 1][2]);
    [i, i + 1, Math.abs(up) > far * 0.7 ? LEAP : Math.abs(up) > SMOOTH ? SLOPE : LEVEL].forEach((x, k) => v.setInt16(edgesAt + i * EDGE + k * 2, x, true));
  });
  return b;
}

const GIMMICKS = 4, GROUP = 8, RECORD = 24;

/** Where the finish is written: a record of type 0 that belongs to no zone. */
export function finishRecord(level: Level): number {
  const sec = level.sections[GIMMICKS], v = new DataView(level.bytes.buffer, level.bytes.byteOffset, level.bytes.byteLength), { groups, records } = level.gimmicks;
  const at = Array.from({ length: records }, (_, i) => sec.offset + 4 + groups.length * GROUP + i * RECORD).filter((o) => v.getInt16(o, true) === 0 && v.getInt16(o + 4, true) === -1 && v.getInt16(o + 14, true) > 0);
  if (at.length !== 1) throw new Error('This room has no finish.');
  return at[0];
}

export function readFinish(level: Level): Finish {
  const v = new DataView(level.bytes.buffer, level.bytes.byteOffset), o = finishRecord(level), n = (k: number) => v.getInt16(o + 8 + k * 2, true);
  return { pos: [n(0), n(1), n(2)], half: [n(3), n(4)] };
}

export function writeFinish(bytes: Uint8Array, at: number, { pos, half }: Finish): void {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  [...pos, ...half].forEach((n, k) => v.setInt16(at + 8 + k * 2, Math.round(n), true));
}

/** The palette and place of the little map (0x8013D424). */
const MAP = { x: 384, clut: [432, 255] };
const colour = (r: number, g: number, b: number) => 0x8000 | (b << 10) | (g << 5) | r;
/** Like the originals: a golden line around green ground, blue water, white places for start and finish. */
const CLEAR = 15, WHITE = 0, GLOW = 1, LINE = 2, WATER = 3, BANK = 4, HOLE = 5, GREENS = 6, STEPS = 8;
const PALETTE = [0xffff, colour(5, 5, 0), colour(23, 23, 0), colour(0, 31, 31), colour(0, 12, 20), colour(3, 3, 3), ...Array.from({ length: STEPS }, (_, i) => colour(Math.max(0, i - 5) * 4, 11 + Math.round((i * 20) / (STEPS - 1)), 0)), 0x801f, 0];

/** The land as a picture: one number of the palette for each dot. */
export function mapDots(plan: LandPlan, w: number, h: number, [mx, mz]: [number, number], places: Vec3[]): Uint8Array {
  const out = new Uint8Array(w * h).fill(CLEAR), at = (x: number, y: number): [number, number] => cellAt(plan, (x + 0.5 - mx) * 256, (mz - y - 0.5) * 256);
  const seen = (x: number, z: number) => x >= 0 && z >= 0 && x < plan.w && z < plan.h && !(plan.look[z * plan.w + x] & AWAY && plan.kind[z * plan.w + x] !== Kind.liquid) && plan.kind[z * plan.w + x] !== Kind.rim && plan.kind[z * plan.w + x] !== Kind.fence;
  const tops = Array.from({ length: plan.w * plan.h }, (_, i) => (seen(i % plan.w, Math.floor(i / plan.w)) ? standing(plan, i % plan.w, Math.floor(i / plan.w)) : undefined)).filter((y): y is number => y !== undefined);
  const low = Math.min(...tops), range = Math.max(512, Math.max(...tops) - low);
  const inside = (x: number, y: number) => seen(...at(x, y));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [cx, cz] = at(x, y);
    if (inside(x, y)) {
      const kind = plan.kind[cz * plan.w + cx], top = standing(plan, cx, cz);
      out[y * w + x] = kind === Kind.liquid ? ([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => { const [ox, oz] = at(x + a, y + b); return seen(ox, oz) && plan.kind[oz * plan.w + ox] === Kind.ground; }) ? BANK : WATER)
        : top === undefined ? HOLE : GREENS + Math.round(((top - low) / range) * (STEPS - 2));
      continue;
    }
    const near = (r: number) => { for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) if (Math.abs(a) + Math.abs(b) <= r && inside(x + a, y + b)) return true; return false; };
    if (near(1)) out[y * w + x] = LINE; else if (near(2)) out[y * w + x] = GLOW;
  }
  for (const p of places) {
    const px = mx + p[0] / 256, py = mz - p[2] / 256;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (Math.hypot(x + 0.5 - px, y + 0.5 - py) < 3.1) out[y * w + x] = WHITE;
  }
  return out;
}

const isMap = (r: PackRecord) => r.clut?.x === MAP.clut[0] && r.clut.y === MAP.clut[1] && r.image.x === MAP.x;

/** The room's pictures with a new little map in them. */
export function withMap(pack: Uint8Array, area: number, plan: LandPlan, places: Vec3[], maxBytes?: number): Uint8Array {
  const records = parsePack(pack), i = records.findIndex(isMap);
  if (i < 0) throw new Error('The little map of the race is not where it should be.');
  const r = records[i], w = r.image.w * 4, dots = mapDots(plan, w, r.image.h, RACES[area].middle, places), data = new Uint16Array(r.image.data.length);
  dots.forEach((c, k) => { data[k >> 2] |= c << ((k & 3) * 4); });
  records[i] = { ...r, clut: { ...r.clut!, data: Uint16Array.from(PALETTE) }, image: { ...r.image, data } };
  return rebuildPack(pack, records, maxBytes);
}
