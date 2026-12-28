/**
 * Drawing land by hand: strokes on the map of a room with land of its own. A stroke changes cells;
 * then everything around them is made to fit again by the rules random land follows (shape.ts), so
 * that whatever is drawn can be built, stood on and walked on. Nothing here needs the game, so the
 * window uses it for its preview, too.
 */
import type { Vec3 } from '../formats/level.js';
import type { LevelEdit } from '../project/levelEdits.js';
import { isGameEdit } from '../game/levelOrder.js';
import type { LandEdit } from './build.js';
import { groundAt } from './furnish.js';
import { scatter } from './mesh.js';
import { pathNet } from './paths.js';
import { type Finish, raceCourse } from './race.js';
import { AWAY, BUSY, CELL, CUTS, DIRS, FINE, Kind, LandPlan, SECOND, STEP, cellAt, corners, coverOf, cutOf, halfSlope, middle, packPlan, standing } from './plan.js';
import { STEEP as SLIDES, reach } from './shape.js';
import { themeLook } from './themes.js';
import { WORLDS } from './worlds.js';

export const LAND_TOOLS = ['raise', 'lower', 'level', 'hill', 'dip', 'smooth', 'water', 'rock', 'pit', 'bridge', 'slope', 'paint'] as const;
export type LandTool = (typeof LAND_TOOLS)[number];

export interface LandStroke {
  tool: LandTool;
  /** Where the pencil went, in cells (2.5 = the middle of the third one). */
  path: [number, number][];
  /** Width in cells. */
  size: number;
}

/** What the land belongs to. */
export interface LandPlace {
  /** The style has water or lava. */
  wet: boolean;
  /** Straight walls: corners are not cut. */
  built: boolean;
  /** Where Spike arrives first. */
  start: [number, number];
  /** Cells that must stay as they are. */
  locked: Uint8Array;
  /** A race against Jake: he has to get from the start to the finish. */
  race?: { start: { pos: Vec3; angle: number }; finish: Finish };
}

export interface Drawn {
  plan: LandPlan;
  /** Cells that look different now. */
  changed: number[];
  /** Why nothing happened, for the user. */
  refused?: string;
}

type Cell = [number, number];
const BASE = 1024, RISE = 256, WATER = 832, SHORE = WATER + 36, DEEP = 512, LANDING = 1008;
/** Highest step, and lowest without water. */
const HIGHEST = 10, LOWEST = -3;
/** Soft ground rises at most this much from one corner to the next. */
const STEEP = 208, HILL = 256;
/** Ground steeper than this is a wall. */
const CLIFF = 420;
const LONGEST = 12;
const FOUR: Cell[] = [[-1, -1], [0, -1], [-1, 0], [0, 0]];
const EIGHT: Cell[] = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]];
const height = (level: number) => BASE + level * RISE;

export const copyPlan = (p: LandPlan): LandPlan => ({ ...p, ground: p.ground.slice(), kind: p.kind.slice(), top: p.top.slice(), look: p.look.slice(), paint: p.paint.slice(), homes: p.homes.map(([x, z]) => [x, z]) });

/** Where nothing can be drawn (level ground there may still get a wall towards something lower): the edge of the map, caves and the rock around them, and where one arrives or leaves. */
export function lockedCells(p: LandPlan, spots: readonly { pos: readonly number[] }[]): Uint8Array {
  const out = new Uint8Array(p.w * p.h), around = (x: number, z: number) => {
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) if (x + a >= 0 && z + b >= 0 && x + a < p.w && z + b < p.h) out[(z + b) * p.w + x + a] = 1;
  };
  for (let z = 0; z < p.h; z++) for (let x = 0; x < p.w; x++) {
    if (!x || !z || x === p.w - 1 || z === p.h - 1) out[z * p.w + x] = 1;
    if (p.kind[z * p.w + x] === Kind.cave) around(x, z);
  }
  for (const s of spots) if (s.pos[1] < 20000) around(...cellAt(p, s.pos[0], s.pos[2]));
  return out;
}

/** Cells under the pencil, the first one first. */
export function brushed(p: Pick<LandPlan, 'w' | 'h'>, { path, size }: Pick<LandStroke, 'path' | 'size'>): Cell[] {
  const out = new Map<number, Cell>(), put = (x: number, z: number) => { if (x >= 0 && z >= 0 && x < p.w && z < p.h && !out.has(z * p.w + x)) out.set(z * p.w + x, [x, z]); };
  const dab = (px: number, pz: number) => {
    put(Math.floor(px), Math.floor(pz));
    if (size < 2) return;
    const r = size / 2, reachOf = Math.ceil(r);
    for (let z = Math.floor(pz) - reachOf; z <= pz + reachOf; z++) for (let x = Math.floor(px) - reachOf; x <= px + reachOf; x++) {
      const a = x + 0.5 - px, b = z + 0.5 - pz;
      if (size < 3 ? a >= -r && a < r && b >= -r && b < r : Math.hypot(a, b) <= r + 0.05) put(x, z);
    }
  };
  path.forEach(([x, z], i) => {
    const [px, pz] = path[Math.max(0, i - 1)], n = Math.max(1, Math.ceil(Math.hypot(x - px, z - pz) * 2));
    for (let k = i ? 1 : n; k <= n; k++) dab(px + ((x - px) * k) / n, pz + ((z - pz) * k) / n);
  });
  return [...out.values()];
}

