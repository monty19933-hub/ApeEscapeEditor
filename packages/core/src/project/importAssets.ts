/**
 * Bringing things from one room into another: their models are copied, and the textures those
 * use get a place in the video memory of the new room (docs/re/import.md).
 *
 * A room owns two areas of video memory; every regular room fills them from its own texture
 * pack. Free is what the room's pack does not load, plus what only removed scenery used.
 */
import { Level, isSkyType } from '../formats/level.js';
import { MAGIC_RLE1, MAGIC_RLE2, MAGIC_TIM, PackRecord, Vram, parsePack, rebuildPack, rle1Encode, rle2Encode } from '../formats/texturePack.js';
import { MOVE_SIZE, type TextureMove, textureMoves } from '../formats/textureMoves.js';
import { isResourceType, objectType, partsOf, stubRunsIn } from '../game/objectTypes.js';

/** A room things can be taken from, or brought to. */
export interface AssetRoom {
  area: number;
  /** Stage number; some enemies only live in certain stages. */
  stage: number;
  /** Archive member with the stage's own program, if it has one. */
  code?: number;
  level: Level;
  /** Video memory as the room starts. */
  vram: Vram;
}

/** The largest texture pack on the disc is this big; the game loads it, so this much is safe. */
export const PACK_MAX_BYTES = 0x45800;
/** Model offsets in the library are 16-bit word offsets. */
export const LIBRARY_REACH = 0x3fffc;

const W = 1024, H = 512;
/** The parts of video memory that belong to the room: [x, y, w, h]. */
const ROOM_VRAM: [number, number, number, number][] = [[384, 0, 512, 256], [512, 256, 128, 256]];
const GROUND_PAGE = { x: 512, y: 256 };
const GROUND_CLUT = { x: 880, y: 240 };

const POLY_CODES = new Set([0x20, 0x24, 0x28, 0x2c, 0x30, 0x34, 0x38, 0x3c]);

/** Walk a polygon stream. Calls `textured` with the offset of every textured polygon; returns the end. */
export function walkPolys(b: Uint8Array, at: number, textured?: (p: number) => void): number {
  let p = at;
  while (p + 4 <= b.length && POLY_CODES.has(b[p + 3] & 0xfc)) {
    if (b[p + 3] & 4) {
      textured?.(p);
      p += 0x1c;
    } else p += 0x10;
  }
  return p;
}

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

/** Model flags: its colours (0x100000) or its shape (0x200000) change over time. */
const ANIMATED = 0x300000;

/**
 * A room model's polygons and size: it ends 8 bytes after its last polygon, or, when it is animated,
 * with its schedule (u16 count, then count + 1 entries). True for every model on the disc.
 */
export function modelExtent(b: Uint8Array, at: number): { polys: number; size: number } {
  const v = view(b);
  const polys = at + v.getUint16(at + 0x14, true) * 4;
  let size = walkPolys(b, polys) + 8 - at;
  if (v.getUint32(at, true) & ANIMATED) {
    const schedule = v.getUint16(at + 0xc, true) * 4;
    size = Math.max(size, (schedule + 2 + (v.getUint16(at + schedule, true) + 1) * 2 + 3) & ~3);
  }
  return { polys, size };
}

/** An object model's polygons (binder 0x80015BA0). */
export function objectModelPolys(b: Uint8Array, at: number): number {
  const v = view(b);
  const parts = v.getUint16(at + 4, true), verts = v.getUint16(at + 6, true), colours = v.getUint16(at + 8, true);
  return at + 12 + colours * 4 + parts * 12 + verts * (v.getUint16(at + 10, true) ? 16 : 8);
}

/** Render types that are plain data and can move to another room: fixed, tinted, freely turned, sky, billboard. */
export const canImportModel = (renderType: number): boolean => [0, 1, 3, 4, 5, 8].includes(renderType);

/** Why an object cannot live in a room, or undefined if it can. */
export function objectBarrier(type: number, from: AssetRoomInfo, to: AssetRoomInfo): string | undefined {
  const t = objectType(type);
  if (!t || t.code === 'resource') return 'This is only a part of something else.';
  if (t.code === 'global') return undefined;
  if (stubRunsIn(t, to.stage, to.code)) return undefined;
  if (t.code === 'overlay' && from.code !== undefined && from.code === to.code) return undefined;
  return 'The game only has the program for it loaded in the levels it comes from.';
}
export type AssetRoomInfo = Pick<AssetRoom, 'stage' | 'code'>;

export interface Rect { x: number; y: number; w: number; h: number }
/** Whether a rectangle is in the part of video memory that each room fills itself. */
export const ownMemory = (r: Rect) => ROOM_VRAM.some(([x, y, w, h]) => overlap(r, { x, y, w, h }));

export interface TexRef {
  depth: number;
  /** In video memory words. */
  image: Rect;
  /** The same in pixels of this colour depth. */
  pixels: Rect;
  clut?: Rect;
}

