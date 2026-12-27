/**
 * Puts new land into a room (docs/re/land.md). The room is emptied as for a fresh level; then it
 * gets ground, rock, walls, water, monkey paths and textures of its own, in the formats and by the
 * means the game itself uses. What comes out is a room like any other: everything else in it
 * (monkeys, trees, pickups…) is added by ordinary edits.
 */
import { Level, isSkyType, parseLevel } from '../formats/level.js';
import { Vram, parsePack } from '../formats/texturePack.js';
import { uploadedVram } from '../formats/textureMoves.js';
import { AssetRoom, Imports, Keep, PACK_MAX_BYTES, objectBytes, tileImage } from '../project/importAssets.js';
import { type CompileContext, type FreeSpace, type LevelEdit, type Tail, appendData, compileLevel, freeModels, hiddenPos, sectionsEnd, seeAsFarAs } from '../project/levelEdits.js';
import { newScenes } from './scenes.js';
import type { LandLook, PictureOf } from './look.js';
import { PIC, buildMesh } from './mesh.js';
import { navBlock, pathNet } from './paths.js';
import { type Finish, courseBlock, finishRecord, raceCourse, withMap, writeFinish } from './race.js';
import { MEETINGS, SIDE, Tile, capped, meet, overhang, readPixels, toTile } from './pictures.js';
import { CELL, LandPlan, unpackPlan } from './plan.js';
import { wallGrid, zones } from './solid.js';
import { themeLook } from './themes.js';

/** New land for a whole room. */
export interface LandEdit {
  type: 'land';
  area: number;
  /** What the level is called, for the user. */
  name?: string;
  /** Which pictures it is made of (land/themes.ts). */
  theme: string;
  /** Packed map (`packPlan`). */
  plan: string;
  /** For small differences between rocks. */
  seed: number;
  /** Entrances: where Spike arrives and which way he looks (4096 = a full turn, 0 = towards +z). */
  starts: { index: number; pos: [number, number, number]; angle: number }[];
  /** Ways out. Half sizes are kept if left out. */
  exits: { index: number; pos: [number, number, number]; half?: [number, number, number] }[];
  /** Where a race ends (land/race.ts); only in the two rooms of the races. */
  finish?: Finish;
}

/** A room with new land, ready for all other edits. */
export interface Landed {
  room: AssetRoom;
  pack?: Uint8Array;
  tail: Tail;
  /** Library numbers of models that are gone. */
  numbers: number[];
  plan: LandPlan;
  /** Instance numbers of the land itself. */
  first: number;
  count: number;
}


const RECORDS = 0x34, MOVES = 0x20, ZONES = 0x08;
const INSTANCE = 12, VOLUME = 56;
/** Section of the mechanisms: groups of 8 bytes after a word, then records of 24; and the record type of a wagon. */
const GIMMICKS = 4, GROUP = 8, RECORD = 24, WAGON = 37;

/**
 * A wagon on rails takes Spike along (`0x80140AC4`): whoever comes in by any way but the first already sits in it
 * and cannot move before the ride is over. Without its rails it never is, so new land has no wagons.
 */
function noWagons(v: DataView, level: Level): void {
  const at = level.sections[GIMMICKS]?.offset, { groups } = level.gimmicks;
  groups.forEach((g, i) => {
    if (g.count && v.getInt16(at + 4 + groups.length * GROUP + g.first * RECORD, true) === WAGON) v.setInt16(at + 4 + i * GROUP, 0, true);
  });
}

/** Everything a room has goes, but for its sky and one monkey, which gets the first path point. */
function clearing(level: Level, area: number): LevelEdit[] {
  const out: LevelEdit[] = [];
  const remove = (kind: 'item' | 'object' | 'monkey' | 'instance' | 'volume', index: number) => out.push({ type: 'remove', area, kind, index });
  for (const it of level.items) remove('item', it.index);
  for (const o of level.objects) remove('object', o.index);
  for (let i = 1; i < level.monkeys.spawns.length; i++) remove('monkey', i);
  for (const i of level.instances) if (!isSkyType(level.models[i.model]?.renderType)) remove('instance', i.index);
  level.collision.volumes.forEach((_, i) => remove('volume', i));
  return out;
}

