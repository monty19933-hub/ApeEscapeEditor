/**
 * Platforms that move in random levels: lifts up a wall, ferries over water or a pit, and now and then a rock nobody
 * reaches any other way, with something good on top. All of it is extra: monkeys, ways out and everything one needs can
 * be reached on foot as well, and whoever steps off a platform always gets back (docs/re/land.md).
 */
import type { Vec3 } from '../formats/level.js';
import type { PathMotion } from '../game/motion.js';
import type { Dice } from '../project/dice.js';
import type { AddSceneryEdit } from '../project/levelEdits.js';
import { AWAY, CELL, DIRS, FINE, Kind, type LandPlan, STEP, corners, cutOf, middle, standing } from './plan.js';
import { type Site, across, gutters, pitfalls, reach, side } from './shape.js';

type Cell = [number, number];

/** A piece of the game that makes a good platform. Heights as in the game (down), from the place of the piece. */
interface Platform {
  room: number;
  piece: number;
  /** Half of its width and depth. */
  half: [number, number];
  top: number;
  foot: number;
  /** The part one can stand on, if the piece is round. */
  solid?: [number, number];
  /** The side with which it meets the land: towards x or z. */
  front: 'x' | 'z';
}

export const PLATFORMS: Record<string, Platform> = {
  wood: { room: 0x03, piece: 89, half: [384, 512], top: -128, foot: 0, front: 'x' },
  stone: { room: 0x0e, piece: 152, half: [448, 448], top: -128, foot: 0, front: 'x' },
  gold: { room: 0x0e, piece: 156, half: [512, 256], top: -128, foot: 0, front: 'z' },
  flesh: { room: 0x1c, piece: 40, half: [384, 384], top: -256, foot: 0, solid: [350, 350], front: 'x' },
  snow: { room: 0x1d, piece: 87, half: [512, 512], top: -256, foot: 0, front: 'x' },
  ice: { room: 0x22, piece: 103, half: [512, 443], top: -128, foot: 128, solid: [400, 443], front: 'z' },
  tile: { room: 0x2c, piece: 99, half: [512, 512], top: -1024, foot: -768, front: 'x' },
  slab: { room: 0x32, piece: 31, half: [256, 512], top: -128, foot: 0, front: 'x' },
  metal: { room: 0x39, piece: 61, half: [512, 512], top: -288, foot: 0, front: 'x' },
  hot: { room: 0x3b, piece: 98, half: [512, 512], top: -256, foot: 0, front: 'x' },
  crossed: { room: 0x42, piece: 56, half: [384, 384], top: -256, foot: 0, front: 'x' },
  target: { room: 0x47, piece: 115, half: [384, 384], top: -320, foot: -16, solid: [350, 350], front: 'x' },
  drum: { room: 0x47, piece: 125, half: [384, 384], top: -128, foot: 128, solid: [350, 350], front: 'x' },
  planks: { room: 0x48, piece: 103, half: [512, 256], top: -256, foot: 0, front: 'z' },
  grid: { room: 0x50, piece: 217, half: [512, 512], top: -64, foot: 0, front: 'x' },
  teal: { room: 0x51, piece: 154, half: [512, 443], top: -256, foot: 0, solid: [400, 443], front: 'z' },
  amber: { room: 0x52, piece: 249, half: [512, 443], top: -512, foot: -256, solid: [400, 443], front: 'z' },
};

/** Which of them suit which world. A plain wooden one takes little space and goes anywhere. */
const SUITS: Record<string, string[]> = {
  meadow: ['wood'], jungle: ['wood'], volcano: ['hot'], skyruins: ['stone', 'gold'], relics: ['stone', 'gold'], beach: ['wood'], coral: ['flesh', 'wood'], dinosaur: ['flesh'],
  snow: ['snow', 'ice'], dusk: ['ice', 'snow'], icenight: ['ice'], temple: ['tile'], castle: ['slab', 'wood'], dungeon: ['slab'], park: ['planks', 'metal'], factory: ['metal', 'hot'],
  studio: ['crossed', 'grid'], fair: ['drum', 'target', 'planks'], western: ['wood'], robot: ['teal', 'amber', 'grid'],
};
export const platformsFor = (world: string, d: Dice): string[] => [...new Set([...d.shuffled(SUITS[world] ?? []), 'wood', 'stone'])];

