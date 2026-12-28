/**
 * Models and motions of objects and enemies (docs/re/objects.md §2.2). A model is a tree of
 * parts; a motion turns, moves and stretches each part, one set of values per frame.
 */
import { Poly, Vec3, parsePolys } from './level.js';
import { Blend, MeshBatch, meshOf } from './levelMesh.js';
import { Vram } from './texturePack.js';

export interface ObjectPart {
  /** Its points: `count` of them from `first` on. */
  first: number;
  count: number;
  /** Place relative to the part it hangs on, when the motion gives none. */
  at: Vec3;
  /** Part it hangs on; 0 = the object itself, 1 = the first part. */
  parent: number;
}

export interface ObjectModel {
  colors: [number, number, number][];
  parts: ObjectPart[];
  /** Relative to the part they belong to. */
  verts: Vec3[];
  polys: Poly[];
}

/** Binder 0x80015BA0. */
export function parseObjectModel(b: Uint8Array): ObjectModel {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const u16 = (o: number) => v.getUint16(o, true), vec = (o: number): Vec3 => [v.getInt16(o, true), v.getInt16(o + 2, true), v.getInt16(o + 4, true)];
  const nParts = u16(4), nVerts = u16(6), nColors = u16(8);
  const partsAt = 12 + nColors * 4, vertsAt = partsAt + nParts * 12;
  return {
    colors: Array.from({ length: nColors }, (_, i) => [b[12 + i * 4], b[13 + i * 4], b[14 + i * 4]]),
    parts: Array.from({ length: nParts }, (_, i) => {
      const o = partsAt + i * 12;
      return { count: u16(o), first: u16(o + 2), at: vec(o + 4), parent: u16(o + 10) };
    }),
    verts: Array.from({ length: nVerts }, (_, i) => vec(vertsAt + i * 8)),
    // Spike also has which way the surface looks at each point, behind all points.
    polys: parsePolys(b, v, vertsAt + nVerts * (u16(10) ? 16 : 8)),
  };
}

export interface ObjectMotions {
  /** First and last frame of each motion. */
  clips: { first: number; last: number }[];
  /** What each word of a frame is for, in order: part (1 = the first) and 1 turn, 2 place, 3 size. */
  channels: { part: number; kind: number }[];
  /** All frames of all motions, `channels.length` words each. */
  frames: Uint32Array;
}

/** `u16 clips, u16 0, clips × (u16 first, u16 last)`, then the frames. */
export function parseObjectMotions(b: Uint8Array): ObjectMotions {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), n = v.getUint16(0, true);
  return {
    clips: Array.from({ length: n }, (_, i) => ({ first: v.getUint16(4 + i * 4, true), last: v.getUint16(6 + i * 4, true) })),
    ...parseFrames(b.subarray(4 + n * 4)),
  };
}

/** `u32 words, words × channel, frames × words`. */
export function parseFrames(b: Uint8Array): Omit<ObjectMotions, 'clips'> {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), words = v.getUint32(0, true), data = 4 + words * 4;
  return {
    channels: Array.from({ length: words }, (_, i) => ({ part: b[4 + i * 4], kind: b[6 + i * 4] })),
    frames: Uint32Array.from({ length: words ? Math.floor((b.length - data) / 4 / words) * words : 0 }, (_, i) => v.getUint32(data + i * 4, true)),
  };
}

/**
 * Frames of a monkey or of Spike: no header, `parts + 2` words each. One word unused, the place of
 * the first part, then the turn of every part.
 */
export function parseBodyFrames(b: Uint8Array, parts: number): Omit<ObjectMotions, 'clips'> {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), per = parts + 2, count = Math.floor(b.length / 4 / per);
  const channels = [{ part: 1, kind: 1, word: 2 }, { part: 1, kind: 2, word: 1 }, ...Array.from({ length: parts - 1 }, (_, i) => ({ part: i + 2, kind: 1, word: i + 3 }))];
  return {
    channels: channels.map(({ part, kind }) => ({ part, kind })),
    frames: Uint32Array.from({ length: count * channels.length }, (_, i) => v.getUint32((Math.floor(i / channels.length) * per + channels[i % channels.length].word) * 4, true)),
  };
}