/** In place of a colour depth: palettes, whose moving ones let colours flow through a picture that stands still. */
const PALETTES = 3;
/** Pixels in a word, as a shift. */
const narrow = (depth: number) => Math.max(0, 2 - depth);
/** The words that hold a rectangle of pixels. */
function inWords(r: Rect, depth: number): Rect {
  const shift = narrow(depth), x = r.x >> shift;
  return { x, y: r.y, w: ((r.x + r.w - 1) >> shift) - x + 1, h: r.h };
}

const inPixels = (r: Rect, depth: number): Rect => ({ x: r.x << narrow(depth), y: r.y, w: r.w << narrow(depth), h: r.h });
const entryOf = (l: Level, m: TextureMove) => l.bytes.slice(m.offset, m.offset + MOVE_SIZE);

export function texRef(b: Uint8Array, p: number): TexRef {
  const tp = b[p + 0x12] | (b[p + 0x13] << 8), cl = b[p + 0x0e] | (b[p + 0x0f] << 8);
  const corners = b[p + 3] & 8 ? [0x0c, 0x10, 0x14, 0x16] : [0x0c, 0x10, 0x14];
  const us = corners.map((o) => b[p + o]), vs = corners.map((o) => b[p + o + 1]);
  const depth = Math.min(2, (tp >> 7) & 3), shift = 2 - depth;
  const x0 = (((tp & 15) * 64) << shift) + Math.min(...us), y0 = ((tp >> 4) & 1) * 256 + Math.min(...vs);
  const pixels = { x: x0, y: y0, w: Math.max(...us) - Math.min(...us) + 1, h: Math.max(...vs) - Math.min(...vs) + 1 };
  return {
    depth, pixels, image: inWords(pixels, depth),
    clut: depth === 2 ? undefined : { x: (cl & 63) * 16, y: (cl >> 6) & 511, w: depth ? 256 : 16, h: 1 },
  };
}

function fill(map: Uint8Array, r: Rect, value: number): void {
  for (let j = r.y; j < r.y + r.h; j++) for (let i = r.x; i < r.x + r.w; i++) map[(j & 511) * W + (i & 1023)] = value;
}
function every(map: Uint8Array, r: Rect, value: number): boolean {
  for (let j = r.y; j < r.y + r.h; j++) for (let i = r.x; i < r.x + r.w; i++) if (map[(j & 511) * W + (i & 1023)] !== value) return false;
  return true;
}
function words(v: Vram, r: Rect): Uint16Array {
  const out = new Uint16Array(r.w * r.h);
  for (let j = 0; j < r.h; j++) for (let i = 0; i < r.w; i++) out[j * r.w + i] = v.words[((r.y + j) & 511) * W + ((r.x + i) & 1023)];
  return out;
}
const same = (a: Uint16Array, b: Uint16Array) => a.length === b.length && a.every((x, i) => x === b[i]);
const overlap = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const inside = (a: Rect, b: Rect) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
const union = (a: Rect, b: Rect): Rect => {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};

/** A model on its way into the room. Its texture references are rewritten once everything has a place. */
interface Blob { bytes: Uint8Array; polys: number; from: AssetRoom; made?: boolean }

export interface ImportedObject { model: Uint8Array; anim: Uint8Array; record: Uint8Array }

/** What a ground tile looks like: its texture (none = plain colour) and the tint over it. */
export interface GroundLook { tile?: number; color: [number, number, number]; share: number }

/** What the target room still shows, so its textures have to stay. */
export interface Keep {
  /** Library models that nothing in the room shows any more. */
  goneModels: Set<number>;
  /** Ground tiles that are still drawn. */
  tiles: Set<number>;
  /** Other rooms that load the same pack. */
  others: Level[];
  /** The room's own objects are gone, and nobody will put them back. */
  goneObjects?: boolean;
}

export interface TextureUse {
  /** Video memory for textures from other rooms, in bytes: taken, and in all. */
  used: number;
  max: number;
}

/** The same room, even if it was read twice: an app may hand out a new object each time. */
const sameRoom = (a: AssetRoom, b: AssetRoom) => a === b || (a.area === b.area && a.level === b.level);

/** Everything brought into one room from others. */
export class Imports {
  private blobs = new Map<string, Blob>();
  private grounds: { from: AssetRoom; tile: number; to: number }[] = [];
  private pack?: Uint8Array;
  use: TextureUse = { used: 0, max: 0 };
  /** Entries for the room's list of moving textures, so that water from other rooms goes on flowing. */
  moves: Uint8Array[] = [];
  /** Whether the last arrangement held any moving pictures. */
  private moving = false;

  constructor(private readonly target: AssetRoom, private readonly ownPack: Uint8Array | undefined) {}

  get empty(): boolean {
    return !this.blobs.size && !this.grounds.length;
  }

  /** The rebuilt texture pack, when something needed textures. */
  get newPack(): Uint8Array | undefined {
    return this.pack;
  }

  addModel(from: AssetRoom, model: number): void {
    const key = `m${from.area}:${model}`;
    if (this.blobs.has(key)) return;
    const m = from.level.models[model];
    if (!m || !canImportModel(m.renderType)) throw new Error('This piece of scenery cannot be brought to another room.');
    const { polys, size } = modelExtent(from.level.bytes, m.offset);
    this.blobs.set(key, { bytes: from.level.bytes.slice(m.offset, m.offset + size), polys: polys - m.offset, from });
  }