export interface Mover {
  what: 'lift' | 'ferry';
  /** Direction (index of DIRS): of a ferry, away from its first bank; of a lift, towards its wall. */
  dir: number;
  /** The middle of the bank's edge, or of the foot of the wall. */
  edge: [number, number];
  /** How far a ferry's other bank is away. */
  length: number;
  /** Heights: of the ground under a lift, or of a ferry's top; of its top where it goes. */
  from: number;
  to: number;
  /** A ferry that first goes across, and then up at a rock. */
  climbs?: boolean;
  /** How thick its solid part is. */
  solid: number;
  /** Where people get on and off; nothing else may stand there. */
  banks: Cell[];
  /** Over or on these cells it moves. */
  lane: Cell[];
  /** The top of a rock that only this one leads to. */
  prize?: Cell[];
  speed: number;
  wait: number;
  /** Waits for Spike. */
  waits: boolean;
}

/** Levels rise by this; one jump is 338. */
const RISE = 256;
/** So much higher than all around, and nobody gets up without a lift. */
const OUT_OF_REACH = 2 * RISE;
/** Highest wall for a lift. */
const TALLEST = 6 * RISE;
/** A lift's ground may be this uneven before it is made level. */
const EVEN = 96;
/**
 * The solid part of a platform is this thick, however thick it looks, and a lift that is down is this high above the
 * ground below it, which is level. Whoever stands under one that comes down is set on top of it then: the game looks for
 * ground from 128 above Spike's feet. If the platform is thicker, or if it sinks below his feet where the ground rises,
 * he is shoved aside instead, and into a wall that is the end (code `0x80072DC4`, and seen in the game).
 */
const THICK = 128;
/** So high above water is a ferry's top at least. */
const ABOVE_WATER = 192;
/** And its underside: a swimmer reaches 100 above the water. One a platform touches is pressed under and crushed at the bank. */
const HEADROOM = 120;
/** From here one gets onto a platform: so much lower, with a jump of 338, or so much higher. */
const UP_TO_IT = 290, DOWN_TO_IT = 520;
/** Between a platform and the land it comes to. */
const GAP = 8;
/** Rock around the room has to be this much higher than any place a lift leads to. */
const BARRIER = 420;
/** Cells between two of them, and from the ways in. */
const APART = 6, FROM_GATES = 4.5;

const gap = (a: Cell, b: Cell) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Two cells side by side, `k` rows from the first of them in a direction. */
function row([x, z]: Cell, dir: number, k: number): Cell[] {
  const [dx, dz] = DIRS[dir];
  return [0, 1].map((q): Cell => [x + dx * k + Math.abs(dz) * q, z + dz * k + Math.abs(dx) * q]);
}
/** The middle of the line in front of row `k`. */
function edgeAt(p: LandPlan, c: Cell, dir: number, k: number): [number, number] {
  const [dx, dz] = DIRS[dir], [px, pz] = middle(p, ...c);
  return [px + Math.abs(dz) * 256 + dx * (k * CELL - 256), pz + Math.abs(dx) * 256 + dz * (k * CELL - 256)];
}

/** Makes the ground under a lift level, and gives its height; undefined if that cannot be. */
function level(p: LandPlan, lane: Cell[]): number | undefined {
  const own = lane.map(([x, z]) => z * p.w + x), blocks = own.filter((i) => p.kind[i] === Kind.block), soft = lane.filter((_, k) => p.kind[own[k]] === Kind.ground);
  const points = [...new Set(soft.flatMap(([x, z]) => { const a = z * (p.w + 1) + x; return [a, a + 1, a + p.w + 1, a + p.w + 2]; }))];
  const y = blocks.length ? p.top[blocks[0]] * STEP : Math.round(points.reduce((sum, i) => sum + p.ground[i], 0) / points.length / FINE) * FINE;
  if (blocks.some((i) => p.top[i] * STEP !== y)) return undefined;
  for (const i of points) p.ground[i] = y;
  return y;
}

