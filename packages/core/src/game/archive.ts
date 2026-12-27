/**
 * KKIIDDZZ archive: HED index of 512 u32 descriptors over DAT(+BNS).
 * See docs/re/00-disc-and-archive.md.
 */
import { BinImage } from '../disc/image.js';

export const HED_LBA = 355;
export const DAT_LBA = 356;
export const HED_ENTRIES = 512;
/** Indices at or above this hold absolute LBAs (FMV streams) rather than DAT-relative offsets. */
export const ABSOLUTE_FIRST = 0x1c0;
export const MAX_SECTORS = 0xfff;
export const MAX_OFFSET = 0xfffff;

export interface MemberExtent {
  index: number;
  /** Absolute LBA on disc. */
  lba: number;
  sectors: number;
}

export class Hed {
  constructor(readonly raw: Uint32Array) {
    if (raw.length !== HED_ENTRIES) throw new Error('HED must have 512 entries');
  }

  static read(img: BinImage): Hed {
    const b = img.read(HED_LBA, 2048);
    const v = new DataView(b.buffer, b.byteOffset, 2048);
    const raw = new Uint32Array(HED_ENTRIES);
    for (let i = 0; i < HED_ENTRIES; i++) raw[i] = v.getUint32(i * 4, true);
    return new Hed(raw);
  }

  clone(): Hed {
    return new Hed(this.raw.slice());
  }

  isPresent(i: number): boolean {
    return this.raw[i] !== 0;
  }

  extent(i: number): MemberExtent {
    const v = this.raw[i];
    const off = v & MAX_OFFSET;
    const sectors = v >>> 20;
    return { index: i, lba: i >= ABSOLUTE_FIRST ? off : DAT_LBA + off, sectors };
  }

  /** Point a member at an absolute LBA with a sector count. */
  set(i: number, lba: number, sectors: number): void {
    const off = i >= ABSOLUTE_FIRST ? lba : lba - DAT_LBA;
    if (off < 0 || off > MAX_OFFSET) throw new RangeError(`member ${hex(i)}: offset ${off} out of range`);
    if (sectors < 1 || sectors > MAX_SECTORS) throw new RangeError(`member ${hex(i)}: ${sectors} sectors exceeds 4095`);
    this.raw[i] = ((sectors << 20) | off) >>> 0;
  }

  members(): MemberExtent[] {
    const out: MemberExtent[] = [];
    for (let i = 0; i < HED_ENTRIES; i++) if (this.raw[i]) out.push(this.extent(i));
    return out;
  }

  toBytes(): Uint8Array {
    const b = new Uint8Array(2048);
    const v = new DataView(b.buffer);
    for (let i = 0; i < HED_ENTRIES; i++) v.setUint32(i * 4, this.raw[i], true);
    return b;
  }
}

export function readMember(img: BinImage, hed: Hed, i: number): Uint8Array {
  const e = hed.extent(i);
  if (!e.sectors) throw new Error(`member ${hex(i)} is empty`);
  return img.read(e.lba, e.sectors * 2048);
}

export const hex = (n: number, w = 0) => '0x' + n.toString(16).padStart(w, '0');