  /** A model made for this room, with textures from `from`. Its bytes are changed in place. */
  addMade(from: AssetRoom, key: string, bytes: Uint8Array, polys: number): void {
    this.blobs.set(`x${key}`, { bytes, polys, from, made: true });
  }

  model(from: AssetRoom, model: number): Uint8Array {
    return this.blobs.get(`m${from.area}:${model}`)!.bytes;
  }

  /** An object type with everything it needs: also the parts it fetches by type (shots, rings…). */
  addObject(from: AssetRoom, type: number): void {
    const barrier = objectBarrier(type, from, this.target);
    if (barrier) throw new Error(`${objectType(type)?.name ?? 'This object'} cannot live in this room. ${barrier}`);
    for (const t of [type, ...partsOf(type)]) {
      const key = `o${from.area}:${t}`;
      if (this.blobs.has(key) || this.target.level.objects.some((o) => o.type === t)) continue;
      const src = objectBytes(from.level, t);
      if (!src) {
        if (t === type) throw new Error('That room has no such object.');
        continue;
      }
      this.blobs.set(key, { bytes: src.model, polys: objectModelPolys(src.model, 0), from });
    }
  }

  /** The object's own data and that of its parts, ready to be placed. Types the room already has are left out. */
  objects(from: AssetRoom, type: number): ImportedObject[] {
    return [type, ...partsOf(type)].flatMap((t) => {
      const blob = this.blobs.get(`o${from.area}:${t}`);
      return blob ? [{ ...objectBytes(from.level, t)!, model: blob.bytes }] : [];
    });
  }

  /** Ground texture `tile` of another room; returns the tile it becomes here. */
  addGround(from: AssetRoom, tile: number, keep: Keep): number {
    const known = this.grounds.find((g) => sameRoom(g.from, from) && g.tile === tile);
    if (known) return known.to;
    const map = this.occupancy(keep).map;
    for (let to = 0; to < 16; to++) {
      if (this.grounds.some((g) => g.to === to) || !every(map, tileImage(to), FREE) || !every(map, tileClut(to), FREE)) continue;
      this.grounds.push({ from, tile, to });
      return to;
    }
    throw new Error(keep.others.length
      ? 'The game’s demo uses the same textures as this room, so its ground has to stay. Every other part of the room can be changed.'
      : 'This room has no space left for another ground texture. Remove some of its original scenery first.');
  }

  /**
   * Which words of the room's video memory are free. Unknown is taken: textures of the pack
   * that nothing we can read refers to may be used by the game's program.
   */
  private occupancy(keep: Keep): { map: Uint8Array; loaded: Uint8Array; records: PackRecord[]; free: number } {
    const { level } = this.target;
    const map = new Uint8Array(W * H).fill(TAKEN);
    for (const [x, y, w, h] of ROOM_VRAM) fill(map, { x, y, w, h }, FREE);
    const records = this.ownPack ? parsePack(this.ownPack) : [];
    const loaded = new Uint8Array(W * H);
    for (const r of records) for (const b of [r.clut, r.image]) if (b) fill(loaded, b, 1);

    const gone = new Uint8Array(W * H), needed = new Uint8Array(W * H);
    const markModel = (l: Level, m: Level['models'][number], to: Uint8Array) => {
      if (!(m.flags & 0xf0)) walkPolys(l.bytes, modelExtent(l.bytes, m.offset).polys, (p) => mark(to, texRef(l.bytes, p)));
    };
    const markRest = (l: Level, tiles: Iterable<number>) => {
      for (const t of new Set(l.objects.map((o) => o.type))) {
        const o = objectBytes(l, t), to = keep.goneObjects && l === level ? gone : needed;
        if (o) walkPolys(o.model, objectModelPolys(o.model, 0), (p) => mark(to, texRef(o.model, p)));
      }
      for (const t of tiles) {
        fill(needed, tileImage(t), 1);
        fill(needed, tileClut(t), 1);
      }
    };
    level.models.forEach((m, i) => markModel(level, m, keep.goneModels.has(i) ? gone : needed));
    markRest(level, keep.tiles);
    // Ground that was painted over: its tiles are no longer drawn.
    for (const t of groundTiles(level)) {
      if (keep.tiles.has(t)) continue;
      fill(gone, tileImage(t), 1);
      fill(gone, tileClut(t), 1);
    }
    for (const l of keep.others) {
      for (const m of l.models) markModel(l, m, needed);
      markRest(l, groundTiles(l));
    }
    if (fadesPalettes(level)) fill(needed, FADED_PALETTES, 1);
    // Moving textures (water, lava…) are copied around by the game all the time.
    for (const m of textureMoves(level)) {
      fill(needed, { ...m.from, w: m.w, h: m.h }, 1);
      fill(needed, { ...m.to, w: m.w, h: m.h }, 1);
    }
    // Pictures belong together: one that only removed things used goes as a whole, with the edges no polygon touches.
    for (const r of records) {
      const n = count(gone, r.image);
      if (n < r.image.w * r.image.h * MOSTLY || count(needed, r.image)) continue;
      fill(gone, r.image, 1);
      if (r.clut && !count(needed, r.clut)) fill(gone, r.clut, 1);
    }
    let free = 0;
    for (let i = 0; i < map.length; i++) {
      if (map[i] !== FREE) continue;
      if (needed[i] || (loaded[i] && !gone[i])) map[i] = TAKEN;
      else free++;
    }
    return { map, loaded, records, free };
  }