/** What a place for a platform changes in the land: a new rock, and level ground under a lift. */
interface Spot { mover: Mover; rock?: { cells: Cell[]; top: number }; score: number }

/**
 * Finds places for a few of them, and changes the site: rocks grow, and what they need is kept free.
 * `rocks`: whether there may be places that only a platform leads to.
 */
export function addMovers(site: Site, d: Dice, rocks: boolean): Mover[] {
  const { plan, clear } = site, { w, h } = plan, out: Mover[] = [];
  const most = d.between(1, w >= 28 ? 4 : w >= 24 ? 3 : 2);
  const links: [number, number][] = [];
  const tryAll = (spots: Spot[]): boolean => {
    for (const s of spots.sort((a, b) => b.score - a.score).slice(0, 12)) if (settle(s)) return true;
    return false;
  };
  if (rocks && d.below(100) < 70) tryAll([...rocksOnLand(site, d), ...rocksAway(site, d)]);
  // Then shortcuts, of both sorts in turn. Places for ferries are rarer, so they come first.
  for (let k = 0, misses = 0; out.length < most && misses < 2; k++) misses = tryAll(k & 1 ? lifts(site, d) : ferries(site, d)) ? 0 : misses + 1;
  return out;

  /** Takes a place if nobody can get stuck there and everything else stays in reach. */
  function settle({ mover: m, rock }: Spot): boolean {
    const id = ([x, z]: Cell) => z * w + x, own = [...m.banks, ...m.lane];
    if (own.some((c) => clear[id(c)]) || out.some((o) => o.lane.concat(o.banks).some((a) => own.some((b) => gap(a, b) < APART / 2)) || gap(o.lane[0], m.lane[0]) < APART)) return false;
    const old = { kind: plan.kind.slice(), top: plan.top.slice(), look: plan.look.slice(), ground: plan.ground.slice() };
    const y = m.what === 'lift' ? level(plan, m.lane) : m.from;
    if (y === undefined) return false;
    m.from = y;
    if (rock) for (const c of rock.cells) { plan.kind[id(c)] = Kind.block; plan.top[id(c)] = rock.top / STEP; plan.look[id(c)] = site.built ? 0x20 : 0; }
    // As if all lifts were in the way: they never stand in the only one.
    const lanes = new Set([...out, m].flatMap((o) => (o.what === 'lift' ? o.lane : [])).map(id));
    const shut: LandPlan = { ...plan, kind: plan.kind.map((k, i) => (lanes.has(i) ? Kind.empty : k)) };
    const now = reach(shut, site.start), gone = new Set([...lanes, ...(rock?.cells ?? []).map(id)]);
    // Next to a lift that is down there has to be a place to get on from: it covers all of the ground it stands on.
    const top = m.from + THICK, entry = m.what === 'ferry' || m.lane.some(([x, z]) => DIRS.some(([dx, dz], dir) => {
      const n = (z + dz) * w + x + dx, y = now[n] >= 0 && !gone.has(n) ? side(plan, x + dx, z + dz, (dir + 2) & 3) : NaN;
      return top - y <= UP_TO_IT && y - top <= DOWN_TO_IT;
    }));
    const link: [number, number] = [id(m.banks[0]), id(m.banks[m.banks.length - 1])];
    const fine = entry && site.steps.every((v, i) => v < 0 || gone.has(i) || now[i] >= 0) && (!rock || rock.cells.every((c) => now[id(c)] < 0))
      && !gutters(plan).length && !pitfalls(plan, site.start, undefined, [...links, link]).length;
    if (!fine) { plan.kind = old.kind; plan.top = old.top; plan.look = old.look; plan.ground = old.ground; return false; }
    links.push(link);
    if (rock) for (const c of rock.cells) site.lev[id(c)] = Math.round((rock.top - 1024) / RISE);
    for (const c of [...own, ...(rock?.cells ?? [])]) clear[id(c)] = 1;
    for (const c of [...m.lane, ...(rock?.cells ?? [])]) plan.look[id(c)] |= AWAY;
    site.steps.set(reach(plan, site.start));
    out.push(m);
    return true;
  }
}

