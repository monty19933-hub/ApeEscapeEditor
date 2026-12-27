import * as fs from 'node:fs';
import { FORM1_DATA, RAW_SECTOR, USER_OFFSET, regenerate, writeHeader } from './sector.js';

/** Read-only view of a raw 2352-byte/sector single-track BIN. */
export class BinImage {
  readonly fd: number;
  sectorCount: number;

  constructor(readonly path: string, writable = false) {
    this.fd = fs.openSync(path, writable ? 'r+' : 'r');
    const size = fs.fstatSync(this.fd).size;
    if (size % RAW_SECTOR !== 0) throw new Error(`${path}: size ${size} is not a multiple of ${RAW_SECTOR}`);
    this.sectorCount = size / RAW_SECTOR;
  }

  close(): void {
    fs.closeSync(this.fd);
  }

  rawSector(lba: number): Uint8Array {
    if (lba < 0 || lba >= this.sectorCount) throw new RangeError(`LBA ${lba} out of range`);
    const buf = new Uint8Array(RAW_SECTOR);
    fs.readSync(this.fd, buf, 0, RAW_SECTOR, lba * RAW_SECTOR);
    return buf;
  }

  /** Read `count` raw sectors in one call. */
  rawSectors(lba: number, count: number): Uint8Array {
    const buf = new Uint8Array(RAW_SECTOR * count);
    fs.readSync(this.fd, buf, 0, buf.length, lba * RAW_SECTOR);
    return buf;
  }

  /** Form 1 user data (2048 bytes per sector). */
  read(lba: number, size: number): Uint8Array {
    const n = Math.ceil(size / FORM1_DATA);
    const raw = this.rawSectors(lba, n);
    const out = new Uint8Array(n * FORM1_DATA);
    for (let i = 0; i < n; i++) {
      out.set(raw.subarray(i * RAW_SECTOR + USER_OFFSET, i * RAW_SECTOR + USER_OFFSET + FORM1_DATA), i * FORM1_DATA);
    }
    return out.subarray(0, size);
  }
}

/**
 * Writable output image. Created as a copy-on-write clone of the source when
 * the filesystem supports it (APFS), so a 400 MB image costs nothing until
 * sectors are patched. The source is never opened for writing.
 */
export class OutputImage extends BinImage {
  static createFrom(source: string, dest: string): OutputImage {
    fs.copyFileSync(source, dest, fs.constants.COPYFILE_FICLONE);
    fs.chmodSync(dest, 0o644);
    return new OutputImage(dest, true);
  }

  writeRaw(lba: number, raw: Uint8Array): void {
    fs.writeSync(this.fd, raw, 0, RAW_SECTOR, lba * RAW_SECTOR);
    if (lba >= this.sectorCount) this.sectorCount = lba + 1;
  }

  /**
   * Replace the Form 1 user data of existing sectors starting at `lba`,
   * preserving each sector's subheader, then regenerate EDC/ECC.
   * Data shorter than a whole sector is zero-padded.
   */
  writeForm1(lba: number, data: Uint8Array): void {
    const n = Math.ceil(data.length / FORM1_DATA);
    for (let i = 0; i < n; i++) {
      const raw = lba + i < this.sectorCount ? this.rawSector(lba + i) : this.blankSector(lba + i);
      const chunk = new Uint8Array(FORM1_DATA);
      chunk.set(data.subarray(i * FORM1_DATA, (i + 1) * FORM1_DATA));
      raw.set(chunk, USER_OFFSET);
      regenerate(raw);
      this.writeRaw(lba + i, raw);
    }
  }

  /** A data sector (submode 0x08) for appending beyond the original end. */
  blankSector(lba: number): Uint8Array {
    const raw = new Uint8Array(RAW_SECTOR);
    writeHeader(raw, lba);
    raw.set([0, 0, 0x08, 0, 0, 0, 0x08, 0], 0x10);
    regenerate(raw);
    return raw;
  }

  /** Extend the image with blank data sectors up to `count` sectors. */
  extendTo(count: number): void {
    for (let lba = this.sectorCount; lba < count; lba++) this.writeRaw(lba, this.blankSector(lba));
  }
}