  /**
   * Give every texture a place, rewrite the models to it and rebuild the texture pack. Moving
   * pictures need more room than what is seen of them: where that is missing they stand still.
   */
  finish(keep: Keep): void {
    if (this.empty) return;
    const before = [...this.blobs.values()].map((b) => b.bytes.slice());
    const still = new Set<string>();
    for (const [moving, tight] of [[true, false], [true, true], [false, false], [false, true]]) {
      try {
        while (!this.arrange(keep, tight, moving ? still : undefined));
        return;
      } catch (e) {
        if (moving ? tight && !this.moving : (e as Error).message !== NO_SPACE || tight) throw e;
        if (moving && !this.moving && (e as Error).message !== NO_SPACE) throw e;
        [...this.blobs.values()].forEach((b, i) => b.bytes.set(before[i]));
      }
    }
  }

  /** The moving pictures that something brought here shows, except those of `still`. */
  private movingFor(regions: Pick<Region, 'from' | 'depth' | 'pixels'>[], still: Set<string>): Moving[] {
    const out: Moving[] = [], known = new Map<AssetRoom, TextureMove[][]>();
    let room = MOST_MOVES - textureMoves(this.target.level).length;
    for (const r of regions) {
      if (!known.has(r.from)) known.set(r.from, movingPictures(r.from.level));
      known.get(r.from)!.forEach((moves, i) => {
        const key = `${r.from.area}:${i}:${r.depth}`;
        if (still.has(key) || moves.length > room || out.some((m) => m.key === key && sameRoom(m.from, r.from))) return;
        const rects = moves.flatMap(rectsOf).filter((a, k, all) => all.findIndex((b) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h) === k);
        // Polygons reach a little into the pictures next to theirs, which does not count.
        const shows = rects.some((a) => {
          const p = inPixels(a, r.depth), q = r.pixels;
          return r.depth === PALETTES ? inside(q, p) : Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x) > SLOP && Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y) > SLOP;
        });
        if (!shows) return;
        room -= moves.length;
        out.push({ from: r.from, depth: r.depth, key, moves, rects });
      });
    }
    return out;
  }

  /**
   * `tight`: cut pictures apart wherever they only share an edge, at the price of that edge.
   * `still`: moving pictures to leave still; without it all of them. Returns false when one was added to it.
   */
  private arrange(keep: Keep, tight: boolean, still?: Set<string>): boolean {
    this.moves = [];
    this.moving = false;
    const { map, loaded, records, free } = this.occupancy(keep);
    const original = map.slice();
    const own = this.target.vram;
    this.use = { used: 0, max: free * 2 };
    const take = (r: Rect) => {
      this.use.used += r.w * r.h * 2;
      fill(map, r, TAKEN);
    };
    const added: { image: Rect; data: Uint16Array }[] = [];
    const palettes: { at: Rect; data: Uint16Array }[] = [];

    for (const { from, tile, to } of this.grounds) {
      added.push({ image: tileImage(to), data: words(from.vram, tileImage(tile)) });
      palettes.push({ at: tileClut(to), data: words(from.vram, tileClut(tile)) });
      take(tileImage(to));
      take(tileClut(to));
    }

    // The pieces of texture the models use, joined where they overlap.
    const regions: Region[] = [];
    const cluts = new Map<string, { data: Uint16Array; to?: Rect; at: Rect }>();
    const clutKey = (from: AssetRoom, r: Rect) => `${r.w}:${words(from.vram, r).join()}`;
    const refs: { blob: Blob; p: number; ref: TexRef; clut?: string; flowing?: Region }[] = [];
    const used: Pick<Region, 'from' | 'depth' | 'pixels'>[] = [];
    for (const blob of this.blobs.values()) {
      const seen = new Map<string, string>();
      walkPolys(blob.bytes, blob.polys, (p) => {
        const ref = texRef(blob.bytes, p);
        let clut: string | undefined;
        // Pictures outside the room's own memory are always loaded (common enemies use them): those stay.
        if (ref.clut && ownMemory(ref.clut)) {
          const at = `${ref.clut.x},${ref.clut.y},${ref.clut.w}`;
          clut = seen.get(at);
          if (!clut) {
            seen.set(at, (clut = clutKey(blob.from, ref.clut)));
            used.push({ from: blob.from, depth: PALETTES, pixels: ref.clut });
          }
          if (!cluts.has(clut)) cluts.set(clut, { data: words(blob.from.vram, ref.clut), at: ref.clut });
        }
        refs.push({ blob, p, ref, clut });
        if (!ownMemory(ref.image)) return;
        if (!regions.some((r) => sameRoom(r.from, blob.from) && r.depth === ref.depth && inside(ref.pixels, r.pixels))) regions.push({ from: blob.from, depth: ref.depth, pixels: { ...ref.pixels }, rect: ref.image });
      });
    }
    const made = new Set([...this.blobs.values()].filter((b) => b.made).map((b) => b.from));
    const moving = still ? this.movingFor([...regions, ...used].filter((r) => !made.has(r.from)), still) : [];
    this.moving = moving.length > 0;
    // First in the list, so that what shows them is counted from them and not from a copy.
    regions.unshift(...moving.flatMap((m) => m.rects.map((rect) => ({ from: m.from, depth: m.depth, pixels: inPixels(rect, m.depth), rect }))));
    joinRegions(regions, tight);
    const holding = (m: Moving, rect: Rect) => regions.find((r) => r.depth === m.depth && sameRoom(r.from, m.from) && inside(rect, r.rect));
    const torn = moving.find((m) => m.rects.some((r) => !holding(m, r)));
    if (torn) {
      still!.add(torn.key);
      return false;
    }

    // Rooms of one level often have the same texture in the same place: then it can stay there.
    const stays = (r: Rect, data: Uint16Array): boolean => {
      for (let j = r.y; j < r.y + r.h; j++) {
        for (let i = r.x; i < r.x + r.w; i++) {
          const at = (j & 511) * W + (i & 1023);
          if (!loaded[at] || (map[at] === TAKEN && original[at] === FREE)) return false;
        }
      }
      if (!same(words(own, r), data)) return false;
      fill(original, r, TAKEN);
      fill(map, r, TAKEN);
      return true;
    };
    // Palettes that move go with the others of their group and not one by one.
    const flowing = regions.filter((r) => r.depth === PALETTES);
    if (flowing.length) {
      for (const x of refs) if (x.clut && (x.flowing = flowing.find((r) => sameRoom(r.from, x.blob.from) && inside(x.ref.clut!, r.rect)))) x.clut = undefined;
      for (const k of [...cluts.keys()]) if (!refs.some((x) => x.clut === k)) cluts.delete(k);
    }
    const shown = new Map<Region, Moving[]>();
    for (const m of moving) for (const rect of m.rects) {
      const r = holding(m, rect)!, all = shown.get(r) ?? [];
      if (!all.includes(m)) shown.set(r, [...all, m]);
    }
    // Moving pictures the room has already, in the same place and moved the same way.
    const ownMoves = new Set(moving.length ? textureMoves(this.target.level).map((m) => entryOf(this.target.level, m).join()) : []);
    const there = new Set(moving.filter((m) => m.moves.every((x) => ownMoves.has(entryOf(m.from.level, x).join()))));
    const taken = map.map((x, i) => (x === TAKEN && original[i] === FREE ? 1 : 0));
    for (let n = -1; n !== there.size;) {
      n = there.size;
      for (const [r, all] of shown) if (!all.every((m) => there.has(m)) || !every(taken, r.rect, 0) || !same(words(own, r.rect), words(r.from.vram, r.rect))) all.forEach((m) => there.delete(m));
    }
    for (const r of regions) {
      const all = shown.get(r);
      if (all ? !there.has(all[0]) : !stays(r.rect, words(r.from.vram, r.rect))) continue;
      r.to = r.rect;
      fill(original, r.rect, TAKEN);
      fill(map, r.rect, TAKEN);
    }
    for (const c of cluts.values()) if (stays(c.at, c.data)) c.to = c.at;

    const placeCluts = (thinOnly: boolean) => {
      for (const c of cluts.values()) {
        if (c.to) continue;
        const at = clutSpot(map, c.at.w, thinOnly);
        if (!at) {
          if (thinOnly) return;
          throw new Error(NO_SPACE);
        }
        c.to = at;
        take(at);
        palettes.push({ at, data: c.data });
      }
    };
    placeCluts(true);
    const pictureKey = (depth: number, r: Rect, data: Uint16Array) => `${depth}:${r.w}x${r.h}:${data.join()}`;
    const placed = new Map<string, Rect>(added.map((a) => [pictureKey(0, a.image, a.data), a.image]));
    for (const r of regions.filter((x) => !x.to).sort((a, b) => b.rect.h * b.rect.w - a.rect.h * a.rect.w || b.rect.h - a.rect.h)) {
      const data = words(r.from.vram, r.rect);
      const key = shown.has(r) ? `moving ${regions.indexOf(r)}` : pictureKey(r.depth, r.rect, data);
      r.to = placed.get(key);
      if (r.to) continue;
      const at = imageSpot(map, r.rect.w, r.rect.h, 64 << r.depth, r.depth === PALETTES ? 16 : 1);
      if (!at) throw new Error(NO_SPACE);
      r.to = at;
      placed.set(key, at);
      take(at);
      added.push({ image: at, data });
    }
    placeCluts(false);

    for (const { blob, p, ref, clut, flowing: group } of refs) {
      const b = blob.bytes, shift = 2 - ref.depth;
      if (clut || group) {
        const c = group ? { x: group.to!.x + ref.clut!.x - group.rect.x, y: group.to!.y + ref.clut!.y - group.rect.y } : cluts.get(clut!)!.to!;
        view(b).setUint16(p + 0x0e, (c.y << 6) | (c.x >> 4), true);
      }
      if (!ownMemory(ref.image)) continue;
      const r = regionOf(regions, blob.from, ref);
      const tp = b[p + 0x12] | (b[p + 0x13] << 8);
      const page = pageFor(r.to!, 64 << ref.depth);
      // From a pixel's place in the other room's memory to its place here, both counted from their page.
      const oldPage = { x: ((tp & 15) * 64) << shift, y: ((tp >> 4) & 1) * 256 };
      const du = ((r.to!.x - r.rect.x) << shift) - (page.x << shift), dv = r.to!.y - r.rect.y - page.y;
      const clamp = (n: number, from: number, size: number) => Math.max(from, Math.min(from + size - 1, n));
      for (const o of b[p + 3] & 8 ? [0x0c, 0x10, 0x14, 0x16] : [0x0c, 0x10, 0x14]) {
        b[p + o] = clamp(oldPage.x + b[p + o], r.pixels.x, r.pixels.w) + du;
        b[p + o + 1] = clamp(oldPage.y + b[p + o + 1], r.pixels.y, r.pixels.h) + dv;
      }
      view(b).setUint16(p + 0x12, (tp & ~0x1f) | (page.x >> 6) | (page.y ? 0x10 : 0), true);
    }
    for (const m of moving) if (!there.has(m)) for (const x of m.moves) {
      const entry = entryOf(m.from.level, x);
      rectsOf(x).forEach((rect, k) => {
        const r = holding(m, rect)!;
        view(entry).setUint16(4 + k * 4, r.to!.x + rect.x - r.rect.x, true);
        view(entry).setUint16(6 + k * 4, r.to!.y + rect.y - r.rect.y, true);
      });
      this.moves.push(entry);
    }
    if (added.length || palettes.length) this.pack = this.buildPack(records, original, added, palettes);
    return true;
  }

  private buildPack(records: PackRecord[], original: Uint8Array, images: { image: Rect; data: Uint16Array }[], palettes: { at: Rect; data: Uint16Array }[]): Uint8Array {
    if (!this.ownPack) throw new Error('This room has no textures of its own, so nothing with textures can be brought here.');
    // What only removed scenery used need not be loaded any more.
    const kept = records.filter((r) => !every(original, r.image, FREE) || (r.clut && !every(original, r.clut, FREE)));
    const out: PackRecord[] = [];
    const record = (magic: number, pmode: number, image: Rect, data: Uint16Array, clut?: { at: Rect; data: Uint16Array }) =>
      out.push({ offset: -1 - out.length, magic, flags: pmode, pmode, clut: clut && { ...clut.at, data: clut.data }, image: { ...image, data }, original: new Uint8Array(), overrun: new Uint8Array() });
    const waiting = [...palettes];
    for (const { image, data } of images) {
      const size1 = rle1Encode(data).length, size2 = rle2Encode(data).length;
      // Packed pictures always come with a palette; send one that is due anyway.
      const next = waiting.findIndex((p) => p.at.w === 16);
      if (next < 0 || Math.min(size1, size2) >= data.length * 2) record(MAGIC_TIM, 2, image, data);
      else record(size1 < size2 ? MAGIC_RLE1 : MAGIC_RLE2, 8, image, data, waiting.length > 1 || images.length === 1 ? waiting.splice(next, 1)[0] : waiting[next]);
    }
    for (const p of waiting) record(MAGIC_TIM, 2, p.at, p.data);
    return rebuildPack(this.ownPack, [...kept, ...out], PACK_MAX_BYTES);
  }
}