/** Steps above the lowest ground; −1 = water; nothing for rock and pits. */
function levelAt(p: LandPlan, x: number, z: number): number | undefined {
  const i = z * p.w + x, k = p.kind[i];
  if (k === Kind.liquid || k === Kind.fence) return -1;
  if (k === Kind.block) return Math.round((p.top[i] * STEP - BASE) / RISE);
  const y = standing(p, x, z);
  return y === undefined ? undefined : Math.round((y - BASE) / RISE);
}
const isLand = (k: Kind) => k === Kind.ground || k === Kind.block || k === Kind.ramp;

/** The plan after a stroke. */
export function drawLand(before: LandPlan, stroke: LandStroke, place: LandPlace): Drawn {
  const same = (refused?: string): Drawn => ({ plan: before, changed: [], ...(refused ? { refused } : {}) });
  if (!stroke.path.length) return same();
  const p = copyPlan(before), { w, h } = p, id = (x: number, z: number) => z * w + x, corner = (i: number, j: number) => j * (w + 1) + i;
  const inside = (x: number, z: number) => x >= 0 && z >= 0 && x < w && z < h, all = brushed(p, stroke), first = all[0];
  if (!first) return same();
  const cells = all.filter(([x, z]) => !place.locked[id(x, z)]);
  if (!cells.length) return same('This part has to stay: Spike arrives or leaves here, or the room ends.');
  const pits = p.kind.includes(Kind.empty), kindAt = (x: number, z: number): Kind => (inside(x, z) ? p.kind[id(x, z)] : Kind.rim);
  const plain = (i: number, kind: Kind, top = 0) => { p.kind[i] = kind; p.top[i] = top; p.look[i] &= BUSY; };
  /** Flat land of a height; below the lowest step is water, if there is any. */
  const flat = (x: number, z: number, level: number) => (level < 0 && place.wet ? plain(id(x, z), Kind.liquid) : plain(id(x, z), Kind.block, height(level) / STEP));
  const from = levelAt(p, ...first), lowest = place.wet ? -1 : LOWEST;
  const { tool } = stroke;

  if (tool === 'raise' || tool === 'lower' || tool === 'level') {
    const start = from ?? (tool === 'raise' ? -1 : tool === 'lower' ? 1 : 0), to = Math.max(lowest, Math.min(HIGHEST, start + (tool === 'raise' ? 1 : tool === 'lower' ? -1 : 0)));
    if (to < 0 && place.wet && pits) return same(WET_OR_PITS);
    const special = from === undefined ? kindAt(...first) : undefined;
    for (const [x, z] of cells) {
      const level = levelAt(p, x, z);
      // Rock and pits only change if the stroke began there.
      if (tool !== 'level' && level === undefined && kindAt(x, z) !== special) continue;
      if (level !== undefined && (tool === 'raise' ? level >= to : tool === 'lower' ? level <= to : level === to && p.kind[id(x, z)] !== Kind.bridge)) continue;
      flat(x, z, to);
    }
    if (tool !== 'level' && to === start) return same(tool === 'raise' ? 'It does not get any higher.' : 'It does not get any lower.');
  } else if (tool === 'water') {
    if (!place.wet) return same('This style has no water. Another style of level does.');
    if (pits) return same(WET_OR_PITS);
    for (const [x, z] of cells) if (kindAt(x, z) !== Kind.fence) plain(id(x, z), Kind.liquid);
  } else if (tool === 'pit') {
    if (p.kind.includes(Kind.liquid) || p.kind.includes(Kind.fence)) return same(WET_OR_PITS);
    for (const [x, z] of cells) plain(id(x, z), Kind.empty);
  } else if (tool === 'rock') {
    for (const [x, z] of cells) if (kindAt(x, z) !== Kind.rim) plain(id(x, z), Kind.rim);
  } else if (tool === 'paint') {
    const on = !painted(p, ...first);
    for (const [x, z] of cells) {
      if (p.kind[id(x, z)] === Kind.block) p.look[id(x, z)] = (p.look[id(x, z)] & ~0x30) | (on ? 0x10 : 0);
      for (const [a, b] of FOUR) { const at = corner(x + a + 1, z + b + 1); p.paint[at] = on ? p.paint[at] | SECOND : p.paint[at] & ~SECOND; }
    }
    return finish();
  } else if (tool === 'bridge') {
    const no = bridge();
    if (no) return same(no);
  } else if (tool === 'slope') {
    const no = slope();
    if (no) return same(no);
  } else soften();

  settle();
  const lost = housing() ?? (place.race && !raceCourse(p, place.race.start, place.race.finish) ? NO_TRACK : undefined);
  if (lost) return same(lost);
  return finish();

  /** Hills, dips and smoothing move the corners of soft ground; walls and shores hold them. */
  function soften(): void {
    const touched = new Set<number>(), old = new Map<number, number>();
    if (tool === 'smooth') {
      const were = new Map(cells.map(([x, z]) => [id(x, z), standing(p, x, z) ?? (p.kind[id(x, z)] === Kind.block ? p.top[id(x, z)] * STEP : undefined)]));
      const tops = (x: number, z: number) => (inside(x, z) ? were.get(id(x, z)) ?? (isLand(kindAt(x, z)) ? standing(p, x, z) : undefined) : undefined);
      const next = new Map<number, number>();
      // Banks of water and pits stay walls: else all the land behind them would slide in.
      const bank = (x: number, z: number) => (levelAt(p, x, z) ?? 0) > 0 && EIGHT.some(([a, b]) => { const k = kindAt(x + a, z + b); return k === Kind.liquid || k === Kind.fence || k === Kind.bridge || k === Kind.empty; });
      const banks = new Set(cells.filter(([x, z]) => kindAt(x, z) === Kind.block && bank(x, z)).map(([x, z]) => id(x, z)));
      for (const [x, z] of cells) {
        if (!isLand(kindAt(x, z)) || banks.has(id(x, z))) continue;
        for (const [a, b] of FOUR) {
          const i = x + a + 1, j = z + b + 1, near = FOUR.map(([c, d]) => tops(i + c, j + d)).filter((q): q is number => q !== undefined);
          next.set(corner(i, j), near.reduce((s, q) => s + q, 0) / near.length);
        }
      }
      for (const [x, z] of cells) if ((kindAt(x, z) === Kind.block && !banks.has(id(x, z))) || kindAt(x, z) === Kind.ramp) plain(id(x, z), Kind.ground);
      for (const [at, y] of next) { old.set(at, p.ground[at]); if (free(at)) { p.ground[at] = y; touched.add(at); } }
    } else {
      const r = stroke.size / 2 + 0.75, points = stroke.path;
      for (let j = 0; j <= h; j++) for (let i = 0; i <= w; i++) {
        let far = Infinity;
        points.forEach(([x, z], k) => {
          const [ax, az] = points[Math.max(0, k - 1)], len = (x - ax) ** 2 + (z - az) ** 2, t = len ? Math.max(0, Math.min(1, ((i - ax) * (x - ax) + (j - az) * (z - az)) / len)) : 0;
          far = Math.min(far, Math.hypot(i - ax - t * (x - ax), j - az - t * (z - az)));
        });
        const at = corner(i, j);
        if (far >= r || !free(at)) continue;
        const by = HILL * (0.5 + 0.5 * Math.cos((Math.PI * far) / r)) * (tool === 'hill' ? 1 : -1);
        p.ground[at] = Math.max(place.wet ? SHORE + 60 : height(LOWEST), Math.min(height(HIGHEST), p.ground[at] + by));
        touched.add(at);
      }
    }
    // Never steeper than one can walk: what holds still decides.
    for (let round = 0; round < 24; round++) {
      let moved = false;
      for (const at of touched) {
        const i = at % (w + 1), j = Math.floor(at / (w + 1));
        let lo = -Infinity, hi = Infinity;
        for (const [a, b] of EIGHT) {
          if (i + a < 0 || j + b < 0 || i + a > w || j + b > h || !shares(i, j, i + a, j + b)) continue;
          const y = p.ground[corner(i + a, j + b)];
          lo = Math.max(lo, y - STEEP);
          hi = Math.min(hi, y + STEEP);
        }
        const y = lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, p.ground[at]));
        if (Math.abs(y - p.ground[at]) >= 1) { p.ground[at] = y; moved = true; }
      }
      if (!moved) break;
    }
    for (const at of touched) p.ground[at] = Math.round(p.ground[at] / FINE) * FINE;
  }
  /** Corners belong to one piece of soft ground. */
  function shares(i: number, j: number, a: number, b: number): boolean {
    return FOUR.some(([c, d]) => { const x = i + c, z = j + d; return inside(x, z) && p.kind[id(x, z)] === Kind.ground && a >= x && a <= x + 1 && b >= z && b <= z + 1; });
  }
  function free(at: number): boolean {
    const i = at % (w + 1), j = Math.floor(at / (w + 1));
    let ground = false;
    for (const [a, b] of FOUR) {
      const x = i + a, z = j + b, k = kindAt(x, z);
      if (!inside(x, z) || (place.locked[id(x, z)] && k !== Kind.rim) || (k !== Kind.ground && k !== Kind.rim)) return false;
      ground ||= k === Kind.ground;
    }
    return ground;
  }

  function bridge(): string | undefined {
    const [ax, az] = first, last = stroke.path[stroke.path.length - 1], bx = Math.floor(last[0]), bz = Math.floor(last[1]);
    const along = Math.abs(bx - ax) >= Math.abs(bz - az), way: Cell = along ? [Math.sign(bx - ax), 0] : [0, Math.sign(bz - az)], n = along ? Math.abs(bx - ax) : Math.abs(bz - az);
    const at = (k: number, lane = 0): Cell => [ax + way[0] * k + (along ? 0 : lane), az + way[1] * k + (along ? lane : 0)];
    const stand = (k: number) => { const [x, z] = at(k); return inside(x, z) && kindAt(x, z) !== Kind.bridge && isLand(kindAt(x, z)) ? standing(p, x, z) : undefined; };
    const y0 = stand(0), y1 = stand(n);
    if (y0 === undefined || y1 === undefined || n < 2) return 'Draw a bridge from one side to the other: begin and end on land.';
    let a = 0, b = n;
    while (a < n && Math.abs((stand(a + 1) ?? Infinity) - y0) <= RISE / 2) a++;
    while (b > a && Math.abs((stand(b - 1) ?? Infinity) - y1) <= RISE / 2) b--;
    if (b - a < 2) return 'There is nothing to cross here: a bridge needs water, a pit or lower land below it.';
    const from = Math.round(stand(a)! / STEP) * STEP, to = Math.round(stand(b)! / STEP) * STEP;
    if (b - a - 1 > LONGEST) return `A bridge can be up to ${LONGEST} squares long.`;
    if (Math.abs(to - from) / (b - a) > RISE) return 'One side is too high for this bridge.';
    const lanes = Array.from({ length: Math.min(3, stroke.size) }, (_, k) => k - (Math.min(3, stroke.size) >> 1)), put: { i: number; top: number }[] = [];
    // Beside the middle the bank may be further away.
    const open = (k: number, lane: number) => { const [x, z] = at(k, lane); return inside(x, z) && [Kind.liquid, Kind.empty].includes(kindAt(x, z)); };
    for (const lane of lanes) for (let k = a - (lane && [0, 1, 2].findIndex((q) => !open(a - q, lane)) > 0 ? [0, 1, 2].findIndex((q) => !open(a - q, lane)) : 0) + 1; k < b || (!!lane && k < b + 3 && open(k, lane)); k++) {
      const [x, z] = at(k, lane), y = Math.round((from + ((to - from) * Math.max(0, Math.min(1, (k - a) / (b - a))))) / STEP) * STEP;
      if (!inside(x, z)) continue;
      const kind = kindAt(x, z), now = standing(p, x, z);
      if (kind === Kind.rim || kind === Kind.cave || place.locked[id(x, z)] || (isLand(kind) && now !== undefined && now > y - 64)) { if (lane) continue; return 'Something is in the way of this bridge.'; }
      put.push({ i: id(x, z), top: y / STEP });
    }
    for (const { i, top } of put) { plain(i, Kind.bridge, top); p.look[i] |= along ? 1 : 0; }
    return undefined;
  }

  /** A slope at the foot of the wall one clicks at, or of the nearest one. */
  function slope(): string | undefined {
    const [px, pz] = stroke.path[0], near: Cell[] = [];
    for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) if (inside(first[0] + a, first[1] + b)) near.push([first[0] + a, first[1] + b]);
    const far = ([a, b]: Cell) => Math.hypot(a + 0.5 - px, b + 0.5 - pz);
    let why = NO_WALL;
    for (const c of near.sort((a, b) => far(a) - far(b))) {
      const no = slopeAt(c);
      if (!no) return undefined;
      if (why === NO_WALL) why = no;
    }
    return why;
  }
  function slopeAt([x, z]: Cell): string | undefined {
    const base = levelAt(p, x, z), [px, pz] = stroke.path[0], cells = brushed(p, { path: [[x + 0.5, z + 0.5]], size: stroke.size });
    const up = (cx: number, cz: number, dir: number) => { const nx = cx + DIRS[dir][0], nz = cz + DIRS[dir][1]; return inside(nx, nz) && (kindAt(nx, nz) === Kind.ground || (kindAt(nx, nz) === Kind.block)) ? levelAt(p, nx, nz) : undefined; };
    if (base === undefined || base < 0 || !isLand(kindAt(x, z))) return NO_WALL;
    const dirs = [0, 1, 2, 3].filter((dir) => { const t = up(x, z, dir); return t !== undefined && t > base && t <= base + 4; })
      .sort((a, b) => (DIRS[b][0] * (px - x - 0.5) + DIRS[b][1] * (pz - z - 0.5)) - (DIRS[a][0] * (px - x - 0.5) + DIRS[a][1] * (pz - z - 0.5)));
    if (!dirs.length) return NO_WALL;
    let why = NO_WALL;
    for (const dir of dirs) {
      const [dx, dz] = DIRS[dir], top = up(x, z, dir)!, rise = top - base, lanes = new Set(cells.filter(([a, b]) => (dx ? Math.abs(a - x) : Math.abs(b - z)) <= stroke.size / 2).map(([a, b]) => (dx ? b - z : a - x)));
      const put: { i: number; top: number }[] = [];
      for (const lane of [0, ...lanes]) {
        const row = Array.from({ length: rise + 1 }, (_, k): Cell => [x - dx * k + (dx ? 0 : lane), z - dz * k + (dx ? lane : 0)]);
        const fits = row.every(([a, b], k) => inside(a, b) && isLand(kindAt(a, b)) && levelAt(p, a, b) === base && (k === rise || !place.locked[id(a, b)])) && up(...row[0], dir) === top;
        if (fits) row.slice(0, rise).forEach(([a, b], k) => put.push({ i: id(a, b), top: height(top - k) / STEP }));
        else if (!lane) { put.length = 0; break; }
      }
      if (!put.length) { why = `A slope up there needs ${rise + 1} squares of level ground in front of the wall.`; continue; }
      for (const q of put) { plain(q.i, Kind.ramp, q.top); p.look[q.i] |= dir; }
      return undefined;
    }
    return why;
  }

  /** Makes everything near changed cells fit. */
  function settle(): void {
    const near = new Set<number>(), grow = (i: number, r: number) => { const x = i % w, z = Math.floor(i / w); for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) if (inside(x + a, z + b)) near.add(id(x + a, z + b)); };
    const edited = new Set([...p.kind.keys()].filter((i) => p.kind[i] !== before.kind[i] || p.top[i] !== before.top[i] || p.look[i] !== before.look[i]));
    const bent = [...p.ground.keys()].filter((c) => p.ground[c] !== before.ground[c]);
    for (const i of edited) grow(i, 3);
    for (const c of bent) { const i = c % (w + 1), j = Math.floor(c / (w + 1)); if (inside(i, j)) grow(id(i, j), 2); }
    const cell = (i: number): Cell => [i % w, Math.floor(i / w)];
    p.liquid = p.kind.some((k) => k === Kind.liquid || k === Kind.fence) ? WATER : 0;
    p.pit = p.kind.includes(Kind.empty) ? 1 : 0;
    // Corners are cut anew at the end.
    for (const i of near) if (p.kind[i] === Kind.block && !place.locked[i]) p.look[i] &= ~7;
    // A slope that no longer leads up to anything becomes part of its surroundings.
    for (let again = true; again;) {
      again = false;
      for (const i of near) {
        if (p.kind[i] !== Kind.ramp || place.locked[i]) continue;
        const [x, z] = cell(i), dir = p.look[i] & 3, [dx, dz] = DIRS[dir], t = p.top[i] * STEP, head = side(x + dx, z + dz, (dir + 2) & 3), foot = side(x - dx, z - dz, dir);
        if (head === undefined || foot === undefined || Math.abs(head - t) > RISE * 0.7 || Math.abs(foot - t + RISE) > RISE * 0.7) { plain(i, Kind.block, Math.round((t - RISE - BASE) / RISE) * 2 + BASE / STEP); again = true; grow(i, 1); }
      }
    }
    // Soft ground above something lower beside it needs a wall: it becomes a block, or bends down a little.
    for (let again = true; again;) {
      again = false;
      for (const i of near) {
        if (p.kind[i] !== Kind.ground) continue;
        const [x, z] = cell(i), y = standing(p, x, z)!;
        const own = shared(x, z, x, z).map((c) => p.ground[c]);
        let wall = Math.max(...own) - Math.min(...own) > CLIFF;
        for (const [a, b] of EIGHT) {
          const nx = x + a, nz = z + b, k = kindAt(nx, nz);
          if (!inside(nx, nz)) continue;
          if (k === Kind.liquid && y > BASE + 140) wall = true;
          if (k === Kind.ramp) {
            const c = corners(p, nx, nz);
            for (const at of shared(x, z, nx, nz)) { const t = c[(Math.floor(at / (w + 1)) - nz) * 2 + ((at % (w + 1)) - nx)]; if (p.ground[at] > t && p.ground[at] <= t + 200 && corner0(at)) p.ground[at] = t; else if (p.ground[at] > t) wall = true; }
          }
          if (k !== Kind.block) continue;
          const t = p.top[id(nx, nz)] * STEP;
          for (const at of shared(x, z, nx, nz)) {
            const over = p.ground[at] - t;
            if (over <= 0 && over > -110 && edited.has(id(nx, nz)) && corner0(at)) p.ground[at] = t;
            else if (over > 0 && over <= 200 && corner0(at)) p.ground[at] = t;
            else if (over > 0) wall = true;
          }
        }
        if (wall) { const painted2 = painted(p, x, z); plain(i, Kind.block, height(Math.max(place.wet ? 0 : LOWEST, Math.round((y - BASE) / RISE))) / STEP); if (painted2) p.look[i] |= 0x10; again = true; grow(i, 1); }
      }
    }
    shores();
    // Level land without anything lower beside it is ground again.
    const calm = [...near].filter((i) => {
      if (p.kind[i] !== Kind.block || place.locked[i]) return false;
      const [x, z] = cell(i), t = p.top[i] * STEP;
      if (coverOf(p.look[i]) > 1) return false;
      return EIGHT.every(([a, b]) => {
        const nx = x + a, nz = z + b, k = kindAt(nx, nz);
        if (!inside(nx, nz)) return false;
        const at = shared(x, z, nx, nz);
        if (k === Kind.rim) return true;
        if (k === Kind.block) return p.top[id(nx, nz)] * STEP >= t;
        if (k === Kind.ground) return at.every((c) => Math.abs(p.ground[c] - t) <= 100 || (p.ground[c] === SHORE && t === BASE));
        if (k === Kind.cave) return at.every((c) => p.ground[c] === t);
        if (k === Kind.liquid || k === Kind.empty) return t === BASE;
        if (k === Kind.ramp) { const c = corners(p, nx, nz); return at.every((q) => c[(Math.floor(q / (w + 1)) - nz) * 2 + ((q % (w + 1)) - nx)] >= t); }
        return false;
      });
    });
    for (const i of calm) {
      const [x, z] = cell(i), t = p.top[i] * STEP, second = coverOf(p.look[i]) === 1;
      plain(i, Kind.ground);
      for (const [a, b] of FOUR) { const at = corner(x + a + 1, z + b + 1); p.ground[at] = t; if (second) p.paint[at] |= SECOND; }
    }
    shores();
    if (!place.built) cut();
    // Rock stands well above what is next to it.
    for (const i of near) {
      if (p.kind[i] !== Kind.rim || (place.locked[i] && !p.top[i])) continue;
      const [x, z] = cell(i);
      let most = 0;
      for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) if (inside(x + a, z + b) && kindAt(x + a, z + b) !== Kind.rim) most = Math.max(most, levelAt(p, x + a, z + b) ?? 0);
      const least = Math.round((height(most) + 560) / 0.68 / STEP);
      if (!p.top[i]) p.top[i] = least + Math.round(2 + 2 * scatter(7, x, z));
      else if (p.top[i] < least) p.top[i] = least;
    }

    /** Corners that may move: no cave and no fixed place has them. */
    function corner0(at: number): boolean {
      const i = at % (w + 1), j = Math.floor(at / (w + 1));
      return FOUR.every(([a, b]) => !inside(i + a, j + b) || kindAt(i + a, j + b) !== Kind.cave);
    }
    function shores(): void {
      const wet = (x: number, z: number) => {
        const k = kindAt(x, z), at = corner(x, z);
        return inside(x, z) && (k === Kind.liquid || k === Kind.fence || (k === Kind.bridge && p.liquid > 0 && [at, at + 1, at + w + 1, at + w + 2].some((c) => p.ground[c] < WATER)));
      };
      const seen = new Set<number>();
      for (const i of near) { const [x, z] = cell(i); for (const [a, b] of FOUR) seen.add(corner(x + a + 1, z + b + 1)); }
      const next = new Map<number, number>();
      for (const at of seen) {
        const i = at % (w + 1), j = Math.floor(at / (w + 1)), around = FOUR.map(([a, b]) => [i + a, j + b] as Cell).filter(([x, z]) => inside(x, z));
        const land = around.some(([x, z]) => kindAt(x, z) === Kind.ground || kindAt(x, z) === Kind.cave);
        if (around.some(([x, z]) => wet(x, z))) {
          const deep = EIGHT.concat([[0, 0]]).every(([a, b]) => { const x = i + a, z = j + b; return inside(x, z) && wet(x, z); });
          if (i && j && i < w && j < h) next.set(at, land ? (around.some(([x, z]) => kindAt(x, z) === Kind.bridge) ? LANDING : SHORE) : deep ? DEEP - 160 : DEEP);
        } else if (land && p.liquid && p.ground[at] < LANDING - 100 && corner0(at)) next.set(at, BASE);
        else if (land && before.liquid && !p.liquid && p.ground[at] <= SHORE && corner0(at)) next.set(at, BASE);
      }
      for (const [at, y] of next) p.ground[at] = Math.round(y / FINE) * FINE;
    }
    /** Blocks without sharp corners, where nobody needs them. */
    function cut(): void {
      const home = new Set(p.homes.map(([x, z]) => id(x, z)));
      const high = (x: number, z: number) => { const k = kindAt(x, z); return k === Kind.block ? p.top[id(x, z)] * STEP : k === Kind.ground ? standing(p, x, z)! : k === Kind.rim ? Infinity : undefined; };
      for (const i of near) {
        if (p.kind[i] !== Kind.block || place.locked[i] || home.has(i) || p.look[i] & BUSY) continue;
        const [x, z] = cell(i), t = p.top[i] * STEP;
        if (EIGHT.some(([a, b]) => kindAt(x + a, z + b) === Kind.ramp || kindAt(x + a, z + b) === Kind.bridge)) continue;
        const lower = DIRS.map(([a, b]) => kindAt(x + a, z + b) === Kind.ground && high(x + a, z + b)! < t - 64), level = DIRS.map(([a, b]) => (high(x + a, z + b) ?? -1) >= t);
        CUTS.forEach(([sx, sz], k) => {
          const between = high(x - sx, z - sz);
          if (DIRS.every(([a, b], q) => (a * sx + b * sz > 0 ? level[q] : lower[q])) && between !== undefined && between < t && halfSlope(p, x, z, k + 1) <= SLIDES) p.look[i] = (p.look[i] & ~7) | (k + 1);
        });
      }
    }
  }
  function shared(x: number, z: number, a: number, b: number): number[] {
    const out: number[] = [];
    for (let j = Math.max(z, b); j <= Math.min(z, b) + 1; j++) for (let i = Math.max(x, a); i <= Math.min(x, a) + 1; i++) out.push(corner(i, j));
    return out;
  }
  /** Height of a cell in the middle of one of its sides. */
  function side(x: number, z: number, dir: number): number | undefined {
    if (!inside(x, z)) return undefined;
    const k = kindAt(x, z);
    if (k === Kind.bridge) return p.top[id(x, z)] * STEP;
    if (!isLand(k) && k !== Kind.cave) return undefined;
    const c = corners(p, x, z), [a, b] = [[2, 3], [0, 2], [0, 1], [1, 3]][dir];
    return (c[a] + c[b]) / 2;
  }

  /** Ways and homes: what cannot be reached is no place for paths, and monkeys move to the nearest good one. */
  function housing(): string | undefined {
    const steps = reach(p, place.start), good = (x: number, z: number) => { const i = id(x, z), y = standing(p, x, z); return (p.kind[i] === Kind.ground || p.kind[i] === Kind.block) && y !== undefined && !(p.liquid && y < p.liquid + 32); };
    steps.forEach((v, i) => { if (v < 0 || p.kind[i] === Kind.cave) p.look[i] |= AWAY; else p.look[i] &= ~AWAY; });
    const taken = new Set<number>(p.homes.filter(([x, z]) => good(x, z)).map(([x, z]) => id(x, z)));
    for (const [n, [x, z]] of p.homes.entries()) {
      if (!good(x, z)) {
        let best: Cell | undefined, far = Infinity;
        for (let b = 0; b < h; b++) for (let a = 0; a < w; a++) {
          const d = Math.hypot(a - x, b - z);
          if (d < far && good(a, b) && !taken.has(id(a, b)) && steps[id(a, b)] >= 0 && !place.locked[id(a, b)] && !(p.look[id(a, b)] & BUSY)) { best = [a, b]; far = d; }
        }
        if (!best) return 'Then there would be no place left for the monkeys.';
        p.homes[n] = best;
        taken.add(id(...best));
      }
      p.look[id(...p.homes[n])] &= ~AWAY;
    }
    return undefined;
  }

  function finish(): Drawn {
    const changed = new Set<number>();
    for (let i = 0; i < w * h; i++) if (p.kind[i] !== before.kind[i] || p.top[i] !== before.top[i] || ((p.look[i] ^ before.look[i]) & ~AWAY)) changed.add(i);
    for (let c = 0; c < p.ground.length; c++) if (p.ground[c] !== before.ground[c] || p.paint[c] !== before.paint[c]) for (const [a, b] of FOUR) { const x = (c % (w + 1)) + a, z = Math.floor(c / (w + 1)) + b; if (inside(x, z)) changed.add(id(x, z)); }
    return changed.size ? { plan: p, changed: [...changed] } : same(tool === 'hill' || tool === 'dip' ? 'Only soft ground moves here. Walls stay: “Smooth” turns them into slopes.' : undefined);
  }
}

