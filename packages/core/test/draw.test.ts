import { describe, expect, it } from 'vitest';
import { LAND_TOOLS, type LandPlace, type LandStroke, type LandTool, carried, drawLand, lockedCells, painted } from '../src/land/draw.js';
import type { LandEdit } from '../src/land/build.js';
import { LandMaker } from '../src/land/generate.js';
import { DIRS, Kind, type LandPlan, STEP, cellAt, corners, cutOf, dirOf, middle, packPlan, standing, unpackPlan } from '../src/land/plan.js';
import { SHAPES, type Shape, reach, sketchLand } from '../src/land/shape.js';
import { Dice } from '../src/project/dice.js';
import { LEVEL_MAX_BYTES, type LevelEdit, compileLevel } from '../src/project/levelEdits.js';
import { type Vec3, parseLevel } from '../src/formats/level.js';
import { Footing } from '../src/game/footing.js';
import { gameWorld, haveSource } from './fixture.js';

/** Level land without hills, 24 cells wide, with two caves. */
function field(wet = true, built = false): { p: LandPlan; place: LandPlace } {
  const site = Array.from({ length: 20 }, (_, i) => sketchLand({ shape: 'plain', size: 24, gates: 2, built, liquid: wet }, new Dice(i, 'field'))).find(Boolean)!, p = site.plan;
  p.ground.forEach((g, i) => { if (g > 1024) p.ground[i] = 1024; });
  p.homes = [[12, 12]];
  return { p, place: { wet, built, start: site.start, locked: lockedCells(p, site.gates.map((g) => ({ pos: spot(p, g.arrive) }))) } };
}
const spot = (p: LandPlan, [x, z]: [number, number]): Vec3 => { const [a, b] = middle(p, x, z); return [a, 0, b]; };
const free = (p: LandPlan, place: LandPlace, r: number): [number, number] => {
  for (let z = r; z < p.h - r; z++) for (let x = r; x < p.w - r; x++) {
    let ok = true;
    for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) { const i = (z + b) * p.w + x + a; if (place.locked[i] || p.kind[i] !== Kind.ground) ok = false; }
    if (ok) return [x, z];
  }
  throw new Error('no room');
};
const kinds = (p: LandPlan) => { const n = new Map<Kind, number>(); p.kind.forEach((k) => n.set(k, (n.get(k) ?? 0) + 1)); return (k: Kind) => n.get(k) ?? 0; };