const FREE = 0, TAKEN = 1;
/** Rooms with this switch (0x1B, 0x1C, 0x1E, 0x22) get eight faded copies of their palettes here (0x8005E7EC). */
const FADED_PALETTES: Rect = { x: 576, y: 256, w: 64, h: 256 };
const fadesPalettes = (l: Level) => {
  const s4 = l.sections[3].offset;
  return view(l.bytes).getUint16(s4 + 0x2a, true) !== 0;
};
/** How much of a picture must have been in use by removed things for the rest to go with it. */
const MOSTLY = 0.6;
const count = (map: Uint8Array, r: Rect) => {
  let n = 0;
  for (let j = r.y; j < r.y + r.h; j++) for (let i = r.x; i < r.x + r.w; i++) n += map[(j & 511) * W + (i & 1023)];
  return n;
};
const NO_SPACE = 'There is no space left in this room for more textures from other levels. Remove some of the things you brought here, or some of the room’s own scenery.';

const mark = (map: Uint8Array, r: TexRef) => {
  fill(map, r.image, 1);
  if (r.clut) fill(map, r.clut, 1);
};
export const tileImage = (t: number): Rect => ({ x: GROUND_PAGE.x + (t & 3) * 16, y: GROUND_PAGE.y + (t >> 2) * 64, w: 16, h: 64 });
export const tileClut = (t: number): Rect => ({ x: GROUND_CLUT.x, y: GROUND_CLUT.y + t, w: 16, h: 1 });

