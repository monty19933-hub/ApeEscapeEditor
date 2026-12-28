/** Random levels: codes, the shapes of the land, and rooms made anew. */
import * as crypto from 'node:crypto';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BinImage } from '../src/disc/image.js';
import { Hed, readMember } from '../src/game/archive.js';
import { Footing } from '../src/game/footing.js';
import { monkeyDress } from '../src/game/monkeyDress.js';
import { STAGE_TABLE_MEMBER, parseStageTable } from '../src/game/stageTable.js';
import { type Level, type Vec3, isSkyType, parseLevel } from '../src/formats/level.js';
import { build } from '../src/build/build.js';
import { Dice } from '../src/project/dice.js';
import { type LevelEdit, LEVEL_MAX_BYTES, compileLevel } from '../src/project/levelEdits.js';
import { MIX_PARTS, mixCode, readMixCode } from '../src/project/mixCode.js';
import { Project } from '../src/project/project.js';
import { type LandEdit, isParked, landLevel } from '../src/land/build.js';
import { LandMaker, type MadeRoom, outlook } from '../src/land/generate.js';
import { LAND_LEVELS, LAND_SHAPES, LAND_SIZES, LAND_WORLDS, type LandWish, landCode, readLandCode } from '../src/land/landCode.js';
import { CUTS, Kind, type LandPlan, STEP, cellAt, cutOf, emptyPlan, groundMiddle, middle, packPlan, standing, unpackPlan } from '../src/land/plan.js';
import { SHAPES, STEEP, gutters, pitfalls, reach, sketchLand } from '../src/land/shape.js';
import { closing } from '../src/land/slits.js';
import { groundAt } from '../src/land/furnish.js';
import { mouthOf, sceneCount } from '../src/land/scenes.js';
import { SOURCE_BIN, gameWorld, haveSource, tempDir } from './fixture.js';

const ANY: LandWish = { seed: 1, shape: 'any', world: 'any', size: 'any', level: 'normal' };
const hash = (x: unknown) => crypto.createHash('sha1').update(JSON.stringify(x)).digest('hex').slice(0, 12);

describe('codes of random levels', () => {
  it('hold every choice, however they are typed', () => {
    for (const shape of LAND_SHAPES) for (const world of LAND_WORLDS) for (const [i, size] of LAND_SIZES.entries()) {
      const wish: LandWish = { seed: (i * 77777 + 12345) % (1 << 20), shape, world, size, level: LAND_LEVELS[i % 3] }, code = landCode(wish);
      expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
      expect(readLandCode(` ${code.toLowerCase().replace('-', '').replace(/0/g, 'o').replace(/1/g, 'l')} `)).toEqual(wish);
    }
  });

  it('notice every wrong character, and are not mistaken for those of the randomizer', () => {
    const code = landCode({ ...ANY, seed: 987654 }), digits = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
    for (let i = 0; i < code.length; i++) for (const d of digits) if (code[i] !== '-' && code[i] !== d) expect(() => readLandCode(code.slice(0, i) + d + code.slice(i + 1)), `${i} ${d}`).toThrow();
    expect(() => readMixCode(code)).toThrow();
    expect(() => readLandCode(mixCode({ seed: 987654, parts: [...MIX_PARTS] }))).toThrow(/randomizer/);
    // What random levels were called before nobody could get stuck in them.
    expect(() => readLandCode('9910-001A')).toThrow(/older version/);
    // And before there were platforms.
    expect(() => readLandCode('CC10-4K79')).toThrow(/older version/);
  });
});

