/**
 * Spike as the game draws him (docs/re/objects.md §2.6), for the places where he arrives. His model,
 * his motions and the small things that hang on him are always loaded.
 */
import { MeshBatch, meshOf } from '../formats/levelMesh.js';
import { CompactBatch, compactMesh, onPart, parseBodyFrames, parseObjectModel, parseSmallModels, poseObject, posedPoints } from '../formats/objectModel.js';
import { Vram } from '../formats/texturePack.js';

/** What of the directory of SMALL_MODELS_MEMBER is his: body, small things, the first set of motions. */
const BODY = 0, THINGS = 1, MOTIONS = 4;
/** What hangs on him when he has nothing in his hands. */
const WORN: number[] = [];

/** `u32 count`, `count × (u16 place in words, u16 kind)`. */
function directory(member: Uint8Array): number[] {
  const v = new DataView(member.buffer, member.byteOffset, member.byteLength);
  return Array.from({ length: v.getUint32(0, true) }, (_, i) => v.getUint16(4 + i * 4, true) * 4);
}

/** Spike standing around his own place; he looks along -Z like objects do. `member`: SMALL_MODELS_MEMBER. */
export function spikeMesh(member: Uint8Array, vram: Vram, worn = WORN, frame = 0): CompactBatch[] {
  const at = directory(member), model = parseObjectModel(member.subarray(at[BODY], at[THINGS]));
  const poses = poseObject(model, { clips: [], ...parseBodyFrames(member.subarray(at[MOTIONS], at[MOTIONS + 1]), model.parts.length) }, frame);
  const batches: MeshBatch[] = meshOf(model.polys, posedPoints(model, poses), model.colors, vram), things = parseSmallModels(member, at[THINGS]);
  for (const x of worn.map((i) => things[i])) batches.push(...meshOf(x.polys, x.verts.map((p) => onPart(poses[x.on - 1], p)), x.colors, vram));
  return compactMesh(batches);
}
