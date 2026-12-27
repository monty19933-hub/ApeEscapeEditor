/**
 * Area (room) load table in SCUS_944.23. See docs/re/00-disc-and-archive.md.
 */
import { PsxExe } from './exe.js';

export const AREA_TABLE = 0x800a81b0;
export const AREA_COUNT = 0x68;
/** Lowest chain seen (area 1); chains are walked until postprocess == -1. */
export const RECORDS_START = 0x800a71a0;
export const RECORDS_END = 0x800a8190;

export const DEST_CODE = 0x8013d000;
export const DEST_SOUND = 0x80146000;
export const DEST_LEVEL = 0x80154000;

export enum Postprocess {
  None = 0,
  TexturePack = 1,
  SoundBank = 2,
}

export interface LoadRecord {
  /** Address of this record in the EXE (for patching). */
  addr: number;
  member: number;
  postprocess: number;
  dest: number;
}

export interface AreaEntry {
  id: number;
  chainAddr: number;
  info: number;
  records: LoadRecord[];
  /** Member holding this area's level data (last plain load to 0x80154000). */
  levelMember?: number;
  textureMember?: number;
  soundMember?: number;
  codeMember?: number;
}

export function readAreas(exe: PsxExe): AreaEntry[] {
  const out: AreaEntry[] = [];
  for (let id = 0; id < AREA_COUNT; id++) {
    const chainAddr = exe.u32(AREA_TABLE + id * 8);
    const info = exe.u32(AREA_TABLE + id * 8 + 4);
    const records: LoadRecord[] = [];
    if (chainAddr >= RECORDS_START && chainAddr < RECORDS_END) {
      for (let a = chainAddr; a < RECORDS_END; a += 8) {
        const postprocess = exe.i16(a + 2);
        if (postprocess === -1) break;
        records.push({ addr: a, member: exe.u16(a), postprocess, dest: exe.u32(a + 4) });
      }
    }
    const area: AreaEntry = { id, chainAddr, info, records };
    for (const r of records) {
      if (r.postprocess === Postprocess.TexturePack) area.textureMember = r.member;
      else if (r.postprocess >= Postprocess.SoundBank) area.soundMember = r.member;
      else if (r.dest === DEST_CODE) area.codeMember = r.member;
      else if (r.dest === DEST_LEVEL) area.levelMember = r.member;
    }
    out.push(area);
  }
  return out;
}
