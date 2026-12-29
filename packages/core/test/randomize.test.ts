/** The randomizer: codes, and mixes of the whole game. */
import * as crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { BinImage } from '../src/disc/image.js';
import { Hed, readMember } from '../src/game/archive.js';
import { Footing } from '../src/game/footing.js';
import { monkeyPaths, placesNear } from '../src/game/monkeyPaths.js';
import { isSpawnedType, objectType } from '../src/game/objectTypes.js';
import { parsePack } from '../src/formats/texturePack.js';
import { uploadedVram } from '../src/formats/textureMoves.js';
import { type Level, Vec3, parseLevel } from '../src/formats/level.js';
import { AssetRoom, groundLooks, skyPieces } from '../src/project/importAssets.js';
import { AddItemEdit, AddObjectEdit, LEVEL_MAX_BYTES, LevelEdit, MonkeyEdit, compileLevel } from '../src/project/levelEdits.js';
import { MIX_PARTS, type MixPart, mixCode, readMixCode } from '../src/project/mixCode.js';
import { MixWorld, Mixer, RoomMix } from '../src/project/randomize.js';
import { SOURCE_BIN, allRooms, haveSource } from './fixture.js';

/** Written by the program of version 1.5: without the order of the levels, and with it. */
const FROM_15 = ['ZZRZ-7RSN', '3ZRZ-7RSS'];

describe('mix codes', () => {
  it('say what to mix and how, however they are typed', () => {
    for (const mix of [{ seed: 0, parts: [...MIX_PARTS] }, { seed: 0x7fffff, parts: ['order' as const] }, { seed: 0xffffff, parts: ['temper' as const], like: '1.0' as const }, { seed: 0xffffff, parts: ['temper' as const], like: '1.2' as const }, { seed: 0xffffff, parts: ['places' as const, 'order' as const], like: '1.2' as const }, { seed: 123456, parts: ['places' as const, 'grounds' as const] }]) {
      const code = mixCode(mix);
      expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
      expect(readMixCode(code)).toEqual(mix);
      expect(readMixCode(` ${code.toLowerCase().replace('-', '').replace(/0/g, 'o').replace(/1/g, 'l')} `)).toEqual(mix);
    }
  });

  it('notice every wrong character', () => {
    const digits = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
    for (const like of [undefined, '1.0', '1.2'] as const) for (const code of [987654, 5, 7654321].map((seed) => mixCode({ seed, parts: MIX_PARTS.filter((p) => p !== 'order'), like }))) for (let i = 0; i < code.length; i++) for (const d of digits) {
      if (code[i] === '-' || code[i] === d) continue;
      expect(() => readMixCode(code.slice(0, i) + d + code.slice(i + 1)), `${i} ${d}`).toThrow();
    }
    // Codes that somebody wrote down stay what they were. These come from the versions 1.0 and 1.5.
    const before = MIX_PARTS.filter((p) => p !== 'order');
    expect(readMixCode('7ZRZ-7RSX')).toEqual({ seed: 9412377, parts: before, like: '1.0' });
    for (const [code, parts] of [[FROM_15[0], before], [FROM_15[1], [...MIX_PARTS]]] as const) expect(readMixCode(code)).toEqual({ seed: 9412377, parts, like: '1.2' });
    for (const code of ['7ZRZ-7RSX', ...FROM_15]) expect(mixCode(readMixCode(code))).toBe(code);
    // An old code with the order added is a new one, with a seed that fits into it.
    expect(readMixCode(mixCode({ seed: 5, parts: [...MIX_PARTS], like: '1.0' }))).toEqual({ seed: 5, parts: [...MIX_PARTS] });
    expect(() => readMixCode('ABC')).toThrow(/eight letters and digits/);
  });
});

