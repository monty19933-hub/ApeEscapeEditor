/**
 * Puts things on new land the way the game's own rooms have them: trees in groups at the foot of
 * rocks, stones where a cliff begins, large things in the open, chips that lead somewhere,
 * monkeys in places worth a visit, and someone who watches over them.
 */
import type { Vec3 } from '../formats/level.js';
import type { Dice } from '../project/dice.js';
import { rolling } from './mesh.js';
import type { Mover } from './movers.js';
import { AWAY, BUSY, CELL, Kind, LandPlan, SECOND, STEP, cutOf, groundMiddle, middle, standing } from './plan.js';
import { type Prop, PROPS } from './props.js';
import { type Site, across, reach } from './shape.js';
import { type Solid, closing } from './slits.js';
import type { World } from './worlds.js';

type Cell = [number, number];

export interface Thing { prop: string; pos: Vec3; turn: number; /** Left out first when the room gets too full: large numbers. */ rank: number }
export interface Furniture {
  things: Thing[];
  items: { type: number; pos: Vec3 }[];
  foes: { pos: Vec3; seat: number }[];
  /** Where a hint robot can stand, next to the way in. */
  robot?: Vec3;
}

export interface Wanted {
  monkeys: number;
  /** What the room had: life, coin. */
  jacket: boolean;
  coin: boolean;
  chips: number;
  foes: number;
  robot: boolean;
  /** Fewer things for rooms with little space: 1 = all. */
  plenty: number;
}

const CHIP = 3, BIG_CHIP = 5, COOKIE = 1, JACKET = 2, COIN = 4;
const HOVER = 110;
/** Cells between an enemy and a bridge over a pit. */
const BRIDGEHEAD = 2.9;
/** And between an enemy and the pit itself: a hit throws Spike about 400 units, not quite a cell. */
const EDGE = 1.9;
/** And between an enemy and a way that runs along a pit. */
const REACH = 2;
const DIRS4: Cell[] = [[0, 1], [-1, 0], [0, -1], [1, 0]];
const EIGHT: Cell[] = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]];

/** Height of the ground (or of the block on it) at any point of the room. `bare`: of the ground itself, whatever stands on it. */
export function groundAt(p: LandPlan, px: number, pz: number, bare = false): number | undefined {
  const fx = (px + p.w * 256) / CELL, fz = (pz + p.h * 256) / CELL, x = Math.floor(fx), z = Math.floor(fz);
  if (x < 0 || z < 0 || x >= p.w || z >= p.h) return undefined;
  const i = z * p.w + x, k = p.kind[i];
  if (!bare && (k === Kind.block || k === Kind.bridge)) return p.top[i] * STEP;
  if (!bare && k !== Kind.ground && k !== Kind.cave && k !== Kind.liquid) return undefined;
  const c = (a: number, b: number) => p.ground[(z + b) * (p.w + 1) + x + a], mid = groundMiddle(p, x, z);
  const u = (fx - x) * 2 - 1, w = (fz - z) * 2 - 1, flat = Math.abs(u) > Math.abs(w), r = Math.max(Math.abs(u), Math.abs(w));
  if (!r) return mid;
  const [a, b] = flat ? [c(u > 0 ? 1 : 0, 0), c(u > 0 ? 1 : 0, 1)] : [c(0, w > 0 ? 1 : 0), c(1, w > 0 ? 1 : 0)], along = ((flat ? w : u) / r + 1) / 2;
  return mid * (1 - r) + (a * (1 - along) + b * along) * r;
}

