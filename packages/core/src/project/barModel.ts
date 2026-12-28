/** The pole of a bar in the format of the game's rooms (docs/re/level-format.md §4.3): shaded faces without pictures. */
import type { BarShape } from '../game/bars.js';
import { modelFlags } from '../land/mesh.js';

const FACE = 0x10;

export function barModel({ points, faces }: BarShape): Uint8Array {
  const colours = new Map<string, number>();
  const index = (c: number[]) => { const key = c.join(); return colours.get(key) ?? colours.set(key, colours.size).get(key)!; };
  const refs = faces.map((f) => f.c.map(index));
  const vertsAt = 0x18 + colours.size * 4, facesAt = vertsAt + points.length * 8;
  const b = new Uint8Array(facesAt + faces.length * FACE + 8), v = new DataView(b.buffer);
  v.setUint32(0, modelFlags(points), true);
  v.setUint16(4, 1, true);
  v.setUint16(6, 1, true);
  v.setUint32(8, 1, true);
  v.setUint16(0xc, (facesAt + faces.length * FACE) / 4 + 1, true);
  v.setUint16(0xe, colours.size, true);
  v.setUint16(0x10, vertsAt / 4, true);
  v.setUint16(0x12, points.length, true);
  v.setUint16(0x14, facesAt / 4, true);
  v.setUint16(0x16, (faces.length * FACE) / 4, true);
  [...colours.keys()].forEach((c, i) => b.set(c.split(',').map(Number), 0x18 + i * 4));
  points.forEach((p, i) => p.forEach((c, k) => v.setInt16(vertsAt + i * 8 + k * 2, c, true)));
  faces.forEach((f, i) => {
    const at = facesAt + i * FACE;
    v.setUint32(at, 0x38010400, true);
    f.v.forEach((n, k) => { v.setUint16(at + 4 + k * 2, n, true); b[at + 12 + k] = refs[i][k]; });
  });
  return b;
}
