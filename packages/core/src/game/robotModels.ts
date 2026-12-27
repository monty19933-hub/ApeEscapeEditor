/**
 * The models of the hint robots (docs/re/level-format.md §7.3). They are part of the level data:
 * eight words in the geometry header name what a room brings along ({u8 what, u24 word offset}),
 * and the loader (0x80031D5C) hands each to its code. All rooms with talking robots have number 16,
 * all rooms with cookie robots number 17, and every room's copy is the same. A robot whose model is
 * not there stops the game.
 */
import { meshOf } from '../formats/levelMesh.js';
import { CompactBatch, ObjectModel, ObjectMotions, compactMesh, parseFrames, parseObjectModel, poseObject, posedPoints } from '../formats/objectModel.js';
import { Vram } from '../formats/texturePack.js';

const LIST = 0x34;
const PLACES = 8;
const SECTION_GEOMETRY = 3;

/** Model number and size in bytes of robots that talk, and of the cookie barrel. */
const TALKS = { id: 16, size: 0x1620 };
const GIVES = { id: 17, size: 0xae8 };
/** Rooms the models are taken from: Fossil Field, and the first room of Thick Jungle with a cookie robot. */
export const ROBOT_MODEL_ROOMS = [0x01, 0x09];

/** The model a robot of a kind (record +0x0A) needs. */
export const robotModelId = (kind: number) => (kind === 2 ? GIVES.id : TALKS.id);

interface LevelData { bytes: Uint8Array; sections: { offset: number }[] }
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

/** File offset of the list word that names a model, or of the first free one (id 0); -1 = none. */
export function robotModelWord(level: LevelData, id: number): number {
  const at = level.sections[SECTION_GEOMETRY].offset + LIST;
  for (let i = 0; i < PLACES; i++) if (level.bytes[at + i * 4] === id) return at + i * 4;
  return -1;
}

/** Both models, by number. `rooms`: the levels of ROBOT_MODEL_ROOMS. */
export function readRobotModels(rooms: LevelData[]): Map<number, Uint8Array> {
  const out = new Map<number, Uint8Array>();
  for (const { id, size } of [TALKS, GIVES]) {
    for (const r of rooms) {
      const word = robotModelWord(r, id);
      if (word < 0) continue;
      const from = r.sections[SECTION_GEOMETRY].offset + (view(r.bytes).getUint32(word, true) >>> 8) * 4;
      out.set(id, r.bytes.slice(from, from + size));
      break;
    }
  }
  return out;
}

/** One of the models, taken apart (0x8007163C): `u16 ?, ?, model, ?, motion, ?`, offsets in words. */
export function parseRobotModel(b: Uint8Array): { model: ObjectModel; motions: ObjectMotions } {
  const v = view(b), at = (o: number) => v.getUint16(o, true) * 4;
  return { model: parseObjectModel(b.subarray(at(4))), motions: { clips: [], ...parseFrames(b.subarray(at(8))) } };
}

/** A waiting robot around its own place; it looks along -Z like objects do. Secret tips use the next row of colour tables (blue). */
export function robotMesh(kind: number, models: Map<number, Uint8Array>, vram: Vram): CompactBatch[] {
  const { model, motions } = parseRobotModel(models.get(robotModelId(kind))!), shift = kind === 1 ? 0x40 : 0;
  return compactMesh(meshOf(model.polys.map((p) => (p.clut === undefined ? p : { ...p, clut: p.clut + shift })), posedPoints(model, poseObject(model, motions, 0)), model.colors, vram));
}