describe('drawing land', () => {
  const draw = (p: LandPlan, place: LandPlace, tool: LandTool, size: number, ...path: [number, number][]) => drawLand(p, { tool, size, path: path.map(([x, z]) => [x + 0.5, z + 0.5]) }, place);

  it('raises land one step at a time, with walls around it, and lowers it down to the water', () => {
    const { p, place } = field(), [x, z] = free(p, place, 5), at = (q: LandPlan, a = x, b = z) => standing(q, a, b);
    const one = draw(p, place, 'raise', 5, [x, z]).plan;
    expect([at(one), at(one, x + 1), at(one, x + 4)]).toEqual([1280, 1280, 1024]);
    // Inside it is ground again; its edge is a wall.
    expect(one.kind[z * p.w + x]).toBe(Kind.ground);
    expect(one.kind[z * p.w + x + 2]).toBe(Kind.block);
    // What is as high already stays.
    expect(at(draw(one, place, 'raise', 1, [x + 4, z], [x, z]).plan)).toBe(1280);
    const two = draw(one, place, 'raise', 3, [x, z]).plan;
    expect(at(two)).toBe(1536);
    const down = draw(draw(two, place, 'level', 5, [x + 4, z], [x, z]).plan, place, 'level', 5, [x + 4, z], [x, z]).plan;
    expect(at(down)).toBe(1024);
    expect(kinds(down)(Kind.block)).toBe(0);
    const wet = draw(down, place, 'lower', 5, [x, z]).plan;
    expect([wet.liquid, wet.kind[z * p.w + x]]).toEqual([832, Kind.liquid]);
    // And back: no dent is left in the shore.
    const dry = draw(wet, place, 'raise', 6, [x, z]).plan;
    expect(dry.liquid).toBe(0);
    expect(Math.min(...dry.ground)).toBeGreaterThanOrEqual(1000);
    expect(draw(p, place, 'raise', 1, [0, 0]).refused).toMatch(/has to stay/);
    const [hx, hz] = [p.kind.findIndex((k) => k === Kind.cave) % p.w, Math.floor(p.kind.findIndex((k) => k === Kind.cave) / p.w)];
    expect(draw(p, place, 'pit', 1, [hx, hz]).refused).toMatch(/has to stay/);
  });

  it('shapes soft hills that stay walkable, and turns walls into slopes', () => {
    const { p, place } = field(), [x, z] = free(p, place, 5);
    let q = p;
    for (let i = 0; i < 6; i++) q = draw(q, place, 'hill', 6, [x, z]).plan;
    expect(standing(q, x, z)!).toBeGreaterThan(1450);
    expect(kinds(q)(Kind.block)).toBe(0);
    const steps = reach(q, place.start);
    expect(steps[z * p.w + x]).toBeGreaterThan(0);
    const hill = draw(p, place, 'raise', 5, [x, z]).plan, soft = draw(hill, place, 'smooth', 6, [x, z]).plan;
    expect(kinds(hill)(Kind.block)).toBeGreaterThan(5);
    expect(kinds(soft)(Kind.block)).toBe(0);
    expect(standing(soft, x, z)).toBeGreaterThan(1150);
    // Walls hold: nothing soft is there on a wall of one square.
    const post = draw(p, place, 'raise', 1, [x, z]).plan;
    expect(draw(post, place, 'hill', 1, [x, z]).refused).toMatch(/Smooth/);
  });

  it('builds bridges and slopes where they make sense', () => {
    const { p, place } = field(), [x, z] = free(p, place, 5);
    expect(draw(p, place, 'bridge', 1, [x - 3, z], [x + 3, z]).refused).toMatch(/nothing to cross/);
    const lake = draw(p, place, 'water', 4, [x, z - 1], [x, z + 1]).plan, over = draw(lake, place, 'bridge', 2, [x - 4, z], [x + 4, z]).plan;
    expect(kinds(over)(Kind.bridge)).toBeGreaterThanOrEqual(8);
    const lane = Array.from({ length: 9 }, (_, k) => standing(over, x - 4 + k, z));
    expect(lane.every((y) => y !== undefined && y >= 860)).toBe(true);
    // One gets across, there and back.
    const steps = reach(over, [x - 4, z]);
    expect(steps[z * p.w + x + 4]).toBe(8);
    // Without the water the bridge has nothing to cross; it stays until it is drawn over.
    expect(kinds(draw(over, place, 'level', 6, [x - 4, z], [x + 4, z]).plan)(Kind.bridge)).toBe(0);
    expect(draw(p, place, 'slope', 1, [x, z]).refused).toMatch(/leads up a wall/);
    const high = draw(draw(p, place, 'raise', 4, [x, z]).plan, place, 'raise', 4, [x, z]).plan, foot = Array.from({ length: 5 }, (_, k) => x + 1 + k).find((a) => standing(high, a, z) === 1024)!;
    expect(reach(high, place.start)[z * p.w + x]).toBe(-1);
    const up = draw(high, place, 'slope', 2, [foot, z]).plan;
    expect(kinds(up)(Kind.ramp)).toBeGreaterThanOrEqual(2);
    expect(up.look[z * p.w + foot] & 3).toBe(1);
    expect(reach(up, place.start)[z * p.w + x]).toBeGreaterThan(0);
    // Taking away what it leads to takes the slope away.
    expect(kinds(draw(up, place, 'level', 6, [foot + 3, z], [x, z]).plan)(Kind.ramp)).toBe(0);
  });

  it('keeps water and pits apart, paints ways, and finds monkeys a new home', () => {
    const { p, place } = field(), [x, z] = free(p, place, 5);
    p.homes = [[x, z]];
    const pit = draw(p, place, 'pit', 3, [x, z]).plan;
    expect([pit.pit, pit.homes.length]).toEqual([1, 1]);
    expect(standing(pit, ...pit.homes[0])).toBeDefined();
    expect(Math.hypot(pit.homes[0][0] - x, pit.homes[0][1] - z)).toBeLessThan(3);
    expect(draw(pit, place, 'water', 1, [x + 4, z]).refused).toMatch(/water or pits/);
    expect(draw(pit, place, 'lower', 1, [x + 4, z]).refused).toMatch(/water or pits/);
    expect(draw(p, { ...place, wet: false }, 'water', 1, [x, z]).refused).toMatch(/no water/);
    const way = draw(p, place, 'paint', 2, [x - 3, z], [x + 3, z]).plan;
    expect([painted(way, x, z), painted(way, x, z + 3), painted(draw(way, place, 'paint', 3, [x - 3, z], [x + 3, z]).plan, x, z)]).toEqual([true, false, false]);
    // Things go up and down with the land, float on water, and go where nothing is left to stand on.
    const at: Vec3 = [middle(p, x, z)[0], -1024 - 110, middle(p, x, z)[1]], up = draw(p, place, 'raise', 3, [x, z]).plan, lake = draw(p, place, 'water', 3, [x, z]).plan;
    expect(carried(p, up, at, true)?.[1]).toBe(-1280 - 110);
    expect(carried(p, lake, at, true)?.[1]).toBe(-832 - 110);
    expect(carried(p, lake, at, false)![1]).toBeGreaterThan(-832);
    expect([carried(p, pit, at, true), carried(p, draw(p, place, 'rock', 3, [x, z]).plan, at, true), carried(p, p, at, true)]).toEqual([null, null, undefined]);
  });

  it('whatever is drawn, everything still fits', () => {
    let drawn = 0;
    const done = new Set<string>();
    for (const shape of [...SHAPES, 'plain'] as Shape[]) for (let seed = 0; seed < 4; seed++) {
      const wet = shape === 'lake' || shape === 'coast' || (shape !== 'islands' && seed % 3 > 0), built = shape === 'courts';
      const site = sketchLand({ shape, size: 24, gates: 2, built, liquid: wet }, new Dice(seed, 'fits', shape));
      if (!site) continue;
      const d = new Dice(seed, 'strokes', shape), place: LandPlace = { wet, built, start: site.start, locked: lockedCells(site.plan, site.gates.map((g) => ({ pos: spot(site.plan, g.arrive) }))) };
      let p = site.plan;
      p.homes = [...p.kind.keys()].filter((i) => site.steps[i] > 0 && p.kind[i] === Kind.ground && !site.clear[i]).filter((_, k) => k % 41 === 0).slice(0, 5).map((i) => [i % p.w, Math.floor(i / p.w)]);
      for (let n = 0; n < 30; n++) {
        const path: [number, number][] = [[d.between(0, p.w * 2 - 2) / 2 + 0.25, d.between(0, p.h * 2 - 2) / 2 + 0.25]];
        for (let k = d.below(4); k; k--) path.push(path[path.length - 1].map((c) => Math.max(0, Math.min(p.w - 0.1, c + d.between(-5, 5)))) as [number, number]);
        const stroke: LandStroke = { tool: d.pick([...LAND_TOOLS]), size: d.between(1, 6), path }, r = drawLand(p, stroke, place);
        if (!r.changed.length) continue;
        drawn++;
        done.add(stroke.tool);
        const old = new Set(flaws(p)), fresh = flaws(r.plan).filter((f) => !old.has(f));
        expect(fresh, `${shape} ${seed}, stroke ${n}: ${JSON.stringify(stroke)}`).toEqual([]);
        p = r.plan;
      }
    }
    expect(drawn).toBeGreaterThan(400);
    expect([...done].sort()).toEqual([...LAND_TOOLS].sort());
  }, 60_000);
});

