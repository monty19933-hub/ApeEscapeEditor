/** The two races against Jake on new tracks, Specter's last levels, and rooms that only take new colours. */
import * as crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { type Level, type Vec3, parseLevel } from '../src/formats/level.js';
import { parsePack } from '../src/formats/texturePack.js';
import { Footing } from '../src/game/footing.js';
import type { LandEdit } from '../src/land/build.js';
import { drawLand, landPlace, redraw } from '../src/land/draw.js';
import { LandMaker, canRecolour, canRemake } from '../src/land/generate.js';
import type { LandWish } from '../src/land/landCode.js';
import { BUSY, cellAt, middle, standing, unpackPlan } from '../src/land/plan.js';
import { RACES, isRace, raceCourse, readFinish } from '../src/land/race.js';
import { WORLDS } from '../src/land/worlds.js';
import { skyPieces } from '../src/project/importAssets.js';
import { type LevelEdit, LEVEL_MAX_BYTES, compileLevel } from '../src/project/levelEdits.js';
import { gameWorld, haveSource } from './fixture.js';

const ANY: LandWish = { seed: 1, shape: 'any', world: 'any', size: 'any', level: 'normal' };
/** Without file offsets, which change when a level grows. */
const strip = (x: unknown) => JSON.parse(JSON.stringify(x, (k, v) => (k === 'offset' || k === 'navOffset' ? undefined : ArrayBuffer.isView(v) ? [...(v as Uint8Array)] : v)));
const hash = (x: unknown) => crypto.createHash('sha1').update(JSON.stringify(x)).digest('hex').slice(0, 12);

