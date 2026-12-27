/**
 * Pickups as the game draws them (docs/re/objects.md §1.1). Their models are always loaded. Chips
 * and coins have no picture of their own: they mirror one (0x80016D60, 0x8001CE54).
 */
import { Vec3 } from '../formats/level.js';
import { meshOf } from '../formats/levelMesh.js';
import { CompactBatch, SmallModel, compactMesh, parseSmallModels } from '../formats/objectModel.js';
import { Vram } from '../formats/texturePack.js';

/** Table of the pickups' models in SMALL_MODELS_MEMBER. */
const PICKUPS_TABLE = 0x8e18;
/** Model of each type of pickup (0x80084388), and the ones that shine. */
const MODEL: Record<number, number> = { 1: 14, 2: 17, 3: 15, 4: 13, 5: 16 };
const SHINY = new Set([13, 15, 16]);

/** The picture that chips and coins mirror: 64 × 64 texels at the start of this page. */
const MIRROR = { tpage: 0x3d, clut: 0x7037, size: 64 };
/** Width and height of the picture made from it. */
const BALL = 128;

export const parsePickupModels = (member: Uint8Array): SmallModel[] => parseSmallModels(member, PICKUPS_TABLE, SHINY);

/** A pickup around its own place. `vram` needs the pictures that are always loaded. */
export function pickupMesh(type: number, models: SmallModel[], vram: Vram): CompactBatch[] {
  const m = models[MODEL[type]];
  if (!m) return [];
  if (!m.normals) return compactMesh(meshOf(m.polys, m.verts, m.colors, vram));
  // Counter-clockwise from the side that is seen; the game has it the other way round.
  const corners = m.polys.flatMap(({ v }) => (v.length === 4 ? [v[0], v[2], v[1], v[1], v[2], v[3]] : [v[0], v[2], v[1]]));
  const flat = (of: Vec3[], scale = 1) => new Float32Array(corners.flatMap((i) => of[i].map((x) => x * scale)));
  const positions = flat(m.verts);
  return [{ positions, colors: new Float32Array(positions.length).fill(1), normals: flat(m.normals, 1 / 4096), picture: mirrored(vram), semi: false }];
}

/**
 * What a polished ball mirrors, seen from the front. The game looks up a point at 31 ± 40 · sideways ·
 * towards the viewer, so the mirrored picture runs back to its middle at the edge of the ball. The first
 * row is what looks down.
 */
function mirrored(vram: Vram): NonNullable<CompactBatch['picture']> {
  const page = vram.decodePage(MIRROR.tpage, MIRROR.clut), rgba = new Uint8Array(BALL * BALL * 4);
  const texel = (n: number, towards: number) => Math.min(MIRROR.size - 1, Math.max(0, 31 + Math.floor(40 * n * towards)));
  for (let j = 0; j < BALL; j++) {
    for (let i = 0; i < BALL; i++) {
      const right = (i + 0.5) / BALL * 2 - 1, up = (j + 0.5) / BALL * 2 - 1, towards = Math.sqrt(Math.max(0, 1 - right * right - up * up));
      const from = (texel(up, towards) * 256 + texel(right, towards)) * 4;
      rgba.set(page.subarray(from, from + 3), (j * BALL + i) * 4);
      rgba[(j * BALL + i) * 4 + 3] = 255;
    }
  }
  return { width: BALL, height: BALL, rgba };
}
