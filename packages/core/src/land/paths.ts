/** The path points monkeys walk along in new land (docs/re/level-format.md §6). */
import type { Vec3 } from '../formats/level.js';
import { AWAY, BUSY, Kind, LandPlan, middle, standing } from './plan.js';

/** Most points a room of the game has is 274; a point number has 10 bits. */
const MOST = 420;
/** Neighbours higher or lower than this are not joined: monkeys walk, they do not climb here. */
const RISE = 230;

export interface PathNet { points: { cell: [number, number]; pos: Vec3 }[]; links: number[][] }

/** Points in the middle of all cells where one can walk, joined with their neighbours; the monkeys' homes come first. */
export function pathNet(plan: LandPlan): PathNet {
  const open = (x: number, z: number): number | undefined => {
    if (x < 0 || z < 0 || x >= plan.w || z >= plan.h) return undefined;
    const i = z * plan.w + x;
    if (plan.look[i] & (BUSY | AWAY)) return undefined;
    const y = standing(plan, x, z);
    return y !== undefined && plan.kind[i] === Kind.ground && plan.liquid && y < plan.liquid + 32 ? undefined : y;
  };
  const cells: [number, number][] = [...plan.homes];
  const home = new Set(plan.homes.map((c) => c.join()));
  // Too many: only every other cell, like the black fields of a chess board.
  const all: [number, number][] = [];
  for (let z = 0; z < plan.h; z++) for (let x = 0; x < plan.w; x++) if (open(x, z) !== undefined && !home.has(`${x},${z}`)) all.push([x, z]);
  const thin = all.length + cells.length > MOST;
  cells.push(...all.filter(([x, z]) => !thin || ((x + z) & 1) === 0 || narrow(open, x, z)).slice(0, MOST - cells.length));
  const at = new Map(cells.map((c, i) => [c.join(), i]));
  const near = (a: number | undefined, b: number | undefined) => a !== undefined && b !== undefined && Math.abs(a - b) <= RISE;
  const links = cells.map(([x, z]) => {
    const y = open(x, z) ?? standing(plan, x, z), out: number[] = [];
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const to = at.get(`${x + dx},${z + dz}`);
        if ((!dx && !dz) || to === undefined || !near(y, open(x + dx, z + dz) ?? standing(plan, x + dx, z + dz))) continue;
        // Not around the corner of a block.
        if (dx && dz && !(near(y, open(x + dx, z)) && near(y, open(x, z + dz)))) continue;
        out.push(to);
      }
    }
    return out.sort((a, b) => a - b);
  });
  return { points: cells.map((cell) => ({ cell, pos: [...spot(plan, cell)] as Vec3 })), links };
}

const narrow = (open: (x: number, z: number) => number | undefined, x: number, z: number) =>
  [[1, 0], [0, 1]].some(([dx, dz]) => open(x + dx, z + dz) === undefined && open(x - dx, z - dz) === undefined);

/** Where one stands in the middle of a cell. */
export function spot(plan: LandPlan, [x, z]: [number, number]): Vec3 {
  const [px, pz] = middle(plan, x, z);
  return [px, -Math.round(standing(plan, x, z) ?? 0), pz];
}

const POINTS = 0x488, POINT = 24, BOTH_WAYS = 0xc000;

/** The network in the game's format. The first point is the only start: monkeys are added like in any other room. */
export function navBlock(net: PathNet): Uint8Array {
  const n = net.points.length, count = net.links.reduce((s, l) => s + l.length, 0), linksAt = POINTS + n * POINT, end = linksAt + count * 2;
  const b = new Uint8Array((end + 3) & ~3), v = new DataView(b.buffer);
  v.setUint16(0, 5, true);
  v.setInt16(2, linksAt, true);
  v.setUint16(4, 0, true);
  v.setInt16(6, end, true);
  for (let i = 8; i < POINTS; i += 2) v.setInt16(i, -1, true);
  v.setInt16(8, 0, true);
  let at = linksAt;
  net.points.forEach(({ pos }, i) => {
    const o = POINTS + i * POINT, links = net.links[i];
    pos.forEach((c, k) => v.setInt16(o + 4 + k * 2, c, true));
    b[o + 10] = links.length;
    b[o + 11] = links.length;
    for (const l of links) { v.setUint16(at, l | BOTH_WAYS, true); at += 2; }
  });
  return b;
}

const ROWS = 8;
/**
 * Other places for the monkeys, one list for each start (table +0x88): points of the same part of the
 * network, near and far. Without them the game takes any point of the room (0x8003AFB4).
 */
export function fillOtherPlaces(bytes: Uint8Array, nav: number, starts: number[]): void {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = (v.getInt16(nav + 2, true) - POINTS) / POINT;
  const first: number[] = [];
  let at = nav + v.getInt16(nav + 2, true);
  for (let i = 0; i < count; i++) { first.push(at); at += b10(bytes, nav, i) * 2; }
  starts.forEach((start, row) => {
    if (row >= ROWS || start < 0 || start >= count) return;
    const order = [start], seen = new Set(order);
    for (const p of order) for (let k = 0; k < b10(bytes, nav, p); k++) {
      const to = v.getUint16(first[p] + k * 2, true) & 0x3ff;
      if (!seen.has(to)) { seen.add(to); order.push(to); }
    }
    for (let k = 0; k < ROWS * ROWS; k++) v.setInt16(nav + 0x88 + (row * ROWS * ROWS + k) * 2, k < ROWS ? order[Math.min(order.length - 1, Math.floor((order.length * (k + 1)) / (ROWS + 1)))] : -1, true);
  });
}
const b10 = (b: Uint8Array, nav: number, i: number) => b[nav + POINTS + i * POINT + 10];