/** A small model without parts, such as a pickup or a monkey's face. */
export interface SmallModel extends Omit<ObjectModel, 'parts'> {
  /** The part it hangs on (1 = the first), for things that hang on something. */
  on: number;
  /** Which way the surface looks at each point (length 4096), for things drawn as polished metal. */
  normals?: Vec3[];
}

/**
 * Small models that are always loaded: `u32 count`, `count × u32` offsets in words from the table.
 * Each one: `u16 normals (offset in words), npolys, part, nverts, ncolors, ?`, colours, points of 8 bytes, polygons.
 */
export function parseSmallModels(b: Uint8Array, table: number, withNormals: ReadonlySet<number> = new Set()): SmallModel[] {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), vec = (o: number): Vec3 => [v.getInt16(o, true), v.getInt16(o + 2, true), v.getInt16(o + 4, true)];
  return Array.from({ length: v.getUint32(table, true) }, (_, i) => {
    const at = table + v.getUint32(table + 4 + i * 4, true) * 4, u16 = (o: number) => v.getUint16(at + o, true);
    const nVerts = u16(6), nColors = u16(8), verts = at + 12 + nColors * 4;
    return {
      on: u16(4),
      colors: Array.from({ length: nColors }, (_, c) => [b[at + 12 + c * 4], b[at + 13 + c * 4], b[at + 14 + c * 4]] as [number, number, number]),
      verts: Array.from({ length: nVerts }, (_, k) => vec(verts + k * 8)),
      polys: parsePolys(b, v, verts + nVerts * 8),
      ...(withNormals.has(i) ? { normals: Array.from({ length: nVerts }, (_, k) => vec(at + u16(0) * 4 + k * 8)) } : {}),
    };
  });
}

/** Rows of a 3×3 matrix (1 = no change) and a shift. */
export interface PartPose { m: number[]; t: Vec3 }

/** R = Rz · Ry · Rx (0x8002FCC0); 4096 = a full turn. */
function turned(x: number, y: number, z: number): number[] {
  const [sx, sy, sz] = [x, y, z].map((a) => Math.sin(a * Math.PI / 2048)), [cx, cy, cz] = [x, y, z].map((a) => Math.cos(a * Math.PI / 2048));
  return [cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx, sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx, -sy, cy * sx, cy * cx];
}

/** The three numbers of a frame word: 10, 12 and 10 bits, signed. */
const unpack = (w: number): Vec3 => [w << 22 >> 22, w << 10 >> 20, w >> 22];

const moved = (p: PartPose, [x, y, z]: Vec3): Vec3 => [0, 1, 2].map((r) => p.m[r * 3] * x + p.m[r * 3 + 1] * y + p.m[r * 3 + 2] * z + p.t[r]) as Vec3;

/** Where every part is in a frame, relative to the object (0x80015780). */
export function poseObject(model: ObjectModel, motions: ObjectMotions, frame: number): PartPose[] {
  const per = motions.channels.length, count = per ? motions.frames.length / per : 0;
  const at = Math.min(Math.max(0, frame), Math.max(0, count - 1)) * per;
  const poses: PartPose[] = [];
  let c = 0;
  const word = (part: number, kind: number): Vec3 | undefined =>
    (count && c < per && motions.channels[c].part === part && motions.channels[c].kind === kind ? unpack(motions.frames[at + c++]) : undefined);
  model.parts.forEach((part, i) => {
    const turn = word(i + 1, 1), place = word(i + 1, 2), size = word(i + 1, 3);
    let m = turn ? turned(turn[0] * 4, turn[1] * 4, turn[2] * 4) : [1, 0, 0, 0, 1, 0, 0, 0, 1];
    if (size) m = m.map((k, j) => k * size[j % 3] / 256);
    const t = place ?? part.at, on = part.parent ? poses[part.parent - 1] : undefined;
    if (!on) poses.push({ m, t });
    else poses.push({ m: m.map((_, j) => [0, 1, 2].reduce((sum, k) => sum + on.m[Math.floor(j / 3) * 3 + k] * m[k * 3 + j % 3], 0)), t: moved(on, t) });
  });
  return poses;
}