/** The pictures of a look in one sheet, laid out like the ground page of a room. */
export function pictureSheet(look: LandLook, room: (area: number) => AssetRoom, seed: number): { vram: Vram; has: Set<number> } {
  const vram = new Vram(), has = new Set<number>();
  const put = (pic: number, t: Tile) => {
    has.add(pic);
    vram.upload({ ...tileImage(pic), data: t.words });
    vram.upload({ x: 880, y: 240 + pic, w: 16, h: 1, data: t.clut });
  };
  const get = (p: PictureOf) => readPixels(room(p.room).vram, p);
  const ground = get(look.ground), second = get(look.second), wall = get(look.wall);
  put(PIC.ground, toTile(ground));
  put(PIC.second, toTile(second));
  MEETINGS.forEach((m, i) => put(PIC.meet + i, toTile(meet(ground, second, m, seed + i))));
  put(PIC.wall, toTile(wall));
  const edge = (top: Uint16Array) => toTile(look.edge === 'overhang' ? overhang(wall, top, 13, seed) : look.edge === 'cap' ? capped(wall, 7) : wall);
  put(PIC.lip, look.lip ? toTile(get(look.lip)) : edge(ground));
  put(PIC.rim, look.rim ? toTile(get(look.rim)) : toTile(wall));
  if (look.paving) {
    const paving = get(look.paving);
    put(PIC.paving, toTile(paving));
    put(PIC.pavedLip, toTile(look.edge === 'plain' ? wall : capped(wall, 9)));
  }
  if (look.planks) put(PIC.planks, toTile(get(look.planks)));
  if (look.bed) put(PIC.bed, toTile(get(look.bed)));
  if (look.liquid) {
    const liquid = toTile(get(look.liquid));
    put(PIC.liquid, liquid);
    // The game copies moving water from a second picture; it differs in one dot so that both are kept.
    const still = liquid.words.slice();
    still[SIDE * 16 - 1] ^= 1;
    put(STILL, { words: still, clut: liquid.clut });
  }
  return { vram, has };
}
const STILL = 14;