/** Places where the land would have a gap, or could not be stood on. */
function flaws(p: LandPlan): string[] {
  const out: string[] = [];
  p.kind.forEach((k, i) => {
    const x = i % p.w, z = Math.floor(i / p.w), cs = corners(p, x, z), bad = (what: string) => out.push(`${what} at ${x},${z}`);
    if (k === Kind.ground) DIRS.forEach(([dx, dz], dir) => {
      const j = i + dz * p.w + dx, ends = [[2, 3], [0, 2], [0, 1], [1, 3]][dir].map((c) => cs[c]);
      if (x + dx < 0 || z + dz < 0 || x + dx >= p.w || z + dz >= p.h) return;
      if (p.kind[j] === Kind.block && !cutOf(p.look[j]) && Math.max(...ends) > p.top[j] * STEP + 8) bad('ground above a wall');
      if (p.kind[j] === Kind.liquid && Math.min(...ends) > 1040) bad('no shore');
      if (p.kind[j] === Kind.ramp) { const c = corners(p, x + dx, z + dz); if ([[0, 1], [1, 3], [2, 3], [0, 2]][dir].some((v, e) => ends[e] > c[v] + 40)) bad('ground above a slope'); }
    });
    if (k === Kind.ground && p.liquid && Math.max(...cs) < p.liquid) bad('ground under water');
    if (k === Kind.ground && Math.max(...cs) - Math.min(...cs) > 430) bad('too steep');
    if (k === Kind.ramp) {
      const [dx, dz] = DIRS[dirOf(p.look[i])], head = standing(p, x + dx, z + dz), foot = standing(p, x - dx, z - dz);
      if (head === undefined || foot === undefined || Math.abs(head - p.top[i] * STEP) > 270 || Math.abs(foot - p.top[i] * STEP + 256) > 270 || p.top[i] & 1) bad('slope to nowhere');
    }
  });
  p.homes.forEach(([x, z]) => { const y = standing(p, x, z); if (y === undefined || (p.liquid && y < p.liquid + 32)) out.push(`monkey at ${x},${z}`); });
  if (new Set(p.homes.map(String)).size < p.homes.length) out.push('two monkeys in one place');
  if (p.liquid && p.pit) out.push('water and pits');
  if (JSON.stringify(unpackPlan(packPlan(p))) !== JSON.stringify(p)) out.push('not the same when saved');
  return out;
}

