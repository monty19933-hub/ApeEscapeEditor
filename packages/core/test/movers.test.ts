/** Platforms that move in random levels: where they go, that nobody gets stuck because of them, and that they fit. */
import { describe, expect, it } from 'vitest';
import { type Vec3, parseLevel } from '../src/formats/level.js';
import { type PathMotion, placeAt, roundTime, wayOf } from '../src/game/motion.js';
import type { LandEdit } from '../src/land/build.js';
import { redraw } from '../src/land/draw.js';
import { LandMaker } from '../src/land/generate.js';
import { LAND_WORLDS } from '../src/land/landCode.js';
import { type Mover, PLATFORMS, addMovers, copyOf, moverEdit, platformsFor } from '../src/land/movers.js';
import { CELL, Kind, type LandPlan, STEP, cellAt, corners, packPlan, standing, unpackPlan } from '../src/land/plan.js';
import { SHAPES, type Site, gutters, pitfalls, reach, sketchLand } from '../src/land/shape.js';
import { Dice } from '../src/project/dice.js';
import { type AddSceneryEdit, type LevelEdit, LEVEL_MAX_BYTES, compileLevel } from '../src/project/levelEdits.js';
import { gameWorld, haveSource } from './fixture.js';

type Moving = AddSceneryEdit & { motion: PathMotion; box: { size: Vec3; at: Vec3 } };
/** Where a platform is, all the way there: the middle of its solid part, half its sizes, its top and its underside as heights. */
function* ride(e: Moving) {
  const way = wayOf(e.motion), [a, thick, b] = e.box.size, [sx, sz] = e.turn && e.turn & 1 ? [b, a] : [a, b];
  for (let t = 0, all = roundTime(way); t <= all; t += 0.1) {
    const [x, y, z] = placeAt(way, t).map((v, k) => v + e.pos[k]), under = -(y + e.box.at[1]);
    yield { x, z, sx, sz, under, top: under + thick };
  }
}
const cellsOf = (p: LandPlan, { x, z, sx, sz }: { x: number; z: number; sx: number; sz: number }, more = 0): [number, number][] => {
  const [a, b] = cellAt(p, x - sx - more, z - sz - more), [c, d] = cellAt(p, x + sx + more, z + sz + more), out: [number, number][] = [];
  for (let v = b; v <= d; v++) for (let u = a; u <= c; u++) out.push([u, v]);
  return out;
};
const copy = (e: unknown) => JSON.stringify(e);