describe.skipIf(!haveSource)('rooms with a task of their own', () => {
  const world = haveSource ? gameWorld() : undefined!;
  const compile = (area: number, edits: LevelEdit[]) => { const { level } = world.room(area); return compileLevel(level.bytes, level, edits, world.context(area)); };
  const maker = haveSource ? new LandMaker(world, ANY) : undefined!;

  it('74 rooms can be made anew, 22 more take new colours, and the demos stay', () => {
    const land = world.areas.filter(canRemake).map((a) => a.id), colours = world.areas.filter(canRecolour).map((a) => a.id);
    expect(land.length).toBe(74);
    expect(land.filter(isRace)).toEqual([0x13, 0x24]);
    expect([0x48, 0x4d, 0x4e, 0x4f, 0x50, 0x51, 0x52, 0x54, 0x55].every((a) => land.includes(a))).toBe(true);
    expect(colours).toEqual([0x30, 0x44, 0x45, 0x46, 0x47, 0x49, 0x4a, 0x4b, 0x4c, 0x53, 0x56, 0x57, 0x58, 0x5a, 0x5b, 0x5c, 0x5d, 0x5e, 0x5f, 0x60, 0x61, 0x62].filter((a) => colours.includes(a)));
    expect(colours.length + land.length + 4).toBe(world.areas.filter((a) => a.levelMember !== undefined && a.textureMember !== undefined).length);
  });

  it.each(Object.keys(RACES).map((a) => [Number(a).toString(16), Number(a)]))('race %s: Jake and Spike both get from the start to the finish', (_, a) => {
    const r = maker.room(a), land = r.edits.find((e): e is LandEdit => e.type === 'land')!, plan = unpackPlan(land.plan), before = world.room(a).level;
    expect(hash(new LandMaker(world, ANY).room(a).edits)).toBe(hash(r.edits));
    const { bytes, pack } = compile(a, r.edits), l = parseLevel(bytes);
    expect(bytes.length).toBeLessThanOrEqual(LEVEL_MAX_BYTES);
    expect(l.exits.map((e) => [e.toArea, e.toStart])).toEqual(before.exits.map((e) => [e.toArea, e.toStart]));
    expect(l.monkeys.spawns.length).toBe(1);

    // The box at the finish, and the winner's places in it.
    const finish = readFinish(l)!;
    expect(finish).toEqual(land.finish);
    for (const s of l.starts.filter((q) => q.index > 0)) expect(Math.hypot(s.pos[0] - finish.pos[0], s.pos[2] - finish.pos[2])).toBeLessThan(1600);

    // As long as the original tracks, and round everything that stands about.
    const course = raceCourse(plan, land.starts[0], land.finish!)!;
    expect(course.length).toBeGreaterThan(40_000);
    expect(course.length).toBeLessThan(75_000);
    expect(course.cells.filter(([x, z]) => plan.look[z * plan.w + x] & BUSY)).toEqual([]);

    // Jake's points in the room are a chain that never forks and ends where he waits.
    const nav = chain(l);
    expect(nav.length).toBe(course.points.length);
    nav.forEach((p, i) => expect(Math.hypot(p[0] - course.points[i][0], p[2] - course.points[i][2]), `point ${i}`).toBeLessThan(2));

    // Spike gets there on foot, over the ground as the game reads it.
    const feet = new Footing(l, true), at = (x: number, z: number): Vec3 | undefined => { const y = standing(plan, x, z), [p, q] = middle(plan, x, z); return y === undefined ? undefined : [p, -y, q]; };
    const first = cellAt(plan, land.starts[0].pos[0], land.starts[0].pos[2]), seen = new Set([first.join()]), line = [first];
    for (const [x, z] of line) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const p = at(x, z), q = at(x + dx, z + dz);
      if (p && q && !seen.has([x + dx, z + dz].join()) && feet.walk(p, q)) { seen.add([x + dx, z + dz].join()); line.push([x + dx, z + dz]); }
    }
    expect(seen.has(cellAt(plan, finish.pos[0], finish.pos[2]).join())).toBe(true);

    // The little map is another picture of the same size in the same place.
    const map = (p: Uint8Array) => parsePack(p).find((q) => q.clut?.x === 432 && q.clut.y === 255 && q.image.x === 384)!, was = map(world.context(a).pack!), now = map(pack!);
    expect([now.image.x, now.image.y, now.image.w, now.image.h]).toEqual([was.image.x, was.image.y, was.image.w, was.image.h]);
    expect(Buffer.compare(Buffer.from(now.image.data.buffer.slice(0)), Buffer.from(was.image.data.buffer.slice(0)))).not.toBe(0);
  }, 90_000);

  /** Jake's path points in the order he runs them, from the first link to the last. */
  function chain(l: Level): Vec3[] {
    const b = l.bytes, v = new DataView(b.buffer, b.byteOffset, b.byteLength), nav = l.monkeys.navOffset!, links = v.getInt16(nav + 2, true), n = (links - 0x488) / 24;
    const to: number[][] = [];
    let at = nav + links;
    for (let i = 0; i < n; i++) { const k = b[nav + 0x488 + i * 24 + 10]; to.push(Array.from({ length: k }, (_, q) => v.getUint16(at + q * 2, true)).filter((w) => w & 0x4000).map((w) => w & 0x3ff)); at += k * 2; }
    const pos = (i: number) => [4, 6, 8].map((q) => v.getInt16(nav + 0x488 + i * 24 + q, true)) as Vec3;
    const into = new Set(to.flatMap((t, i) => t.filter((j) => !to[j].includes(i) || j > i)));
    let i = [...to.keys()].find((k) => !into.has(k) && to[k].length)!;
    const seen = new Set<number>(), way: Vec3[] = [];
    while (i !== undefined && !seen.has(i)) { seen.add(i); way.push(pos(i)); i = to[i].find((j) => !seen.has(j))!; }
    return way;
  }

  it('a track can be drawn on as long as Jake gets to the finish', () => {
    const land = maker.room(0x13).edits.find((e): e is LandEdit => e.type === 'land')!, plan = unpackPlan(land.plan), place = landPlace(land, plan), course = raceCourse(plan, land.starts[0], land.finish!)!;
    // The finish stays, with everything in its box.
    const [fx, fz] = cellAt(plan, land.finish!.pos[0], land.finish!.pos[2]);
    expect(drawLand(plan, { tool: 'raise', size: 1, path: [[fx + 0.5, fz + 0.5]] }, place).refused).toMatch(/has to stay/);
    // Rock right across the track closes it.
    const [x, z] = course.cells[Math.floor(course.cells.length / 2)], r = drawLand(plan, { tool: 'rock', size: 8, path: [[x + 0.5, z + 0.5]] }, place);
    expect(r.changed).toEqual([]);
    expect(r.refused).toMatch(/Jake/);
    // Many other strokes are fine, and he finds another way.
    let p = plan, n = 0;
    for (const [i, [cx, cz]] of course.cells.entries()) {
      if (i % 9 !== 4) continue;
      const q = drawLand(p, { tool: i % 2 ? 'hill' : 'level', size: 3, path: [[cx + 0.5, cz + 0.5], [cx + 2.5, cz + 0.5]] }, place);
      if (q.changed.length) { p = q.plan; n++; }
    }
    expect(n).toBeGreaterThan(3);
    const drawn = redraw(land, plan, p, maker.room(0x13).edits), edits = maker.room(0x13).edits.map((e) => { const m = drawn.moved.find(([was]) => was === e); return e.type === 'land' ? drawn.land : m ? m[1] : e; }).filter((e): e is LevelEdit => !!e);
    expect(drawn.land.finish).toEqual(land.finish);
    const l = parseLevel(compile(0x13, edits).bytes), now = raceCourse(p, land.starts[0], land.finish!)!;
    expect(chain(l).length).toBe(now.points.length);
  }, 60_000);

  it('Specter’s last levels fit', () => {
    for (const a of [0x48, 0x50, 0x54]) {
      const { bytes } = compile(a, maker.room(a).edits), l = parseLevel(bytes), before = world.room(a).level;
      expect(bytes.length, a.toString(16)).toBeLessThanOrEqual(LEVEL_MAX_BYTES);
      expect(l.exits.map((e) => [e.toArea, e.toStart])).toEqual(before.exits.map((e) => [e.toArea, e.toStart]));
      expect(l.monkeys.spawns.length).toBe(before.monkeys.spawns.length);
    }
  }, 90_000);

  it('new colours change palettes and light, and nothing else', () => {
    const themes = Object.keys(WORLDS);
    maker.recoloured.forEach((a, i) => {
      const { edits, world: theme } = maker.recolour(a), { sky: _, ...look } = edits[0] as LevelEdit & { colours: string; sky?: number };
      expect(edits.filter((e) => e.type === 'look').length).toBe(1);
      expect(themes).toContain(theme);
      const before = world.room(a).level, ctx = world.context(a), done = compile(a, [{ ...look, colours: themes[i % themes.length] } as LevelEdit]), l = parseLevel(done.bytes);
      expect(done.bytes.length).toBe(before.bytes.length);
      expect(l.instances).toEqual(before.instances);
      expect(l.objects).toEqual(before.objects);
      expect(l.exits).toEqual(before.exits);
      expect(l.starts).toEqual(before.starts);
      // Every byte that changed is the colour of a corner: bosses, rides and trainings play as they always did.
      const v = new DataView(done.bytes.buffer, done.bytes.byteOffset), colour = new Set<number>();
      for (const m of l.models) for (let q = 0; q < v.getUint16(m.offset + 0xe, true) * 4; q++) if (q % 4 < 3) colour.add(m.offset + 0x18 + q);
      expect(done.bytes.findIndex((x, q) => x !== before.bytes[q] && !colour.has(q)), a.toString(16)).toBe(-1);
      const was = parsePack(ctx.pack!), now = parsePack(done.pack!);
      expect(now.length, a.toString(16)).toBe(was.length);
      let palettes = 0;
      now.forEach((r, k) => {
        const old = was[k];
        if (r.clut && old.clut && Buffer.compare(Buffer.from(Uint16Array.from(r.clut.data).buffer), Buffer.from(Uint16Array.from(old.clut.data).buffer))) palettes++;
        // Holes stay holes, and nothing else becomes one.
        r.clut?.data.forEach((w, q) => { if ((w === 0) !== (old.clut!.data[q] === 0)) throw new Error(`room ${a.toString(16)}: hole in palette ${k}`); });
      });
      expect(palettes, a.toString(16)).toBeGreaterThan(0);
    });
  }, 90_000);

  it('a new sky and plants fit, are never solid, and stand clear of all that matters', () => {
    const dressed = maker.recoloured.map((a) => ({ a, ...maker.recolour(a) }));
    expect(hash(maker.recoloured.map((a) => new LandMaker(world, ANY).recolour(a).edits))).toBe(hash(dressed.map((d) => d.edits)));
    for (const { a, edits } of dressed) {
      const before = world.room(a).level, { bytes } = compile(a, edits), l = parseLevel(bytes), name = a.toString(16);
      expect(bytes.length, name).toBeLessThanOrEqual(LEVEL_MAX_BYTES);
      for (const key of ['objects', 'exits', 'starts', 'items', 'monkeys', 'routes', 'hints'] as const) expect(strip(l[key]), `${name} ${key}`).toEqual(strip(before[key]));
      expect(strip(l.collision), name).toEqual(strip(before.collision));
      // What was there keeps its number, because programs name pieces by it; only the sky may be another one.
      const sky = new Set(skyPieces(before)), look = edits[0] as LevelEdit & { sky?: number };
      before.instances.forEach((ins, k) => { if (!sky.has(k)) expect(strip(l.instances[k]), `${name} piece ${k}`).toEqual(strip(ins)); });
      if (!sky.size) expect(look.sky, name).toBeUndefined();
      const plants = edits.filter((e) => e.type === 'add') as (LevelEdit & { pos: Vec3; collision: boolean; kind: string })[], points = [...before.starts, ...before.items, ...before.objects].map((q) => q.pos);
      expect(plants.length, name).toBeLessThanOrEqual(12);
      for (const p of plants) {
        expect([p.kind, p.collision]).toEqual(['scenery', false]);
        expect(Math.min(Infinity, ...points.map((q) => Math.hypot(p.pos[0] - q[0], p.pos[2] - q[2]))), name).toBeGreaterThan(500);
      }
    }
    // All seven trainings have some, and three of the bosses' rooms a sky.
    expect(dressed.filter((d) => d.a >= 0x5c && d.edits.length > 1).length).toBe(7);
    expect(dressed.filter((d) => (d.edits[0] as { sky?: number }).sky !== undefined).length).toBeGreaterThanOrEqual(3);
  }, 90_000);

  it('rooms of a level share its colours, and “the level’s own” style changes nothing', () => {
    const stage = (id: number) => world.areas.find((a) => a.id === id)!.info, castle = maker.areas.find((a) => stage(a) === stage(0x30));
    if (castle !== undefined) expect(maker.recolour(0x30).world).toBe(maker.level(castle).world);
    expect(maker.recolour(0x49).world).toBe(maker.recolour(0x4c).world);
    expect(new LandMaker(world, { ...ANY, world: 'own' }).recolour(0x58).edits).toEqual([]);
  });
});