export function landLevel(original: Uint8Array, level: Level, land: LandEdit, ctx: CompileContext): Landed {
  if (!ctx.room) throw new Error('New land needs the other rooms of the game.');
  if (!ctx.pack) throw new Error('This room has no textures of its own, so it cannot get new land.');
  const plan = unpackPlan(land.plan), look = themeLook(land.theme);
  // 0x80043A8C draws 2 x 2 squares at a time and finds their middles right only for multiples of four.
  if (plan.w % 4 || plan.h % 4) throw new Error('New land must be a multiple of four squares wide and deep.');
  let bytes = compileLevel(original, level, clearing(level, land.area), { handlers: ctx.handlers }).bytes;
  const view = () => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let v = view();
  const s4 = level.sections[3].offset, before = ctx.room(land.area);

  // --- room for the new parts: what the old ones took -----------------------------------------
  const sky = new Set(level.instances.filter((i) => isSkyType(level.models[i.model]?.renderType)).map((i) => i.model));
  const goneModels = new Set(level.models.keys());
  sky.forEach((m) => goneModels.delete(m));
  // Parked pieces of other kinds than plain ones keep their models; no more than the game has places for may turn freely.
  const { ranges, numbers } = freeModels(bytes, level, goneModels);
  const free: FreeSpace[] = [...ranges];
  const t = level.terrain;
  if (t) free.push({ at: t.offset, size: 8 + t.w * t.h * 12 + t.colors.length * 4 + t.heights.length * 2 });
  const sub = s4 + v.getUint32(s4 + 0x10, true) * 4, so = Array.from({ length: 5 }, (_, i) => v.getUint32(sub + i * 4, true));
  const oldTable = bytes.slice(sub, sub + so[4] + 2 + v.getUint16(sub + so[4], true) * 16);
  free.push({ at: sub, size: oldTable.length });
  const list = s4 + v.getUint32(s4 + 0x0c, true) * 4, nIns = v.getUint32(list, true);
  const oldList = bytes.slice(list, list + 4 + nIns * INSTANCE);
  free.push({ at: list, size: oldList.length });
  const nav = level.monkeys.navOffset;
  if (nav !== undefined) free.push({ at: nav, size: v.getInt16(nav + 6, true) + v.getUint16(nav + 4, true) * 12 });
  for (const type of new Set(level.objects.map((o) => o.type))) {
    const o = level.objects.find((x) => x.type === type)!, data = objectBytes(level, type), base = level.sections[7].offset;
    if (!data) continue;
    const ov = new DataView(original.buffer, original.byteOffset, original.byteLength);
    free.push({ at: base + ov.getUint32(o.offset + 0x18, true), size: data.model.length }, { at: base + ov.getUint32(o.offset + 0x1c, true), size: data.anim.length });
  }
  const tail: Tail = { end: sectionsEnd(original), free: joined(free) };
  for (const f of tail.free!) bytes.fill(0, f.at, f.at + f.size);
  const place = (data: Uint8Array, min: number, max?: number) => {
    const placed = appendData(bytes, tail, data, min, max);
    bytes = placed.bytes;
    v = view();
    return placed.offset;
  };

  noWagons(v, level);

  // --- no zones, and only the new water moves --------------------------------------------------
  let movesAt = -1;
  for (let i = 0; i < 8; i++) {
    const at = s4 + RECORDS + i * 4, word = v.getUint32(at, true);
    if ((word & 0xff) === ZONES) v.setUint32(s4 + (word >>> 8) * 4, 0, true);
    if ((word & 0xff) === MOVES) {
      bytes[s4 + (word >>> 8) * 4] = 0;
      movesAt = at;
    } else if (!word && movesAt < 0) movesAt = at;
  }

  // --- textures and shapes --------------------------------------------------------------------
  const sheet = pictureSheet(look, ctx.room, land.seed);
  const from: AssetRoom = { ...before, area: -1, vram: sheet.vram };
  // For what is in use: the room as it was, but without its moving textures.
  const still = original.slice();
  for (let i = 0; i < 8; i++) {
    const word = new DataView(still.buffer).getUint32(s4 + RECORDS + i * 4, true);
    if ((word & 0xff) === MOVES) still[s4 + (word >>> 8) * 4] = 0;
  }
  new DataView(still.buffer).setUint16(s4 + 0x2a, 0, true);
  const target: AssetRoom = { ...before, level: { ...level, bytes: still } };
  const keep: Keep = { goneModels, tiles: new Set(), others: ctx.sharers ?? [], goneObjects: true };
  const cells = plan.w * plan.h;
  /** Ground in the way of the game, if its few places for ground pictures are free here; as models otherwise. */
  const shape = (drawGround: boolean) => {
    const imports = new Imports(target, ctx.pack), mesh = buildMesh(plan, look, land.seed, drawGround);
    const tv = new DataView(mesh.terrain.buffer), words = Array.from({ length: cells }, (_, i) => tv.getUint32(8 + i * 4, true));
    const used = new Set(words.filter((c) => c & 1).map((c) => (c >>> 3) & 15));
    const to = !drawGround ? new Map([...used].map((pic) => [pic, 0])) : new Map([...used].sort((a, b) => a - b).map((pic) => [pic, imports.addGround(from, pic, keep)]));
    words.forEach((c, i) => { if (c & 1) tv.setUint32(8 + i * 4, ((c & ~0x78) | (to.get((c >>> 3) & 15)! << 3)) >>> 0, true); });
    return { imports, mesh, drawn: drawGround };
  };
  let shaped: ReturnType<typeof shape>;
  try { shaped = shape(true); } catch { shaped = shape(false); }
  const { imports, mesh } = shaped;
  let moves: { from: number; to: number } | undefined;
  if (plan.liquid && look.liquid && movesAt >= 0) {
    try {
      moves = { from: imports.addGround(from, STILL, keep), to: imports.addGround(from, PIC.liquid, keep) };
    } catch { /* No place for two more pictures: then the water stands still. */ }
  }
  mesh.models.forEach((m, i) => imports.addMade(from, String(i), m.bytes, m.polys));
  imports.finish(keep);

  // --- everything into the level data ---------------------------------------------------------
  // It has ground, and the game draws it unless models do; one stands on it either way (0x80043400 only asks for bit 1).
  v.setUint32(s4, (v.getUint32(s4, true) & ~3) | (shaped.drawn ? 0 : 1), true);
  seeAsFarAs(v, s4, Math.hypot(plan.w, plan.h) * CELL);
  v.setUint16(s4 + 0x2a, 0, true); // no faded palettes: their place is needed
  const terrainAt = place(mesh.terrain, s4);
  v.setUint32(s4 + 4, (terrainAt - s4) / 4, true);
  if (moves && movesAt >= 0) {
    const entry = new Uint8Array(20), e = new DataView(entry.buffer), [a, b] = [tileImage(moves.from), tileImage(moves.to)];
    entry[0] = 2;
    [a.x, a.y, b.x, b.y].forEach((n, k) => e.setUint16(4 + k * 2, n, true));
    entry[12] = 16;
    entry[13] = SIDE;
    entry[14] = 0;
    entry[15] = look.liquid!.harm ? 1 : 2;
    const at = place(entry, s4);
    v.setUint32(movesAt, ((((at - s4) / 4) << 8) | MOVES) >>> 0, true);
  }
  const library = s4 + v.getUint32(s4 + 8, true) * 4;
  const entries: Uint8Array[] = [];
  // Large ones first, while there are large gaps; a number of a model reaches 256 KB.
  for (const m of [...mesh.models].sort((a, b) => b.bytes.length - a.bytes.length)) {
    let number = numbers.pop();
    if (number === undefined) number = (place(new Uint8Array(4), library + 4) - library - 4) / 4;
    const at = place(m.bytes, library, library + 0x3fffc);
    if (at - library > 0x3fffc) throw new Error(TOO_FULL);
    v.setUint32(library + 4 + number * 4, (at - library) / 4, true);
    const r = new Uint8Array(INSTANCE), rv = new DataView(r.buffer);
    rv.setUint16(0, number, true);
    m.pos.forEach((c, k) => rv.setInt16(4 + k * 2, c, true));
    entries.push(r);
  }
  const instances = new Uint8Array(oldList.length + entries.length * INSTANCE);
  instances.set(oldList);
  new DataView(instances.buffer).setUint32(0, nIns + entries.length, true);
  entries.forEach((e, k) => instances.set(e, oldList.length + k * INSTANCE));
  const listAt = place(instances, s4);
  v.setUint32(s4 + 0x0c, (listAt - s4) / 4, true);
  const tableAt = place(collisionTable(oldTable, so, plan, look), s4);
  v.setUint32(s4 + 0x10, (tableAt - s4) / 4, true);

  if (nav !== undefined) {
    const net = land.finish ? undefined : pathNet(plan), first = land.starts.find((s) => s.index === 0);
    if (net && !net.points.length) throw new Error('There is no place for monkeys in this land.');
    const course = land.finish && first && raceCourse(plan, first, land.finish);
    if (land.finish && !course) throw new Error('Jake cannot get from the start to the finish. He needs a way without water, gaps or steps higher than a jump.');
    const s8 = level.sections[8].offset, navAt = place(net ? navBlock(net) : courseBlock(course!), 0);
    v.setUint32(s8 + 4, navAt - s8, true);
  }

  for (const s of land.starts) {
    const o = s.index * 0x24, a = (s.angle * Math.PI) / 2048, d = [Math.round(Math.sin(a) * 4096), 0, Math.round(Math.cos(a) * 4096)];
    const cam = [s.pos[0] - d[0] / 4, s.pos[1] - 512, s.pos[2] - d[2] / 4];
    [...s.pos, ...cam, ...d].forEach((n, k) => v.setInt32(o + k * 4, Math.round(n), true));
  }
  // Boxes in which the camera moves differently belonged to the old land. Its scenes show a way out: first of all one that a script opened.
  const cam = level.sections[5], outs = land.exits.filter((e) => level.exits[e.index]).sort((a, b) => Number(level.exits[b.index].type === 3) - Number(level.exits[a.index].type === 3));
  if (cam) newScenes(v, cam.offset, cam.size, plan, outs.length ? outs.map((e) => e.pos) : land.starts.map((q) => q.pos));
  for (const e of land.exits) {
    const o = level.exits[e.index]?.offset;
    if (o === undefined) continue;
    // What opened a way with a script (type 3) is gone: it opens by itself, like the others.
    if (level.exits[e.index].type === 3) v.setInt32(o, 1, true);
    e.pos.forEach((n, k) => v.setInt32(o + 4 + k * 4, Math.round(n), true));
    e.half?.forEach((n, k) => v.setInt32(o + 20 + k * 4, Math.round(n), true));
  }

  let pack = imports.newPack ?? ctx.pack;
  if (land.finish) {
    writeFinish(bytes, finishRecord(level), land.finish);
    pack = withMap(pack, land.area, plan, [land.starts[0].pos, land.finish.pos], PACK_MAX_BYTES);
  }
  const made = parseLevel(bytes);
  return { room: { ...before, level: made, vram: uploadedVram(made, parsePack(pack)) }, pack, tail, numbers, plan, first: nIns, count: entries.length };
}