describe('platforms in random land', () => {
  const sketch = (shape: (typeof SHAPES)[number], seed: number): Site => {
    for (let t = 0; t < 40; t++) { const s = sketchLand({ shape, size: 20 + 4 * (seed % 4), gates: 2, closed: 1, built: seed % 2 === 0, liquid: seed % 3 > 0 }, new Dice(seed, shape, t)); if (s) return s; }
    throw new Error(`no ${shape} for ${seed}`);
  };
  const all: { shape: string; seed: number; before: Site; site: Site; movers: Mover[] }[] = [];
  for (const shape of SHAPES) for (let seed = 1; seed <= 16; seed++) {
    const before = sketch(shape, seed), site = copyOf(before);
    all.push({ shape, seed, before, site, movers: addMovers(site, new Dice(seed, 'moving'), seed % 4 > 0) });
  }

  it('there are lifts, ferries, and rocks with a treasure, but not everywhere', () => {
    const movers = all.flatMap((a) => a.movers);
    expect(movers.filter((m) => m.what === 'lift').length).toBeGreaterThan(40);
    expect(movers.filter((m) => m.what === 'ferry').length).toBeGreaterThan(15);
    expect(movers.filter((m) => m.climbs).length).toBeGreaterThan(2);
    expect(movers.filter((m) => m.prize).length).toBeGreaterThan(20);
    for (const { seed, movers: own } of all) { expect(own.length).toBeLessThanOrEqual(4); if (seed % 4 === 0) expect(own.some((m) => m.prize)).toBe(false); }
  });

  it('the same dice give the same platforms, and a copy leaves the first land alone', () => {
    for (const { seed, before, site, movers } of all.filter((a) => a.seed < 5)) {
      const was = packPlan(before.plan), again = copyOf(before);
      expect(copy(addMovers(again, new Dice(seed, 'moving'), seed % 4 > 0))).toBe(copy(movers));
      expect(packPlan(again.plan)).toBe(packPlan(site.plan));
      expect(packPlan(before.plan)).toBe(was);
    }
  });

  it('nobody needs one, and nobody gets stuck because of one', () => {
    for (const { shape, seed, before, site, movers } of all) {
      const { plan } = site, id = ([x, z]: [number, number]) => z * plan.w + x, name = `${shape} ${seed}`, rocks = new Set(movers.flatMap((m) => m.prize ?? []).map(id));
      // Also with every lift in the way.
      const lanes = new Set(movers.flatMap((m) => (m.what === 'lift' ? m.lane : [])).map(id));
      const shut = reach({ ...plan, kind: plan.kind.map((k, i) => (lanes.has(i) ? Kind.empty : k)) }, site.start);
      before.steps.forEach((s, i) => { if (s >= 0 && !rocks.has(i) && !lanes.has(i)) expect(shut[i], `${name}: ${i % plan.w}, ${Math.floor(i / plan.w)}`).toBeGreaterThanOrEqual(0); });
      const steps = reach(plan, site.start);
      rocks.forEach((i) => expect(steps[i], name).toBeLessThan(0));
      expect(gutters(plan), name).toEqual([]);
      expect(pitfalls(plan, site.start, undefined, movers.map((m) => [id(m.banks[0]), id(m.banks[m.banks.length - 1])] as [number, number])), name).toEqual([]);
      movers.forEach((m) => m.banks.filter((c) => !rocks.has(id(c))).forEach((c) => expect(steps[id(c)], name).toBeGreaterThanOrEqual(0)));
    }
  }, 60_000);

  it('every sort of platform keeps to its way, clear of swimmers, and meets the land at both ends', () => {
    let wet = 0;
    for (const { shape, seed, site: { plan, start }, movers } of all) for (const m of movers) for (const kind of Object.keys(PLATFORMS)) {
      const e = moverEdit(1, m, kind, 'land-p0') as Moving, name = `${shape} ${seed} ${m.what} ${kind}`, lane = new Set(m.lane.map(String)), stops = [...ride(e)];
      const water = plan.kind[m.lane[0][1] * plan.w + m.lane[0][0]] === Kind.liquid;
      if (water) wet++;
      for (const s of stops) {
        for (const c of cellsOf(plan, s, -10)) expect(lane.has(String(c)), `${name}: ${c}`).toBe(true);
        // A swimmer reaches 100 above the water; who stands under a lift is set on top of it only if it is this thin.
        if (water) { expect(s.under - plan.liquid, name).toBeGreaterThanOrEqual(119); expect(s.top - plan.liquid, name).toBeGreaterThanOrEqual(191); }
        expect(s.top - s.under, name).toBeLessThanOrEqual(128.01);
        if (m.what === 'lift') expect(s.under, name).toBeGreaterThanOrEqual(m.from - 1);
      }
      // One steps on and off: at most a jump up (338), and never farther than a step across.
      const first = stops[0], last = stops.reduce((q, s) => (Math.hypot(s.x - first.x, s.z - first.z, s.top - first.top) > Math.hypot(q.x - first.x, q.z - first.z, q.top - first.top) ? s : q));
      expect(Math.abs(last.top - m.to), name).toBeLessThanOrEqual(1);
      const beside = (s: typeof first, bank: [number, number]) => {
        const [x, z] = [bank[0] * CELL - plan.w * 256 + 256, bank[1] * CELL - plan.h * 256 + 256], far = Math.max(Math.abs(x - s.x) - s.sx, Math.abs(z - s.z) - s.sz) - 256;
        return { far, up: s.top - (standing(plan, ...bank) ?? NaN) };
      };
      const on = beside(first, m.banks[0]), off = beside(last, m.banks[m.banks.length - 1]);
      // Level ground under a lift: one that sinks below Spike's feet pushes him aside, and into a wall that is the end.
      if (m.what === 'lift') for (const [x, z] of m.lane) expect(corners(plan, x, z), `${name} at ${x},${z}`).toEqual([m.from, m.from, m.from, m.from]);
      // A lift covers the ground it stands on: one gets on from beside it, if that is not too deep.
      if (m.what === 'lift') {
        const steps = reach({ ...plan, kind: plan.kind.map((k, i) => (lane.has([i % plan.w, Math.floor(i / plan.w)].join()) ? Kind.empty : k)) }, start), far = m.to - first.top;
        const beside = m.lane.flatMap(([x, z]) => [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([a, b]): [number, number] => [x + a, z + b])).filter(([x, z]) => !lane.has(`${x},${z}`) && steps[z * plan.w + x] >= 0).map((c) => first.top - standing(plan, ...c)!);
        expect(beside.some((up) => up < 338 && up > -far), `${name}: ${beside}`).toBe(true);
      }
      if (m.what === 'ferry') { expect(on.far, name).toBeGreaterThan(0); expect(on.far, name).toBeLessThan(110); }
      expect(off.far, name).toBeGreaterThan(0); expect(off.far, name).toBeLessThan(110);
      for (const { up } of [on, off]) expect(Math.abs(up), name).toBeLessThan(300);
    }
    expect(wet).toBeGreaterThan(50);
  }, 60_000);

  it('every style has platforms, and small ones to fall back on', () => {
    for (const w of LAND_WORLDS) { const k = platformsFor(w, new Dice(1)); expect(k.length).toBeGreaterThanOrEqual(2); expect(k).toEqual(expect.arrayContaining(['wood', 'stone'])); k.forEach((n) => expect(PLATFORMS[n], n).toBeDefined()); }
  });

  it('stay when land is drawn over: ferries at their height, lifts with their ground', () => {
    const area = 1, find = (what: string) => all.find((a) => a.movers.some((m) => m.what === what && (what === 'lift' || a.site.plan.liquid > 0)))!;
    const land = (plan: LandPlan): LandEdit => ({ type: 'land', area, name: '', theme: 'meadow', plan: packPlan(plan), seed: 1, starts: [], exits: [] }) as unknown as LandEdit;
    const change = (site: Site, m: Mover, edit: (p: LandPlan, i: number) => void) => {
      const e = moverEdit(area, m, 'wood', 'land-p0'), after = copyOf(site).plan;
      for (let z = 0; z < after.h; z++) for (let x = 0; x < after.w; x++) edit(after, z * after.w + x);
      return { e, moved: redraw(land(site.plan), site.plan, after, [e]).moved };
    };
    const water = find('ferry'), ferry = water.movers.find((m) => m.what === 'ferry')!;
    for (const kind of [Kind.empty, Kind.ground]) expect(change(water.site, ferry, (p, i) => { if (p.kind[i] === Kind.liquid) p.kind[i] = kind; }).moved).toEqual([]);
    const gone = change(water.site, ferry, (p, i) => { if (p.kind[i] === Kind.liquid) p.kind[i] = Kind.rim; });
    expect(gone.moved).toEqual([[gone.e, null]]);
    const dry = find('lift'), up = dry.movers.find((m) => m.what === 'lift')!, raised = change(dry.site, up, (p, i) => { if (i === 0) for (let k = 0; k < p.ground.length; k++) p.ground[k] += STEP; if (p.kind[i] === Kind.block) p.top[i] += 1; });
    expect(raised.moved).toHaveLength(1);
    expect((raised.moved[0][1] as Moving).pos).toEqual([raised.e.pos[0], raised.e.pos[1] - STEP, raised.e.pos[2]]);
  });
});

