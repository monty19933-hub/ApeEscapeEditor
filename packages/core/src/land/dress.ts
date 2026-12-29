/**
 * Where plants can stand in a room that keeps its land (docs/re/land.md §5): beside walls, on ground that is drawn
 * and lies still, away from everything the room's program uses. They have no solid part, so bosses, rides and lessons
 * go on as before.
 */
import { type CollisionVolume as Volume, type Level, type Vec3, isSkyType, rotate } from '../formats/level.js';
import { Footing } from '../game/footing.js';

const STEP = 128;
/** As far as a plant reaches, and a little: all of it is even. */
const EVEN = 192;
/** A wall this near or nearer. */
const NEAR = 384;
/** Room around the ways in and out, things to take, creatures and everything that moves. */
const CLEAR = 640;
const STILL = 1;

/** Heights of what is drawn at a point, from the ground and the pieces that stay where they are. */
function drawnAt(level: Level, moving: ReadonlySet<number>): (x: number, z: number, y: number) => boolean {
  const flat: number[][] = [];
  for (const ins of level.instances) {
    const m = level.models[ins.model];
    if (!m || isSkyType(m.renderType) || m.renderType === 3 || moving.has(ins.index)) continue;
    const p = m.verts.map((q) => rotate(q, ins.rot).map((c, k) => c + ins.pos[k]));
    for (const poly of m.polys) for (const [a, b, c] of poly.v.length === 4 ? [[0, 1, 2], [1, 3, 2]] : [[0, 1, 2]]) {
      const [s, t, u] = [p[poly.v[a]], p[poly.v[b]], p[poly.v[c]]];
      if (s && t && u && Math.max(s[1], t[1], u[1]) - Math.min(s[1], t[1], u[1]) < 48) flat.push([...s, ...t, ...u]);
    }
  }
  const t = level.terrain;
  return (x, z, y) => {
    if (t) {
      const i = Math.floor((x - t.origin[0]) / 512), j = Math.floor((z - t.origin[1]) / 512);
      if (t.drawn && i >= 0 && j >= 0 && i < t.w && j < t.h && t.cells[j * t.w + i] & 1 && Math.abs(t.heights[(t.w + 1) * (t.h + 1) + j * t.w + i] - y) < 48) return true;
    }
    return flat.some(([ax, ay, az, bx, , bz, cx, , cz]) => {
      if (Math.abs(ay - y) > 48) return false;
      const d1 = (x - bx) * (az - bz) - (ax - bx) * (z - bz), d2 = (x - cx) * (bz - cz) - (bx - cx) * (z - cz), d3 = (x - ax) * (cz - az) - (cx - ax) * (z - az);
      return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
    });
  };
}

/** Places for plants, all of which Spike can get near on foot. */
export function plantSpots(level: Level): Vec3[] {
  const { collision: c } = level, still = (v: Volume) => (v.flags & STILL) !== 0 && v.kind === 0, zone = (v: Volume) => v.kind === 9 && (v.flags & 0x8000) !== 0;
  // Zones are not things: water, deadly ground (which `Footing` knows) and places where the camera changes.
  const movers = c.volumes.filter((v) => !still(v) && !zone(v)), moving = new Set(movers.map((v) => v.instance).filter((i) => i >= 0));
  const foot = new Footing({ ...level, collision: { ...c, volumes: c.volumes.filter((v) => still(v) || zone(v)) } }, true, false, false), drawn = drawnAt(level, moving);
  // Not every room has a grid of solid blocks, so the search goes as far as any of its ground.
  const boxes = [[c.origin[0], c.origin[1], c.w * 512, c.h * 512], ...(level.terrain ? [[...level.terrain.origin, level.terrain.w * 512, level.terrain.h * 512]] : []), ...c.volumes.filter(still).map((v) => [v.pos[0] - v.p[0], v.pos[2] - v.p[2], v.p[0] * 2, v.p[2] * 2])].filter((q) => q[2] > 0 && q[3] > 0);
  if (!boxes.length) return [];
  const left = Math.min(...boxes.map((q) => q[0])), back = Math.min(...boxes.map((q) => q[1]));
  const w = Math.ceil((Math.max(...boxes.map((q) => q[0] + q[2])) - left) / STEP), h = Math.ceil((Math.max(...boxes.map((q) => q[1] + q[3])) - back) / STEP);
  const X = (i: number) => left + i * STEP + STEP / 2, Z = (j: number) => back + j * STEP + STEP / 2;
  const floors: number[][] = Array.from({ length: w * h }, (_, k) => foot.stands(X(k % w), Z(Math.floor(k / w))));
  const seen = new Set<string>(), queue: [number, number, number][] = [];
  const put = (i: number, j: number, f: number) => { const k = `${i} ${j} ${f}`; if (!seen.has(k)) { seen.add(k); queue.push([i, j, f]); } };
  for (const s of level.starts) {
    const i = Math.floor((s.pos[0] - left) / STEP), j = Math.floor((s.pos[2] - back) / STEP);
    if (i >= 0 && j >= 0 && i < w && j < h) for (const f of floors[j * w + i]) if (Math.abs(f + s.pos[1]) < 300) put(i, j, f);
  }
  for (let q = 0; q < queue.length; q++) {
    const [i, j, f] = queue[q];
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (i + a >= 0 && j + b >= 0 && i + a < w && j + b < h) for (const g of floors[(j + b) * w + i + a]) if (Math.abs(g - f) < 280) put(i + a, j + b, g);
  }
  const wide = (p: Vec3, half: Vec3, x: number, z: number) => Math.abs(x - p[0]) < half[0] + CLEAR && Math.abs(z - p[2]) < half[2] + CLEAR;
  const points = [...level.starts, ...level.items, ...level.objects, ...level.monkeys.spawns.flatMap((s) => s.candidates)].map((q) => q.pos).concat(level.routes.flat(), level.hints.map((r) => c.volumes[r.volume]?.pos).filter(Boolean));
  const free = (x: number, z: number) => !points.some((p) => Math.hypot(x - p[0], z - p[2]) < CLEAR) && !level.exits.some((e) => wide(e.pos, e.half, x, z)) && !movers.some((v) => wide(v.pos, v.p, x, z));
  const around = Array.from({ length: 8 }, (_, k) => [Math.cos((k * Math.PI) / 4), Math.sin((k * Math.PI) / 4)]);
  return queue.filter(([i, j, f]) => {
    const x = X(i), z = Z(j);
    return free(x, z) && !foot.wet([x, -f, z]) && around.every(([a, b]) => foot.stands(x + a * EVEN, z + b * EVEN).some((g) => Math.abs(g - f) < 16)) && around.some(([a, b]) => foot.wall(x + a * NEAR, z + b * NEAR, f)) && drawn(x, z, -f);
  }).map(([i, j, f]) => [X(i), -Math.round(f), Z(j)]);
}
