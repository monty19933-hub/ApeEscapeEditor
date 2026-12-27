/**
 * How objects stand in their room before Spike comes close: size, motion, height and direction.
 * The object records do not say; each type's program decides. Read from the running game
 * (docs/re/objects.md §2.5) in all 78 rooms with objects.
 */
import { Level, Vec3 } from '../formats/level.js';
import { CompactBatch, buildObjectMesh, compactMesh, parseObjectModel, parseObjectMotions } from '../formats/objectModel.js';
import { Vram } from '../formats/texturePack.js';
import { objectBytes } from '../project/importAssets.js';

/** Size factor, 10 = as modelled (obj+0xC8). Types that wait unseen at size 0 have the size they appear in. */
const SIZE: Record<number, number> = {
  0x00: 30, 0x02: 5, 0x09: 7, 0x11: 25, 0x14: 6, 0x15: 25, 0x16: 5, 0x1a: 16, 0x1e: 15, 0x1f: 15, 0x20: 16, 0x24: 5, 0x26: 14, 0x27: 4,
  0x28: 14, 0x38: 6, 0x3c: 11, 0x3e: 4, 0x41: 16, 0x46: 7, 0x47: 6, 0x48: 13, 0x49: 5, 0x4a: 6, 0x4c: 13, 0x52: 27, 0x56: 15, 0x57: 8,
  0x5f: 5, 0x60: 5, 0x67: 16, 0x68: 12, 0x6a: 12, 0x6b: 12, 0x6c: 15, 0x6f: 4, 0x70: 15, 0x71: 12,
};

/**
 * Motion it rests in, if not the first one, and the frame of it to show, if not the first one (some
 * grow from nothing). Three robots (0x05, 0x21, 0x31) lie folded up and snowmen (0x38) hide in the
 * snow until Spike comes; they are shown standing, or nobody would know them.
 */
const MOTION: Record<number, [clip: number, frame?: number]> = {
  0x02: [2], 0x09: [4], 0x18: [0, 20], 0x26: [1, 20], 0x28: [1, 20], 0x37: [2], 0x38: [3], 0x3c: [3], 0x3f: [9], 0x47: [1], 0x4e: [4], 0x55: [2], 0x6f: [2],
};

/** Height above the place in its record, where that is the same in every room. */
const UP: Record<number, number> = {
  0x06: 420, 0x0d: 200, 0x10: 200, 0x13: 200, 0x4b: 200, 0x4d: 200, 0x0f: -256, 0x47: -50, 0x52: 128, 0x59: 215, 0x5b: 215, 0x5c: 215, 0x5e: 215, 0x5f: 300,
};

/** The direction most objects start in: diagonal, towards +X +Z. */
const FACING = 45;

/** Things that stand still in a direction (and at a height) of their own: room, then record → degrees, height. */
const STANDS: Record<number, Record<number, [number, number?]>> = {
  0x06: { 0: [329], 1: [220], 2: [140] }, 0x07: { 0: [0] }, 0x09: { 0: [225] }, 0x0d: { 14: [86], 15: [180] },
  0x0e: { 0: [180], 1: [180], 2: [180], 3: [0], 4: [0], 5: [180, 170], 6: [180, 730], 7: [180, 450], 8: [180, 1010] },
  0x17: { 0: [121], 2: [121, 159] }, 0x18: { 0: [180] }, 0x1b: { 6: [180, -1305] }, 0x1d: { 0: [180], 1: [90], 2: [0], 3: [270] },
  0x1f: { 0: [270], 1: [270], 2: [270] }, 0x23: { 0: [27] }, 0x30: { 3: [180], 8: [180], 9: [177], 10: [181] }, 0x32: { 2: [0] },
  0x38: { 0: [90] }, 0x3d: { 0: [266] }, 0x3e: { 0: [180] }, 0x47: { 0: [180], 4: [212] }, 0x4b: { 4: [227] },
  0x4c: { 0: [90], 3: [180], 4: [270], 5: [270], 6: [0], 7: [0], 8: [0] }, 0x53: { 9: [180] },
};

export interface ObjectStand {
  /** Direction it looks in, in degrees: 0 = +Z, 90 = +X. */
  facing: number;
  /** Height of the model above the place in the record (game units). */
  up: number;
}

/** How an object stands; `at` = room and record number, for objects of the original game. */
export function objectStand(type: number, at?: { area: number; index: number }): ObjectStand {
  const own = at && STANDS[at.area]?.[at.index];
  return { facing: own?.[0] ?? FACING, up: own?.[1] ?? UP[type] ?? 0 };
}

/** These take the model of 0x69 when they appear. */
const drawnAs = (level: Level, type: number) => ((type === 0x67 || type === 0x68) && level.objects.some((o) => o.type === 0x69) ? 0x69 : type);

/**
 * An object of a room as the game shows it at rest, around its own place. It looks along -Z;
 * the game turns it so that this points where it faces. `vram` needs the pictures that are
 * always loaded (ALWAYS_LOADED_MEMBER) as well as the room's.
 */
export function objectMesh(level: Level, type: number, vram: Vram): CompactBatch[] {
  const o = objectBytes(level, drawnAs(level, type));
  if (!o) return [];
  const motions = parseObjectMotions(o.anim), size = (SIZE[type] ?? 10) / 10;
  const [clip, frame = 0] = MOTION[type] ?? [0];
  const first = (motions.clips[clip] ?? motions.clips[0])?.first ?? 0;
  const mesh = compactMesh(buildObjectMesh(parseObjectModel(o.model), motions, first + frame, vram));
  for (const b of mesh) for (let i = 0; i < b.positions.length; i++) b.positions[i] *= size;
  return mesh;
}

/** A point of an object's mesh, turned the way the game does it (0x80014804). */
export function facingPoint([x, y, z]: Vec3, facing: number): Vec3 {
  const a = facing * Math.PI / 180, dx = Math.sin(a), dz = Math.cos(a);
  return [-dz * x - dx * z, y, dx * x - dz * z];
}

/** Pictures the game keeps in video memory all the time (EXE 0x800A7170); objects use them besides the room's own. */
export const ALWAYS_LOADED_MEMBER = 0x04;