describe.skipIf(!haveSource)('platforms in rooms made anew', () => {
  const world = haveSource ? gameWorld() : undefined!;
  // Lakes, pits, craters, islands, a small room, one with many doors, and one with a full pack of pictures.
  it.each([[4711, 0x36], [4711, 0x3c], [4711, 0x01], [4711, 0x1b], [20260, 0x02], [20260, 0x0c], [20260, 0x25], [20260, 0x2e], [77, 0x0b], [77, 0x22]])('code %i, room %i: nothing is in their way', (seed, area) => {
    const made = new LandMaker(world, { seed, shape: 'any', world: 'any', size: 'any', level: 'normal' }).room(area), { level } = world.room(area);
    const p = unpackPlan(made.edits.find((e): e is LandEdit => e.type === 'land')!.plan), rides = made.edits.filter((e): e is Moving => e.type === 'add' && e.kind === 'scenery' && !!e.motion);
    expect(rides.length).toBe(made.counts.platforms);
    expect(rides.length).toBeLessThanOrEqual(4);
    const { bytes } = compileLevel(level.bytes, level, made.edits, world.context(area)), l = parseLevel(bytes);
    expect(bytes.length).toBeLessThanOrEqual(LEVEL_MAX_BYTES);
    const moving = l.collision.volumes.filter((v) => v.kind === 2 && !(v.flags & 0x8000));
    expect(moving.length).toBe(rides.length);
    const things: { name: string; pos: readonly number[] }[] = [
      ...made.edits.flatMap((e: LevelEdit) => (e.type === 'add' && 'pos' in e && !rides.includes(e as Moving) ? [{ name: `${e.kind} ${e.id}`, pos: e.pos }] : [])),
      ...p.homes.map(([x, z]) => ({ name: 'monkey', pos: [x * CELL - p.w * 256 + 256, 0, z * CELL - p.h * 256 + 256] })), ...l.starts.map((s) => ({ name: `start ${s.index}`, pos: s.pos })),
    ];
    for (const e of rides) for (const s of ride(e)) for (const t of things) expect(Math.abs(t.pos[0] - s.x) < s.sx + 60 && Math.abs(t.pos[2] - s.z) < s.sz + 60, `${e.id}: ${t.name}`).toBe(false);
  }, 60_000);
});
