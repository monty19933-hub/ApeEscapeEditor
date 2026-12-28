/** Things brought from one room into another (docs/re/import.md). */
import { describe, expect, it } from 'vitest';
import { BinImage } from '../src/disc/image.js';
import { Hed, readMember } from '../src/game/archive.js';
import { buildLevelMesh } from '../src/formats/levelMesh.js';
import { Level, Poly, parseLevel } from '../src/formats/level.js';
import { Vram, parsePack } from '../src/formats/texturePack.js';
import { uploadedVram } from '../src/formats/textureMoves.js';
import { AssetRoom, PACK_MAX_BYTES, canImportModel, groundLooks, modelExtent, objectBarrier, objectBytes, objectKinds, skyPieces } from '../src/project/importAssets.js';
import { CompileContext, LevelEdit, compileLevel, freshLevelEdits, roomUsage } from '../src/project/levelEdits.js';
import { LEVEL_MAX_BYTES } from '../src/index.js';
import { SOURCE_BIN, allRooms, haveSource } from './fixture.js';

const rooms = haveSource ? allRooms() : [];
const packs = new Map<number, Uint8Array>();
if (haveSource) {
  const img = new BinImage(SOURCE_BIN), hed = Hed.read(img);
  for (const { area } of rooms) if (area.textureMember !== undefined && !packs.has(area.textureMember)) packs.set(area.textureMember, readMember(img, hed, area.textureMember));
  img.close();
}
const entry = (id: number) => rooms.find((r) => r.area.id === id)!;
const pack = (id: number) => packs.get(entry(id).area.textureMember!)!;
const known = new Map<number, AssetRoom>();
const room = (id: number): AssetRoom => {
  const have = known.get(id);
  if (have) return have;
  const { area, level } = entry(id);
  const made = { area: id, stage: area.info & 0xffff, code: area.codeMember, level, vram: uploadedVram(level, area.textureMember === undefined ? [] : parsePack(pack(id))) };
  known.set(id, made);
  return made;
};
const context = (id: number): CompileContext => ({ room, pack: pack(id) });
/** The room as the game would get it. */
function compile(id: number, edits: LevelEdit[]) {
  const L = room(id).level;
  const c = compileLevel(L.bytes, L, edits, context(id));
  const level = parseLevel(c.bytes);
  return { ...c, level, vram: uploadedVram(level, parsePack(c.pack ?? pack(id))) };
}
const texel = (v: Vram, p: Poly, u: number, w: number) => {
  const tp = p.tpage!, cl = p.clut!, depth = (tp >> 7) & 3;
  const at = (x: number, y: number) => v.words[(y & 511) * 1024 + (x & 1023)];
  const x = (tp & 15) * 64, y = ((tp >> 4) & 1) * 256 + w;
  if (depth >= 2) return at(x + u, y);
  const per = depth ? 1 : 2, word = at(x + (u >> per), y);
  return at((cl & 63) * 16 + ((word >> ((u & ((1 << per) - 1)) * (depth ? 8 : 4))) & (depth ? 255 : 15)), (cl >> 6) & 511);
};
/** Number of texels compared; fails at the first one that differs. Two pixels at the edges may be trimmed. */
function sameLook(a: { polys: Poly[] }, av: Vram, b: { polys: Poly[] }, bv: Vram, what: string): number {
  let n = 0;
  expect(b.polys.length, what).toBe(a.polys.length);
  a.polys.forEach((p, i) => {
    if (!p.uv) return;
    const q = b.polys[i];
    const by = [0, 1].map((k) => {
      const d = p.uv!.map((uv, j) => q.uv![j][k] - uv[k]).sort((x, y) => x - y);
      expect(d.at(-1)! - d[0], `${what}, polygon ${i}`).toBeLessThanOrEqual(4);
      return d.reduce((best, x) => (d.filter((y) => y === x).length > d.filter((y) => y === best).length ? x : best));
    });
    const us = p.uv.map((x) => x[0]), vs = p.uv.map((x) => x[1]);
    const [u0, u1, v0, v1] = [Math.min(...us) + 2, Math.max(...us) - 2, Math.min(...vs) + 2, Math.max(...vs) - 2];
    if (u1 <= u0 || v1 <= v0) return;
    for (let s = 0; s < 4; s++) for (let t = 0; t < 4; t++) {
      const u = Math.round(u0 + ((u1 - u0) * s) / 3), v = Math.round(v0 + ((v1 - v0) * t) / 3);
      n++;
      if (texel(av, p, u, v) !== texel(bv, q, u + by[0], v + by[1])) throw new Error(`${what}, polygon ${i}: another picture at ${u},${v}`);
    }
  });
  return n;
}
const scenery = (area: number, from: number, template: number, id: string, more = {}): LevelEdit => ({ type: 'add', area, kind: 'scenery', id, from, template, pos: [0, 0, 0], collision: false, ...more });
const movable = (L: Level) => [...new Map(L.instances.filter((i) => canImportModel(L.models[i.model]?.renderType) && !skyPieces(L).includes(i.index)).map((i) => [i.model, i.index])).values()];

