/**
 * Textures the game moves around in video memory while a room is played (water, lava, screens):
 * geometry record type 0x20, a list of 16-byte entries. Run once by 0x800690E8 when the room
 * starts and every frame by 0x800691F8 (docs/re/import.md §1.1).
 */
import { Level } from './level.js';
import { PackRecord, Vram } from './texturePack.js';

export interface TextureMove {
  /** 1 = copy every so many frames, 2 = scroll up or down, 3 = copy from the picture on screen. */
  kind: number;
  /** For kind 1: only once, when the room starts. */
  once: boolean;
  from: { x: number; y: number };
  to: { x: number; y: number };
  w: number;
  h: number;
  /** Where the entry stands in the level data. */
  offset: number;
}
/** Size of an entry; the list ends with a zero in place of the next kind. */
export const MOVE_SIZE = 16;

/** Eight words for typed records in the geometry section, and the type of this list. */
export const MOVES_RECORDS = 0x34;
export const MOVES_TYPE = 0x20;

export function textureMoves(level: Level): TextureMove[] {
  const b = level.bytes, v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const s4 = level.sections[3].offset;
  const out: TextureMove[] = [];
  for (let i = 0; i < 8; i++) {
    const word = v.getUint32(s4 + MOVES_RECORDS + i * 4, true);
    if ((word & 0xff) !== MOVES_TYPE) continue;
    for (let p = s4 + (word >>> 8) * 4; b[p]; p += MOVE_SIZE) {
      out.push({
        kind: b[p], once: b[p] === 1 && b[p + 1] === 1,
        from: { x: v.getUint16(p + 4, true), y: v.getUint16(p + 6, true) },
        to: { x: v.getUint16(p + 8, true), y: v.getUint16(p + 10, true) },
        w: b[p + 12], h: b[p + 13], offset: p,
      });
    }
  }
  return out;
}

/** Video memory as it is when the room starts: its pack, then the copies the game makes at once. */
export function uploadedVram(level: Level, records: PackRecord[]): Vram {
  const vram = new Vram();
  vram.uploadPack(records);
  for (const m of textureMoves(level)) {
    if (m.kind !== 2 && !m.once) continue;
    const data = new Uint16Array(m.w * m.h);
    for (let j = 0; j < m.h; j++) for (let i = 0; i < m.w; i++) data[j * m.w + i] = vram.words[((m.from.y + j) & 511) * 1024 + ((m.from.x + i) & 1023)];
    vram.upload({ ...m.to, w: m.w, h: m.h, data });
  }
  return vram;
}
