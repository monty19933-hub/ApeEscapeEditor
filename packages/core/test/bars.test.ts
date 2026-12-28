import { beforeAll, describe, expect, it } from 'vitest';
import { type Level, parseLevel, type Vec3 } from '../src/formats/level.js';
import { BAR_LOOKS, type Bar, barEnds, barOf, barProblem, barShape, barSpan } from '../src/game/bars.js';
import { type Motion, type PathMotion, placeAt, roundTime, wayOf } from '../src/game/motion.js';
import { type AddBarEdit, applyLevelEdits, barVolume, freshLevelEdits, type LevelEdit } from '../src/project/levelEdits.js';
import { allRooms, haveSource } from './fixture.js';

const across: PathMotion = { how: 'path', stops: [[1500, 0, 0]], back: 'same', speed: 500, wait: 1 };

describe('bars to hang from', () => {
  it('end where they should, and lie exactly along or halfway between the axes', () => {
    for (const turn of [0, 1, 2, 3, 4, 5, 6, 7]) for (const length of [256, 1000, 4608, 8191]) {
      const pos: Vec3 = [100, -900, 37], [a, b] = barEnds({ pos, length, turn }), span = barSpan({ length, turn });
      expect(a.map((c, k) => (c + b[k]) / 2)).toEqual(pos);
      expect(b.map((c, k) => c - a[k])).toEqual(span);
      expect(Math.abs(Math.hypot(...span) - length)).toBeLessThanOrEqual(1.5);
      if (turn % 2) expect(Math.abs(span[0])).toBe(Math.abs(span[2]));
      else expect(span.filter(Boolean)).toHaveLength(1);
      expect(barOf({ shape: 0x52, kind: 0x0e, pos: a, home: b })).toMatchObject({ turn });
    }
  });

  it('have a pole that is closed, thin, and seen from outside', () => {
    for (const look of BAR_LOOKS) for (const turn of [0, 1, 2, 3]) for (const length of [256, 1024, 8192]) for (const from of ['middle', 'end'] as const) {
      const { points, faces } = barShape({ length, turn, look }, from);
      if (look === 'hidden') { expect(faces).toEqual([]); continue; }
      const span = barSpan({ length, turn }), way = span.map((c) => c / Math.hypot(...span)), start = from === 'end' ? 0 : -0.5;
      const along = points.map((p) => p.reduce((n, c, k) => n + c * way[k], 0) / length);
      expect(Math.abs(Math.min(...along) * length - start * length + 32)).toBeLessThan(2);
      expect(Math.abs(Math.max(...along) * length - (start + 1) * length - 32)).toBeLessThan(2);
      expect(points.every((p) => p[1] >= -64 && p[1] <= 24)).toBe(true);
      expect(new Set(faces.flatMap((f) => f.c.map(String))).size).toBeLessThanOrEqual(32);
      expect(new Set(points.map(String)).size).toBe(points.length);
      const edges = new Map<string, number>();
      for (const { v } of faces) {
        for (const [i, j] of [[0, 1], [1, 3], [3, 2], [2, 0]]) {
          expect(Math.hypot(...points[v[i]].map((c, k) => c - points[v[j]][k]))).toBeLessThanOrEqual(620);
          edges.set(`${v[i]} ${v[j]}`, (edges.get(`${v[i]} ${v[j]}`) ?? 0) + 1);
        }
      }
      // Every edge is shared by two faces that run along it in opposite directions: no gaps, and none turned over.
      for (const [e, n] of edges) expect([n, edges.get(e.split(' ').reverse().join(' '))], `${look} ${e}`).toEqual([1, 1]);
      // Which side shows: the game draws what runs the other way round, seen from outside.
      let volume = 0;
      for (const { v } of faces) for (const t of [[0, 1, 3], [0, 3, 2]]) {
        const [a, b, c] = t.map((i) => points[v[i]]);
        volume += a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
      }
      expect(volume).toBeLessThan(0);
    }
  });

  it('say what the game cannot do', () => {
    const bar = { length: 1024, turn: 1 };
    expect(barProblem(bar)).toBeUndefined();
    expect(barProblem(bar, across)).toBeUndefined();
    expect(barProblem({ ...bar, length: 100 })).toMatch(/units long/);
    expect(barProblem({ ...bar, turn: 0.5 })).toMatch(/along the grid/);
    expect(barProblem(bar, { how: 'push' })).toMatch(/path or in a circle/);
    for (const m of [{ ...across, start: 'near' }, { ...across, back: 'jump' }] as Motion[]) expect(barProblem(bar, m)).toMatch(/always moves by itself/);
    expect(barProblem(bar, { ...across, wait: 40 })).toMatch(/86 seconds for a round/);
    expect(barProblem(bar, { ...across, stops: [] })).toMatch(/nowhere to go/);
  });
});