describe.skipIf(!haveSource)('mixing the game', () => {
  const rooms = haveSource ? allRooms() : [];
  const packs = new Map<number, Uint8Array>();
  if (haveSource) {
    const img = new BinImage(SOURCE_BIN), hed = Hed.read(img);
    for (const { area: { textureMember: t } } of rooms) if (t !== undefined && !packs.has(t)) packs.set(t, readMember(img, hed, t));
    img.close();
  }
  const known = new Map<number, AssetRoom>();
  const entry = (id: number) => rooms.find((r) => r.area.id === id)!;
  const packOf = (id: number) => { const t = entry(id).area.textureMember; return t === undefined ? undefined : packs.get(t); };
  const world: MixWorld = {
    areas: rooms.map((r) => r.area),
    room(id) {
      if (!known.has(id)) {
        const { area, level } = entry(id), pack = packOf(id);
        known.set(id, { area: id, stage: area.info & 0xffff, code: area.codeMember, level, vram: uploadedVram(level, pack ? parsePack(pack) : []) });
      }
      return known.get(id)!;
    },
    context: (id) => {
      const t = entry(id).area.textureMember;
      return { room: world.room, pack: packOf(id), sharers: rooms.filter((r) => r.area.id !== id && t !== undefined && r.area.textureMember === t).map((r) => r.level) };
    },
  };
  const mixAll = (seed: number, parts = [...MIX_PARTS], like?: '1.0' | '1.2') => { const m = new Mixer(world, { seed, parts, like }); return m.areas.map((a) => m.room(a)); };
  const made = new Map<number, RoomMix[]>();
  const mixed = (seed: number) => { if (!made.has(seed)) made.set(seed, mixAll(seed)); return made.get(seed)!; };
  const monkeys = (r: RoomMix) => r.edits.filter((e): e is LevelEdit & MonkeyEdit => e.type === 'monkey');
  const added = <T,>(r: RoomMix, kind: string) => r.edits.filter((e) => e.type === 'add' && e.kind === kind) as unknown as T[];

  it('gives the same order of levels for the same code', () => {
    const order = (seed: number, parts: MixPart[] = [...MIX_PARTS]) => new Mixer(world, { seed, parts }).order();
    expect(order(1)).toEqual({ type: 'order', order: [1, 3, 5, 6, 11, 16, 12, 17, 9, 10, 8, 4, 15, 20, 13, 21, 2, 22], mix: mixCode({ seed: 1, parts: [...MIX_PARTS] }) });
    expect(order(1, ['order'])!.order).toEqual(order(1)!.order);
    expect(order(1, ['places'])).toBeUndefined();
  });

  it('gives the same mix for the same code', () => {
    const hash = (x: unknown) => crypto.createHash('sha1').update(JSON.stringify(x)).digest('hex').slice(0, 12);
    // A code that was written down has to work for ever: when this fails, give codes a new version.
    const plain = (rooms: RoomMix[]) => hash(rooms.map((r) => r.edits.map(({ mix: _, ...e }) => e)));
    expect(plain(mixAll(20261224 % (1 << 24), [...MIX_PARTS], '1.0'))).toBe('37e78dd3e470');
    expect(plain(mixAll(20261224 % (1 << 24), [...MIX_PARTS], '1.2'))).toBe('31f12aa657e7');
    expect(plain(mixed(20261224 % (1 << 24)))).toBe('5c05a9a8bf22');
    expect(hash(mixed(1))).not.toBe(hash(mixed(20261224 % (1 << 24))));
  }, 60_000);

  it('works in every room, within its limits', () => {
    for (const r of mixed(1)) {
      if (!r.edits.length) continue;
      const { level } = entry(r.area), c = compileLevel(level.bytes, level, r.edits, world.context(r.area)), after = parseLevel(c.bytes);
      expect(c.end).toBeLessThanOrEqual(LEVEL_MAX_BYTES);
      expect(after.monkeys.spawns.length).toBe(level.monkeys.spawns.length);
      expect(after.items.length).toBe(level.items.length);
      // Some enemies bring a model of what they throw, which is not an enemy of its own.
      const alive = (l: typeof level) => l.objects.filter((o) => isSpawnedType(o.type)).length;
      expect(alive(after)).toBe(alive(level));
      expect(r.edits.every((e) => e.mix === mixCode({ seed: 1, parts: [...MIX_PARTS] }))).toBe(true);
    }
  }, 60_000);

  it('keeps every monkey within reach of its old place', () => {
    let moved = 0;
    for (const r of [...mixed(1), ...mixed(20261224 % (1 << 24))]) {
      const { level } = entry(r.area), points = monkeyPaths(level);
      const at: number[][] = [];
      for (const e of monkeys(r)) {
        const from = level.monkeys.spawns[e.index].candidates.map((c) => c.node);
        if (e.node !== undefined) {
          moved++;
          expect(placesNear(level, points, from)).toContain(e.node);
          // Reachable from there as well: the way goes both ways.
          expect(placesNear(level, points, [e.node]).some((n) => from.includes(n)) || points[from[0]].flags !== 0).toBe(true);
          expect(from.some((n) => points[n].flags & 0x400), 'rides on something').toBe(false);
        }
        at.push(points[e.node ?? from[0]].pos);
      }
      at.forEach((p, i) => at.slice(0, i).forEach((q, k) => { if (monkeys(r)[i].node !== undefined) expect(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]), `${r.area}: ${i}, ${k}`).toBeGreaterThan(500); }));
    }
    expect(moved).toBeGreaterThan(250);
  }, 60_000);

  it('leaves Spike his first moments', () => {
    const NEAR = 3500, gap = (level: Level, p: readonly number[]) => Math.min(...level.starts.map((s) => Math.hypot(s.pos[0] - p[0], s.pos[1] - p[1], s.pos[2] - p[2])));
    const closest = new Map<number, number>();
    for (const { area, level } of rooms) if (mixed(1).some((r) => r.area === area.id)) for (const o of level.objects) closest.set(o.type, Math.min(closest.get(o.type) ?? Infinity, gap(level, o.pos)));
    const count = (all: RoomMix[]) => {
      let armed = 0, wild = 0, closer = 0, strange = 0;
      for (const r of all) {
        const { level } = entry(r.area), points = monkeyPaths(level);
        for (const e of monkeys(r)) {
          const before = Math.min(...level.monkeys.spawns[e.index].candidates.map((c) => gap(level, c.pos))), now = e.node === undefined ? before : gap(level, points[e.node].pos);
          if (now < Math.min(NEAR, before)) closer++;
          if (e.gear!.some((g) => now < { gun: 2500, missiles: NEAR, raygun: 0 }[g])) armed++;
          if (now < NEAR && e.temper!.attack! > 2) wild++;
        }
        for (const e of added<AddObjectEdit>(r, 'object')) { const d = gap(level, e.pos); if (d < NEAR && closest.get(e.objectType)! > d) strange++; }
      }
      return [armed, wild, closer, strange];
    };
    expect(count(mixed(1))).toEqual([0, 0, 0, 0]);
    // Mixes of the versions before 1.6 did not care, and still do not.
    count(mixAll(1, ['places', 'weapons', 'temper', 'enemies'], '1.2')).forEach((n) => expect(n).toBeGreaterThan(5));
  }, 60_000);

  it('knows where Spike can walk', () => {
    // Each of these steps was tried in the running game, 2026-12-24.
    const steps: [number, number[], number[], boolean][] = [
      [0x03, [3168, -3072, -1440], [3456, -3072, -1792], true], [0x16, [3648, -3840, -320], [4256, -3840, -704], true],
      [0x1d, [-8896, -2560, -800], [-8448, -2560, -800], true], [0x1e, [1120, -2560, 5216], [576, -2560, 5312], true],
      [0x20, [1984, -7808, 10080], [2240, -7872, 9440], true], [0x21, [-4608, -4608, 1216], [-4320, -4608, 1600], true],
      [0x42, [-768, -512, -768], [-768, -736, -1280], true], [0x42, [-768, -736, -1280], [-256, -992, -1568], true],
      // A gap, a ledge under a ceiling, a wall, a step with a wall behind it, and a point high up in the air.
      [0x03, [2656, -3328, -960], [3168, -3072, -1440], false], [0x0e, [-32, -3584, 11776], [-192, -3840, 11648], false],
      [0x3a, [-1152, -1536, -2752], [-864, -1536, -2752], false], [0x4e, [-224, -3456, 9664], [-32, -3584, 10368], false],
      [0x43, [-2784, -6528, 1536], [-2784, -6720, 1536], false],
      // Fences, from both sides (2026-12-28). Their lines were taken for something to hang on to before.
      [0x0b, [3840, -2112, 2822], [3840, -2112, 3322], false], [0x0b, [3840, -2112, 3322], [3840, -2112, 2822], false],
      [0x0b, [7418, -2112, 4352], [6918, -2112, 4352], false], [0x15, [-1798, -5120, -1280], [-2298, -5120, -1280], false],
    ];
    expect(new Footing(entry(0x0b).level, false, true, false).walk([3840, -2112, 2822], [3840, -2112, 3322])).toBe(true);
    for (const [area, a, b, ok] of steps) expect(new Footing(entry(area).level).walk(a as Vec3, b as Vec3), `${area}: ${a} to ${b}`).toBe(ok);
  });

  it('deals out names and pickups without losing any', () => {
    const all = mixed(1), names = all.flatMap((r) => monkeys(r).map((e) => e.name)).sort();
    expect(names).toEqual(all.flatMap((r) => entry(r.area).level.monkeys.profiles.slice(0, entry(r.area).level.monkeys.spawns.length).map((p) => p.name)).sort());
    const before: number[] = [], after: number[] = [];
    for (const r of all) {
      const { level } = entry(r.area), gone = new Set(r.edits.flatMap((e) => (e.type === 'remove' && e.kind === 'item' ? [e.index] : [])));
      const now = [...level.items.filter((i) => !gone.has(i.index)).map((i) => i.type), ...added<AddItemEdit>(r, 'item').map((e) => e.itemType)];
      expect(now.filter((t) => t === 4).length, 'Specter Coins stay in their room').toBe(level.items.filter((i) => i.type === 4).length);
      before.push(...level.items.map((i) => i.type));
      after.push(...now);
    }
    expect(after.sort()).toEqual(before.sort());
  }, 60_000);

  it('swaps ordinary enemies only, and each of its own kind', () => {
    const flyers = [0x0d, 0x10, 0x13, 0x25, 0x47, 0x4b, 0x6f];
    let n = 0;
    for (const r of mixed(1)) {
      const { level } = entry(r.area);
      for (const e of added<AddObjectEdit>(r, 'object')) {
        const was = level.objects[Number(e.id.slice(5))];
        n++;
        expect(objectType(e.objectType)!.category).toBe('enemy');
        expect(objectType(was.type)!.category).toBe('enemy');
        expect(e.pos).toEqual(was.pos);
        expect(flyers.includes(e.objectType)).toBe(flyers.includes(was.type));
        expect(level.routes[was.link]?.length ?? 0).toBe(0);
      }
    }
    expect(n).toBeGreaterThan(80);
  }, 60_000);

  it('mixes one part the same way whatever else is mixed, and nothing but that', () => {
    const m = new Mixer(world, { seed: 1, parts: ['places'] });
    for (const r of mixed(1).slice(0, 12)) {
      const alone = m.room(r.area);
      expect(alone.edits.every((e) => e.type === 'monkey' && Object.keys(e).sort().join() === 'area,index,kind,mix,node,type')).toBe(true);
      expect(monkeys(alone).map((e) => [e.index, e.node])).toEqual(monkeys(r).filter((e) => e.node !== undefined).map((e) => [e.index, e.node]));
    }
    const colours = new Mixer(world, { seed: 1, parts: ['clothes'] }).room(1), level = entry(1).level;
    const c = parseLevel(compileLevel(level.bytes, level, colours.edits, world.context(1)).bytes);
    // Another colour alone leaves weapons (from +0x1E) and temper as they were.
    c.monkeys.spawns.forEach((_, i) => expect(c.monkeys.profiles[i].params.slice(15)).toEqual(level.monkeys.profiles[i].params.slice(15)));
  }, 60_000);

  it('gives a room that was not cleared another ground, with its shape and shading', () => {
    const level = entry(1).level, from = 0x25;
    const c = compileLevel(level.bytes, level, [{ type: 'look', area: 1, ground: { from, look: 0 } }], world.context(1));
    const after = parseLevel(c.bytes), t = level.terrain!, u = after.terrain!;
    expect([...u.heights]).toEqual([...t.heights]);
    const surface = (w: number) => w >>> 16;
    t.cells.forEach((w, i) => { expect(surface(u.cells[i])).toBe(surface(w)); expect(u.cells[i] & 1).toBe(w & 1); });
    const tiles = (x: typeof t) => new Set([...x.cells].filter((w) => (w & 3) === 3).map((w) => (w >>> 3) & 15));
    expect(tiles(u).size).toBe(2);
    const vram = uploadedVram(after, parsePack(c.pack!)), main = groundLooks(after)[0].tile!, want = groundLooks(entry(from).level)[0].tile!;
    const pixels = (v: typeof vram, tile: number) => Array.from({ length: 64 }, (_, y) => Array.from(v.words.subarray((256 + (tile >> 2) * 64 + y) * 1024 + 8 * 64 + (tile & 3) * 16, (256 + (tile >> 2) * 64 + y) * 1024 + 8 * 64 + (tile & 3) * 16 + 16)));
    expect(pixels(vram, main)).toEqual(pixels(world.room(from).vram, want));
    // Dark Ruins has the game's only four cells that are drawn and yet a hole: they stay one, like every surface and height.
    const ruins = entry(0x0b).level, ruined = parseLevel(compileLevel(ruins.bytes, ruins, [{ type: 'look', area: 0x0b, ground: { from, look: 0 } }], world.context(0x0b)).bytes).terrain!;
    expect(ruins.terrain!.cells.filter((c) => c & 1 && c & 0x800).length).toBe(4);
    expect([...ruined.cells].map((c) => (c & 0xfffffc05) >>> 0)).toEqual([...ruins.terrain!.cells].map((c) => (c & 0xfffffc05) >>> 0));
    expect([...ruined.heights]).toEqual([...ruins.terrain!.heights]);
    expect(() => compileLevel(entry(7).level.bytes, entry(7).level, [{ type: 'look', area: 7, ground: { from, look: 0 } }], world.context(7))).toThrow(/no ground of its own/);
    expect(skyPieces(after).length).toBe(skyPieces(level).length);
  });
});
