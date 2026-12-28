/**
 * Texture packs: chains of TIM-like records uploaded to VRAM by 0x80068D10.
 * Port of research/textures.py (decoder). See docs/re/textures.md.
 */
export const MAGIC_TIM = 0x10;
export const MAGIC_RLE1 = 0x10010;
export const MAGIC_RLE2 = 0x20010;

export interface VramBlock {
  x: number;
  y: number;
  w: number; // in 16-bit units
  h: number;
  /** Decoded 16-bit words (w*h). */
  data: Uint16Array;
}

export interface PackRecord {
  offset: number;
  magic: number;
  flags: number;
  pmode: number;
  clut?: VramBlock;
  image: VramBlock;
  /** The record's bytes as stored on disc (verbatim copy when unchanged). */
  original: Uint8Array;
  /** Bytes an RLE1 stream read past its own block (original tool quirk); they belong to the next record. */
  overrun: Uint8Array;
}

export interface ParsedPack {
  records: PackRecord[];
  /** Offset of the first non-record word (chain terminator). */
  end: number;
}

const rd = (d: Uint8Array) => new DataView(d.buffer, d.byteOffset, d.byteLength);

function nibblesToWords(nib: number[], size: number): Uint16Array {
  const out = new Uint8Array(size);
  const n = Math.min(nib.length, size * 2);
  for (let k = 0; k + 1 < n; k += 2) out[k >> 1] = (nib[k] << 4) | nib[k + 1];
  if (n & 1) out[n >> 1] = nib[n - 1] << 4;
  return new Uint16Array(out.buffer, 0, size >> 1);
}

/** 0x80068F0C: byte = (value << 4) | (count - 1). */
function rle1(src: Uint8Array, at: number, size: number): [Uint16Array, number] {
  const nib: number[] = [];
  let i = at;
  while (nib.length < size * 2 && i < src.length) {
    const b = src[i++];
    for (let k = 0; k <= (b & 15); k++) nib.push(b >> 4);
  }
  return [nibblesToWords(nib, size), i - at];
}

/** 0x80068FBC: differing nibbles = literal pair; equal = run of next+2. */
function rle2(src: Uint8Array, at: number, size: number): [Uint16Array, number] {
  const nib: number[] = [];
  let i = at;
  while (nib.length < size * 2 && i < src.length) {
    const b = src[i++];
    const hi = b >> 4, lo = b & 15;
    if (hi !== lo) nib.push(hi, lo);
    else {
      const n = src[i++] + 2;
      for (let k = 0; k < n; k++) nib.push(hi);
    }
  }
  return [nibblesToWords(nib, size), i - at];
}

export function parsePack(d: Uint8Array): PackRecord[] {
  return parsePackFull(d).records;
}

export function parsePackFull(d: Uint8Array): ParsedPack {
  const v = rd(d);
  const out: PackRecord[] = [];
  let p = 0;
  const block = (at: number) => ({
    len: v.getUint32(at, true), x: v.getUint16(at + 4, true), y: v.getUint16(at + 6, true),
    w: v.getUint16(at + 8, true), h: v.getUint16(at + 10, true),
  });
  while (p + 8 <= d.length) {
    const magic = v.getUint32(p, true);
    if (magic !== MAGIC_TIM && magic !== MAGIC_RLE1 && magic !== MAGIC_RLE2) break;
    const flags = v.getUint32(p + 4, true);
    const pmode = flags & 15;
    const ok = magic === MAGIC_TIM ? [2, 8, 9].includes(pmode) : pmode === 8;
    if (!ok) break;
    const start = p;
    p += 8;
    let clut: VramBlock | undefined;
    if (pmode & 8) {
      const b = block(p);
      const data = new Uint16Array(b.w * b.h);
      for (let i = 0; i < data.length; i++) data[i] = v.getUint16(p + 12 + i * 2, true);
      clut = { x: b.x, y: b.y, w: b.w, h: b.h, data };
      p += b.len & ~3;
    }
    const b = block(p);
    const size = b.w * b.h * 2;
    let data: Uint16Array;
    let used = 0;
    if (magic === MAGIC_TIM) {
      data = new Uint16Array(b.w * b.h);
      for (let i = 0; i < data.length; i++) data[i] = v.getUint16(p + 12 + i * 2, true);
    } else {
      [data, used] = (magic === MAGIC_RLE1 ? rle1 : rle2)(d, p + 12, size);
    }
    p += b.len & ~3;
    const over = Math.max(0, used - (b.len - 12));
    out.push({
      offset: start, magic, flags, pmode, clut, image: { x: b.x, y: b.y, w: b.w, h: b.h, data },
      original: d.slice(start, p), overrun: d.slice(p, p + over),
    });
  }
  return { records: out, end: p };
}