/** Changes the plan: homes, paths, shade under trees, cells that are taken. */
export function furnish(site: Site, world: World, want: Wanted, d: Dice, streets = false, movers: readonly Mover[] = []): Furniture {
  const { plan, steps, clear, lev } = site, { w, h } = plan, n = rolling(d.below(1 << 20));
  const id = (x: number, z: number) => z * w + x, inside = (x: number, z: number) => x >= 0 && z >= 0 && x < w && z < h;
  const cells: Cell[] = [];
  for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) if (steps[id(x, z)] >= 0) cells.push([x, z]);
  const far = Math.max(...cells.map(([x, z]) => steps[id(x, z)])), gap = (a: Cell, b: Cell) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const plainKind = (i: number) => (plan.kind[i] === Kind.ground || plan.kind[i] === Kind.block) && !cutOf(plan.kind[i] === Kind.block ? plan.look[i] : 0);
  const taken = new Uint8Array(w * h), route = new Uint8Array(w * h);
  const free = (x: number, z: number) => inside(x, z) && steps[id(x, z)] >= 0 && !clear[id(x, z)] && !taken[id(x, z)] && plainKind(id(x, z));
  const stand = ([x, z]: Cell) => standing(plan, x, z)!;

  // --- homes of monkeys -------------------------------------------------------------------------
  // Their paths join cells of about the same height; a home needs some room to walk about.
  const walk = new Int16Array(w * h).fill(-1), sizes: number[] = [];
  for (const [x, z] of cells) {
    if (walk[id(x, z)] >= 0) continue;
    const todo: Cell[] = [[x, z]];
    walk[id(x, z)] = sizes.length;
    for (const [cx, cz] of todo) DIRS4.forEach((_, dir) => {
      const next = across(plan, cx, cz, dir);
      if (!next || walk[id(...next)] >= 0 || Math.abs(stand(next) - stand([cx, cz])) > 220) return;
      walk[id(...next)] = sizes.length;
      todo.push(next);
    });
    sizes.push(todo.length);
  }
  const homes: Cell[] = [];
  const quality = new Map<number, number>();
  for (const [x, z] of cells) {
    const i = id(x, z), alone = sizes[walk[i]];
    if (!plainKind(i) || clear[i] || alone < 5 || steps[i] < Math.min(7, far * 0.3) || plan.look[i] & AWAY) continue;
    quality.set(i, (steps[i] / far) * 1.1 + Math.max(0, lev[i]) * 0.12 + (alone < 40 ? 0.35 : 0) + 0.12 * EIGHT.filter(([a, b]) => inside(x + a, z + b) && plan.kind[id(x + a, z + b)] === Kind.rim).length ** 0.5 + d.below(100) / 160);
  }
  for (let room = Math.max(5, w * 0.36); homes.length < want.monkeys && room > 1; room -= 0.7) {
    for (const [i] of [...quality].sort((a, b) => b[1] - a[1])) {
      const c: Cell = [i % w, Math.floor(i / w)];
      if (homes.length >= want.monkeys) break;
      if (homes.every((o) => gap(o, c) >= room && (gap(o, c) >= 2))) homes.push(c);
    }
  }
  if (homes.length < want.monkeys) throw new Error('There is no place for all monkeys in this land.');
  plan.homes = homes;
  for (const [x, z] of homes) { taken[id(x, z)] = 1; plan.look[id(x, z)] &= ~AWAY; }

  // --- the ways ----------------------------------------------------------------------------------
  const from = site.start, before = new Int32Array(w * h).fill(-1), order: Cell[] = [from];
  before[id(...from)] = id(...from);
  // A lift stands in the way half of the time: ways lead around it, and those around it stay open.
  const lifts = new Set(movers.flatMap((m) => (m.what === 'lift' ? m.lane : [])).map((c) => id(...c)));
  for (const c of order) for (const dir of [0, 1, 2, 3]) { const next = across(plan, ...c, dir); if (next && before[id(...next)] < 0 && !lifts.has(id(...next))) { before[id(...next)] = id(...c); order.push(next); } }
  const wayTo = ([x, z]: Cell): Cell[] => {
    const out: Cell[] = [];
    for (let i = id(x, z); before[i] >= 0; i = before[i]) { out.push([i % w, Math.floor(i / w)]); if (before[i] === i) break; }
    return out.reverse();
  };
  const goals = [...site.gates.slice(1).map((g): Cell => [Math.floor(g.arrive[0]), Math.floor(g.arrive[1])]), ...homes], ways = goals.map(wayTo);
  ways.forEach((way) => way.forEach(([x, z]) => { route[id(x, z)] = 1; }));
  const corner = (i: number, j: number) => j * (w + 1) + i;
  const paint = (i: number, j: number) => { plan.paint[corner(i, j)] |= SECOND; };
  const path = d.below(100) < (site.built ? 55 : 60);
  if (path) {
    ways.slice(0, Math.max(1, site.gates.length - 1) + 1).forEach((way) => way.forEach(([x, z]) => {
      const i = id(x, z);
      if (plan.kind[i] === Kind.block) plan.look[i] = (plan.look[i] & ~0x30) | 0x10;
      paint(x, z);
      if (n(x, z, 3) > -0.1) paint(x + 1, z);
      if (n(z, x, 3) > -0.1) paint(x, z + 1);
      if (n(x, z, 3) > 0.2) paint(x + 1, z + 1);
    }));
  }
  const patches = path ? 0.52 : 0.26;
  if (site.built) {
    // Paved squares, and the tops of walls.
    for (const [x, z] of cells) {
      const i = id(x, z), narrow = [[1, 0], [0, 1]].some(([a, b]) => [1, -1].every((q) => inside(x + a * q, z + b * q) && lev[id(x + a * q, z + b * q)] < lev[i]));
      if (plan.kind[i] === Kind.block && (narrow || (streets && !(plan.look[i] & 0x30) && n(lev[i] * 7 + (x >> 3), z >> 3, 1) > 0.1))) plan.look[i] = (plan.look[i] & ~0x30) | 0x20;
    }
    for (let j = 0; j <= h; j++) for (let i = 0; i <= w; i++) if (n(Math.floor(i / 2), Math.floor(j / 2), 3) > patches * 0.7) paint(i, j);
  } else for (let j = 0; j <= h; j++) for (let i = 0; i <= w; i++) if (n(i, j, 4) + 0.3 * n(i, j, 2) > patches) paint(i, j);

  // --- scenery ----------------------------------------------------------------------------------
  const things: Thing[] = [], solids: (Solid | undefined)[] = [], blocked = new Set<number>();
  const mustReach = [...site.gates.map((g): Cell => [Math.floor(g.arrive[0]), Math.floor(g.arrive[1])]), ...homes];
  /** Whether everything can still be reached if these cells are full. */
  const passable = (more: number[]) => {
    const p: LandPlan = { ...plan, kind: plan.kind.slice() };
    for (const i of [...blocked, ...more, ...lifts]) p.kind[i] = Kind.empty;
    const r = reach(p, from);
    return mustReach.every((c) => r[id(...c)] >= 0) && r.reduce((s, v) => s + (v >= 0 ? 1 : 0), 0) > (cells.length - blocked.size - more.length - lifts.size) * 0.94;
  };
  const shade = ([x, z]: Cell, much: number) => { for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { const c = corner(x + a, z + b), old = plan.paint[c]; plan.paint[c] = (old & SECOND) | Math.min(52, (old & 127) + much); } };
  /** Puts a thing with its foot at a point if the ground there is even enough. */
  const put = (name: string, px: number, pz: number, rank: number, turn = d.below(4)): boolean => {
    const p: Prop = PROPS[name], [bx, , bz] = p.box ?? p.half.map((q) => (q > 400 ? q * 0.8 : Math.min(q, 200))).flatMap((q, k) => (k ? [0, q] : [q])), [sx, sz] = turn & 1 ? [bz, bx] : [bx, bz];
    const ys: number[] = [], under = new Set<number>();
    const nx = Math.max(1, Math.ceil(sx / 256)), nz = Math.max(1, Math.ceil(sz / 256));
    for (let a = -nx; a <= nx; a++) for (let b = -nz; b <= nz; b++) {
      const qx = px + (a / nx) * sx, qz = pz + (b / nz) * sz, x = Math.floor((qx + w * 256) / CELL), z = Math.floor((qz + h * 256) / CELL), y = groundAt(plan, qx, qz);
      if (y === undefined || !free(x, z)) return false;
      ys.push(y);
      under.add(id(x, z));
    }
    const low = Math.min(...ys), high = Math.max(...ys);
    if (high - low > (p.box ? 90 : 160) || (low < plan.liquid + 40 && plan.liquid)) return false;
    // Even a trunk may not stand in the only way.
    const solid = p.box ? [...under] : [];
    if (p.box && [...under].some((i) => route[i]) && Math.max(sx, sz) > 120) return false;
    if (solid.length && !passable(solid)) return false;
    solid.forEach((i) => blocked.add(i));
    for (const i of under) { if (p.box) { taken[i] = 1; plan.look[i] |= BUSY; } }
    solids.push(p.box ? { x: px, z: pz, sx, sz, top: low + p.box[1] } : undefined);
    things.push({ prop: name, pos: [Math.round(px), -Math.round(low - Math.min(24, (high - low) / 2) - 4), Math.round(pz)], turn, rank });
    return true;
  };
  const near = (c: Cell, off = 130): [number, number] => { const [x, z] = middle(plan, ...c); return [x + d.between(-off, off), z + d.between(-off, off)]; };
  /** Box-shaped things stand square in the cells they fill, close to walls. */
  const place = (name: string, c: Cell, rank: number, off = 130, turn = d.below(4)): boolean => {
    const box = PROPS[name].box;
    if (!box || Math.max(box[0], box[2]) < 200) return put(name, ...near(c, off), rank, turn);
    const [x, z] = middle(plan, ...c), [bx, bz] = turn & 1 ? [box[2], box[0]] : [box[0], box[2]], even = (half: number) => (Math.round((half * 2) / CELL) % 2 === 0 ? CELL / 2 : 0);
    const ways: Cell[] = d.shuffled([[1, 1], [1, -1], [-1, 1], [-1, -1]]), ex = even(bx), ez = even(bz), loose = site.built ? 0 : 20;
    return ways.slice(0, ex || ez ? 4 : 1).some(([a, b]) => put(name, x + a * ex + d.between(-loose, loose), z + b * ez + d.between(-loose, loose), rank, turn));
  };
  const wallBy = ([x, z]: Cell) => EIGHT.filter(([a, b]) => { const i = id(x + a, z + b); return inside(x + a, z + b) && (plan.kind[i] === Kind.rim || (plan.kind[i] === Kind.block && lev[i] > lev[id(x, z)])); }).length;
  const edgeOf = ([x, z]: Cell) => EIGHT.filter(([a, b]) => { const i = id(x + a, z + b); return !inside(x + a, z + b) || plan.kind[i] === Kind.empty || plan.kind[i] === Kind.liquid || lev[i] < lev[id(x, z)]; }).length;
  const some = (count: number) => Math.round(count * want.plenty * Math.sqrt(cells.length / 300));

  // Large things in the open, where one sees them from afar.
  const marks = d.shuffled(world.marks);
  let shown = 0;
  for (const mark of marks) {
    if (shown >= (want.plenty > 0.6 ? d.between(1, 2) : 1)) break;
    const open = d.shuffled(cells.filter(([x, z]) => free(x, z) && !route[id(x, z)])).map((c) => ({ c, s: Math.min(3, wallDistance(c)) + (steps[id(...c)] / far) + (things.some((t) => gap(cellOf(t.pos), c) < 6) ? -4 : 0) })).sort((a, b) => b.s - a.s).slice(0, 60);
    if (open.some(({ c }) => place(mark, c, 5, 40))) shown++;
  }
  function cellOf(p: Vec3): Cell { return [Math.floor((p[0] + w * 256) / CELL), Math.floor((p[2] + h * 256) / CELL)]; }
  function wallDistance([x, z]: Cell): number { for (let r = 1; r < 4; r++) for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) if (!free(x + a, z + b)) return r - 1; return 4; }

  // Trees: a few kinds for the whole room, in groups at walls and edges.
  const kinds = d.shuffled([...new Set(world.trees)]).slice(0, 2);
  if (kinds.length) {
    const groups = some(d.between(5, 8));
    for (let g = 0, tries = 0; g < groups && tries < 60; tries++) {
      const c = d.pick(cells);
      if (!free(...c) || route[id(...c)] || (wallBy(c) < 2 && edgeOf(c) < 3 && d.below(5))) continue;
      const kind = g < 2 ? kinds[g % kinds.length] : d.pick(kinds), wide = PROPS[kind].half[0] > 600 && PROPS[kind].box![0] > 250;
      let any = false;
      for (const o of [c, ...d.shuffled(EIGHT).map(([a, b]): Cell => [c[0] + a, c[1] + b])].slice(0, wide ? 1 : d.between(2, 5))) {
        if (!free(...o) || route[id(...o)] || !place(kind, o, 3)) continue;
        any = true;
        shade(o, 24);
      }
      if (any) g++;
    }
  }
  /** A few of one kind side by side, then the next kind elsewhere. */
  const scatterThings = (names: string[], count: number, rank: number, fits: (c: Cell) => boolean, off: number, together: number) => {
    const list = d.shuffled([...new Set(names)]);
    if (!list.length) return;
    let k = 0, kind = 0;
    for (const c of d.shuffled(cells.filter((q) => free(...q) && !route[id(...q)] && fits(q)))) {
      if (k >= count) break;
      if (!free(...c) || things.some((t) => t.rank === rank && gap(cellOf(t.pos), c) < 3.5)) continue;
      const turn = d.below(4);
      if (!place(list[kind % list.length], c, rank, off, turn)) { if (d.below(6) === 0) kind++; continue; }
      k++;
      shade(c, 8);
      const wide = Math.max(1, Math.round((PROPS[list[kind % list.length]].half[0] * 2) / CELL));
      for (const [a, b] of d.shuffled(DIRS4)) {
        if (d.below(100) >= together || k >= count) continue;
        const o: Cell = [c[0] + a * wide, c[1] + b * wide];
        if (inside(...o) && free(...o) && !route[id(...o)] && fits(o) && place(list[kind % list.length], o, rank, off, turn)) k++;
      }
      kind++;
    }
  };
  scatterThings(world.rocks.slice(0, 3), some(d.between(6, 10)), 4, (c) => wallBy(c) >= 2 || edgeOf(c) >= 2, 130, site.built ? 45 : 35);
  scatterThings(d.shuffled(world.things).slice(0, 3), some(d.between(4, 7)), 6, (c) => wallBy(c) >= 1 || homes.some((o) => gap(o, c) < 3), 60, 20);
  // Small plants near all of these.
  const plants = d.shuffled(world.plants).slice(0, 3);
  for (let k = 0, tries = 0; plants.length && k < some(d.between(14, 24)) && tries < 160; tries++) {
    const by = things.length && d.below(3) ? cellOf(d.pick(things).pos) : d.pick(cells), c: Cell = [by[0] + d.between(-1, 1), by[1] + d.between(-1, 1)];
    if (free(...c) && !(route[id(...c)] && d.below(3)) && put(plants[k % plants.length], ...near(c, 220), 7)) k++;
  }

  // --- pickups ----------------------------------------------------------------------------------
  const items: Furniture['items'] = [];
  const over = (px: number, pz: number): Vec3 | undefined => { const y = groundAt(plan, px, pz); return y === undefined ? undefined : [Math.round(px), -Math.round(y + HOVER), Math.round(pz)]; };
  const apart = (p: Vec3, room: number) => items.every((i) => Math.hypot(i.pos[0] - p[0], i.pos[2] - p[2]) > room);
  const drop = (type: number, p: Vec3 | undefined, room = 230) => { if (!p || items.length >= 32 || !apart(p, room)) return false; items.push({ type, pos: p }); return true; };
  // Only where one still gets to between all the scenery, also past the lifts.
  const left = reach({ ...plan, kind: plan.kind.map((k, i) => (blocked.has(i) || lifts.has(i) ? Kind.empty : k)) }, from), open = cells.filter(([x, z]) => free(x, z) && left[id(x, z)] >= 0);
  // Things worth finding are off the way.
  const secret = d.shuffled(open.filter(([x, z]) => !route[id(x, z)])).map((c) => ({ c, s: steps[id(...c)] / far + 0.1 * edgeOf(c) + 0.08 * wallBy(c) + 0.1 * Math.max(0, lev[id(...c)]) + Math.min(1, Math.min(9, ...homes.map((o) => gap(o, c))) / 6) })).sort((a, b) => b.s - a.s).map((q) => q.c);
  const hidden: Cell[] = [];
  const hide = (type: number) => { const c = secret.find((q) => hidden.every((o) => gap(o, q) > 5)); if (c) { hidden.push(c); drop(type, over(...middle(plan, ...c))); } };
  if (want.coin) hide(COIN);
  // What only a platform leads to is worth the ride, but nothing one could need: a life or a big chip.
  const treasures = movers.flatMap((m) => (m.prize ? [m.prize] : [])), life = want.jacket && treasures.length > 0 && d.below(2) === 0;
  treasures.forEach((cells, k) => {
    const [x, z] = [0, 1].map((a) => cells.reduce((s, c) => s + middle(plan, ...c)[a], 0) / cells.length);
    drop(life && !k ? JACKET : BIG_CHIP, [Math.round(x), -Math.round(stand(cells[0]) + HOVER), Math.round(z)]);
  });
  if (want.jacket && !life) hide(JACKET);
  for (let k = d.between(1, 2) - (treasures.length && !life ? 1 : 0); k > 0; k--) hide(BIG_CHIP);
  // Trails lead the way: to monkeys, over bridges, up the slopes.
  const trails = d.shuffled(ways.filter((way) => way.length > 6));
  for (let k = 0; items.length < want.chips && k < trails.length * 2; k++) {
    const way = trails[k % trails.length], count = d.between(4, 6), bridge = way.findIndex(([x, z]) => plan.kind[id(x, z)] === Kind.bridge);
    const at = k < trails.length && bridge > 1 ? bridge - 1 : d.between(2, Math.max(2, way.length - count - 1));
    for (let q = 0; q < count && at + q < way.length && items.length < want.chips; q++) drop(CHIP, over(...middle(plan, ...way[at + q])));
  }
  const cookies = d.between(1, 2);
  for (let k = 0; k < cookies; k++) { const c = d.pick(open.filter((q) => steps[id(...q)] > far * 0.35)); if (c) drop(COOKIE, over(...middle(plan, ...c)), 400); }

  // --- enemies ----------------------------------------------------------------------------------
  const foes: Furniture['foes'] = [], posts: Cell[] = [];
  const guard = open.filter(([x, z]) => steps[id(x, z)] >= 7 && EIGHT.filter(([a, b]) => inside(x + a, z + b) && steps[id(x + a, z + b)] >= 0 && Math.abs(stand([x + a, z + b]) - stand([x, z])) < 150).length >= 6)
    .map((c) => ({ c, s: Math.min(...homes.map((o) => Math.abs(gap(o, c) - 2.5)), 5) - (route[id(...c)] ? 1 : 0) + d.below(100) / 40 })).sort((a, b) => a.s - b.s);
  // Where there are pits a knock back costs a life: no enemy near the bridges, on the way or close to an edge.
  const pits: Cell[] = [];
  for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) if (plan.kind[id(x, z)] === Kind.empty) pits.push([x, z]);
  const ledge = pits.length ? cells.filter((c) => route[id(...c)] && pits.some((o) => gap(o, c) < EDGE)) : [];
  const risky = (c: Cell) => pits.length > 0 && (route[id(...c)] > 0 || pits.some((o) => gap(o, c) < EDGE) || ledge.some((o) => gap(o, c) < REACH));
  const landings = cells.filter(([x, z]) => plan.kind[id(x, z)] === Kind.bridge && DIRS4.some(([a, b]) => inside(x + a, z + b) && plan.kind[id(x + a, z + b)] === Kind.empty));
  // Nor where one waits for a platform.
  landings.push(...movers.flatMap((m) => m.banks));
  for (let room = 5; foes.length < want.foes && room > 2.4; room -= 0.8) for (const { c } of guard) {
    if (foes.length >= want.foes) break;
    if (posts.some((o) => gap(o, c) < room) || site.gates.some((g) => gap(g.arrive, c) < 5) || landings.some((b) => gap(b, c) < BRIDGEHEAD) || risky(c)) continue;
    posts.push(c);
    const [x, z] = middle(plan, ...c);
    foes.push({ pos: [x, -Math.round(stand(c)), z], seat: d.below(3) });
  }

  // --- the robot at the way in --------------------------------------------------------------------
  let robot: Vec3 | undefined;
  if (want.robot) {
    const g = site.gates[0], [dx, dz] = DIRS4[g.dir];
    for (const side of d.shuffled([1, -1])) {
      const c: Cell = [Math.round(g.arrive[0] + dx * 1.4 - dz * 1.1 * side), Math.round(g.arrive[1] + dz * 1.4 + dx * 1.1 * side)];
      if (!inside(...c) || steps[id(...c)] < 0) continue;
      const [x, z] = middle(plan, ...c);
      robot = [x, -Math.round(stand(c)), z];
      break;
    }
  }
  // Nobody may be stuck behind any of it.
  const own = things.map((_, k) => k).filter((k) => solids[k]), gone = new Set([...closing(plan, from, own.map((k) => solids[k]!))].map((q) => own[q]));
  return { things: things.filter((_, k) => !gone.has(k)), items, foes, robot };
}
