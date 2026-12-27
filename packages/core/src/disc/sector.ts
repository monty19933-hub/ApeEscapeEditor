/**
 * CD-ROM XA (Mode 2) raw sector helpers: EDC (CRC32 0xD8018001) and
 * ECC (Reed-Solomon P/Q parity) generation, as used by PlayStation discs.
 *
 * Raw sector layout (2352 bytes):
 *   0x000 sync (12)  0x00C header MSF+mode (4)  0x010 subheader (8: 4 bytes, repeated)
 *   Form 1: 0x018 user data (2048), 0x818 EDC (4), 0x81C ECC P (172), 0x8C8 ECC Q (104)
 *   Form 2: 0x018 user data (2324), 0x92C EDC (4, may be zero)
 */

export const RAW_SECTOR = 2352;
export const FORM1_DATA = 2048;
export const FORM2_DATA = 2324;
export const USER_OFFSET = 24;

const SUBMODE_FORM2 = 0x20;

const eccF = new Uint8Array(256);
const eccB = new Uint8Array(256);
const edcLut = new Uint32Array(256);

for (let i = 0; i < 256; i++) {
  const j = ((i << 1) ^ (i & 0x80 ? 0x11d : 0)) & 0xff;
  eccF[i] = j;
  eccB[i ^ j] = i;
  let edc = i;
  for (let k = 0; k < 8; k++) edc = (edc >>> 1) ^ (edc & 1 ? 0xd8018001 : 0);
  edcLut[i] = edc >>> 0;
}

export function edc(buf: Uint8Array, start: number, length: number): number {
  let e = 0;
  for (let i = start; i < start + length; i++) e = (e >>> 8) ^ edcLut[(e ^ buf[i]) & 0xff];
  return e >>> 0;
}

function eccBlock(
  s: Uint8Array, src: number, majorCount: number, minorCount: number,
  majorMult: number, minorInc: number, dest: number,
): void {
  const size = majorCount * minorCount;
  for (let major = 0; major < majorCount; major++) {
    let index = (major >> 1) * majorMult + (major & 1);
    let a = 0;
    let b = 0;
    for (let minor = 0; minor < minorCount; minor++) {
      const t = s[src + index];
      index += minorInc;
      if (index >= size) index -= size;
      a ^= t;
      b ^= t;
      a = eccF[a];
    }
    a = eccB[eccF[a] ^ b];
    s[dest + major] = a;
    s[dest + major + majorCount] = a ^ b;
  }
}

/** Generate ECC for a Mode 2 Form 1 sector (header address is treated as zero). */
function eccGenerateMode2(s: Uint8Array): void {
  const saved = s.slice(12, 16);
  s.fill(0, 12, 16);
  eccBlock(s, 0x0c, 86, 24, 2, 86, 0x81c);
  eccBlock(s, 0x0c, 52, 43, 86, 88, 0x8c8);
  s.set(saved, 12);
}

export function isForm2(raw: Uint8Array): boolean {
  return (raw[0x12] & SUBMODE_FORM2) !== 0;
}

/**
 * Recompute EDC/ECC for a Mode 2 raw sector in place, honouring Form 1/Form 2
 * from the subheader. For Form 2 sectors whose original EDC was zero, pass
 * keepZeroForm2Edc so the result stays byte-identical to mastering conventions.
 */
export function regenerate(raw: Uint8Array, keepZeroForm2Edc = false): void {
  if (raw.length !== RAW_SECTOR) throw new Error('raw sector must be 2352 bytes');
  if (isForm2(raw)) {
    const hadZero = raw[0x92c] === 0 && raw[0x92d] === 0 && raw[0x92e] === 0 && raw[0x92f] === 0;
    if (keepZeroForm2Edc && hadZero) return;
    const e = edc(raw, 0x10, 0x91c);
    writeU32(raw, 0x92c, e);
  } else {
    const e = edc(raw, 0x10, 0x808);
    writeU32(raw, 0x818, e);
    eccGenerateMode2(raw);
  }
}

function writeU32(b: Uint8Array, o: number, v: number): void {
  b[o] = v & 0xff;
  b[o + 1] = (v >>> 8) & 0xff;
  b[o + 2] = (v >>> 16) & 0xff;
  b[o + 3] = (v >>> 24) & 0xff;
}

const SYNC = [0x00, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x00];

function toBcd(n: number): number {
  return ((Math.floor(n / 10) % 10) << 4) | n % 10;
}

/** Write sync + MSF header (mode 2) for an LBA (data track starting at 00:02:00). */
export function writeHeader(raw: Uint8Array, lba: number): void {
  raw.set(SYNC, 0);
  const abs = lba + 150;
  raw[12] = toBcd(Math.floor(abs / (75 * 60)));
  raw[13] = toBcd(Math.floor(abs / 75) % 60);
  raw[14] = toBcd(abs % 75);
  raw[15] = 2;
}

/**
 * Build a fresh Mode 2 Form 1 data sector. Submode 0x08 = data; set EOR/EOF
 * bits (0x01/0x80) on the final sector of a file as the mastering tool does.
 */
export function makeForm1Sector(lba: number, data: Uint8Array, submode = 0x08, fileNo = 0, channel = 0): Uint8Array {
  const raw = new Uint8Array(RAW_SECTOR);
  writeHeader(raw, lba);
  const sub = [fileNo, channel, submode, 0];
  raw.set(sub, 0x10);
  raw.set(sub, 0x14);
  raw.set(data.subarray(0, FORM1_DATA), USER_OFFSET);
  regenerate(raw);
  return raw;
}