describe.skipIf(!haveSource)('things from other levels', () => {
  it('scenery keeps its shape and its textures', () => {
    const fresh = freshLevelEdits(room(1).level, 1, 'x');
    let n = 0;
    for (const { area, level } of rooms) {
      if (area.id === 1 || area.id >= 0x57 || area.id % 4 !== 1) continue;
      const kinds = movable(level).slice(0, 12);
      for (let k = 0; k < kinds.length; k += 6) {
        const group = kinds.slice(k, k + 6);
        const out = compile(1, [...fresh, ...group.map((t, i) => scenery(1, area.id, t, `${i}`))]);
        expect(out.pack!.length).toBeLessThanOrEqual(PACK_MAX_BYTES);
        group.forEach((t, i) => {
          const ins = out.level.instances[out.level.instances.length - group.length + i];
          const a = level.models[level.instances[t].model], b = out.level.models[ins.model];
          expect(b.verts).toEqual(a.verts);
          n += sameLook(a, room(area.id).vram, b, out.vram, `room ${area.id}, piece ${t + 1}`);
        });
      }
    }
    expect(n).toBeGreaterThan(50000);
  });

  it('what the room still shows stays as it was', () => {
    for (const id of [2, 0x0c, 0x4a, 0x4c]) {
      const L = room(id).level, from = id === 2 ? 0x2f : 2;
      const out = compile(id, [scenery(id, from, movable(room(from).level)[0], 'a'), scenery(id, 0x35, movable(room(0x35).level)[3], 'b')]);
      let n = 0;
      for (const ins of L.instances) n += sameLook(L.models[ins.model], room(id).vram, out.level.models[out.level.instances[ins.index].model], out.vram, `room ${id}, own piece ${ins.index + 1}`);
      expect(n).toBeGreaterThan(1000);
    }
  });

  it('a sky comes with its background colour and haze', () => {
    for (const [to, from] of [[1, 0x1d], [6, 0x35], [0x0b, 1]]) {
      const src = room(from), out = compile(to, [...freshLevelEdits(room(to).level, to, 'x'), { type: 'look', area: to, sky: from }]);
      const a = skyPieces(src.level), b = skyPieces(out.level);
      expect(b.length).toBeGreaterThanOrEqual(a.length);
      a.forEach((i, k) => {
        const m = src.level.models[src.level.instances[i].model];
        const same = b.map((j) => out.level.models[out.level.instances[j].model]).find((x) => x.polys.length === m.polys.length && JSON.stringify(x.verts) === JSON.stringify(m.verts));
        expect(same, `room ${to}: sky part ${k}`).toBeDefined();
        sameLook(m, src.vram, same!, out.vram, `room ${to}, sky of ${from}`);
      });
      const part = (L: Level, at: number, n: number) => [...L.bytes.subarray(L.sections[3].offset + at, L.sections[3].offset + at + n)];
      // Colours of the background, haze and how far one sees; the switch for faded palettes stays the room's own.
      for (const [at, n] of [[0x18, 12], [0x28, 2], [0x2e, 2]]) expect(part(out.level, at, n)).toEqual(part(src.level, at, n));
      expect(part(out.level, 0x24, 4)).toEqual(part(room(to).level, 0x24, 4));
      expect(part(out.level, 0x2a, 2)).toEqual(part(room(to).level, 0x2a, 2));
    }
  });

  it('ground can be laid where a room has some of its own', () => {
    const ground = { from: 0x1d, look: 0 };
    expect(() => compile(7, [{ type: 'look', area: 7, ground }])).toThrow(/no ground of its own/);
    const out = compile(1, [...freshLevelEdits(room(1).level, 1, 'x'), { type: 'look', area: 1, ground }]);
    const g = groundLooks(room(0x1d).level)[0];
    const tiles = new Set([...out.level.terrain!.cells].map((c) => (c >>> 3) & 15));
    expect(tiles.size).toBe(1);
    const page = (v: Vram, tile: number) => v.decodePage(0x18, ((240 + tile) << 6) | (880 >> 4));
    const [a, b] = [page(room(0x1d).vram, g.tile!), page(out.vram, [...tiles][0])];
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
      const at = (tile: number) => (((tile >> 2) * 64 + y) * 256 + (tile & 3) * 64 + x) * 4;
      expect(a[at(g.tile!)]).toBe(b[at([...tiles][0])]);
    }
  });

  it('an enemy brings its model, its motions, its route and its parts', () => {
    const start = room(1).level.starts[0].pos;
    const add = (type: number, area: number, from: number): LevelEdit => ({ type: 'add', area, kind: 'object', id: `${type}`, objectType: type, from, pos: start });
    const horned = compile(1, [add(5, 1, 0x0f)]).level;
    const a = objectBytes(room(0x0f).level, 5)!, b = objectBytes(horned, 5)!;
    expect([...b.anim]).toEqual([...a.anim].slice(0, b.anim.length));
    expect(horned.objects.at(-1)).toMatchObject({ type: 5, pos: start });
    // The hanging lamp of stage 0xC fetches three part types.
    const lamp = compile(0x42, [add(0x12, 0x42, 0x1f)]).level;
    expect(lamp.objects.map((o) => o.type)).toEqual(expect.arrayContaining([0x12, 0x83, 0x84, 0xa7]));
    // Every route ends up around the place where the object is put.
    for (const { area, level } of rooms) {
      const o = level.objects.find((x) => level.routes[x.link]?.length && !objectBarrier(x.type, room(area.id), room(1)));
      if (!o || area.id === 1 || room(1).level.objects.some((x) => x.type === o.type)) continue;
      const out = compile(1, [add(o.type, 1, area.id)]).level, mine = out.objects.find((x) => x.type === o.type)!;
      const first = level.objects.find((x) => x.type === o.type)!;
      expect(out.routes[mine.link]?.[0]).toEqual(level.routes[first.link]?.[0]?.map((c, k) => c + start[k] - first.pos[k]));
    }
  });

  it('refuses enemies whose program is not there', () => {
    const allowed = (type: number, from: number, to: number) => objectBarrier(type, room(from), room(to)) === undefined;
    expect(allowed(5, 0x0f, 1)).toBe(true); // part of the main program
    expect(allowed(0x28, 2, 1)).toBe(false); // another stage
    // Stage 0x15 has two programs; the game hangs with this platform in rooms 0x3B–0x3E.
    expect([0x39, 0x3a].map((to) => allowed(0x19, 0x38, to))).toEqual([true, true]);
    expect([0x3b, 0x3c, 0x3d, 0x3e].map((to) => allowed(0x19, 0x38, to))).toEqual([false, false, false, false]);
    expect(allowed(0x4c, 0x2a, 0x3e)).toBe(false);
    // What a room has itself also runs there.
    const without: string[] = [];
    for (const { area, level } of rooms) {
      if (area.id >= 0x57) continue;
      for (const t of objectKinds(level)) if (!allowed(t, area.id, area.id)) without.push(`${t.toString(16)} in ${area.id.toString(16)}`);
    }
    // The original has two objects whose program is not loaded where they stand.
    expect(without).toEqual(['32 in 18', '4b in 3b']);
    const L = room(1).level;
    expect(roomUsage(L, [{ type: 'add', area: 1, kind: 'object', id: 'a', objectType: 0x28, from: 2, pos: [0, 0, 0] }], context(1)).problem).toMatch(/only has the program for it/);
  });

  it('makes place in full rooms by moving what stands behind the scenery', () => {
    const full: number[] = [], L1 = room(1).level;
    const size = (i: number) => modelExtent(L1.bytes, L1.models[L1.instances[i].model].offset).size;
    const small = movable(L1).filter((i) => L1.models[L1.instances[i].model].polys.length > 3).sort((a, b) => size(a) - size(b)).slice(0, 6);
    for (const { area: { id }, level: L } of rooms) {
      if (id >= 0x57 || id === 1) continue;
      const fits = (t: number, keepPlaces: boolean) => !roomUsage(L, [scenery(id, 1, t, 'a')], { ...context(id), keepPlaces }).problem;
      if (small.some((t) => fits(t, true))) continue;
      full.push(id);
      // Some have little space for textures as well, so not every piece fits.
      const pieces = small.filter((t) => fits(t, false)).slice(0, 1);
      expect(pieces.length).toBe(1);
      const c = compile(id, pieces.map((t) => scenery(id, 1, t, 'a'))), N = c.level, name = `room ${id.toString(16)}`;
      expect(c.end).toBeLessThanOrEqual(LEVEL_MAX_BYTES);
      // Everything the room had is still there, byte for byte; only its place may be another.
      N.sections.forEach((s, i) => {
        const was = L.sections[i];
        expect(s.size, name).toBe(was.size);
        if (i !== 3 && was.size) expect(Buffer.compare(c.bytes.subarray(s.offset, s.offset + s.size), L.bytes.subarray(was.offset, was.offset + was.size)), `${name}, section ${i}`).toBe(0);
      });
      expect(N.instances.slice(0, L.instances.length).map((i) => [i.model, i.pos])).toEqual(L.instances.map((i) => [i.model, i.pos]));
      L.instances.forEach((i, k) => expect(modelExtent(N.bytes, N.models[N.instances[k].model].offset).size).toBe(modelExtent(L.bytes, L.models[i.model].offset).size));
      pieces.forEach((t, k) => sameLook(L1.models[L1.instances[t].model], room(1).vram, N.models[N.instances[L.instances.length + k].model], c.vram, name));
    }
    expect(full.map((a) => a.toString(16))).toEqual(['9', 'b', '16', '17', '1d', '21', '23', '30', '35', '37', '47', '4b', '50', '51', '52', '53', '56']);
  });

  it('stops before a model is out of the game’s reach', () => {
    // Behind the scenery of room 0x4A only 31 KB are within reach, but 102 KB of memory are left.
    const L = room(0x4a).level, edits: LevelEdit[] = [];
    let problem = '';
    for (const from of [1, 0x2c, 0x10, 0x1f]) for (const t of movable(room(from).level)) {
      const u = roomUsage(L, [...edits, scenery(0x4a, from, t, `${from}-${t}`)], context(0x4a));
      if (/too full/.test(u.problem ?? '')) problem = u.problem!;
      if (!u.problem) edits.push(scenery(0x4a, from, t, `${from}-${t}`));
    }
    expect(problem).toMatch(/too full for more models/);
    const N = compile(0x4a, edits).level;
    edits.forEach((e, k) => {
      const { from, template } = e as unknown as { from: number; template: number }, D = room(from).level;
      expect(N.models[N.instances[L.instances.length + k].model].polys.length).toBe(D.models[D.instances[template].model].polys.length);
    });
  });

  it('says so when it is too much', () => {
    const fresh = freshLevelEdits(room(1).level, 1, 'x');
    const all = rooms.filter((r) => r.area.id > 1 && r.area.id < 0x57).flatMap((r) => movable(r.level).slice(0, 4).map((t) => scenery(1, r.area.id, t, `${r.area.id}-${t}`)));
    const u = roomUsage(room(1).level, [...fresh, ...all], context(1));
    expect(u.problem).toMatch(/no space left|too big|too full/);
    expect(u.max).toBe(LEVEL_MAX_BYTES);
    // At most 32 pieces that face any direction.
    const turned = rooms.find((r) => r.area.id < 0x57 && r.level.instances.some((i) => r.level.models[i.model]?.renderType === 3))!;
    const t = turned.level.instances.find((i) => turned.level.models[i.model]?.renderType === 3)!.index;
    const many = (n: number) => Array.from({ length: n }, (_, i) => scenery(1, turned.area.id, t, `${i}`));
    if (turned.area.id !== 1) {
      expect(roomUsage(room(1).level, [...fresh, ...many(32)], context(1)).problem).toBeUndefined();
      expect(roomUsage(room(1).level, [...fresh, ...many(33)], context(1)).problem).toMatch(/at most 32/);
    }
  });
});

