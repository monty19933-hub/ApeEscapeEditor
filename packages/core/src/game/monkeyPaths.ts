import type { Level, Vec3 } from '../formats/level.js';
import { Footing } from './footing.js';

/**
 * The network of points monkeys walk along (nav block, docs/re/level-format.md §6). Each point has
 * a list of links; a link is a point number and two flags. Links come in pairs, and only those
 * with both flags are open in both directions.
 */
export interface PathPoint { pos: Vec3; flags: number; links: { to: number; twoWay: boolean }[] }

const POINTS = 0x488, POINT = 24, TWO_WAY = 0xc000;

export function monkeyPaths(level: Level): PathPoint[] {
  const nav = level.monkeys.navOffset;
  if (nav === undefined) return [];
  const v = new DataView(level.bytes.buffer, level.bytes.byteOffset, level.bytes.byteLength);
  let at = nav + v.getInt16(nav + 2, true);
  return Array.from({ length: level.monkeys.navNodeCount }, (_, i) => {
    const o = nav + POINTS + i * POINT;
    const links = Array.from({ length: v.getUint8(o + 10) }, () => {
      const w = v.getUint16(at, true);
      at += 2;
      return { to: w & 0x3ff, twoWay: (w & TWO_WAY) === TWO_WAY };
    });
    return { pos: [v.getInt16(o + 4, true), v.getInt16(o + 6, true), v.getInt16(o + 8, true)], flags: v.getUint32(o, true), links };
  });
}

/** A monkey that starts here sits on something that moves, such as a trapeze: the game puts it there. */
const SEAT = 0x400;

/** Spike gets up 338 units with a jump (seen in the game); a path that rises less is open to him both ways. */
const STEP = 256;
/** Longer links lead over gaps now and then. */
const STRIDE = 1024;
/** Points without a mark, and those marked as a place to wait. Others have a meaning that is not known. */
const plain = (p: PathPoint) => (p.flags & ~0x80000) === 0;

/**
 * Points a monkey could stand on instead of `from`, such that whoever reaches the old place
 * reaches the new one on foot, and back: only links that go both ways, without high steps, walls or
 * gaps in between, and never from land into water, where only the Water Net catches monkeys.
 * None for a monkey that rides on something. `curves`: whether the way may lead over curved ramps; `fences`: whether
 * fences are in the way.
 */
export function placesNear(level: Level, points: PathPoint[], from: number[], curves = true, fences = true): number[] {
  if (from.some((i) => points[i] && points[i].flags & SEAT)) return [];
  const seen = new Set(from.filter((i) => points[i])), todo = [...seen], footing = new Footing(level, false, curves, fences);
  while (todo.length) {
    const a = points[todo.pop()!];
    for (const { to, twoWay } of a.links) {
      const b = points[to];
      if (!b || !twoWay || seen.has(to) || Math.abs(b.pos[1] - a.pos[1]) > STEP || Math.hypot(b.pos[0] - a.pos[0], b.pos[2] - a.pos[2]) > STRIDE || !footing.open(a.pos, b.pos)) continue;
      seen.add(to);
      todo.push(to);
    }
  }
  return [...seen].filter((i) => plain(points[i])).sort((a, b) => a - b);
}