describe('the shape of the land', () => {
  const sketch = (shape: (typeof SHAPES)[number], seed: number, gates = 2, size = 24) => {
    for (let t = 0; t < 40; t++) { const s = sketchLand({ shape, size, gates, closed: 1, built: seed % 2 === 0, liquid: seed % 3 > 0 }, new Dice(seed, shape, t)); if (s) return s; }
    throw new Error(`no ${shape} for ${seed}`);
  };

  it('every kind comes out, differs from seed to seed, and hangs together', () => {
    for (const shape of SHAPES) {
      const plans = new Set<string>();
      for (let seed = 1; seed <= 12; seed++) {
        const s = sketch(shape, seed), cell = ([x, z]: [number, number]): [number, number] => [Math.floor(x), Math.floor(z)];
        plans.add(packPlan(s.plan));
        const steps = reach(s.plan, cell(s.gates[0].arrive)), at = (c: [number, number]) => steps[cell(c)[1] * s.plan.w + cell(c)[0]];
        s.gates.forEach((g, i) => { expect(at(g.arrive), `${shape} ${seed} gate ${i}`).toBeGreaterThanOrEqual(0); if (i > 0) expect(at(g.end), `${shape} ${seed} cave ${i}`).toBeGreaterThanOrEqual(0); });
        const ground = [...Array(s.plan.w * s.plan.h).keys()].filter((i) => standing(s.plan, i % s.plan.w, Math.floor(i / s.plan.w)) !== undefined);
        expect(ground.length, `${shape} ${seed}`).toBeGreaterThan(80);
        expect(ground.filter((i) => steps[i] >= 0).length / ground.length, `${shape} ${seed}`).toBeGreaterThan(0.6);
        expect(outlook(s, s.gates[0])).toBeLessThanOrEqual(12.01);
      }
      expect(plans.size, shape).toBe(12);
    }
  });

  it('whoever falls into a pool or a hollow gets out of it again', () => {
    for (const shape of [...SHAPES, 'track'] as const) for (let seed = 1; seed <= 40; seed++) {
      const s = sketch(shape as (typeof SHAPES)[number], seed, 2, shape === 'track' ? 32 : 20 + 4 * (seed % 3));
      expect(pitfalls(s.plan, s.start), `${shape} ${seed}`).toEqual([]);
    }
    // And the check finds what it should: a pool between walls two steps high, then one with a low bank.
    const wall = sketch('plain' as (typeof SHAPES)[number], 1), p = wall.plan, [x, z] = [12, 12], id = (a: number, b: number) => b * p.w + a;
    for (let b = -3; b <= 3; b++) for (let a = -3; a <= 3; a++) { const deep = Math.max(Math.abs(a), Math.abs(b)) < 2; p.kind[id(x + a, z + b)] = deep ? Kind.liquid : Kind.block; p.top[id(x + a, z + b)] = deep ? 0 : (Math.max(Math.abs(a), Math.abs(b)) === 2 ? 1536 : 1280) / STEP; p.look[id(x + a, z + b)] = 0; }
    p.liquid = 832;
    expect(pitfalls(p, wall.start)).toHaveLength(9);
    p.top[id(x + 2, z)] = 1024 / STEP;
    expect(pitfalls(p, wall.start)).toEqual([]);
  }, 60_000);

  it('no slope one slides down ends at a wall, and no cut corner leaves a funnel', () => {
    let cuts = 0;
    for (const shape of [...SHAPES, 'track'] as const) for (let seed = 1; seed <= 40; seed++) {
      const { plan: p } = sketch(shape as (typeof SHAPES)[number], seed, 2, shape === 'track' ? 32 : 20 + 4 * (seed % 3));
      expect(gutters(p), `${shape} ${seed}`).toEqual([]);
      for (let z = 0; z < p.h; z++) for (let x = 0; x < p.w; x++) {
        const i = z * p.w + x, cut = p.kind[i] === Kind.block ? cutOf(p.look[i]) : 0;
        if (!cut) continue;
        // The corner inside the block has no say, and may be far lower (seen in room 0x25).
        const [sx, sz] = CUTS[cut - 1], at = (a: number, b: number) => p.ground[(z + b) * (p.w + 1) + x + a], [a, b] = [sx > 0 ? 0 : 1, sz > 0 ? 0 : 1];
        expect(groundMiddle(p, x, z)).toBe((at(1 - a, b) + at(a, 1 - b)) / 2);
        expect(Math.hypot(at(1 - a, b) - at(a, b), at(a, 1 - b) - at(a, b)), `${shape} ${seed}: ${x}, ${z}`).toBeLessThanOrEqual(STEEP);
        cuts++;
      }
    }
    expect(cuts).toBeGreaterThan(100);
    // And the check finds what it should: ground that falls 700 towards a wall, but not towards open ground.
    const p = emptyPlan(6, 6);
    p.ground.fill(1024);
    for (let a = 0; a <= 6; a++) for (let b = 0; b <= 2; b++) p.ground[b * 7 + a] = 1724;
    expect(gutters(p)).toEqual([]);
    p.kind[3 * 6 + 2] = Kind.block; p.top[3 * 6 + 2] = 1792 / STEP;
    expect(gutters(p)).toEqual([{ cell: [2, 2], low: [[0, 1], [1, 1]] }]);
    // Nor into a corner between walls (room 0x27).
    const q = emptyPlan(6, 6);
    q.ground.fill(1504);
    q.ground[3 * 7 + 3] = 2100; q.ground[3 * 7 + 2] = 1000;
    expect(gutters(q)).toEqual([]);
    for (const [a, b] of [[1, 2], [1, 3], [2, 3]]) { q.kind[b * 6 + a] = Kind.block; q.top[b * 6 + a] = 1536 / STEP; }
    expect(gutters(q)).toContainEqual({ cell: [2, 2], low: [[0, 1]] });
  }, 60_000);

  it('nobody gets stuck between a decoration and a wall', () => {
    const { plan: p, start } = sketch('plain' as (typeof SHAPES)[number], 1), id = (a: number, b: number) => b * p.w + a;
    // A wall one can walk onto by a step at its end, and next to it a large stone with a gap of 150 between them.
    for (let b = 7; b <= 16; b++) { p.kind[id(12, b)] = Kind.block; p.top[id(12, b)] = (b === 7 ? 1280 : 1536) / STEP; p.look[id(12, b)] = 0; }
    const edge = 13 * 512 - p.w * 256, stone = (sz: number, gap = 150) => ({ x: edge + gap + 300, z: 12 * 512 - p.h * 256, sx: 300, sz, top: 1536 });
    expect([...closing(p, start, [stone(1000)])]).toEqual([0]);
    expect([...closing(p, start, [stone(100)])]).toEqual([]);
    expect([...closing(p, start, [stone(1000, 500)])]).toEqual([]);
    expect([...closing(p, start, [])]).toEqual([]);
  });

  it('nor where only a corner or a slope across a corner is left', () => {
    const yard = (walls: [number, number][]) => {
      const p = emptyPlan(12, 12);
      p.ground.fill(1024);
      for (let b = 0; b < 12; b++) for (let a = 0; a < 12; a++) if (a % 11 === 0 || b % 11 === 0) p.kind[b * 12 + a] = Kind.rim;
      for (const [a, b] of [...walls, [3, 4]] as [number, number][]) { p.kind[b * 12 + a] = Kind.block; p.top[b * 12 + a] = (a === 3 ? 1280 : 1536) / STEP; }
      return p;
    };
    const stone = (p: LandPlan, a: number, b: number) => { const [x, z] = middle(p, a, b); return { x, z, sx: 250, sz: 250, top: 1536 }; };
    // Beside the stone nothing is open but the point where it meets the corner of a wall (seen in room 0x20).
    const corner = yard([[4, 4], [5, 4], [6, 4], [4, 5], [6, 5]]);
    expect([...closing(corner, [2, 9], [stone(corner, 5, 6)])]).toEqual([0]);
    expect([...closing(corner, [2, 9], [stone(corner, 5, 7)])]).toEqual([]);
    // The ground rises 512 to one corner only: too steep, though no edge of it is steeper than one can climb (room 0x02).
    const slope = yard([[4, 4], [5, 4], [6, 4], [7, 4], [4, 5], [7, 5], [4, 6], [7, 6]]);
    expect([...closing(slope, [2, 9], [stone(slope, 6, 6)])]).toEqual([]);
    slope.ground[7 * 13 + 5] = 1536;
    expect([...closing(slope, [2, 9], [stone(slope, 6, 6)])]).toEqual([0]);
  });

  it('maps are written and read back without loss', () => {
    for (const shape of SHAPES) {
      const { plan } = sketch(shape, 5), back = unpackPlan(packPlan(plan));
      expect(hash([back.w, back.h, [...back.ground], [...back.kind], [...back.top], [...back.look], [...back.paint], back.liquid, back.pit, back.homes]))
        .toBe(hash([plan.w, plan.h, [...plan.ground], [...plan.kind], [...plan.top], [...plan.look], [...plan.paint], plan.liquid, plan.pit, plan.homes]));
    }
  });
});