// ---- looking for places --------------------------------------------------------------------------

/** What all searches ask about a site. */
function views(site: Site) {
  const { plan, steps, clear, gates } = site, { w, h } = plan, inside = ([x, z]: Cell) => x > 0 && z > 0 && x < w - 1 && z < h - 1, id = ([x, z]: Cell) => z * w + x;
  /** Open ground or the top of a block, reached on foot, with nothing on it. */
  const firm = (c: Cell) => inside(c) && steps[id(c)] >= 0 && !clear[id(c)] && (plan.kind[id(c)] === Kind.ground || (plan.kind[id(c)] === Kind.block && !cutOf(plan.look[id(c)])));
  const open = (c: Cell) => inside(c) && !clear[id(c)] && (plan.kind[id(c)] === Kind.liquid || plan.kind[id(c)] === Kind.empty);
  const away = (c: Cell) => gates.every((g) => gap(g.arrive, c) >= FROM_GATES);
  /** Whether rock near some cells is too high to be reached from a height. */
  const fenced = (cells: Cell[], from: number) => cells.every(([x, z]) => {
    for (let b = -3; b <= 3; b++) for (let a = -3; a <= 3; a++) {
      const k = id([x + a, z + b]);
      if (x + a >= 0 && z + b >= 0 && x + a < w && z + b < h && plan.kind[k] === Kind.rim && plan.top[k] * STEP < from + BARRIER) return false;
    }
    return true;
  });
  /** Height of the two cells of a row where a platform comes to them, if it is about the same. */
  const edge = (cells: Cell[], towards: number) => { const [a, b] = cells.map((c) => side(plan, ...c, towards)); return Math.abs(a - b) <= 48 ? Math.max(a, b) : undefined; };
  /** Every pair of cells and direction. */
  const all = function* (): Generator<{ c: Cell; dir: number }> { for (let z = 1; z < h - 1; z++) for (let x = 1; x < w - 1; x++) for (let dir = 0; dir < 4; dir++) yield { c: [x, z], dir }; };
  /** Lowest and highest ground of some cells. */
  const even = (cells: Cell[]) => { const ys = cells.flatMap((c) => corners(plan, ...c)); return { low: Math.min(...ys), high: Math.max(...ys) }; };
  return { plan, w, h, inside, id, firm, open, away, fenced, edge, all, even };
}

/** Steps on foot from one cell to another. */
function walk(plan: LandPlan, from: Cell, to: Cell): number {
  const seen = new Int16Array(plan.w * plan.h).fill(-1), line: Cell[] = [from];
  seen[from[1] * plan.w + from[0]] = 0;
  for (const c of line) for (const dir of [0, 1, 2, 3]) {
    const n = across(plan, ...c, dir);
    if (!n || seen[n[1] * plan.w + n[0]] >= 0) continue;
    seen[n[1] * plan.w + n[0]] = seen[c[1] * plan.w + c[0]] + 1;
    if (n[0] === to[0] && n[1] === to[1]) return seen[n[1] * plan.w + n[0]];
    line.push(n);
  }
  return Infinity;
}

const lift = (d: Dice, m: Pick<Mover, 'dir' | 'edge' | 'from' | 'to' | 'banks' | 'lane' | 'prize'>): Mover => ({ what: 'lift', length: 0, solid: THICK, ...m, speed: d.between(10, 14) * 50, wait: d.between(3, 5) / 2, waits: d.below(2) === 0 });
const ferry = (d: Dice, water: number, m: Pick<Mover, 'dir' | 'edge' | 'length' | 'from' | 'to' | 'banks' | 'lane' | 'prize' | 'climbs'>): Mover => ({ what: 'ferry', solid: water ? Math.min(THICK, Math.min(m.from, m.to) - water - HEADROOM) : THICK, ...m, speed: d.between(10, 14) * 50, wait: d.between(3, 5) / 2, waits: false });