// ---------------------------------------------------------------- encoding

function wordsToNibbles(data: Uint16Array): number[] {
  const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  const out = new Array<number>(bytes.length * 2);
  for (let i = 0; i < bytes.length; i++) {
    out[i * 2] = bytes[i] >> 4;
    out[i * 2 + 1] = bytes[i] & 15;
  }
  return out;
}

export function rle1Encode(data: Uint16Array): Uint8Array {
  const nib = wordsToNibbles(data);
  const out: number[] = [];
  let k = 0;
  while (k < nib.length) {
    let j = k;
    while (j < nib.length && nib[j] === nib[k]) j++;
    let r = j - k;
    while (r) {
      const c = Math.min(r, 16);
      out.push((nib[k] << 4) | (c - 1));
      r -= c;
    }
    k = j;
  }
  return Uint8Array.from(out);
}

/**
 * Reproduces the original tool byte for byte (verified on every pack on the
 * disc by research/textures.py): a run never absorbs the final nibble unless
 * it is exactly 2 long, and a lone final nibble v is emitted as the literal
 * pair (v, v+1) whose second nibble lands past the buffer end.
 */
export function rle2Encode(data: Uint16Array): Uint8Array {
  const nib = wordsToNibbles(data);
  const out: number[] = [];
  const N = nib.length;
  let k = 0;
  while (k < N) {
    const v = nib[k];
    if (k + 1 < N && nib[k + 1] === v) {
      let c = 2;
      while (k + c < N - 1 && nib[k + c] === v && c < 257) c++;
      out.push(v * 0x11, c - 2);
      k += c;
    } else {
      const nxt = k + 1 < N ? nib[k + 1] : (v + 1) & 15;
      out.push((v << 4) | nxt);
      k += 2;
    }
  }
  return Uint8Array.from(out);
}

function blockBytes(len: number, b: VramBlock, payload: Uint8Array): Uint8Array {
  const pad = (-len) & 3;
  const out = new Uint8Array(12 + payload.length + pad);
  const v = rd(out);
  v.setUint32(0, len + pad, true);
  v.setUint16(4, b.x, true);
  v.setUint16(6, b.y, true);
  v.setUint16(8, b.w, true);
  v.setUint16(10, b.h, true);
  out.set(payload, 12);
  return out;
}

const wordBytes = (w: Uint16Array) => {
  const out = new Uint8Array(w.length * 2);
  const v = rd(out);
  for (let i = 0; i < w.length; i++) v.setUint16(i * 2, w[i], true);
  return out;
};