/** A piece of texture to bring along: its pixels, and the words that hold them. */
interface Region { from: AssetRoom; depth: number; pixels: Rect; rect: Rect; to?: Rect }

/** Pictures or palettes the game copies onto each other all the time (water, lava, screens): they only make sense together. */
interface Moving { from: AssetRoom; depth: number; key: string; moves: TextureMove[]; rects: Rect[] }
/** So many entries a room's list may have; the longest of the game has 36. */
const MOST_MOVES = 40;
const rectsOf = (m: TextureMove): Rect[] => [{ ...m.from, w: m.w, h: m.h }, { ...m.to, w: m.w, h: m.h }];

/** The moving pictures of a room, those together that share anything. */
function movingPictures(level: Level): TextureMove[][] {
  const groups: TextureMove[][] = [];
  for (const m of textureMoves(level)) {
    const mine = groups.filter((g) => g.some((x) => rectsOf(x).some((a) => rectsOf(m).some((b) => overlap(a, b)))));
    // Entries of a group stay in their order: chains of copies depend on it.
    const joined = [...mine.flat(), m].sort((a, b) => a.offset - b.offset);
    for (const g of mine) groups.splice(groups.indexOf(g), 1);
    groups.push(joined);
  }
  // Kind 3 copies from the screen, which looks different in every room.
  return groups.filter((g) => g.every((m) => m.kind === 1 || m.kind === 2));
}