/** Up a wall that one would otherwise have to walk around. */
function lifts(site: Site, d: Dice): Spot[] {
  const v = views(site), { plan } = v, out: Spot[] = [];
  for (const { c, dir } of v.all()) {
    const lane = [...row(c, dir, 0), ...row(c, dir, -1)], top = row(c, dir, 1);
    if (!lane.every(v.firm) || !top.every(v.firm) || !lane.every(v.away)) continue;
    const to = v.edge(top, (dir + 2) & 3), { low, high } = v.even(lane);
    if (to === undefined || high - low > EVEN || to - high < OUT_OF_REACH - 16 || to - low > TALLEST || !v.fenced([...lane, ...top], to)) continue;
    const far = walk(plan, lane[0], top[0]);
    if (far < 10) continue;
    out.push({ mover: lift(d, { dir, edge: edgeAt(plan, c, dir, 1), from: low, to, banks: [lane[0], ...top], lane }), score: Math.min(1, far / 30) + (to - high) / 2048 + d.below(100) / 120 });
  }
  return out;
}

/** How high a ferry's top is where it lands. */
const landing = (plan: LandPlan, over: Cell, edge: number) => (plan.kind[over[1] * plan.w + over[0]] === Kind.liquid ? Math.max(edge, plan.liquid + ABOVE_WATER) : edge);

/** Over water or a pit, from one bank to the other. */
function ferries(site: Site, d: Dice): Spot[] {
  const v = views(site), { plan } = v, out: Spot[] = [];
  for (const { c, dir } of v.all()) {
    const near = row(c, dir, 0), lane: Cell[] = [];
    if (dir > 1 || !near.every(v.firm) || !near.every(v.away)) continue;
    let n = 1;
    for (; n <= 11 && row(c, dir, n).every(v.open); n++) lane.push(...row(c, dir, n));
    const far = row(c, dir, n);
    if (n < 4 || n > 11 || !far.every(v.firm) || !far.every(v.away)) continue;
    const a = v.edge(near, dir), b = v.edge(far, (dir + 2) & 3);
    if (a === undefined || b === undefined || Math.abs(a - b) > OUT_OF_REACH || !v.fenced(lane, Math.max(a, b))) continue;
    const steps = walk(plan, near[0], far[0]), wet = plan.kind[v.id(lane[0])] === Kind.liquid;
    if (steps < n + 3) continue;
    out.push({ mover: ferry(d, wet ? plan.liquid : 0, { dir, edge: edgeAt(plan, c, dir, 1), length: (n - 1) * CELL, from: landing(plan, lane[0], a), to: landing(plan, lane[lane.length - 1], b), banks: [...near, ...far.reverse()], lane }), score: Math.min(1, steps / 30) + n / 16 + d.below(100) / 120 });
  }
  return out;
}

/** A rock on open ground, too high to jump, with a lift at its side. */
function rocksOnLand(site: Site, d: Dice): Spot[] {
  const v = views(site), { plan, w, h } = v, out: Spot[] = [];
  for (const { c, dir } of v.all()) {
    const lane = [...row(c, dir, 0), ...row(c, dir, -1)], rock = [...row(c, dir, 1), ...row(c, dir, 2)], all = [...lane, ...rock];
    if (!all.every(v.firm) || !all.every(v.away)) continue;
    const { low, high } = v.even(lane), lev = site.lev[v.id(lane[0])], under = v.even(rock);
    if (high - low > EVEN || Math.max(high, under.high) - Math.min(low, under.low) > EVEN * 2) continue;
    // Higher than everything next to it.
    let around = high;
    for (const [x, z] of rock) for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) if (x + a >= 0 && z + b >= 0 && x + a < w && z + b < h) around = Math.max(around, standing(plan, x + a, z + b) ?? 0);
    let to = 1024 + (lev + d.between(2, 4)) * RISE;
    while (to < around + OUT_OF_REACH) to += RISE;
    if (to - low > TALLEST || !v.fenced(all, to)) continue;
    out.push({ mover: lift(d, { dir, edge: edgeAt(plan, c, dir, 1), from: low, to, banks: [lane[0], rock[0]], lane, prize: rock }), rock: { cells: rock, top: to }, score: d.below(100) / 80 + Math.min(1, site.steps[v.id(lane[0])] / 40) });
  }
  return out;
}