describe.skipIf(!haveSource)('bars in the levels', () => {
  let rooms: ReturnType<typeof allRooms>;
  beforeAll(() => { rooms = allRooms(); });
  const room = (id: number) => rooms.find((r) => r.area.id === id)!.level;
  const made = (id: number, edits: LevelEdit[]) => { const bytes = applyLevelEdits(room(id).bytes, room(id), edits); return { bytes, level: parseLevel(bytes) }; };
  const bar = (area: number, more: Partial<AddBarEdit> = {}): AddBarEdit => ({ type: 'add', area, kind: 'bar', id: more.id ?? 'b', pos: [0, -2000, 0], length: 1024, turn: 0, look: 'steel', ...more });
  const ends = (L: Level, i: number): [Vec3, Vec3] => [L.collision.volumes[i].pos, L.collision.volumes[i].home];

  it('are written like the ones of the game', () => {
    let still = 0, moving = 0;
    for (const { level } of rooms) for (const v of level.collision.volumes) {
      const own = barOf(v);
      if (!own) continue;
      const mine = barVolume({ pos: v.pos.map((c, k) => (c + v.home[k]) / 2) as Vec3, ...own }), theirs = level.bytes.slice(v.offset, v.offset + 56);
      if (v.path >= 0) { moving++; theirs[0x18] = 1; theirs.set([0xff, 0xff], 0x22); } else still++;
      if (v.instance >= 0) theirs.set([0xff, 0xff], 0x0e);
      expect(mine).toEqual(theirs);
    }
    expect([still, moving]).toEqual([12, 2]);
  });

  it('come with a pole of their own', () => {
    const L = room(3), n = L.collision.volumes.length, list: Bar[] = [
      { pos: [0, -2000, 0], length: 1024, turn: 0, look: 'steel' }, { pos: [500, -2100, 0], length: 1024, turn: 0, look: 'steel' },
      { pos: [0, -2000, 900], length: 3000, turn: 3, look: 'stripes' }, { pos: [0, -1500, 900], length: 700, turn: 2, look: 'hidden' },
    ];
    const { bytes, level: out } = made(3, list.map((b, k) => bar(3, { ...b, id: `b${k}` })));
    expect(out.collision.volumes.length).toBe(n + 4);
    list.forEach((b, k) => expect(ends(out, n + k)).toEqual(barEnds(b)));
    const pieces = out.instances.slice(L.instances.length), dv = new DataView(bytes.buffer, bytes.byteOffset);
    expect(pieces.map((p) => p.pos)).toEqual(list.slice(0, 3).map((b) => b.pos));
    expect(pieces[0].model).toBe(pieces[1].model);
    for (const [k, b] of [[0, list[0]], [2, list[2]]] as const) {
      const at = out.models[pieces[k].model].offset, shape = barShape(b);
      const word = (o: number) => dv.getUint16(at + o, true);
      expect(at % 4).toBe(0);
      expect(word(0x12)).toBe(shape.points.length);
      shape.points.forEach((p, i) => expect([0, 2, 4].map((o) => dv.getInt16(at + word(0x10) * 4 + i * 8 + o, true))).toEqual(p));
      shape.faces.forEach((f, i) => {
        const o = at + word(0x14) * 4 + i * 16;
        expect(dv.getUint32(o, true)).toBe(0x38010400);
        expect([4, 6, 8, 10].map((x) => dv.getUint16(o + x, true))).toEqual(f.v);
        expect([12, 13, 14, 15].map((x) => [...bytes.subarray(at + 0x18 + bytes[o + x] * 4, at + 0x1b + bytes[o + x] * 4)])).toEqual(f.c);
      });
      expect(dv.getUint32(at + word(0x14) * 4 + shape.faces.length * 16, true)).toBe(0);
      expect(word(0x0c)).toBe(word(0x14) + word(0x16) + 1);
    }
  });

  it('go their way in every pass of the game, with the piece at their first end', () => {
    const L = room(3), n = L.collision.volumes.length, nodes = L.collision.nodes.length;
    for (const motion of [across, { how: 'circle', centre: [0, -600, 0], plane: 'z', time: 6 } as Motion]) {
      const b = bar(3, { turn: 2, length: 2000, motion }), { level: out } = made(3, [b]), v = out.collision.volumes[n], way = wayOf(motion);
      expect(v).toMatchObject({ kind: 0x0e, shape: 0x52, flags: 2, path: nodes, event: -1, instance: L.instances.length });
      expect(out.instances.at(-1)!.pos).toEqual(barEnds(b)[0]);
      // So far does it reach from its first end, wherever that is.
      expect(v.p[2]).toBeGreaterThanOrEqual(2000);
      expect(out.collision.nodes.length - nodes).toBe(Math.round(roundTime(way) * 30));
      let at = v.path;
      for (let pass = 1; pass <= 2 * roundTime(way) * 30; pass++) {
        const node = out.collision.nodes[at], want = placeAt(way, pass / 30);
        node.pos.forEach((c, k) => expect(Math.abs(c - v.pos[k] - want[k])).toBeLessThanOrEqual(1.001));
        at = node.next;
      }
    }
    expect(() => made(3, [bar(3, { pos: [32000, -500, 0], length: 2000 })])).toThrow();
    expect(() => made(3, [bar(3, { motion: { ...across, stops: [[0, 0, 33000]], speed: 6000 } })])).toThrow(/out of the world/);
  });

  it('fit into every room, fresh or as it is', () => {
    const full: number[] = [];
    for (const { area, level } of rooms) {
      try {
        const { level: out } = made(area.id, [bar(area.id), bar(area.id, { id: 'c', turn: 1, look: 'wood' })]);
        expect(out.collision.volumes.length).toBe(level.collision.volumes.length + 2);
      } catch (e) { expect(String(e)).toMatch(/too big|too full/); full.push(area.id); }
    }
    // The two rooms with the largest data of all.
    expect(full).toEqual([0x21, 0x23]);
    for (const id of [1, 0x2c, 0x23, 0x5a]) {
      const fresh = made(id, [...freshLevelEdits(room(id), id, 'x'), bar(id)]).level, mine = fresh.collision.volumes.filter((v) => barOf(v) && !(v.flags & 0x8000));
      expect(mine).toHaveLength(1);
    }
  });
});