const WET_OR_PITS = 'A room can have water or pits, but not both: whoever falls would land in the water.';
const NO_TRACK = 'Then Jake could not get to the finish any more. His track needs a way without water, gaps and high walls.';
const NO_WALL = 'A slope leads up a wall: click on the ground right in front of one.';

/** Whether a cell shows the second ground. */
export function painted(p: LandPlan, x: number, z: number): boolean {
  const i = z * p.w + x, a = z * (p.w + 1) + x;
  if (p.kind[i] === Kind.block) return coverOf(p.look[i]) === 1;
  return [a, a + 1, a + p.w + 1, a + p.w + 2].filter((c) => p.paint[c] & SECOND).length > 2;
}

/**
 * Where something that stood on the land goes when the land changes under it: up or down with it,
 * nowhere if rock or a pit took its place. `floats`: over water it stays at the surface.
 */
export function carried(before: LandPlan, after: LandPlan, pos: Vec3, floats: boolean): Vec3 | null | undefined {
  const [x, z] = cellAt(after, pos[0], pos[2]);
  if (x < 0 || z < 0 || x >= after.w || z >= after.h) return undefined;
  const i = z * after.w + x, was = surfaceAt(before, pos), now = surfaceAt(after, pos);
  if (now === undefined) return was === undefined ? undefined : after.kind[i] === Kind.rim || after.kind[i] === Kind.empty ? null : undefined;
  const from = was ?? BASE, to = after.kind[i] === Kind.liquid ? (floats ? after.liquid : now) : now, old = before.kind[i] === Kind.liquid && floats ? before.liquid : from;
  return to === old ? undefined : [pos[0], Math.round(pos[1] - (to - old)), pos[2]];
}
function surfaceAt(p: LandPlan, pos: Vec3): number | undefined {
  const [x, z] = cellAt(p, pos[0], pos[2]), i = z * p.w + x;
  if (x < 0 || z < 0 || x >= p.w || z >= p.h) return undefined;
  if (p.kind[i] !== Kind.ramp) return groundAt(p, pos[0], pos[2]);
  const c = corners(p, x, z), u = (pos[0] + p.w * 256) / CELL - x, v = (pos[2] + p.h * 256) / CELL - z;
  return (c[0] * (1 - u) + c[1] * u) * (1 - v) + (c[2] * (1 - u) + c[3] * u) * v;
}

