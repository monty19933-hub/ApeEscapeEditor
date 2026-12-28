import { beforeAll, describe, expect, it } from 'vitest';
import { type Level, parseLevel, type Vec3 } from '../src/formats/level.js';
import { asInGame, type Motion, motionFromWay, motionProblem, type PathMotion, pieceMotion, placeAt, roundTime, wayOf } from '../src/game/motion.js';
import { applyLevelEdits, canBecome, type LevelEdit, pieceBounds } from '../src/project/levelEdits.js';
import { allRooms, gameWorld, haveSource } from './fixture.js';

const lift: PathMotion = { how: 'path', stops: [[0, -900, 0]], back: 'same', speed: 900, wait: 1 };

describe('ways of moving things', () => {
  it('go there and back, with a rest at both ends', () => {
    const w = wayOf(lift);
    expect(w).toEqual({ jump: false, legs: [{ to: [0, -900, 0], frames: 15 }, { to: [0, -900, 0], frames: 15 }, { to: [0, 0, 0], frames: 15 }, { to: [0, 0, 0], frames: 15 }] });
    expect(roundTime(w)).toBe(4);
    expect([0, 0.5, 1.5, 2.5, 3.5, 4.5].map((t) => placeAt(w, t)[1])).toEqual([0, -450, -900, -450, 0, -450]);
  });
  it('never shove whoever stands under a lift, at any pace and height', () => {
    const shoved: string[] = [];
    let slower = 0;
    for (let up = 128; up <= 1536; up += 16) for (let speed = 100; speed <= 1500; speed += 50) {
      const { legs } = wayOf({ ...lift, stops: [[0, -up, 0]], speed, wait: 0 }), plain = Math.max(1, Math.round((up / speed) * 15));
      // As the game divides: 30 passes a second, two for each fifteenth. Its underside, from the ground it stands on.
      for (const [k, l] of legs.entries()) for (let t = 0; t <= 2 * l.frames; t++) {
        const y = k ? up - Math.trunc((up * t) / (2 * l.frames)) : -Math.trunc((-up * t) / (2 * l.frames));
        if (y === 123 || (y === 122 && speed >= 400)) shoved.push(`${up} at ${speed}: ${y}`);
      }
      expect(legs[0].frames - plain).toBeLessThanOrEqual(6);
      if (legs[0].frames !== plain) slower++;
    }
    expect(shoved).toEqual([]);
    expect(slower).toBeGreaterThan(50);
  });
  it('go round, back the same way, or start again', () => {
    const stops: Vec3[] = [[600, 0, 0], [600, 0, 800]], m = { how: 'path', stops, speed: 600, wait: 0 } as const;
    expect(wayOf({ ...m, back: 'straight' }).legs.map((l) => l.to)).toEqual([...stops, [0, 0, 0]]);
    expect(wayOf({ ...m, back: 'same' }).legs.map((l) => l.to)).toEqual([...stops, stops[0], [0, 0, 0]]);
    expect(wayOf({ ...m, back: 'jump' })).toEqual({ jump: true, legs: [{ to: stops[0], frames: 15 }, { to: stops[1], frames: 20 }] });
    for (const back of ['straight', 'same', 'jump'] as const) for (const wait of [0, 2]) expect(motionFromWay(wayOf({ ...m, back, wait }))).toEqual({ ...m, back, wait });
  });
  it('go round in circles that end where they began', () => {
    for (const plane of ['flat', 'x', 'z'] as const) for (const reverse of [false, true]) {
      const m: Motion = { how: 'circle', centre: plane === 'flat' ? [500, 0, 0] : [0, -500, 0], plane, time: 8, reverse }, w = wayOf(m);
      expect(roundTime(w)).toBe(8);
      expect(w.legs.at(-1)!.to).toEqual([0, 0, 0]);
      for (const l of w.legs) expect(Math.abs(Math.hypot(...l.to.map((c, k) => c - m.centre[k])) - 500)).toBeLessThan(1.5);
      expect(placeAt(w, 4).map(Math.round)).toEqual(m.centre.map((c) => 2 * c || 0));
    }
  });
  it('say what the game cannot do', () => {
    expect(motionProblem(lift)).toBeUndefined();
    expect(motionProblem({ ...lift, stops: [] })).toMatch(/nowhere to go/);
    expect(motionProblem({ ...lift, stops: [[0, 0, 0]] })).toMatch(/nowhere to go/);
    expect(motionProblem({ ...lift, speed: 0 })).toMatch(/speed/);
    expect(motionProblem({ how: 'circle', centre: [20000, 0, 0], plane: 'flat', time: 1 })).toMatch(/so fast/);
    expect(motionProblem({ ...lift, start: 'near', near: 5 })).toMatch(/notice Spike/);
  });
});