describe.skipIf(!haveSource)('rooms made anew', () => {
  const world = haveSource ? gameWorld() : undefined!;
  const compile = (area: number, edits: LevelEdit[]) => { const { level } = world.room(area); return compileLevel(level.bytes, level, edits, world.context(area)); };
  const land = (r: MadeRoom) => r.edits.find((e): e is LandEdit => e.type === 'land')!;
  const maker = haveSource ? new LandMaker(world, { ...ANY, seed: 4711 }) : undefined!;
  // One room for each sort of thing: a small one, many doors, a pit, a shared pack, much air, few and many monkeys, a script.
  const AREAS = [0x01, 0x0b, 0x11, 0x1b, 0x22, 0x2d, 0x2f, 0x3f, 0x41];
  const made = new Map<number, MadeRoom>();
  const room = (a: number) => { if (!made.has(a)) made.set(a, maker.room(a)); return made.get(a)!; };

  /** Everywhere one gets on foot from the first start, over the ground as the game reads it. */
  const walked = (l: Level, p: LandPlan) => {
    const feet = new Footing(l, true), at = (x: number, z: number): Vec3 | undefined => { const y = standing(p, x, z), [a, b] = middle(p, x, z); return y === undefined ? undefined : [a, -y, b]; };
    const s = l.starts.find((q) => q.index === 0)!, first = cellAt(p, s.pos[0], s.pos[2]), seen = new Set([first.join()]), line = [first];
    for (const [x, z] of line) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const to: [number, number] = [x + dx, z + dz], a = at(x, z), b = at(...to);
      if (a && b && !seen.has(to.join()) && feet.walk(a, b)) { seen.add(to.join()); line.push(to); }
    }
    return seen;
  };

  it('the same code gives the same room', () => {
    // A code that was written down has to work for ever: when this fails, give codes a new version.
    expect(hash([0x01, 0x22].map((a) => room(a).edits))).toBe('4ad60d3d4316');
    const again = new LandMaker(world, { ...ANY, seed: 4711 });
    expect(hash(again.room(0x22).edits)).toBe(hash(room(0x22).edits));
    // The app hands out rooms as new objects each time. In room 0x32 of this code that once cost eight pieces of scenery.
    const fresh = (id: number) => ({ ...world.room(id) }), app = { ...world, room: fresh, context: (id: number) => ({ ...world.context(id), room: fresh }) };
    const [full, same] = [world, app].map((w) => new LandMaker(w, { ...ANY, seed: 1 }).room(0x32).edits);
    expect(same.length).toBe(full.length);
    expect(hash(same)).toBe(hash(full));
    expect(hash(new LandMaker(world, { ...ANY, seed: 4712 }).room(0x22).edits)).not.toBe(hash(room(0x22).edits));
  }, 60_000);

  it.each(AREAS.map((a) => [a.toString(16), a]))('room %s fits, and everything in it can be reached', (_, a) => {
    const r = room(a), before = world.room(a).level, { bytes } = compile(a, r.edits), l = parseLevel(bytes), p = unpackPlan(land(r).plan);
    expect(bytes.length).toBeLessThanOrEqual(LEVEL_MAX_BYTES);
    // The ground drawer needs multiples of four squares.
    expect([p.w % 4, p.h % 4]).toEqual([0, 0]);
    const seen = walked(l, p), near = (q: Vec3) => { const [x, z] = cellAt(p, q[0], q[2]); return [[0, 0], [-1, 0], [0, -1], [-1, -1], [1, 0], [0, 1]].some(([u, v]) => seen.has([x + u, z + v].join())); };
    expect(l.monkeys.spawns.length).toBe(before.monkeys.spawns.length);
    l.monkeys.spawns.forEach((_s, i) => expect(seen.has(p.homes[i].join()), `monkey ${i}`).toBe(true));
    l.starts.forEach((s) => expect(near(s.pos), `start ${s.index}`).toBe(true));
    // Every way to another room is still there, leads to the same place, and can be walked into.
    expect(l.exits.map((e) => [e.toArea, e.toStart])).toEqual(before.exits.map((e) => [e.toArea, e.toStart]));
    l.exits.filter((e) => e.toArea !== a).forEach((e) => { expect(near(e.pos), `exit ${e.index}`).toBe(true); expect(e.type).not.toBe(3); });
    // Only a life or a big chip may be where a platform has to take one.
    const rides = r.edits.filter((e) => e.type === 'add' && /^land-p\d+$/.test(e.id)), away = l.items.filter((q) => !near(q.pos));
    expect(rides.length).toBe(r.counts.platforms);
    expect(away.length).toBeLessThanOrEqual(rides.length);
    away.forEach((q) => expect([2, 5], `pickup ${q.index}`).toContain(q.type));
    expect(r.counts.scenery).toBeGreaterThan(5);
    // Nothing of the old land is left standing, and its camera zones are gone.
    before.instances.forEach((i) => { if (!isSkyType(l.models[l.instances[i.index].model].renderType)) expect(isParked(l.instances[i.index]), `piece ${i.index}`).toBe(true); });
    const cam = l.sections[5];
    if (cam.size >= 16) expect([4, 6].map((k) => new DataView(bytes.buffer, bytes.byteOffset).getUint16(cam.offset + k, true))).toEqual([0, 0]);
  }, 60_000);

  it('keeps every camera scene, or the game would wait for it for ever', () => {
    // Room 0x2D shows two when its last monkey is caught, and Spike stands still until they are over.
    const scenes = (l: Level) => { const v = new DataView(l.bytes.buffer, l.bytes.byteOffset), c = l.sections[5]; return Array.from({ length: sceneCount(v, c.offset, c.size) }, (_, i) => Array.from({ length: 16 }, (_q, k) => v.getInt16(c.offset + v.getUint16(c.offset + 12, true) + i * 32 + k * 2, true))); };
    let count = 0;
    for (const a of [0x11, 0x18, 0x2d, 0x31, 0x41, 0x43]) {
      const r = room(a), before = scenes(world.room(a).level), l = parseLevel(compile(a, r.edits).bytes), p = unpackPlan(land(r).plan), now = scenes(l);
      expect(now.length, `room ${a}`).toBe(before.length);
      for (const [x, y, z, , x2, y2, z2, frames, tilt, turn, , next] of now) {
        count++;
        expect([x2, y2, z2, next]).toEqual([x, y, z, 0]);
        expect(frames).toBeGreaterThan(0); expect(frames).toBeLessThanOrEqual(60);
        expect(-y).toBeGreaterThan((groundAt(p, x, z) ?? 0) + 200);
        // Straight ahead is the open side of a cave, seen from its front half, and no hill stands in between.
        const t = (turn * Math.PI) / 2048, u = (tilt * Math.PI) / 2048, look = [Math.sin(t) * Math.cos(u), -Math.sin(u), Math.cos(t) * Math.cos(u)];
        const seen = l.exits.map((e) => {
          const m = mouthOf(p, e.pos)!, a = (m.turn * Math.PI) / 2, to = [e.pos[0] + Math.sin(a) * m.far - x, e.pos[2] + Math.cos(a) * m.far - z], far = Math.hypot(...to);
          return { far, off: Math.acos((to[0] * Math.sin(t) + to[1] * Math.cos(t)) / far), front: -(to[0] * Math.sin(a) + to[1] * Math.cos(a)) / far };
        }).sort((p1, p2) => p1.off - p2.off)[0];
        expect(seen.off, `room ${a}`).toBeLessThan(0.02);
        expect(seen.front, `room ${a}`).toBeGreaterThan(0.7);
        for (let far = 0; far < seen.far - 128; far += 64) expect(-(y + (look[1] * far) / Math.cos(u)), `room ${a}`).toBeGreaterThan(groundAt(p, x + Math.sin(t) * far, z + Math.cos(t) * far) ?? 20000);
      }
    }
    expect(count).toBe(1 + 2 + 2 + 3 + 3 + 4);
  }, 60_000);

  it('has no wagon, which would hold Spike for ever after the way back from the haunted house', () => {
    // Room 0x48: by every way in but the first he sits in one, and can move only when its ride is over.
    const old = world.room(0x48).level, l = parseLevel(compile(0x48, room(0x48).edits).bytes);
    expect(old.gimmicks.groups.map((g) => g.count)).toEqual([1, 1, 1]);
    expect(l.gimmicks.groups.map((g) => g.count)).toEqual([0, 1, 1]);
  }, 60_000);

  it('each level has a style and a name of its own, which its rooms share', () => {
    const levels = new Map<number, Set<string>>();
    for (const a of maker.areas) { const { info } = world.areas.find((q) => q.id === a)!, { name, world: w } = maker.level(a); levels.set(info, (levels.get(info) ?? new Set()).add(`${w}|${name}`)); }
    expect([...levels.values()].every((s) => s.size === 1)).toBe(true);
    expect(new Set([...levels.values()].map((s) => [...s][0].split('|')[1])).size).toBe(levels.size);
    // One level more than there are styles: only the last one repeats one.
    expect(new Set([...levels.values()].map((s) => [...s][0].split('|')[0])).size).toBe(Math.min(levels.size, LAND_WORLDS.length - 2));
    // With one style for all, the names still differ.
    const same = new LandMaker(world, { ...ANY, world: 'snow' });
    expect(new Set(same.areas.map((a) => same.level(a).name)).size).toBe(levels.size);
  });

  it('nobody shoves Spike into a pit right behind a bridge', () => {
    let foes = 0, monkeys = 0;
    for (const a of [0x02, 0x10, 0x18, 0x37]) for (const [level, most] of [['easy', 0], ['normal', 1], ['hard', 3]] as const) {
      const r = new LandMaker(world, { ...ANY, seed: 5, shape: 'islands', level }).room(a), p = unpackPlan(land(r).plan), cells = p.kind.length;
      const cell = (pos: Vec3): [number, number] => [Math.floor((pos[0] + p.w * 256) / 512), Math.floor((pos[2] + p.h * 256) / 512)];
      const apart = (pos: Vec3, what: (i: number) => boolean) => { const [x, z] = cell(pos); let min = 99; for (let i = 0; i < cells; i++) if (what(i)) min = Math.min(min, Math.hypot(i % p.w - x, Math.floor(i / p.w) - z)); return min; };
      for (const e of r.edits) if (e.type === 'add' && e.kind === 'object') {
        foes++;
        expect(apart(e.pos, (i) => p.kind[i] === Kind.empty), `${a.toString(16)} ${level} pit`).toBeGreaterThanOrEqual(1.9);
        expect(apart(e.pos, (i) => p.kind[i] === Kind.bridge && [1, -1, p.w, -p.w].some((d) => p.kind[i + d] === Kind.empty)), `${a.toString(16)} ${level} bridge`).toBeGreaterThanOrEqual(2.9);
      }
      const l = parseLevel(compile(a, r.edits).bytes);
      for (const q of l.monkeys.profiles) { const own = monkeyDress(l, q.slot); if (own) { monkeys++; expect(own.temper.attack, `${a.toString(16)} ${level} ${q.name}`).toBeLessThanOrEqual(most); } }
    }
    expect(foes).toBeGreaterThan(10);
    expect(monkeys).toBeGreaterThan(10);
  }, 60_000);

  it('one falls where nothing is, also beside bridges', () => {
    let looked = 0;
    for (const a of [0x10, 0x18, 0x26, 0x32]) {
      const r = new LandMaker(world, { ...ANY, seed: a, shape: 'islands' }).room(a), p = unpackPlan(land(r).plan), l = parseLevel(compile(a, r.edits.filter((e) => e.type !== 'add' || !/^land-p\d/.test(e.id))).bytes), feet = new Footing(l, true);
      p.kind.forEach((k, i) => {
        const [x, z] = middle(p, i % p.w, Math.floor(i / p.w));
        if (k !== Kind.empty) return;
        looked++;
        for (const [u, w] of [[0, 0], [250, 90], [-250, 90], [90, 250], [90, -250]]) expect(feet.top(x + u, z + w), `${a.toString(16)}: ${x + u}, ${z + w}`).toBeUndefined();
      });
      // Under a bridge over nothing there is no second floor either.
      p.kind.forEach((k, i) => {
        if (k !== Kind.bridge || ![1, -1, p.w, -p.w].some((d) => p.kind[i + d] === Kind.empty)) return;
        expect(l.terrain!.cells[i] & 0x801, `bridge ${i}`).toBe(0x800);
      });
      expect(l.collision.volumes.some((v) => v.kind === 9 && v.zoneType === 5)).toBe(true);
    }
    expect(looked).toBeGreaterThan(400);
  }, 60_000);

  it('refuses maps the game cannot draw', () => {
    const { level } = world.room(1), plan = packPlan(emptyPlan(22, 24));
    expect(() => landLevel(level.bytes, level, { ...land(room(1)), plan }, world.context(1))).toThrow(/multiple of four/);
  });

  it('a harder level has more enemies', () => {
    const foes = (level: LandWish['level']) => [0x02, 0x16, 0x2a].reduce((n, a) => n + new LandMaker(world, { ...ANY, seed: 9, level }).room(a).counts.enemies, 0);
    expect(foes('hard')).toBeGreaterThan(foes('easy'));
  }, 60_000);

  it('platforms take little of the space of a room', () => {
    for (const a of AREAS) {
      const { edits } = room(a), with_ = compile(a, edits).bytes.length, without = compile(a, edits.filter((e) => e.type !== 'add' || !/^land-p\d/.test(e.id))).bytes.length;
      expect(with_ - without, a.toString(16)).toBeLessThanOrEqual(16 * 1024);
    }
  }, 60_000);

  it('is built into the game as it is shown', () => {
    const p = Project.create(path.join(tempDir(), 'Land.aeproj'), 'Land', SOURCE_BIN.replace(/\.bin$/, '.cue'), { path: SOURCE_BIN, size: 432238800, sha1: '466cce4bcd6992f57227abd270323bcdad2fb7fc', known: { title: 'Ape Escape (USA)', serial: 'SCUS-94423', region: 'NTSC-U', size: 432238800, sha1: '466cce4bcd6992f57227abd270323bcdad2fb7fc', supported: true } });
    p.setEdits(room(0x22).edits);
    const out = new BinImage(build(p, { trustSource: true }).bin), hed = Hed.read(out), a = world.areas.find((q) => q.id === 0x22)!;
    const want = compile(0x22, p.edits() as LevelEdit[]), got = readMember(out, hed, a.levelMember!), pack = readMember(out, hed, a.textureMember!);
    out.close();
    expect(Buffer.compare(Buffer.from(got.subarray(0, want.bytes.length)), Buffer.from(want.bytes))).toBe(0);
    expect(Buffer.compare(Buffer.from(pack.subarray(0, want.pack!.length)), Buffer.from(want.pack!))).toBe(0);
  }, 60_000);

  it('a level asks for as many monkeys as its rooms hold, also with rooms that never had any', () => {
    const p = Project.create(path.join(tempDir(), 'Count.aeproj'), 'Count', SOURCE_BIN.replace(/\.bin$/, '.cue'), { path: SOURCE_BIN, size: 432238800, sha1: '466cce4bcd6992f57227abd270323bcdad2fb7fc', known: { title: 'Ape Escape (USA)', serial: 'SCUS-94423', region: 'NTSC-U', size: 432238800, sha1: '466cce4bcd6992f57227abd270323bcdad2fb7fc', supported: true } });
    const level = [0x18, 0x19, 0x1a, 0x1b, 0x1c]; // nobody lives in 1C
    p.setEdits(level.flatMap((a) => room(a).edits));
    const out = new BinImage(build(p, { trustSource: true }).bin), hed = Hed.read(out), areas = world.areas.filter((a) => level.includes(a.id));
    const live = areas.reduce((n, a) => n + parseLevel(readMember(out, hed, a.levelMember!)).monkeys.spawns.length, 0), table = parseStageTable(readMember(out, hed, STAGE_TABLE_MEMBER));
    out.close();
    expect(parseLevel(world.room(0x1c).level.bytes).monkeys.spawns.length).toBe(0);
    expect(table[areas[0].info & 0xffff].monkeys).toBe(live);
  }, 60_000);
});