const kindAt = (p: LandPlan, pos: Vec3): Kind | undefined => { const [x, z] = cellAt(p, pos[0], pos[2]); return x < 0 || z < 0 || x >= p.w || z >= p.h ? undefined : p.kind[z * p.w + x]; };
const overNothing = (p: LandPlan, pos: Vec3) => [Kind.liquid, Kind.empty].includes(kindAt(p, pos)!);
const overRim = (p: LandPlan, pos: Vec3) => kindAt(p, pos) === Kind.rim;

/** Where a room's own land may be drawn on. */
export function landPlace(land: Pick<LandEdit, 'theme' | 'starts' | 'exits' | 'finish'>, p: LandPlan): LandPlace {
  const first = land.starts.find((s) => s.index === 0) ?? land.starts[0], { finish } = land, locked = lockedCells(p, [...land.starts, ...land.exits]);
  if (finish) for (let z = 0; z < p.h; z++) for (let x = 0; x < p.w; x++) {
    const [a, b] = middle(p, x, z);
    if (Math.abs(a - finish.pos[0]) < finish.half[0] + CELL / 2 && Math.abs(b - finish.pos[2]) < finish.half[1] + CELL / 2) locked[z * p.w + x] = 1;
  }
  return { wet: !!themeLook(land.theme).liquid, built: !!WORLDS[land.theme]?.built, start: cellAt(p, first.pos[0], first.pos[2]), locked, ...(finish ? { race: { start: first, finish } } : {}) };
}