describe.skipIf(!haveSource)('drawn land in the game’s format', () => {
  it.each([['empty land', 0x01, 'plain', 'meadow'], ['empty land with doors', 0x0b, 'plain', 'castle'], ['a random lake', 0x22, 'lake', 'snow'], ['islands', 0x18, 'islands', 'skyruins']] as const)('%s can be drawn on, built and walked', (_, area, shape, style) => {
    const world = gameWorld(), made = new LandMaker(world, { seed: 77, shape, world: style, size: 'medium', level: 'normal' }).room(area), { level } = world.room(area);
    const land = made.edits.find((e): e is LandEdit => e.type === 'land')!, first = land.starts.find((s) => s.index === 0)!;
    let p = unpackPlan(land.plan);
    if (shape === 'plain') expect([made.counts.scenery, made.counts.enemies, Math.max(...p.paint)]).toEqual([0, 0, 0]);
    const d = new Dice(area, 'drawn'), place: LandPlace = { wet: shape !== 'islands', built: false, start: cellAt(p, first.pos[0], first.pos[2]), locked: lockedCells(p, [...land.starts, ...land.exits]) };
    let n = 0;
    for (let k = 0; k < 40; k++) {
      const a: [number, number] = [d.between(3, p.w - 4) + 0.5, d.between(3, p.h - 4) + 0.5], tool = d.pick(['raise', 'raise', 'level', 'hill', 'dip', 'smooth', shape === 'islands' ? 'pit' : 'water', 'rock', 'slope', 'bridge'] as const);
      const r = drawLand(p, { tool, size: d.between(1, 5), path: [a, [Math.min(p.w - 3, a[0] + d.between(-4, 4)), Math.min(p.h - 3, a[1] + d.between(-4, 4))]] }, place);
      if (r.changed.length) { n++; p = r.plan; }
    }
    expect(n).toBeGreaterThan(15);
    const edits: LevelEdit[] = made.edits.filter((e) => e.type === 'land' || (e.type === 'add' && e.kind === 'monkey')).map((e) => (e.type === 'land' ? { ...e, plan: packPlan(p) } : e));
    const { bytes } = compileLevel(level.bytes, level, edits, world.context(area)), l = parseLevel(bytes), feet = new Footing(l, true);
    expect(bytes.length).toBeLessThanOrEqual(LEVEL_MAX_BYTES);
    // Where the plan says one can go, the game's own ground lets one go.
    const steps = reach(p, place.start), at = (x: number, z: number): Vec3 => { const [a, b] = middle(p, x, z); return [a, -standing(p, x, z)!, b]; }, seen = new Set([place.start.join()]), line = [place.start];
    for (const [x, z] of line) for (const [dx, dz] of DIRS) {
      const to: [number, number] = [x + dx, z + dz], i = to[1] * p.w + to[0];
      if (to[0] < 0 || to[1] < 0 || to[0] >= p.w || to[1] >= p.h || steps[i] < 0 || seen.has(to.join()) || !feet.walk(at(x, z), at(...to))) continue;
      seen.add(to.join());
      line.push(to);
    }
    const lost = [...steps.keys()].filter((i) => steps[i] >= 0 && !seen.has(`${i % p.w},${Math.floor(i / p.w)}`));
    expect(lost.map((i) => `${i % p.w},${Math.floor(i / p.w)} kind ${p.kind[i]}`)).toEqual([]);
    expect(seen.size).toBeGreaterThan(80);
    l.monkeys.spawns.forEach((_s, i) => expect(standing(p, ...p.homes[i]), `monkey ${i}`).toBeDefined());
  }, 60_000);
});