/** Polygons often reach a pixel or two past the edge of their picture, into the next one. */
const SLOP = 2;
/** Pictures from this many pixels on are hard to find a place for when they are joined. */
const LARGE = 12000;

/**
 * Join pieces that overlap, so that every polygon finds its picture in one piece. Where two
 * large ones only share a pixel or two at the edge they are separate pictures (tiles of a sky):
 * the strip goes to the first.
 */
function joinRegions(regions: Region[], tight: boolean): void {
  for (let i = 0; i < regions.length; i++) {
    for (let j = 0; j < regions.length; j++) {
      const a = regions[i], b = regions[j];
      if (i === j || !sameRoom(a.from, b.from) || a.depth !== b.depth || !overlap(a.pixels, b.pixels)) continue;
      const p = a.pixels, q = b.pixels;
      if (!inside(q, p) && !inside(p, q) && (tight || Math.min(p.w * p.h, q.w * q.h) >= LARGE)) {
        const across = Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x), down = Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y);
        const x = p.x > q.x ? p : q, y = p.y > q.y ? p : q;
        if (across <= SLOP && p.x !== q.x && x.w > 4 * SLOP) {
          x.x += across;
          x.w -= across;
          continue;
        }
        if (down <= SLOP && p.y !== q.y && y.h > 4 * SLOP) {
          y.y += down;
          y.h -= down;
          continue;
        }
      }
      const u = union(p, q);
      // Too big for one page: they stay apart, and the shared part is brought twice.
      if (u.w > 256 || u.h > 256 || inWords(u, a.depth).w > 64 << a.depth) continue;
      a.pixels = u;
      regions.splice(j, 1);
      // Something bigger may now touch pieces already looked at.
      i = -1;
      break;
    }
  }
  for (const r of regions) r.rect = inWords(r.pixels, r.depth);
}