/** Serialize one record, re-encoding RLE images from `image.data`. */
export function buildRecord(r: PackRecord): Uint8Array {
  const parts: Uint8Array[] = [];
  const head = new Uint8Array(8);
  rd(head).setUint32(0, r.magic, true);
  rd(head).setUint32(4, r.flags, true);
  parts.push(head);
  if (r.flags & 8 && r.clut) parts.push(blockBytes(12 + r.clut.data.length * 2, r.clut, wordBytes(r.clut.data)));
  const payload = r.magic === MAGIC_TIM ? wordBytes(r.image.data) : r.magic === MAGIC_RLE1 ? rle1Encode(r.image.data) : rle2Encode(r.image.data);
  parts.push(blockBytes(12 + payload.length, r.image, payload));
  return concat(parts);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function sameWords(a: Uint16Array, b: Uint16Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** True when a record's decoded content equals its on-disc original. */
export function recordUnchanged(r: PackRecord, orig: PackRecord): boolean {
  if (r.magic !== orig.magic || r.flags !== orig.flags) return false;
  if (!!r.clut !== !!orig.clut) return false;
  if (r.clut && orig.clut && !(r.clut.x === orig.clut.x && r.clut.y === orig.clut.y && r.clut.w === orig.clut.w && r.clut.h === orig.clut.h && sameWords(r.clut.data, orig.clut.data))) return false;
  const i = r.image, o = orig.image;
  return i.x === o.x && i.y === o.y && i.w === o.w && i.h === o.h && sameWords(i.data, o.data);
}

/**
 * Re-serialize a pack into a member of the original size. Unchanged records
 * are copied verbatim (byte-identical rebuild); changed ones are re-encoded.
 * A verbatim RLE1 record whose stream overruns into the next record is
 * re-encoded when the bytes that follow it changed. `maxBytes`: how far the pack may grow.
 */
export function rebuildPack(original: Uint8Array, records: PackRecord[], maxBytes = original.length): Uint8Array {
  const parsed = parsePackFull(original);
  const tail = original.subarray(parsed.end);
  const byOffset = new Map(parsed.records.map((r) => [r.offset, r]));
  const recs = records.map((r) => {
    const o = byOffset.get(r.offset);
    return o && recordUnchanged(r, o) ? o.original : buildRecord(r);
  });
  const verbatim = records.map((r, n) => recs[n] === byOffset.get(r.offset)?.original);
  for (;;) {
    let out = concat([...recs, tail]);
    if (out.length < original.length) {
      const grown = new Uint8Array(original.length);
      grown.set(out);
      out = grown;
    }
    let pos = 0;
    let redo = false;
    records.forEach((r, n) => {
      pos += recs[n].length;
      const o = byOffset.get(r.offset);
      if (verbatim[n] && o && o.overrun.length) {
        const follow = out.subarray(pos, pos + o.overrun.length);
        if (Buffer.compare(Buffer.from(follow), Buffer.from(o.overrun)) !== 0) {
          recs[n] = buildRecord(r);
          verbatim[n] = false;
          redo = true;
        }
      }
    });
    if (redo) continue;
    if (out.length > original.length) {
      let trimmed = out.length;
      while (trimmed > 0 && out[trimmed - 1] === 0) trimmed--;
      if (trimmed + 4 > Math.max(maxBytes, original.length)) throw new Error(`The textures of this room need ${Math.ceil(trimmed / 1024)} KB, and only ${Math.floor(Math.max(maxBytes, original.length) / 1024)} KB can be loaded.`);
      const sized = new Uint8Array(Math.max(original.length, Math.ceil((trimmed + 4) / 2048) * 2048));
      sized.set(out.subarray(0, Math.min(out.length, sized.length)));
      out = sized;
    }
    return out;
  }
}

/** RGBA (8-bit) view of one record using CLUT row `row`. Colour 0x0000 is transparent. */
export function recordRgba(r: PackRecord, row = 0): { w: number; h: number; rgba: Uint8Array } {
  const i = r.image;
  const depth = r.pmode & 3;
  const w = depth === 2 ? i.w : depth === 1 ? i.w * 2 : i.w * 4;
  const rgba = new Uint8Array(w * i.h * 4);
  const pal = r.clut ? r.clut.data.subarray(Math.min(row, r.clut.h - 1) * r.clut.w, Math.min(row, r.clut.h - 1) * r.clut.w + r.clut.w) : undefined;
  for (let y = 0; y < i.h; y++) {
    for (let x = 0; x < w; x++) {
      let c: number;
      if (depth === 2) c = i.data[y * i.w + x];
      else if (depth === 1) c = pal![(i.data[y * i.w + (x >> 1)] >> ((x & 1) * 8)) & 255];
      else c = pal![(i.data[y * i.w + (x >> 2)] >> ((x & 3) * 4)) & 15];
      const o = (y * w + x) * 4;
      const rr = (c & 31) << 3, g = ((c >> 5) & 31) << 3, b = ((c >> 10) & 31) << 3;
      rgba[o] = rr | (rr >> 5);
      rgba[o + 1] = g | (g >> 5);
      rgba[o + 2] = b | (b >> 5);
      rgba[o + 3] = c === 0 ? 0 : 255;
    }
  }
  return { w, h: i.h, rgba };
}

const to555 = (r: number, g: number, b: number) => (r >> 3) | ((g >> 3) << 5) | ((b >> 3) << 10);
const from555 = (c: number): [number, number, number] => [(c & 31) << 3, ((c >> 5) & 31) << 3, ((c >> 10) & 31) << 3];

/**
 * Median-cut quantization to at most `n` colours (15-bit). Reserves one entry
 * for transparency when the image has alpha-0 pixels.
 */
export function quantize(rgba: Uint8Array, n: number): { palette: Uint16Array; indices: Uint8Array } {
  const count = rgba.length / 4;
  let hasAlpha = false;
  const px: number[] = [];
  for (let k = 0; k < count; k++) {
    if (rgba[k * 4 + 3] === 0) hasAlpha = true;
    else px.push(k);
  }
  const limit = n - (hasAlpha ? 1 : 0);
  // Unique 15-bit colours first; only cut when there are more than fit.
  const uniq = new Map<number, number[]>();
  for (const k of px) {
    const c = to555(rgba[k * 4], rgba[k * 4 + 1], rgba[k * 4 + 2]) || 0x8000;
    const arr = uniq.get(c);
    if (arr) arr.push(k);
    else uniq.set(c, [k]);
  }
  let boxes: number[][] = [[...uniq.keys()]];
  while (boxes.length < limit) {
    boxes.sort((a, b) => b.length - a.length);
    const box = boxes.shift()!;
    if (box.length < 2) {
      boxes.unshift(box);
      break;
    }
    const ch = [0, 1, 2].map((c) => {
      const vals = box.map((v) => (v >> (5 * c)) & 31);
      return Math.max(...vals) - Math.min(...vals);
    });
    const axis = ch.indexOf(Math.max(...ch));
    box.sort((a, b) => ((a >> (5 * axis)) & 31) - ((b >> (5 * axis)) & 31));
    const mid = box.length >> 1;
    boxes.push(box.slice(0, mid), box.slice(mid));
  }
  const palette: number[] = hasAlpha ? [0] : [];
  for (const box of boxes) {
    let r = 0, g = 0, b = 0, w = 0;
    for (const c of box) {
      const m = uniq.get(c)!.length;
      r += (c & 31) * m; g += ((c >> 5) & 31) * m; b += ((c >> 10) & 31) * m; w += m;
    }
    const avg = (Math.round(r / w) & 31) | ((Math.round(g / w) & 31) << 5) | ((Math.round(b / w) & 31) << 10);
    palette.push(avg || 0x8000);
  }
  while (palette.length < n) palette.push(0);
  const palRgb = palette.map(from555);
  const indices = new Uint8Array(count);
  const cache = new Map<number, number>();
  for (let k = 0; k < count; k++) {
    if (rgba[k * 4 + 3] === 0) { indices[k] = 0; continue; }
    const c = to555(rgba[k * 4], rgba[k * 4 + 1], rgba[k * 4 + 2]);
    let best = cache.get(c);
    if (best === undefined) {
      const [pr, pg, pb] = from555(c);
      let bestD = Infinity;
      best = 0;
      for (let j = hasAlpha ? 1 : 0; j < palette.length; j++) {
        if (palette[j] === 0 && j >= boxes.length + (hasAlpha ? 1 : 0)) break;
        const [qr, qg, qb] = palRgb[j];
        const d = (pr - qr) ** 2 + (pg - qg) ** 2 + (pb - qb) ** 2;
        if (d < bestD) { bestD = d; best = j; }
      }
      cache.set(c, best);
    }
    indices[k] = best;
  }
  return { palette: Uint16Array.from(palette), indices };
}

/**
 * Replace a record's pixels from RGBA of its decoded size. Paletted records get a
 * new palette fitted to the image (16 or 256 colours) in their existing CLUT slot;
 * alpha 0 becomes the transparent colour 0x0000.
 */
export function setRecordFromRgba(r: PackRecord, rgba: Uint8Array): void {
  const i = r.image;
  const depth = r.pmode & 3;
  const w = depth === 2 ? i.w : depth === 1 ? i.w * 2 : i.w * 4;
  if (rgba.length !== w * i.h * 4) throw new Error(`Image must be ${w}×${i.h} pixels for this texture.`);
  if (depth === 2) {
    const px = new Uint16Array(w * i.h);
    for (let k = 0; k < px.length; k++) {
      const a = rgba[k * 4 + 3];
      let c = a === 0 ? 0 : to555(rgba[k * 4], rgba[k * 4 + 1], rgba[k * 4 + 2]);
      if (a !== 0 && c === 0) c = 0x8000; // opaque black needs the STP bit
      px[k] = c;
    }
    i.data = px;
    return;
  }
  const clut = r.clut!;
  const n = depth === 0 ? 16 : 256;
  const { palette, indices } = quantize(rgba, Math.min(n, clut.w));
  // Only the first CLUT row is used by the record; keep any other rows.
  clut.data.set(palette.subarray(0, clut.w), 0);
  const data = new Uint16Array(i.w * i.h);
  if (depth === 0) {
    for (let k = 0; k < indices.length; k += 4) data[k >> 2] = indices[k] | (indices[k + 1] << 4) | (indices[k + 2] << 8) | (indices[k + 3] << 12);
  } else {
    for (let k = 0; k < indices.length; k += 2) data[k >> 1] = indices[k] | (indices[k + 1] << 8);
  }
  i.data = data;
}

/** 1024x512 16-bit VRAM image. */
export class Vram {
  readonly words = new Uint16Array(1024 * 512);

  upload(b: VramBlock): void {
    for (let j = 0; j < b.h; j++) {
      const y = (b.y + j) & 511;
      for (let i = 0; i < b.w; i++) this.words[y * 1024 + ((b.x + i) & 1023)] = b.data[j * b.w + i];
    }
  }

  uploadPack(records: PackRecord[]): void {
    for (const r of records) {
      if (r.clut) this.upload(r.clut);
      this.upload(r.image);
    }
  }

  /**
   * Decode a 256x256 texture page window to RGBA using a CLUT.
   * tpage: x=(tp&15)*64, y=((tp>>4)&1)*256, depth=(tp>>7)&3. clut: x=(c&63)*16, y=c>>6.
   * Colour 0x0000 is transparent (alpha 0), as on the PS1 GPU. On half-transparent polygons only
   * the colours with the top bit set are glass: `part` gives just those, or just the solid rest.
   */
  decodePage(tpage: number, clut: number, part?: 'glass' | 'solid'): Uint8Array {
    const px = (tpage & 15) * 64, py = ((tpage >> 4) & 1) * 256, depth = (tpage >> 7) & 3;
    const cx = (clut & 63) * 16, cy = (clut >> 6) & 511;
    const out = new Uint8Array(256 * 256 * 4);
    const w = this.words;
    for (let v = 0; v < 256; v++) {
      const row = ((py + v) & 511) * 1024;
      for (let u = 0; u < 256; u++) {
        let c: number;
        if (depth === 0) {
          const word = w[row + ((px + (u >> 2)) & 1023)];
          c = w[cy * 1024 + ((cx + ((word >> ((u & 3) * 4)) & 15)) & 1023)];
        } else if (depth === 1) {
          const word = w[row + ((px + (u >> 1)) & 1023)];
          c = w[cy * 1024 + ((cx + ((word >> ((u & 1) * 8)) & 255)) & 1023)];
        } else {
          c = w[row + ((px + u) & 1023)];
        }
        const o = (v * 256 + u) * 4;
        const r = (c & 31) << 3, g = ((c >> 5) & 31) << 3, b = ((c >> 10) & 31) << 3;
        out[o] = r | (r >> 5);
        out[o + 1] = g | (g >> 5);
        out[o + 2] = b | (b >> 5);
        out[o + 3] = c === 0 || (part && (part === 'glass') !== c >= 0x8000) ? 0 : 255;
      }
    }
    return out;
  }
}