describe.skipIf(!haveSource)('the level view', () => {
  it('gives polygons without shading a single colour', () => {
    // The sky of Snowy Mammoth: the colour fields after the first are unused.
    const L = room(0x1d).level, sky = skyPieces(L)[0];
    for (const b of buildLevelMesh(L, room(0x1d).vram, { sky: true, only: sky })) {
      if (!b.page || (b.page.tpage & 0x180) !== 0x80) continue;
      expect(new Set(b.colors)).toEqual(new Set([1]));
    }
  });

  it('knows where every model on the disc ends, schedules of animated ones included', () => {
    let models = 0, animated = 0;
    for (const { area, level } of rooms) {
      const starts = [...new Set(level.models.map((m) => m.offset))].sort((a, b) => a - b);
      for (const m of new Map(level.models.map((x) => [x.offset, x])).values()) {
        const next = starts[starts.indexOf(m.offset) + 1];
        if (m.flags & 0xf0 || next === undefined) continue;
        models++;
        if (m.flags & 0x300000) animated++;
        if (modelExtent(level.bytes, m.offset).size !== next - m.offset) expect.fail(`model at ${m.offset} of room ${area.id}`);
      }
    }
    expect([models, animated]).toEqual([9377, 96]);
  });

  it('brings an animated piece with its whole schedule', () => {
    const from = room(0x0b), piece = from.level.instances[105], src = from.level.models[piece.model];
    const bytes = from.level.bytes, size = modelExtent(bytes, src.offset).size;
    expect(src.flags & 0x100000).toBeTruthy();
    const edits = [...freshLevelEdits(room(1).level, 1, 'x'), scenery(1, 0x0b, 105, 'glow')];
    const { level } = compile(1, edits);
    const same = level.models.filter((m) => m.flags === src.flags && m.verts.length === src.verts.length);
    expect(same.length).toBe(1);
    const schedule = new DataView(bytes.buffer, bytes.byteOffset).getUint16(src.offset + 0xc, true) * 4;
    const cut = (b: Uint8Array, at: number) => Buffer.from(b.subarray(at + schedule, at + size)).toString('hex');
    expect(cut(level.bytes, same[0].offset)).toBe(cut(bytes, src.offset));
  });
});