/** A point of something that hangs on a part. */
export const onPart = (pose: PartPose, p: Vec3): Vec3 => moved(pose, p);

/** The model's points in a frame, relative to the object. */
export function posedPoints(model: ObjectModel, poses: PartPose[]): Vec3[] {
  const out = model.verts.map((p) => p);
  model.parts.forEach((part, i) => {
    for (let k = part.first; k < Math.min(part.first + part.count, out.length); k++) out[k] = moved(poses[i], model.verts[k]);
  });
  return out;
}

/** The model in a frame as triangles, relative to the object. */
export function buildObjectMesh(model: ObjectModel, motions: ObjectMotions, frame: number, vram?: Vram): MeshBatch[] {
  return meshOf(model.polys, posedPoints(model, poseObject(model, motions, frame)), model.colors, vram);
}

/** Triangles with one picture (or none) cut to what they show of it. */
export interface CompactBatch {
  positions: Float32Array;
  colors: Float32Array;
  uvs?: Float32Array;
  picture?: { width: number; height: number; rgba: Uint8Array };
  /** Half transparent (see MeshBatch). */
  blend?: Blend;
  /**
   * Drawn as polished metal: which way the surface looks at each corner. `picture` is then what it
   * mirrors, by where a point looks as seen from the viewer: the middle = straight at them, the edge = sideways.
   */
  normals?: Float32Array;
}

/**
 * The same triangles in few batches: with and without picture, solid and by kind of transparency.
 * An object uses small corners of many 256 × 256 pages; here they share one picture.
 */
export function compactMesh(batches: MeshBatch[]): CompactBatch[] {
  const out: CompactBatch[] = [];
  const join = (of: MeshBatch[], field: 'positions' | 'colors' | 'uvs') => {
    const all = new Float32Array(of.reduce((n, b) => n + b[field]!.length, 0));
    of.reduce((at, b) => { all.set(b[field]!, at); return at + b[field]!.length; }, 0);
    return all;
  };
  for (const blend of [undefined, 0, 1, 2, 3] as const) {
    const mine = batches.filter((b) => b.blend === blend), glass = blend === undefined ? {} : { blend }, flat = mine.filter((b) => !b.page), textured = mine.filter((b) => b.page);
    if (flat.length) out.push({ positions: join(flat, 'positions'), colors: join(flat, 'colors'), ...glass });
    if (!textured.length) continue;
    // Texture coordinates point at the middle of a texel.
    const cuts = textured.map((b) => {
      let [x0, y0, x1, y1] = [255, 255, 0, 0];
      for (let i = 0; i < b.uvs!.length; i += 2) {
        const x = Math.floor(b.uvs![i] * 256), y = Math.floor(b.uvs![i + 1] * 256);
        [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
      }
      return { b, x0, y0, w: x1 - x0 + 1, h: y1 - y0 + 1, x: 0, y: 0 };
    }).sort((a, b) => b.h - a.h);
    // Rows of cuts, the highest first.
    let [x, y, row, height] = [0, 0, 0, 0];
    for (const c of cuts) {
      if (x + c.w > 256) { x = 0; y += row; row = 0; }
      [c.x, c.y] = [x, y];
      x += c.w; row = Math.max(row, c.h); height = y + row;
    }
    const rgba = new Uint8Array(256 * height * 4), uvs = join(cuts.map((c) => c.b), 'uvs');
    let at = 0;
    for (const c of cuts) {
      for (let j = 0; j < c.h; j++) {
        const from = ((c.y0 + j) * 256 + c.x0) * 4;
        rgba.set(c.b.page!.rgba.subarray(from, from + c.w * 4), ((c.y + j) * 256 + c.x) * 4);
      }
      for (const end = at + c.b.uvs!.length; at < end; at += 2) {
        uvs[at] += (c.x - c.x0) / 256;
        uvs[at + 1] = (uvs[at + 1] * 256 - c.y0 + c.y) / height;
      }
    }
    const of = cuts.map((c) => c.b);
    out.push({ positions: join(of, 'positions'), colors: join(of, 'colors'), uvs, picture: { width: 256, height, rgba }, ...glass });
  }
  return out;
}
