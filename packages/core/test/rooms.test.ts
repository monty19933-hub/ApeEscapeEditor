/** Checks that run over every room on the disc, for edits that must work anywhere. */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BinImage } from '../src/disc/image.js';
import { Hed, readMember } from '../src/game/archive.js';
import { STAGE_NAMES, roomName } from '../src/game/levelNames.js';
import { copyBehaviour } from '../src/game/objectTypes.js';
import { STAGE_TABLE_MEMBER, applyStageEdits, isSpecterLand, parseStageTable } from '../src/game/stageTable.js';
import { isSkyType, parseLevel } from '../src/formats/level.js';
import { buildLevelMesh } from '../src/formats/levelMesh.js';
import { Vram, parsePack } from '../src/formats/texturePack.js';
import { collSurface, collisionTris, homeAt, isCurve, isCurved, isTube, turnShape, volumeSolids } from '../src/formats/collision.js';
import type { Vec3 } from '../src/formats/level.js';
import { hiddenPos, LEVEL_MAX_BYTES, LevelEdit, MAX_OBJECTS_PER_AREA, spawnedObjectCount, applyLevelEdits, exitReach, freshLevelEdits, roomUsage } from '../src/project/levelEdits.js';
import { Project } from '../src/project/project.js';
import { compileOverrides } from '../src/build/build.js';
import { CASTLE_LOCK_ROOM, CASTLE_STAGE, withoutCastleLock } from '../src/game/castleLock.js';
import { SOURCE_BIN, allRooms, haveSource, tempDir } from './fixture.js';

const rooms = haveSource ? allRooms() : [];
const room = (id: number) => rooms.find((r) => r.area.id === id)!.level;

