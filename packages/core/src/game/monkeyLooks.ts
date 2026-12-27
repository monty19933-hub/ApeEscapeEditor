/**
 * Monkeys as the game draws them (docs/re/level-format.md §6.2). Every room brings its own model
 * (normal, winter jacket, suit, stadium) and motions. The colour of a monkey's clothes, its face and
 * what it carries come from its profile; faces and gear are small models that are always loaded.
 */
import { Level, Vec3 } from '../formats/level.js';
import { MeshBatch, meshOf } from '../formats/levelMesh.js';
import { CompactBatch, ObjectModel, ObjectMotions, PartPose, SmallModel, compactMesh, parseObjectModel, parseSmallModels, poseObject, posedPoints } from '../formats/objectModel.js';
import { Vram } from '../formats/texturePack.js';
import { MonkeyDress, monkeyProfile } from './monkeyDress.js';

/** Archive member with the pictures of the monkeys' clothes, lamp and gear. Always in video memory. */
export const MONKEY_PICTURES_MEMBER = 0x09;
/** Archive member with the monkeys' faces and gear and the pickups (loaded to 0x80103000). */
export const SMALL_MODELS_MEMBER = 0x08;
/** Table of the faces and gear in it. */
const EXTRAS_TABLE = 0xd788;

/** Model for each colour group of a monkey (EXE 0x800AEBF8). */
const FACE = [1, 2, 0, 2, 3, 4, 0];
/** Model for each piece of gear a profile can have (EXE 0x800AEBB4); some have none. */
const GEAR = [5, 7, -1, -1, -1, 6, -1, -1];

/** Which way monkeys look in the editor. In the game it is not in the level's data: they turn to where they want to go. */
export const MONKEY_FACING = 45;

export interface MonkeyMotions extends ObjectMotions {
  /** The game's motion counter for each clip: first and last value, and how many counts one stored frame takes. */
  timing: { first: number; last: number; step: number }[];
}

/** A room's monkey and its first set of motions; undefined for rooms without monkeys. */
export function parseMonkeyModel(level: Level): { model: ObjectModel; motions: MonkeyMotions } | undefined {
  const s = level.sections[8], b = level.bytes;
  if (!s || s.size < 0x28) return undefined;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), u32 = (o: number) => v.getUint32(s.offset + o, true), u16 = (o: number) => v.getUint16(s.offset + o, true);
  const [modelAt, clipsAt, clipsEnd, framesAt, framesEnd] = [0x10, 0x14, 0x1c, 0x20, 0x24].map(u32);
  if (u32(0) !== 0x11 || !(modelAt < clipsAt && clipsAt < clipsEnd && clipsEnd < framesAt && framesAt < framesEnd && framesEnd <= s.size)) return undefined;
  const model = parseObjectModel(b.subarray(s.offset + modelAt, s.offset + clipsAt));
  // A frame: one word unused, the place of the first part, then the turn of every part.
  const per = model.parts.length + 2, count = Math.floor((framesEnd - framesAt) / 4 / per);
  const channels = [{ part: 1, kind: 1, word: 2 }, { part: 1, kind: 2, word: 1 }, ...model.parts.slice(1).map((_, i) => ({ part: i + 2, kind: 1, word: i + 3 }))];
  const clips: ObjectMotions['clips'] = [], timing: MonkeyMotions['timing'] = [];
  for (let o = clipsAt; o < clipsEnd; o += 8) {
    const [first, last, step, stored] = [0, 2, 4, 6].map((k) => u16(o + k));
    timing.push({ first, last, step });
    clips.push({ first: stored, last: stored + Math.max(0, Math.floor((last - first) / (step || 1))) });
  }
  return {
    model,
    motions: {
      clips, timing, channels: channels.map(({ part, kind }) => ({ part, kind })),
      frames: Uint32Array.from({ length: count * channels.length }, (_, i) => u32(framesAt + (Math.floor(i / channels.length) * per + channels[i % channels.length].word) * 4)),
    },
  };
}

/** In the two stadium rooms the "monkey" is Spike's rival Jake, who has a part more and comes with his own face and colours. */
export const isJake = (level: Level): boolean => parseMonkeyModel(level)?.model.parts.length === JAKE_PARTS;
const JAKE_PARTS = 18;

/** The stored frame a monkey rests in until Spike comes near: the start of clip 1. Jake has none there and stands in clip 0. */
export const restingFrame = ({ clips, timing: [, waiting] }: MonkeyMotions): number => clips[waiting && waiting.first <= waiting.last ? 1 : 0]?.first ?? 0;

/** Faces and gear, from SMALL_MODELS_MEMBER. */
export const parseMonkeyExtras = (member: Uint8Array): SmallModel[] => parseSmallModels(member, EXTRAS_TABLE);

/**
 * Monkey `slot` (its profile number) of a room, resting, around its own place; it looks along -Z like
 * objects do. `vram` needs MONKEY_PICTURES_MEMBER besides the room's pictures. `dress`: a copy of it
 * in other clothes or with other gear.
 */
export function monkeyMesh(level: Level, slot: number, extras: SmallModel[], vram: Vram, dress?: MonkeyDress): CompactBatch[] {
  const monkey = parseMonkeyModel(level);
  if (!monkey) return [];
  const { model, motions } = monkey, v = new DataView(monkeyProfile(level, slot, dress).buffer);
  // Added to the number of every colour table, which has rows for the seven groups (64 = one row down).
  const jake = model.parts.length === JAKE_PARTS, shift = jake ? 0 : v.getUint16(0, true), face = jake ? -1 : FACE[shift >> 6] ?? FACE[2];
  const poses = poseObject(model, motions, restingFrame(motions));
  const batches: MeshBatch[] = meshOf(
    model.polys.map((p) => (p.clut === undefined ? p : { ...p, clut: p.clut + shift })), posedPoints(model, poses), model.colors, vram,
  );
  const wear = GEAR.filter((_, k) => v.getUint16(0x1e + k * 8, true) !== 0).concat(face);
  for (const x of wear.flatMap((i) => (extras[i] && poses[extras[i].on - 1] ? [extras[i]] : []))) {
    batches.push(...meshOf(x.polys, x.verts.map((p) => onPart(poses[x.on - 1], p)), x.colors, vram));
  }
  return compactMesh(batches);
}

const onPart = ({ m, t }: PartPose, [x, y, z]: Vec3) => [0, 1, 2].map((r) => m[r * 3] * x + m[r * 3 + 1] * y + m[r * 3 + 2] * z + t[r]) as Vec3;