const TOO_FULL = 'This room is too small for so much land. Choose a smaller size.';

/** A new collision table: the new walls, the old volumes (parked, but others count on their numbers), and the new zones. */
function collisionTable(old: Uint8Array, so: number[], plan: LandPlan, look: LandLook): Uint8Array {
  const grid = wallGrid(plan), added = zones(plan, !!look.liquid?.harm);
  const v = new DataView(old.buffer, old.byteOffset, old.byteLength), nC = v.getUint16(so[2], true);
  // Block C and what follows start where the old ones did within a word: the game reads them as halves.
  const aAt = so[0], bAt = aAt + grid.a.length, cAt = bAt + grid.b.length;
  const oldC = old.subarray(so[2], so[2] + 2 + nC * VOLUME), dAt = cAt + oldC.length + added.length * VOLUME, eAt = dAt + (so[4] - so[3]);
  const out = new Uint8Array((eAt + old.length - so[4] + 3) & ~3), ov = new DataView(out.buffer);
  out.set(old.subarray(0, aAt));
  out.set(grid.a, aAt);
  out.set(grid.b, bAt);
  out.set(oldC, cAt);
  added.forEach((r, k) => out.set(r, cAt + oldC.length + k * VOLUME));
  ov.setUint16(cAt, nC + added.length, true);
  out.set(old.subarray(so[3]), dAt);
  [aAt, bAt, cAt, dAt, eAt].forEach((n, i) => ov.setUint32(i * 4, n, true));
  return out;
}

function joined(list: FreeSpace[]): FreeSpace[] {
  const out: FreeSpace[] = [];
  for (const f of [...list].filter((x) => x.size > 0).sort((a, b) => a.at - b.at)) {
    const last = out[out.length - 1];
    if (last && f.at <= last.at + last.size) last.size = Math.max(last.size, f.at + f.size - last.at);
    else out.push({ ...f });
  }
  return out;
}

/** Whether a piece was put out of the way (`hiddenPos`). */
export const isParked = (i: Level['instances'][number]): boolean => { const p = hiddenPos(i.index); return i.pos.every((c, k) => c === p[k]); };