/** Everything a stroke changes in the project: the land, and what stands on it. */
export interface Redrawn {
  land: LandEdit;
  /** Edits of things that go along: as they are now, or nothing for those that lost their ground. */
  moved: [LevelEdit, LevelEdit | null][];
}

export function redraw(land: LandEdit, before: LandPlan, after: LandPlan, edits: readonly LevelEdit[]): Redrawn {
  const moved: [LevelEdit, LevelEdit | null][] = [], here = edits.filter((e) => !isGameEdit(e) && e.area === land.area);
  // Path points are counted anew: each monkey keeps its place, not its number.
  const old = pathNet(before).points, now = pathNet(after).points, nodeOf = (n: number): number => {
    if (n < after.homes.length || !old[n]) return n;
    const [x, z] = old[n].cell;
    let best = 0, far = Infinity;
    now.forEach(({ cell }, i) => { const d = Math.hypot(cell[0] - x, cell[1] - z); if (d < far) { far = d; best = i; } });
    return best;
  };
  const scenery = new Map(here.flatMap((e) => (e.type === 'add' && e.kind === 'scenery' ? [[e.id, e] as const] : [])));
  for (const e of here) {
    if (e.type === 'monkey' || (e.type === 'add' && e.kind === 'monkey')) {
      if (e.node === undefined) continue;
      const node = nodeOf(e.node);
      if (node !== e.node) moved.push([e, { ...e, node }]);
      continue;
    }
    if (e.type !== 'add' || !('pos' in e)) continue;
    // Pieces of one thing go together.
    const main = e.kind === 'scenery' ? scenery.get(e.id.replace(/^(land-s\d+)-\d+$/, '$1')) ?? e : e;
    // What crosses water or a pit keeps its height, whatever is drawn below it.
    if ((e.kind === 'bar' || (e.kind === 'scenery' && e.motion)) && overNothing(before, e.pos)) { if (overRim(after, e.pos)) moved.push([e, null]); continue; }
    const to = carried(before, after, main.pos, e.kind === 'item');
    if (to === null) moved.push([e, null]);
    else if (to) moved.push([e, { ...e, pos: [e.pos[0], e.pos[1] + to[1] - main.pos[1], e.pos[2]] }]);
  }
  return { land: { ...land, plan: packPlan(after) }, moved };
}