/** A rock in the water or above a pit, with a ferry to it. */
function rocksAway(site: Site, d: Dice): Spot[] {
  const v = views(site), { plan } = v, out: Spot[] = [];
  for (const { c, dir } of v.all()) {
    const near = row(c, dir, 0), lane: Cell[] = [];
    if (!near.every(v.firm) || !near.every(v.away)) continue;
    const a = v.edge(near, dir), n = d.between(3, 7);
    if (a === undefined) continue;
    for (let k = 1; k <= n; k++) lane.push(...row(c, dir, k));
    const rock = [...row(c, dir, n + 1), ...row(c, dir, n + 2)];
    // Nothing else beside it.
    const ring = rock.flatMap(([x, z]) => [-1, 0, 1].flatMap((q) => [-1, 0, 1].map((r): Cell => [x + q, z + r])));
    if (![...lane, ...rock, ...ring].every(v.open)) continue;
    const wet = plan.kind[v.id(rock[0])] === Kind.liquid, kind = plan.kind[v.id(rock[0])];
    if (![...lane, ...ring].every((q) => plan.kind[v.id(q)] === kind)) continue;
    const from = landing(plan, lane[0], a), to = wet ? 1024 + d.between(2, 3) * RISE : Math.max(1024, Math.round((a + d.between(0, 2) * STEP) / STEP) * STEP);
    if (!v.fenced([...lane, ...rock], Math.max(from, to))) continue;
    out.push({
      mover: ferry(d, wet ? plan.liquid : 0, { dir, edge: edgeAt(plan, c, dir, 1), length: n * CELL, from, to, climbs: wet, banks: [...near, [rock[0][0], rock[0][1]]], lane, prize: rock }), rock: { cells: rock, top: to },
      score: 0.8 + d.below(100) / 80 + Math.min(1, site.steps[v.id(near[0])] / 40),
    });
  }
  return out;
}

// ---- making them ----------------------------------------------------------------------------------

/** A copy of a site, to try something on. */
export function copyOf(s: Site): Site {
  const { plan: p } = s;
  return {
    ...s, steps: s.steps.slice(), clear: s.clear.slice(), lev: s.lev.slice(),
    plan: { ...p, ground: p.ground.slice(), kind: p.kind.slice(), top: p.top.slice(), look: p.look.slice(), paint: p.paint.slice(), homes: p.homes.map(([x, z]) => [x, z]) },
  };
}

/** The edit that puts a platform there. */
export function moverEdit(area: number, m: Mover, name: string, id: string): AddSceneryEdit {
  const p = PLATFORMS[name], [dx, dz] = DIRS[m.dir], turn = (p.front === 'x') === (dx !== 0) ? 0 : 1, long = p.half[p.front === 'x' ? 0 : 1];
  const [bx, bz] = p.solid ?? p.half;
  // What is thicker sinks into the ground.
  const start = m.what === 'lift' ? m.from + THICK : m.from, off = (long + GAP) * (m.what === 'lift' ? -1 : 1);
  const far = m.what === 'lift' ? 0 : m.length - 2 * (long + GAP), up = start - m.to;
  const stops: Vec3[] = m.climbs ? [[dx * far, 0, dz * far], [dx * far, up, dz * far]] : [[dx * far, up, dz * far]];
  const motion: PathMotion = { how: 'path', stops: stops.map((s) => s.map((c) => Math.round(c) + 0) as Vec3), back: 'same', speed: m.speed, wait: m.wait, ...(m.waits ? { start: 'step' as const } : {}) };
  return {
    type: 'add', area, kind: 'scenery', id, template: p.piece, from: p.room, pos: [m.edge[0] + dx * off, -start - p.top, m.edge[1] + dz * off].map((c) => Math.round(c) + 0) as Vec3, turn,
    collision: true, box: { size: [bx, m.solid, bz], at: [0, p.top + m.solid, 0] }, motion,
  };
}
