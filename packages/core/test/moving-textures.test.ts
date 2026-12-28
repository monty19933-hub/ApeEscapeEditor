import { beforeAll, describe, expect, it } from 'vitest';
import { type Level, parseLevel } from '../src/formats/level.js';
import { type TextureMove, textureMoves, uploadedVram } from '../src/formats/textureMoves.js';
import { parsePack, type Vram } from '../src/formats/texturePack.js';
import { walkPolys } from '../src/project/importAssets.js';
import { canImportModel, modelExtent, texRef } from '../src/project/importAssets.js';
import { type AddSceneryEdit, compileLevel, freshLevelEdits } from '../src/project/levelEdits.js';
import { gameWorld, haveSource } from './fixture.js';

/** What the game does with the list in a frame (0x800691F8): the copies are drawn in reverse order. */
function moveTextures(vram: Vram, moves: TextureMove[], bytes: Uint8Array, frame: number): void {
  const copies: [number, number, number, number, number, number][] = [];
  for (const m of moves) {
    const a = bytes[m.offset + 14], b = bytes[m.offset + 15];
    if (m.kind === 1 && !m.once && (frame + a) % b === 0) copies.push([m.from.x, m.from.y, m.w, m.h, m.to.x, m.to.y]);
    if (m.kind !== 2) continue;
    const s = Math.floor(frame * b / 4) % m.h, by = a ? s : m.h - s;
    copies.push([m.to.x, m.to.y + by, m.w, m.h - by, m.from.x, m.from.y], [m.to.x, m.to.y, m.w, by, m.from.x, m.from.y + m.h - by]);
  }
  for (const [x, y, w, h, tx, ty] of copies.reverse()) {
    const data = new Uint16Array(w * h);
    for (let j = 0; j < h; j++) data.set(vram.words.subarray((y + j) * 1024 + x, (y + j) * 1024 + x + w), j * w);
    vram.upload({ x: tx, y: ty, w, h, data });
  }
}

describe.skipIf(!haveSource)('moving textures on pieces from other levels', () => {
  let world: ReturnType<typeof gameWorld>;
  beforeAll(() => { world = gameWorld(); });

  /** Pieces that show a picture or a palette the game moves, one of each kind. */
  const flowing = (level: Level): number[] => {
    const moves = textureMoves(level).filter((m) => m.kind !== 3 && !m.once), seen = new Set<number>();
    return level.instances.filter((i) => {
      const m = level.models[i.model];
      if (!m || seen.has(i.model) || !canImportModel(m.renderType)) return false;
      seen.add(i.model);
      let hit = false;
      walkPolys(level.bytes, modelExtent(level.bytes, m.offset).polys, (p) => {
        const { image, clut } = texRef(level.bytes, p);
        hit ||= [image, clut].some((r) => r && moves.some((x) => { const d = x.kind === 2 ? x.from : x.to; return r.x >= d.x && r.x + r.w <= d.x + x.w && r.y >= d.y && r.y + r.h <= d.y + x.h; }));
      });
      return hit;
    }).map((i) => i.index);
  };
  /** The corners and the middle of every textured polygon, as they look right now. */
  const look = (vram: Vram, bytes: Uint8Array, polys: number): number[] => {
    const out: number[] = [];
    walkPolys(bytes, polys, (p) => {
      const r = texRef(bytes, p), per = 4 >> r.depth;
      for (const [fx, fy] of [[0, 0], [0.99, 0], [0, 0.99], [0.99, 0.99], [0.5, 0.5], [0.3, 0.7]]) {
        const x = r.pixels.x + Math.floor(r.pixels.w * fx), y = r.pixels.y + Math.floor(r.pixels.h * fy);
        const w = vram.words[y * 1024 + (x >> (2 - r.depth))], n = (w >> ((x % per) * (16 / per))) & ((1 << (16 / per)) - 1);
        out.push(r.clut ? vram.words[r.clut.y * 1024 + r.clut.x + n] : w);
      }
    });
    return out;
  };

  it('go on as they do where they come from', () => {
    const area = 5, home = world.room(area), ctx = world.context(area), fresh = freshLevelEdits(home.level, area, 'x');
    let rooms = 0, pieces = 0, changing = 0;
    for (const { id: from } of world.areas) {
      const source = world.room(from), some = flowing(source.level).slice(0, 4);
      if (from === area || !some.length) continue;
      const adds = some.map((template, k): AddSceneryEdit => ({ type: 'add', area, kind: 'scenery', id: `p${k}`, template, from, pos: [k * 512, -2000, 0], collision: false }));
      const done = compileLevel(home.level.bytes, home.level, [...fresh, ...adds], ctx), out = parseLevel(done.bytes);
      const there = uploadedVram(source.level, parsePack(world.context(from).pack!)), here = uploadedVram(out, parsePack(done.pack!));
      const moves = textureMoves(source.level), mine = textureMoves(out);
      const pairs = some.map((template, k) => {
        const a = source.level.models[source.level.instances[template].model], b = out.models[out.instances[home.level.instances.length + k].model];
        return [modelExtent(source.level.bytes, a.offset).polys, modelExtent(out.bytes, b.offset).polys];
      });
      const first = pairs.map(([p]) => look(there, source.level.bytes, p).join());
      for (let frame = 1; frame <= 64; frame++) {
        moveTextures(there, moves, source.level.bytes, frame);
        moveTextures(here, mine, out.bytes, frame);
        if (frame % 7) continue;
        pairs.forEach(([p, q], k) => {
          const want = look(there, source.level.bytes, p);
          expect(look(here, out.bytes, q), `room ${from.toString(16)} piece ${some[k]} frame ${frame}`).toEqual(want);
          if (want.join() !== first[k]) changing++;
        });
      }
      rooms++;
      pieces += some.length;
    }
    // Some pictures only change now and then.
    expect(changing).toBeGreaterThan(pieces * 7);
    expect([rooms, pieces]).toEqual([70, 214]);
  });

  it('do not take the place of anything else', () => {
    // In rooms as they are there is often no space for all of it: then the water stands still, and all else is as before.
    const from = 0x1f, [template] = flowing(world.room(from).level);
    let flows = 0, stands = 0;
    for (const { id: area } of world.areas) {
      const { level } = world.room(area), ctx = world.context(area);
      if (area === from || !ctx.pack) continue;
      let done: ReturnType<typeof compileLevel>;
      try { done = compileLevel(level.bytes, level, [{ type: 'add', area, kind: 'scenery', id: 'p', template, from, pos: [0, -2000, 0], collision: false }], ctx); } catch { continue; }
      const out = textureMoves(parseLevel(done.bytes)), before = textureMoves(level);
      const entry = (b: Uint8Array, m: TextureMove) => b.slice(m.offset, m.offset + 16).join();
      expect(out.slice(0, before.length).map((m) => entry(done.bytes, m))).toEqual(before.map((m) => entry(level.bytes, m)));
      if (out.length > before.length) flows++; else stands++;
    }
    expect([flows, stands]).toEqual([94, 3]);
  });
});