describe.skipIf(!haveSource)('every room', () => {
  it('has a name', () => {
    expect(rooms.filter((r) => !STAGE_NAMES[r.area.info]).map((r) => r.area.id)).toEqual([]);
    const areas = rooms.map((r) => r.area);
    expect(roomName(areas, 4)).toBe('Molten Lava, Room 2');
    expect(roomName(areas, 2)).toBe('Primordial Ooze');
  });

  it('uses its own level member (edits to one room cannot shift another)', () => {
    const members = rooms.map((r) => r.area.levelMember);
    expect(new Set(members).size).toBe(members.length);
  });

  it('turns collision shapes the way the game stores and evaluates them', () => {
    let checked = 0;
    const refused = new Set<number>();
    for (const { area, level } of rooms) {
      for (const v of level.collision.volumes) {
        if (v.flags & 0x8000) continue; // zones
        const same = turnShape(v.shape, 0);
        if (!same) { refused.add(v.shape); continue; }
        // The rotation bits we write are the ones the disc has for that shape.
        expect([same.shape, same.rot], `area ${area.id} shape ${v.shape}`).toEqual([v.shape, v.rot]);
        for (const turn of [1, 2, 3]) {
          const to = turnShape(v.shape, turn)!;
          const p = turn & 1 ? [v.p[2], v.p[1], v.p[0]] : v.p;
          for (let x = -v.p[0]; x <= v.p[0]; x += Math.max(16, v.p[0] / 4)) {
            for (let z = -v.p[2]; z <= v.p[2]; z += Math.max(16, v.p[2] / 4)) {
              const [rx, rz] = [[x, z], [z, -x], [-x, -z], [-z, x]][turn];
              if (isCurved(v.shape)) {
                const a = volumeSolids(v)(x, z).flat(), b = volumeSolids({ ...v, shape: to.shape, p: p as Vec3 })(rx, rz).flat();
                expect(b.length, `shape ${v.shape} turn ${turn} at ${x},${z}`).toBe(a.length);
                a.forEach((h, i) => expect(Math.abs(h - b[i])).toBeLessThanOrEqual(1));
                checked++;
                continue;
              }
              const a = collSurface(v.shape, v.p, x, z), b = collSurface(to.shape, p, rx, rz);
              if (a === null || b === null) expect(a, `shape ${v.shape} turn ${turn}`).toBe(b);
              else expect(Math.abs(a - b), `shape ${v.shape} turn ${turn} at ${x},${z}`).toBeLessThanOrEqual(1); // rounding
              checked++;
            }
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(10000);
    // Only ledge lines are refused, and no scenery has any.
    expect([...refused]).toEqual([0x4d]);
    for (const { level } of rooms) for (const v of level.collision.volumes) if (v.instance >= 0) expect(refused.has(v.shape)).toBe(false);
  });

  it('knows curved ramps and tubes as the game does', () => {
    // Worked out by the game's own function (0x8004DF38), run on these records.
    const of = (area: number, index: number) => rooms.find((r) => r.area.id === area)!.level.collision.volumes[index];
    const at = (area: number, index: number, x: number, z: number) => volumeSolids(of(area, index))(x, z);
    const near = (got: [number, number][], want: number[]) => { expect(got.length, `${got}`).toBe(want.length ? want.length / 2 : 0); got.flat().forEach((h, i) => expect(Math.abs(h - want[i])).toBeLessThanOrEqual(8)); };
    near(at(0x28, 49, -900, -900), [0, 1536]);
    near(at(0x2a, 43, 0, 0), [0, 2432]);
    near(at(0x2a, 43, 600, -700), [0, 2194]);
    near(at(0x2a, 43, -1200, 1100), [0, 2799]);
    near(at(0x33, 20, 0, 0), []);
    near(at(0x33, 20, 1500, 1500), [0, 4494]);
    near(at(0x37, 31, 0, 0), [-1280, -768, 768, 1280]);
    near(at(0x37, 31, 1000, 700), [-1070, -315, 315, 1070]);
    near(at(0x37, 31, 0, 900), [-909, 909]);
    near(at(0x3b, 51, -1000, 500), [-1159, -219, 219, 1159]);
    // Everything of them that is drawn lies on their surface or below it.
    let ramps = 0, tubes = 0, marks = 0;
    for (const { level } of rooms) level.collision.volumes.forEach((v, index) => {
      if (!isCurved(v.shape)) return;
      const mine = collisionTris(level, { terrain: false }).filter((t) => t.source.type === 'volume' && t.source.index === index);
      expect(mine.length > 0).toBe(isCurve(v.shape) || isTube(v.shape));
      if (isCurve(v.shape)) {
        ramps++;
        const ys = mine.flatMap((t) => t.tri.map((q) => v.pos[1] - q[1]));
        expect([Math.min(...ys), Math.max(...ys)]).toEqual([0, Math.max(v.p[1], v.home[1])]);
      } else if (isTube(v.shape)) tubes++;
      else marks++;
    });
    expect([ramps, tubes, marks]).toEqual([79, 10, 14]);
  });

  it('moves curved ramps, and things that go to and fro, without changing them', () => {
    let ramps = 0, marks = 0;
    for (const { area, level } of rooms) {
      level.collision.volumes.forEach((v, index) => {
        if (!isCurved(v.shape) || isTube(v.shape)) return;
        const by: Vec3 = [120, -64, 256], to = v.pos.map((c, k) => c + by[k]) as Vec3, linked = v.instance >= 0;
        const edit = linked
          ? { type: 'position', area: area.id, kind: 'instance', index: v.instance, pos: level.instances[v.instance].pos.map((c, k) => c + by[k]) as Vec3 }
          : { type: 'position', area: area.id, kind: 'volume', index, pos: to };
        const now = parseLevel(applyLevelEdits(level.bytes, level, [edit as LevelEdit])).collision.volumes[index];
        expect([now.pos, now.p, now.shape]).toEqual([to, v.p, v.shape]);
        if (isCurve(v.shape)) { ramps++; expect(now.home).toEqual(v.home); }
        else { marks++; expect(now.home.map((c, k) => c - now.pos[k])).toEqual(v.home.map((c, k) => c - v.pos[k])); }
        expect(now.home).toEqual(homeAt(v, to));
      });
    }
    expect([ramps, marks]).toEqual([79, 14]);
  });

  it('removes solid pieces for good: the game puts a piece where its volume is', () => {
    let pieces = 0;
    for (const { area, level } of rooms) {
      const linked = [...new Set(level.collision.volumes.map((v) => v.instance).filter((i) => i >= 0 && i < level.instances.length))];
      if (!linked.length) continue;
      const out = parseLevel(applyLevelEdits(level.bytes, level, linked.map((index) => ({ type: 'remove', area: area.id, kind: 'instance', index }) as LevelEdit)));
      for (const v of out.collision.volumes) {
        if (v.instance < 0 || v.instance >= level.instances.length) continue;
        expect([v.pos, v.kind, v.flags, out.instances[v.instance].pos], `area ${area.id} piece ${v.instance}`).toEqual([hiddenPos(v.instance), 0, 0x8001, hiddenPos(v.instance)]);
      }
      pieces += linked.length;
    }
    expect(pieces).toBeGreaterThan(500);
  });

  it('has a separate volume for every hint robot, which goes when the robot is deleted', () => {
    let robots = 0;
    for (const { area, level } of rooms) {
      expect(new Set(level.hints.map((h) => h.volume)).size, `area ${area.id}`).toBe(level.hints.length);
      for (const h of level.hints) {
        const v = level.collision.volumes[h.volume];
        expect([v.instance, v.kind, v.flags, v.p], `area ${area.id}`).toEqual([-1, 0, 1, [128, 256, 128]]);
        const out = parseLevel(applyLevelEdits(level.bytes, level, [{ type: 'remove', area: area.id, kind: 'volume', index: h.volume }]));
        expect(out.collision.volumes[h.volume].pos).toEqual(hiddenPos(h.volume));
        robots++;
      }
    }
    expect(robots).toBe(115); // 107 in the game's rooms, 8 in the demo rooms
  });

  it('adds an object for the cost of its record list, in every room that has space for one', () => {
    let tried = 0;
    for (const { area, level } of rooms) {
      const types = new Set(level.objects.map((o) => o.type).filter((t) => spawnedObjectCount([t])));
      if (!types.size || spawnedObjectCount(level.objects.map((o) => o.type)) >= MAX_OBJECTS_PER_AREA) continue;
      const before = roomUsage(level, []).used;
      for (const objectType of types) {
        if (copyBehaviour(objectType) === 'noExtra') continue;
        const adds: LevelEdit[] = [{ type: 'add', area: area.id, kind: 'object', id: 'a', objectType, pos: [100, -200, 300] }];
        const use = roomUsage(level, adds);
        expect(use.problem, `area ${area.id}`).toBeUndefined();
        const original = level.objects.find((o) => o.type === objectType)!;
        const route = level.routes[original.link] ?? [];
        expect(use.used - before, `area ${area.id}`).toBeLessThanOrEqual((level.objects.length + 1) * 32 + 4 + (route.length ? (level.routes.length + 1 + route.length) * 8 + 4 : 0));
        const out = parseLevel(applyLevelEdits(level.bytes, level, adds));
        const model = (l: typeof level, i: number) => new DataView(l.bytes.buffer, l.bytes.byteOffset + l.sections[7].offset).getUint32(l.objects[i].offset - l.sections[7].offset + 0x18, true);
        expect(out.objects.slice(0, -1).map((o) => [o.type, o.pos])).toEqual(level.objects.map((o) => [o.type, o.pos]));
        expect([out.objects.at(-1)!.type, out.objects.at(-1)!.pos]).toEqual([objectType, [100, -200, 300]]);
        expect(model(out, out.objects.length - 1)).toBe(model(level, level.objects.findIndex((o) => o.type === objectType)));
        expect(out.sections[7]).toEqual(level.sections[7]);
        // A copy has a route exactly when the original has one, moved by the same distance; the old routes stay.
        expect(out.routes.slice(0, level.routes.length)).toEqual(level.routes);
        const by = [100, -200, 300].map((c, k) => c - original.pos[k]);
        expect(out.routes[out.objects.at(-1)!.link] ?? []).toEqual(route.map((p) => p.map((c, k) => c + by[k])));
      }
      tried++;
    }
    expect(tried).toBeGreaterThan(40);
  });

  it('refuses an extra ball of leaves (the game can crash), but not a replacement', () => {
    const level = room(0x07), index = level.objects.findIndex((o) => o.type === 0x50);
    const extra: LevelEdit = { type: 'add', area: 0x07, kind: 'object', id: 'a', objectType: 0x50, pos: [0, 0, 0] };
    expect(() => applyLevelEdits(level.bytes, level, [extra])).toThrow(/Bouncing ball of leaves: one more than the room came with/);
    const out = parseLevel(applyLevelEdits(level.bytes, level, [{ type: 'remove', area: 0x07, kind: 'object', index }, extra]));
    expect(out.objects.filter((o) => o.type === 0x50)).toHaveLength(2);
  });

  it('takes the fatal catch out of Crumbling Castle: two counters open the gates, and nobody is locked', () => {
    const level = room(CASTLE_LOCK_ROOM), free = parseLevel(withoutCastleLock(level)!);
    const record = (l: typeof level, i: number) => { const v = new DataView(l.bytes.buffer, l.bytes.byteOffset), at = l.sections[4].offset + 4 + l.gimmicks.groups.length * 8 + i * 24; return Array.from({ length: 12 }, (_, j) => v.getInt16(at + j * 2, true)); };
    expect(record(free, 9)).toEqual([0, 0, -1, 0, 1, 5, 6, 0, 0, 0, 0, 0]);
    expect(record(free, 10)).toEqual([0, 0, -1, 0, 1, 5, 7, 0, 0, 0, 0, 0]);
    // The display beside the gates still reads the first one, and the gates are the ones it stands next to.
    expect(record(free, 13).slice(0, 6)).toEqual([28, 0, -1, 0, 5, 9]);
    expect([6, 7].map((i) => record(free, i)[0])).toEqual([101, 101]);
    // Only the pair and the size of its two groups are changed: as many objects as before, in as many groups.
    expect(free.gimmicks.groups.filter((g) => g.count).reduce((n, g) => n + g.count, 0)).toBe(level.gimmicks.groups.reduce((n, g) => n + g.count, 0));
    expect(free.gimmicks.groups.find((g) => g.first === 9)!.count).toBe(2);
    expect(withoutCastleLock(free)).toBeUndefined();
    // No other room locks him without a scene: there, the word after the number of catches names one.
    const watcher = (l: typeof level) => Array.from({ length: l.gimmicks.records }, (_, i) => record(l, i)).filter((w, _, all) => w[0] === 0 && w[2] === -1 && w[5] > 0 && w[5] < 6 && all[w[4]]?.[0] === 0 && all[w[4]]?.[2] === -1 && w[4] > 1 && w[8] > 0);
    expect(rooms.flatMap((r) => watcher(r.level).filter((w) => w[6] < 1).map(() => r.area.id))).toEqual([CASTLE_LOCK_ROOM]);
  });

  it('moves the route of an object along with it, without touching others on the same route', () => {
    const at = (area: number, type: number) => { const level = room(area); return { area, level, o: level.objects.find((x) => x.type === type)! }; };
    const move = ({ area, level, o }: ReturnType<typeof at>, extra: LevelEdit[] = []) =>
      parseLevel(applyLevelEdits(level.bytes, level, [{ type: 'position', area, kind: 'object', index: o.index, pos: [o.pos[0] + 100, o.pos[1], o.pos[2] - 50] }, ...extra]));
    const shift = (r: number[][]) => r.map(([x, y, z]) => [x + 100, y, z - 50]);

    // The ice block is alone on its route: changed in place, nothing grows.
    const ice = at(0x20, 0x40), iceOut = move(ice);
    expect(iceOut.routes[ice.o.link]).toEqual(shift(ice.level.routes[ice.o.link]));
    expect(iceOut.routes).toHaveLength(ice.level.routes.length);
    expect(iceOut.bytes).toHaveLength(ice.level.bytes.length);

    // Five objects share each route in room 0x0a: only the moved one gets a new route.
    const shared = at(0x0a, 0x2e), out = move(shared);
    expect(out.routes[out.objects[shared.o.index].link]).toEqual(shift(shared.level.routes[shared.o.link]));
    expect(out.routes.slice(0, 2)).toEqual(shared.level.routes);
    const rest = (l: typeof out) => l.objects.filter((o) => o.index !== shared.o.index).map((o) => [o.type, o.pos, o.link]);
    expect(rest(out)).toEqual(rest(shared.level));

    // …also together with an added copy, which moves the whole object list.
    const both = move(shared, [{ type: 'add', area: 0x0a, kind: 'object', id: 'a', objectType: 0x2e, pos: shared.o.pos }]);
    expect(both.routes[both.objects[shared.o.index].link]).toEqual(shift(shared.level.routes[shared.o.link]));
    expect(both.routes[both.objects.at(-1)!.link]).toEqual(shared.level.routes[shared.o.link]);
  });

  it('gets fresh ground that can be seen', () => {
    // 40 rooms only have a placeholder height grid whose single colour is black.
    const dark: number[] = [];
    let painted = 0;
    for (const { area, level } of rooms) {
      if (!level.terrain) continue;
      const y = level.starts[0].pos[1];
      const bytes = applyLevelEdits(level.bytes, level, [{ type: 'terrain', area: area.id, flatten: y }]);
      const flat = parseLevel(bytes), t = flat.terrain!;
      expect(bytes.length, `area ${area.id}`).toBe(level.bytes.length);
      expect(t.drawn && t.cells.every((c) => c & 1) && t.heights.every((h) => h === y), `area ${area.id}`).toBe(true);
      const used = [...new Set(t.cellColors)].map((c) => t.colors[c]);
      if (used.some((c) => !c || Math.max(...c) < 48)) dark.push(area.id);
      if (used.length === 2) painted++;
      // Everything stored after the ground is untouched.
      expect(flat.models.length === level.models.length && flat.instances.length === level.instances.length).toBe(true);
      const after = level.terrain.offset + 8 + t.w * t.h * 12 + level.terrain.colors.length * 4 + t.heights.length * 2;
      const nodes = level.monkeys.navOffset ?? bytes.length;
      expect(Buffer.compare(bytes.subarray(after, Math.min(nodes, bytes.length)), level.bytes.subarray(after, Math.min(nodes, bytes.length))), `area ${area.id}`).toBe(0);
    }
    expect(dark).toEqual([]);
    expect(painted).toBe(40);
  });

  it('makes a piece without collision solid with a box around it', () => {
    // Fossil Field, the tree stump rock (piece 37 in the editor): 1024 wide and 1074 high, no collision of its own.
    const { level } = rooms.find((r) => r.area.id === 1)!;
    expect(level.collision.volumes.some((v) => v.instance === 36)).toBe(false);
    for (const turn of [0, 1, 2, 3]) {
      const add = (collision: boolean) => parseLevel(applyLevelEdits(level.bytes, level, [{ type: 'add', area: 1, kind: 'scenery', id: 's', template: 36, pos: [1000, -1536, -500], turn, collision }]));
      expect(add(false).collision.volumes.length).toBe(level.collision.volumes.length);
      const flat = add(true);
      expect(flat.collision.volumes.length).toBe(level.collision.volumes.length + 1);
      const box = flat.collision.volumes.at(-1)!, model = flat.models[flat.instances.at(-1)!.model];
      const rot = flat.instances.at(-1)!.rot;
      const at = model.verts.map(([x, y, z]) => [[x, y, z], [z, y, -x], [-x, y, -z], [-z, y, x]][rot & 3]);
      for (const k of [0, 2]) {
        const lo = Math.min(...at.map((p) => p[k])), hi = Math.max(...at.map((p) => p[k]));
        expect(box.pos[k], `turn ${turn}`).toBe([1000, 0, -500][k] + (lo + hi) / 2);
        expect(box.p[k]).toBe((hi - lo) / 2);
      }
      expect(box.pos[1]).toBe(-1536);
      expect(box.p[1]).toBe(1074);
    }
  });

  it('fits the size limit untouched, and reports no problem', () => {
    for (const { area, level } of rooms) {
      const u = roomUsage(level, []);
      expect(u.problem, `area ${area.id}`).toBeUndefined();
      expect(u.used).toBeLessThanOrEqual(LEVEL_MAX_BYTES);
    }
  });

  it('can be given a pickup, even without a pickup list of its own', () => {
    let without = 0;
    for (const { area, level } of rooms) {
      if (level.items.length >= 32) continue;
      if (!level.sections[6].size) without++;
      const pos: [number, number, number] = [...level.starts[0].pos];
      const A = parseLevel(applyLevelEdits(level.bytes, level, [{ type: 'add', area: area.id, kind: 'item', id: 'a', itemType: 3, pos }]));
      expect(A.items.length, `area ${area.id}`).toBe(level.items.length + 1);
      expect(A.items.at(-1)).toMatchObject({ type: 3, pos });
      const s = A.sections[6];
      expect(String.fromCharCode(...A.bytes.subarray(s.offset, s.offset + 4))).toBe('.ITM');
      expect(A.objects.length).toBe(level.objects.length);
    }
    expect(without).toBe(21);
  });
});

describe.skipIf(!haveSource)('create fresh level', () => {
  it('leaves every room empty, on one flat floor that can be entered and left', () => {
    for (const { area, level } of rooms) {
      const where = `area 0x${area.id.toString(16)}`;
      const floor = level.starts[0].pos[1];
      const A = parseLevel(applyLevelEdits(level.bytes, level, freshLevelEdits(level, area.id, 'x')));
      expect(A.items.length, where).toBe(0);
      expect(A.objects.every((o) => o.type === 0xffff), where).toBe(true);
      expect(A.monkeys.spawns.length, where).toBe(Math.min(1, level.monkeys.spawns.length));
      for (const i of A.instances) if (!isSkyType(A.models[i.model]?.renderType)) expect(i.pos, where).toEqual(hiddenPos(i.index));
      // Far outside every map, and never two in one spot: mechanisms divide by distances.
      expect(Math.max(...A.instances.map((i) => hiddenPos(i.index)[0])), where).toBeLessThan(-28000);
      for (const s of A.starts) expect(s.pos[1], `${where} start ${s.index}`).toBe(floor);
      for (const e of A.exits) if (exitReach(e)) expect(Math.abs(e.pos[1] - floor), `${where} exit ${e.index}`).toBeLessThan(exitReach(e));
      for (const sp of A.monkeys.spawns) for (const c of sp.candidates) expect(c.pos[1], `${where} monkey`).toBe(floor);
      if (A.terrain) {
        expect(A.terrain.drawn, where).toBe(true);
        expect(new Set(A.terrain.heights), where).toEqual(new Set([floor]));
      } else {
        // The invisible floor box's top is the floor.
        const box = A.collision.volumes.at(-1)!;
        expect(box.pos[1] - box.p[1], where).toBe(floor);
        expect(box.flags & 0x8000, where).toBe(0);
      }
      const solids = collisionTris(A, { volumes: true, zones: false }).flatMap((t) => t.tri.map((p) => p[1]));
      expect(Math.min(...solids), where).toBe(floor);
    }
  });

  it('lets nobody arrive inside an exit, which would send them straight back', () => {
    for (const { area, level } of rooms) {
      const A = parseLevel(applyLevelEdits(level.bytes, level, freshLevelEdits(level, area.id, 'x')));
      for (const s of A.starts) for (const e of A.exits) {
        const half = [e.half[0], exitReach(e), e.half[2] || e.half[0]];
        const inside = exitReach(e) > 0 && [0, 1, 2].every((k) => Math.abs(s.pos[k] - e.pos[k]) < half[k]);
        expect(inside, `area 0x${area.id.toString(16)}: start ${s.index} in exit ${e.index}`).toBe(false);
      }
    }
  });

  it('fits in every room, almost always without growing it', () => {
    const grew: string[] = [];
    for (const { area, level } of rooms) {
      const u = roomUsage(level, freshLevelEdits(level, area.id, 'x'));
      expect(u.problem, `area ${area.id}`).toBeUndefined();
      if (u.used > roomUsage(level, []).used) grew.push(`0x${area.id.toString(16)}`);
    }
    // Only rooms with next to no wall grid to reclaim (0x49, 0x4a: the roller coaster's long tracks).
    expect(grew.length).toBeLessThan(6);
  });

  it('keeps a monkey path point the user moved afterwards', () => {
    const L = room(2);
    const node = L.monkeys.spawns[0].candidates[0].node;
    const edits: LevelEdit[] = [{ type: 'position', area: 2, kind: 'monkeyNode', index: node, pos: [0, -3000, 0] }, ...freshLevelEdits(L, 2, 'x')];
    const A = parseLevel(applyLevelEdits(L.bytes, L, edits));
    expect(A.monkeys.spawns[0].candidates[0].pos).toEqual([0, -3000, 0]);
  });
});

describe.skipIf(!haveSource)('ground textures', () => {
  it('drawn as the game does: tiles on page 0x18, UVs inside their 64x64 tile', () => {
    const img = new BinImage(SOURCE_BIN);
    const hed = Hed.read(img);
    const r = rooms.find((x) => x.area.id === 1)!;
    const vram = new Vram();
    vram.uploadPack(parsePack(readMember(img, hed, r.area.textureMember!)));
    const ground = buildLevelMesh(r.level, vram, { terrainOnly: true });
    expect(ground.length).toBeGreaterThan(1);
    expect(ground.every((b) => b.owners.every((o) => o === -1))).toBe(true);
    const drawn = r.level.terrain!.cells.filter((w) => w & 1).length;
    expect(ground.reduce((n, b) => n + b.owners.length, 0)).toBe(drawn * 4);
    for (const b of ground.filter((x) => x.uvs)) {
      // All of a batch shares one palette, so one tile.
      const us = b.uvs!.filter((_, i) => !(i & 1)), vs = b.uvs!.filter((_, i) => i & 1);
      expect(Math.floor(Math.min(...us) * 4)).toBe(Math.floor(Math.max(...us) * 4));
      expect(Math.floor(Math.min(...vs) * 4)).toBe(Math.floor(Math.max(...vs) * 4));
      // The tile exists: its palette decodes to more than one colour.
      expect(new Set(new Uint32Array(b.page!.rgba.buffer)).size).toBeGreaterThan(1);
    }
    img.close();
  });
});

describe.skipIf(!haveSource)('projects', () => {
  const fp = (p: string) => ({ path: p, size: 432238800, sha1: '466cce4bcd6992f57227abd270323bcdad2fb7fc',
    known: { title: 'Ape Escape (USA)', serial: 'SCUS-94423', region: 'NTSC-U' as const, size: 432238800, sha1: '466cce4bcd6992f57227abd270323bcdad2fb7fc', supported: true } });
  const create = () => Project.create(path.join(tempDir(), 'P.aeproj'), 'P', SOURCE_BIN.replace(/\.bin$/, '.cue'), fp(SOURCE_BIN));

  it('follow the game image when it is moved', () => {
    const p = create();
    p.relocateSource('/elsewhere/Game.cue', '/elsewhere/Game.bin');
    expect(Project.open(p.dir).meta.source).toMatchObject({ cue: '/elsewhere/Game.cue', bin: '/elsewhere/Game.bin', serial: 'SCUS-94423' });
  });

  it('autosaving every keystroke does not push out older backups', () => {
    const p = create();
    for (let i = 0; i < 12; i++) p.setEdits([{ type: 'stage', stage: 1, required: i % 4 }]);
    const backups = () => fs.readdirSync(path.join(p.dir, 'backups')).filter((f) => f.startsWith('edits.json.'));
    expect(backups().length).toBe(1);
    const old = path.join(p.dir, 'backups', backups()[0]);
    const then = new Date(Date.now() - 6 * 60_000);
    fs.utimesSync(old, then, then);
    p.setEdits([]);
    expect(backups().length).toBe(2);
  });

  it('a build problem names the room', () => {
    const p = create();
    p.setEdits([{ type: 'position', area: 4, kind: 'item', index: 0, pos: [99999, 0, 0] }]);
    const img = new BinImage(SOURCE_BIN);
    expect(() => compileOverrides(p, img, Hed.read(img))).toThrow(/^Molten Lava, Room 2: .*too far/);
    img.close();
  });

  it('frees Crumbling Castle from its fatal catch when any room of that level is changed, and no other level', () => {
    const p = create(), img = new BinImage(SOURCE_BIN), hed = Hed.read(img), member = rooms.find((r) => r.area.id === CASTLE_LOCK_ROOM)!.area.levelMember!;
    const edit = (area: number): LevelEdit => ({ type: 'remove', area, kind: 'item', index: 0 });
    p.setEdits([edit(rooms.find((r) => (r.area.info & 0xffff) === CASTLE_STAGE && r.area.id !== CASTLE_LOCK_ROOM && r.level.items.length)!.area.id)]);
    expect([...compileOverrides(p, img, hed).get(member)!]).toEqual([...withoutCastleLock(room(CASTLE_LOCK_ROOM))!]);
    p.setEdits([edit(1)]);
    expect(compileOverrides(p, img, hed).has(member)).toBe(false);
    img.close();
  });

  it('adding a monkey in Specter Land does not touch its 24-capture requirement', () => {
    const p = create();
    const img = new BinImage(SOURCE_BIN);
    const hed = Hed.read(img);
    const before = parseStageTable(readMember(img, hed, STAGE_TABLE_MEMBER));
    const r = rooms.find((x) => isSpecterLand(x.area.info & 0xffff) && x.level.monkeys.spawns.length > 0 && x.level.monkeys.spawns.length < 8)!;
    const stage = r.area.info & 0xffff;
    p.setEdits([{ type: 'add', area: r.area.id, kind: 'monkey', id: 'm', node: 0, name: 'Extra', description: '' }]);
    const after = parseStageTable(compileOverrides(p, img, hed).get(STAGE_TABLE_MEMBER)!);
    expect(before[stage].required).toBe(24);
    expect(after[stage]).toMatchObject({ required: 24, monkeys: before[stage].monkeys + 1 });
    expect(() => applyStageEdits(readMember(img, hed, STAGE_TABLE_MEMBER), [{ type: 'stage', stage, required: 25 }])).toThrow(/24/);
    img.close();
  });
});