/** The program's own steps for a volume on a way (0x800892C4), from the bytes of a level. */
function* walk(level: Level, index: number): Generator<Vec3> {
  const v = level.collision.volumes[index], n = level.collision.nodes;
  let from = v.home, at = v.path, t = 0;
  for (;;) {
    const f = n[at].frames * 2;
    if (!f) throw new Error('break 7');
    yield from.map((c, k) => c + Math.trunc((t * (n[at].pos[k] - c)) / f)) as Vec3;
    if (++t < f) continue;
    t = 0;
    const next = n[at].next;
    from = n[next].frames <= 0 ? n[next].pos : n[at].pos;
    at = n[next].frames <= 0 ? n[next].next : next;
  }
}
const events = (level: Level, index: number): number[][] => {
  const out: number[][] = [];
  for (let e = level.collision.volumes[index].event; e >= 0; e = out.at(-1)![7]) out.push(level.collision.events[e]);
  return out;
};

describe.skipIf(!haveSource)('moving things in the levels', () => {
  let rooms: ReturnType<typeof allRooms>;
  beforeAll(() => { rooms = allRooms(); });
  const room = (id: number) => rooms.find((r) => r.area.id === id)!.level;
  const made = (id: number, edits: LevelEdit[]) => parseLevel(applyLevelEdits(room(id).bytes, room(id), edits));
  /** Every step of a volume is the one the preview shows. */
  const follows = (L: Level, index: number, m: Motion, home: Vec3) => {
    const w = wayOf(m), steps = walk(L, index);
    for (let k = 0; k < Math.min(3000, roundTime(w) * 30 * 2.5); k++) {
      const is = steps.next().value as Vec3, want = placeAt(w, k / 30);
      is.forEach((c, i) => expect(Math.abs(c - home[i] - want[i]), `step ${k}`).toBeLessThanOrEqual(1.001));
    }
  };

  it('knows the ways of all originals', () => {
    let ways = 0, whole = 0, even = 0;
    for (const { area, level } of rooms) level.instances.forEach((i) => {
      const m = pieceMotion(level, i.index);
      if (!m?.way) return;
      ways++;
      const index = level.collision.volumes.findIndex((v) => v.instance === i.index && v.path >= 0), home = level.collision.volumes[index].home, steps = walk(level, index);
      for (let k = 0; k < Math.min(900, roundTime(m.way) * 60); k++) {
        const is = steps.next().value as Vec3, want = placeAt(m.way, k / 30);
        is.forEach((c, x) => expect(Math.abs(c - home[x] - want[x]), `room ${area.id} piece ${i.index}`).toBeLessThanOrEqual(1.001));
      }
      const exact = asInGame(m)!, words = m.motion;
      expect(wayOf(exact)).toEqual(m.way);
      expect(motionProblem(exact)).toBeUndefined();
      if (exact.how !== 'own') even++;
      if (!words) return;
      whole++;
      expect(motionProblem(words), `room ${area.id} piece ${i.index}`).toBeUndefined();
    });
    // The one block on the disc that falls, and the two that can be pushed.
    const kinds = (id: number) => room(id).instances.flatMap((i) => { const m = pieceMotion(room(id), i.index); return m && !m.way && m.motion ? [m.motion] : []; });
    expect(kinds(0x4b)).toEqual([{ how: 'fall', start: 'step', delay: 0.7, back: 7680 }]);
    expect([kinds(0x0b), kinds(0x0f)]).toEqual([[{ how: 'push' }], [{ how: 'push' }]]);
    // One of them would shove Spike aside at its pace (`pressesFairly`), so words make it a little slower. Copies keep its own.
    expect([ways, whole, even]).toEqual([157, 142, 37]);
  });

  it('lets a new box and a new piece go to and fro', () => {
    const L = room(3), box: LevelEdit = { type: 'add', area: 3, kind: 'volume', id: 'b', pos: [0, -3000, 0], size: [256, 128, 256], surface: 'solid', motion: lift };
    const out = made(3, [box]), n = L.collision.volumes.length;
    expect(out.collision.volumes.slice(0, n).map((v) => ({ ...v, offset: 0 }))).toEqual(L.collision.volumes.map((v) => ({ ...v, offset: 0 })));
    expect(out.collision.nodes.slice(0, L.collision.nodes.length).map((v) => ({ ...v, offset: 0 }))).toEqual(L.collision.nodes.map((v) => ({ ...v, offset: 0 })));
    expect([out.collision.events, out.collision.nodes.length]).toEqual([L.collision.events, L.collision.nodes.length + 5]);
    expect(out.collision.volumes[n]).toMatchObject({ kind: 2, flags: 2, event: -1 });
    follows(out, n, lift, [0, -3000, 0]);
    // Records stay where the program can read whole words.
    expect(out.collision.volumes[n].offset & 3).toBe(0);
  });

  it('takes along what belongs to a piece', () => {
    let guided = 0;
    for (const { area, level } of rooms.slice(0, 40)) {
      if (area.id === 0x23) continue; // too full for a longer list of scenery
      const t = level.instances.find((i) => pieceBounds(level, i.index) && !level.collision.volumes.some((v) => v.instance === i.index));
      if (!t) continue;
      const pos: Vec3 = [100, -2000, 300], out = made(area.id, [{ type: 'add', area: area.id, kind: 'scenery', id: 's', template: t.index, pos, collision: true, motion: { ...lift, start: 'step' } }]);
      const n = level.collision.volumes.length, mine = out.collision.volumes.slice(n), number = level.instances.length;
      expect(mine.filter((v) => v.instance === number).map((v) => v.pos)).toEqual([pos]);
      mine.forEach((v, k) => { expect(v.flags & 15).toBe(1); follows(out, n + k, lift, v.pos); });
      if (mine.length === 1) { expect(events(out, n)).toEqual([[3, 0x4d, 0, 0, 0, 0, 0, -1]]); continue; }
      guided++;
      expect(mine[0].flags).toBe(0x8001);
      // Each starts with the other. The game begins with the last one, so both take their first step together.
      expect(events(out, n).map((e) => e.slice(0, 3))).toEqual([[3, 0x4d, 0], [3, 0x53, n + 1]]);
      expect(events(out, n + 1).map((e) => e.slice(0, 3))).toEqual([[3, 0x4d, 0], [3, 0x53, n]]);
    }
    expect(guided).toBeGreaterThan(5);
  });

  it('makes what falls or is pushed a single volume', () => {
    const L = room(2), piece = (template: number, motion: Motion): LevelEdit => ({ type: 'add', area: 2, kind: 'scenery', id: 's', template, pos: [0, -3000, 0], collision: true, motion });
    const fall: Motion = { how: 'fall', start: 'step', delay: 0.5, back: 3000 };
    const added = (e: LevelEdit) => made(2, [e]).collision.volumes.slice(L.collision.volumes.length);
    const b = pieceBounds(L, 142)!;
    expect(added(piece(142, fall))).toMatchObject([{ kind: 0, instance: L.instances.length, pos: [0, -3000, 0], p: [259, -Math.round(b.min[1]), 259] }]);
    expect([canBecome(L, 142, 'fall'), canBecome(L, 142, 'push'), canBecome(L, 120, 'push')]).toEqual([true, false, true]);
    expect(() => made(2, [piece(142, { how: 'push' })])).toThrow(/sink into the ground/);
    expect(added(piece(120, { how: 'push' }))).toMatchObject([{ kind: 1, instance: L.instances.length, p: [224, 512, 224] }]);
  });

  it('starts when Spike comes near, falls, and can be pushed', () => {
    const box = (motion: Motion): LevelEdit => ({ type: 'add', area: 2, kind: 'volume', id: 'b', pos: [0, -3000, 0], size: [256, 128, 256], surface: 'solid', motion });
    const n = room(2).collision.volumes.length;
    let out = made(2, [box({ ...lift, start: 'near', near: 1200 })]);
    expect(events(out, n).map((e) => e.slice(0, 4))).toEqual([[3, 0x4d, 0, 0], [3, 0x54, -1, 1200]]);
    out = made(2, [box({ how: 'fall', start: 'step', delay: 1, back: 3000 })]);
    expect(out.collision.volumes[n]).toMatchObject({ kind: 0, flags: 1, path: -1 });
    expect(events(out, n).map((e) => e.slice(0, 3))).toEqual([[3, 0x4d, 30], [3, 0x43, 3000]]);
    out = made(2, [box({ how: 'push' })]);
    expect(out.collision.volumes[n]).toMatchObject({ kind: 1, flags: 2, path: -1, event: -1 });
  });

  it('moves the way of an original with it, gives it another one, or stops it', () => {
    const L = room(3), i = L.collision.volumes[9].instance, at = L.instances[i].pos, m = pieceMotion(L, i);
    if (!m?.way) throw new Error('no way');
    const to: Vec3 = [at[0] + 640, at[1] - 320, at[2] + 64];
    let out = made(3, [{ type: 'position', area: 3, kind: 'instance', index: i, pos: to }]);
    expect(pieceMotion(out, i)).toEqual(m);
    expect(out.collision.nodes[out.collision.volumes[9].path].pos).toEqual(L.collision.nodes[L.collision.volumes[9].path].pos.map((c, k) => c + [640, -320, 64][k]));
    out = made(3, [{ type: 'position', area: 3, kind: 'instance', index: i, pos: to }, { type: 'motion', area: 3, kind: 'instance', index: i, motion: lift }]);
    follows(out, 9, lift, out.collision.volumes[9].pos);
    expect(out.collision.volumes.length).toBe(L.collision.volumes.length);
    out = made(3, [{ type: 'motion', area: 3, kind: 'instance', index: i, motion: { how: 'still' } }]);
    expect(out.collision.volumes[9]).toMatchObject({ kind: 0, flags: 1, path: -1, event: -1, pos: L.collision.volumes[9].pos });
    // A copy does not go the way of the original.
    out = made(3, [{ type: 'add', area: 3, kind: 'scenery', id: 'c', template: i, pos: [0, -3000, 0], collision: true }]);
    expect(out.collision.volumes.at(-1)).toMatchObject({ kind: 0, flags: 1, path: -1, pos: [0, -3000, 0] });
    out = made(3, [{ type: 'add', area: 3, kind: 'scenery', id: 'c', template: i, pos: [0, -3000, 0], collision: true, motion: m.motion! }]);
    follows(out, out.collision.volumes.length - 1, m.motion!, [0, -3000, 0]);
  });

  it('lets copies go exactly as their originals', () => {
    let n = 0;
    for (const { area, level } of rooms) {
      const i = level.instances.find((x) => { const m = pieceMotion(level, x.index); return m && asInGame(m)?.how === 'own'; });
      if (!i) continue;
      const motion = asInGame(pieceMotion(level, i.index)!)!, pos: Vec3 = [100, -2000, 300];
      let out: Level;
      try { out = made(area.id, [{ type: 'add', area: area.id, kind: 'scenery', id: 'c', template: i.index, pos, collision: true, motion }]); } catch (e) { expect(String(e)).toMatch(/full|room|memory/i); continue; }
      const v = out.collision.volumes.findIndex((x) => x.instance === out.instances.length - 1);
      follows(out, v, motion, pos);
      n++;
    }
    expect(n).toBeGreaterThan(20);
  });

  it('works for pieces of other rooms', () => {
    const w = gameWorld(), from = w.room(3), i = from.level.collision.volumes[9].instance, L = w.room(2);
    const out = parseLevel(applyLevelEdits(L.level.bytes, L.level, [{ type: 'add', area: 2, kind: 'scenery', id: 'c', from: 3, template: i, pos: [0, -3000, 0], collision: true, motion: lift }], w.context(2)));
    follows(out, out.collision.volumes.length - 1, lift, [0, -3000, 0]);
    expect(out.collision.volumes.at(-1)!.instance).toBe(out.instances.length - 1);
  });

  it('says what cannot be', () => {
    const L = room(3), wall = L.instances.find((x) => !L.collision.volumes.some((v) => v.instance === x.index))!.index;
    expect(() => made(3, [{ type: 'motion', area: 3, kind: 'instance', index: wall, motion: lift }])).toThrow(/copy of it can/);
    expect(() => made(3, [{ type: 'add', area: 3, kind: 'scenery', id: 'c', template: wall, pos: [0, -3000, 0], collision: false, motion: { ...lift, start: 'step' } }])).toThrow(/not solid/);
    expect(() => made(3, [{ type: 'add', area: 3, kind: 'scenery', id: 'c', template: wall, pos: [0, -3000, 0], collision: false, motion: { how: 'push' } }])).toThrow(/cannot push/);
  });
});