/** The piece that holds a polygon's picture (all of it, or all but the strip at an edge). */
function regionOf(regions: Region[], from: AssetRoom, ref: TexRef): Region {
  let best: Region | undefined, most = 0;
  for (const r of regions) {
    if (!sameRoom(r.from, from) || r.depth !== ref.depth || !overlap(r.pixels, ref.pixels)) continue;
    const a = r.pixels, b = ref.pixels;
    const area = (Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * (Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
    if (area > most) {
      most = area;
      best = r;
    }
  }
  if (!best) throw new Error('A texture of something from another level was not found.');
  return best;
}

function pageFor(r: Rect, width: number): { x: number; y: number } {
  const y = r.y >> 8 << 8;
  const x = r.x >> 6 << 6;
  if (r.x + r.w > x + width) throw new Error('A texture does not fit its page.');
  return { x, y };
}

/** Ground tiles a room draws. */
export function groundTiles(level: Level): Set<number> {
  const out = new Set<number>();
  for (const c of level.terrain?.cells ?? []) if ((c & 3) === 3) out.add((c >>> 3) & 15);
  return out;
}

/** Data of the room's first object of a type, by which the game finds it too (0x80051FE8). */
export function objectBytes(level: Level, type: number): ImportedObject | undefined {
  const o = level.objects.find((x) => x.type === type);
  if (!o || type >= 0xb7) return undefined;
  const v = view(level.bytes), sec = level.sections[7];
  const refs = level.objects.filter((x) => x.type < 0xb7).flatMap((x) => [v.getUint32(x.offset + 0x18, true), v.getUint32(x.offset + 0x1c, true)]);
  const model = v.getUint32(o.offset + 0x18, true), anim = v.getUint32(o.offset + 0x1c, true);
  if (!model || !anim) return undefined;
  const end = (at: number) => Math.min(sec.size, ...refs.filter((x) => x > at));
  const cut = (at: number) => level.bytes.slice(sec.offset + at, sec.offset + end(at));
  return { model: cut(model), anim: cut(anim), record: level.bytes.slice(o.offset, o.offset + 0x20) };
}

/** Summed areas of the taken words, so any rectangle can be tested at once. */
function sums(map: Uint8Array): Int32Array {
  const s = new Int32Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) {
    let row = 0;
    for (let x = 0; x < W; x++) {
      row += map[y * W + x];
      s[(y + 1) * (W + 1) + x + 1] = s[y * (W + 1) + x + 1] + row;
    }
  }
  return s;
}

/** The free spot for a picture that leaves the fewest gaps: the one with the most taken neighbours. */
function imageSpot(map: Uint8Array, w: number, h: number, pageWidth: number, step = 1): Rect | undefined {
  const s = sums(map);
  const count = (x: number, y: number, cw: number, ch: number) => s[(y + ch) * (W + 1) + x + cw] - s[y * (W + 1) + x + cw] - s[(y + ch) * (W + 1) + x] + s[y * (W + 1) + x];
  let best: Rect | undefined, score = -1;
  for (const [rx, ry, rw, rh] of ROOM_VRAM) {
    for (let y = ry; y + h <= ry + rh; y++) {
      for (let x = rx; x + w <= rx + rw; x += step) {
        if (x + w > (x >> 6 << 6) + pageWidth || count(x, y, w, h)) continue;
        const side = (cx: number, cy: number, cw: number, ch: number, edge: boolean) => (edge ? cw * ch : count(cx, cy, cw, ch));
        const touch = side(x, y - 1, w, 1, y === ry) + side(x, y + h, w, 1, y + h === ry + rh)
          + side(x - 1, y, 1, h, x === rx) + side(x + w, y, 1, h, x + w === rx + rw);
        if (touch > score) {
          score = touch;
          best = { x, y, w, h };
        }
      }
    }
  }
  return best;
}

/** A free row for a palette. `thinOnly`: only in slits too low for most pictures. */
function clutSpot(map: Uint8Array, w: number, thinOnly: boolean): Rect | undefined {
  let best: Rect | undefined, run = Infinity;
  for (const [rx, ry, rw, rh] of ROOM_VRAM) {
    for (let x = rx; x + w <= rx + rw; x += 16) {
      for (let y = ry; y < ry + rh;) {
        if (!every(map, { x, y, w, h: 1 }, FREE)) {
          y++;
          continue;
        }
        let n = 1;
        while (y + n < ry + rh && every(map, { x, y: y + n, w, h: 1 }, FREE)) n++;
        if (n < run) {
          run = n;
          best = { x, y: y + n - 1, w, h: 1 };
        }
        y += n;
      }
    }
  }
  return thinOnly && run > 8 ? undefined : best;
}

/** Sky pieces of a room (instance numbers). */
export const skyPieces = (level: Level): number[] => level.instances.filter((i) => isSkyType(level.models[i.model]?.renderType)).map((i) => i.index);

/** The looks a room's ground has, most common first: what a fresh level elsewhere can use. */
export function groundLooks(level: Level): GroundLook[] {
  const t = level.terrain;
  if (!t || !t.drawn) return [];
  const byTile = new Map<number, number[]>();
  t.cells.forEach((c, i) => {
    if (c & 1) byTile.set(c & 2 ? (c >>> 3) & 15 : -1, [...(byTile.get(c & 2 ? (c >>> 3) & 15 : -1) ?? []), i]);
  });
  const total = [...byTile.values()].reduce((n, l) => n + l.length, 0);
  return [...byTile].map(([tile, cells]) => {
    const tally = new Map<number, number>();
    for (const i of cells) for (const c of t.cellColors.subarray(i * 8, i * 8 + 8)) tally.set(c, (tally.get(c) ?? 0) + 1);
    const light = (c: number) => (t.colors[c] ?? [0, 0, 0]).reduce((a, x) => a + x, 0);
    // Of the five most common tints the brightest: the others are shadows.
    const best = [...tally].sort((a, b) => b[1] - a[1]).slice(0, 5).sort((a, b) => light(b[0]) - light(a[0]))[0][0];
    return { ...(tile >= 0 ? { tile } : {}), color: t.colors[best] ?? [128, 128, 128], share: cells.length / total };
  }).filter((l) => l.color.some((c) => c > 24)).sort((a, b) => b.share - a.share);
}

/** Types in a room that can be taken elsewhere (parts excluded). */
export const objectKinds = (level: Level): number[] => [...new Set(level.objects.map((o) => o.type))].filter((t) => t < 0xb7 && !isResourceType(t));

