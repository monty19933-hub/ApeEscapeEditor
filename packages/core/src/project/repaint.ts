/**
 * New colours for a room whose land stays (docs/re/land.md §5): the pictures keep their pattern, and their
 * palettes take the colours of one of the styles of random land. What characters and things wear is left alone.
 */
import { type Level, parseLevel } from '../formats/level.js';
import { Vram, parsePack, rebuildPack } from '../formats/texturePack.js';
import { textureMoves, uploadedVram } from '../formats/textureMoves.js';
import type { PictureOf } from '../land/look.js';
import { themeLook } from '../land/themes.js';
import { WORLDS } from '../land/worlds.js';
import { type AssetRoom, PACK_MAX_BYTES, groundTiles, modelExtent, objectBytes, objectModelPolys, ownMemory, skyPieces, texRef, tileClut, walkPolys } from './importAssets.js';

type RGB = [number, number, number];
export interface RoomColours { ground: RGB; second: RGB; wall: RGB; rock: RGB; liquid?: RGB; sky?: RGB }

const lum = (c: readonly number[]) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
const rgb = (w: number): RGB => [(w & 31) * 8.226, ((w >> 5) & 31) * 8.226, ((w >> 10) & 31) * 8.226];
const word = (c: readonly number[]) => c.reduce((s, v, k) => s | (Math.max(0, Math.min(31, Math.round(v / 8.226))) << (k * 5)), 0);
const mix = (a: readonly number[], b: readonly number[], t: number) => a.map((v, k) => v * (1 - t) + b[k] * t) as RGB;

/** The average colour of a picture as it looks on new land. */
function average(p: PictureOf, room: (area: number) => AssetRoom): RGB {
  const page = room(p.room).vram.decodePage(p.tpage, p.clut), sum = [0, 0, 0];
  let n = 0;
  for (let v = 0; v < 60; v += 4) for (let u = 0; u < 60; u += 4) {
    const i = (Math.min(255, p.v + v) * 256 + Math.min(255, p.u + u)) * 4;
    if (page[i + 3]) { n++; for (let k = 0; k < 3; k++) sum[k] += page[i + k]; }
  }
  return sum.map((s, k) => (s / Math.max(1, n)) * ((p.tint?.[k] ?? 128) / 128)) as RGB;
}

/** The average colour of a room's sky, or undefined if it is a black one. */
function skyColour(from: AssetRoom): RGB | undefined {
  const b = from.level.bytes, sum = [0, 0, 0, 0];
  for (const m of new Set(skyPieces(from.level).map((i) => from.level.instances[i].model))) {
    const at = from.level.models[m].offset, { polys } = modelExtent(b, at);
    walkPolys(b, polys, (p) => {
      const t = texRef(b, p), page = t.clut && from.vram.decodePage(b[p + 0x12] | (b[p + 0x13] << 8), b[p + 0x0e] | (b[p + 0x0f] << 8));
      const light = at + 0x18 + b[p + 0x18] * 4;
      if (page) for (let k = 0; k < 3; k++) { const i = (b[p + 0x0d + k * 4] * 256 + b[p + 0x0c + k * 4]) * 4; if (page[i + 3]) { sum[3]++; for (let q = 0; q < 3; q++) sum[q] += (page[i + q] * b[light + q]) / 128; } }
    });
  }
  const c = sum.slice(0, 3).map((x) => x / Math.max(1, sum[3])) as RGB;
  return lum(c) > 12 ? c : undefined;
}

export function coloursOf(theme: string, room: (area: number) => AssetRoom): RoomColours {
  const l = themeLook(theme), of = (p: PictureOf) => average(p, room), sky = skyColour(room(WORLDS[theme].skies[0]));
  return { ground: of(l.ground), second: of(l.second), wall: of(l.wall), rock: of(l.rim ?? l.wall), ...(l.liquid ? { liquid: of(l.liquid) } : {}), ...(sky ? { sky } : {}) };
}

/** How much of the new colour palettes and lights take. */
const PICTURE = 0.88, LIGHT = 0.75, SKY = 0.7;
/** Scenery drawn this way is the sky. */
const isSky = (flags: number) => (flags & 0xff) === 4 || (flags & 0xff) === 5;
/** Colours that change over time stay. */
const CHANGING = 0x100000;

interface Palette { x: number; y: number; w: number; up: number; side: number; wet: number; sky: number }

/** Repaints a finished room; `others`: rooms that load the same pictures. */
export function repaintRoom(bytes: Uint8Array, pack: Uint8Array, c: RoomColours, others: readonly Level[] = []): { bytes: Uint8Array; pack: Uint8Array } {
  const out = bytes.slice(), level = parseLevel(out), v = new DataView(out.buffer, out.byteOffset, out.byteLength), records = parsePack(pack), vram = new Vram();
  vram.uploadPack(records);

  // Palettes of characters, things and other rooms are not touched.
  const kept = new Set<string>(), key = (x: number, y: number, w: number) => `${x},${y},${w}`;
  const keep = (b: Uint8Array, polys: number) => walkPolys(b, polys, (p) => { const r = texRef(b, p).clut; if (r) for (let x = r.x; x < r.x + r.w; x += 16) kept.add(key(x, r.y, 16)); });
  for (const l of [level, ...others]) {
    for (const t of new Set(l.objects.map((o) => o.type))) { const o = objectBytes(l, t); if (o) keep(o.model, objectModelPolys(o.model, 0)); }
    if (l !== level) for (const m of l.models) if (!(m.flags & 0xf0)) keep(l.bytes, modelExtent(l.bytes, m.offset).polys);
  }
  const free = (r: { x: number; y: number; w: number }) => { for (let x = r.x; x < r.x + r.w; x += 16) if (kept.has(key(x, r.y, 16))) return false; return true; };

  // What each palette is mostly used for: floors or walls.
  const palettes = new Map<string, Palette>(), moves = textureMoves(level), used = new Set(level.instances.map((i) => i.model));
  const at = (r: { x: number; y: number; w: number }) => { const k = key(r.x, r.y, r.w); let p = palettes.get(k); if (!p) palettes.set(k, (p = { ...r, up: 0, side: 0, wet: 0, sky: 0 })); return p; };
  level.models.forEach((m, i) => {
    if (!used.has(i) || m.flags & 0xf0) return;
    const { polys } = modelExtent(out, m.offset);
    if (isSky(m.flags)) { walkPolys(out, polys, (p) => { const t = texRef(out, p); if (t.clut && ownMemory(t.clut)) at(t.clut).sky = 1; }); return; }
    const verts = m.offset + v.getUint16(m.offset + 0x10, true) * 4, xyz = (p: number, k: number) => { const q = verts + v.getUint16(p + 4 + k * 2, true) * 8; return [0, 2, 4].map((o) => v.getInt16(q + o, true)); };
    walkPolys(out, polys, (p) => {
      const t = texRef(out, p);
      if (!t.clut || !ownMemory(t.clut)) return;
      const [a, b, d] = [0, 1, 2].map((k) => xyz(p, k)), e = b.map((q, k) => q - a[k]), f = d.map((q, k) => q - a[k]);
      const n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]], area = Math.hypot(...n), one = at(t.clut);
      if (Math.abs(n[1]) > area * 0.72) one.up += area; else one.side += area;
      if (moves.some((q) => [q.from, q.to].some((o) => t.image.x < o.x + q.w && o.x < t.image.x + t.image.w && t.image.y < o.y + q.h && o.y < t.image.y + t.image.h))) one.wet += area;
    });
  });
  for (const t of groundTiles(level)) at({ x: tileClut(t).x, y: tileClut(t).y, w: 16 }).up += 5e6;

  const own = [...palettes.values()].filter((p) => ownMemory({ ...p, h: 1 }) && free(p)), mean = (p: Palette): RGB => {
    const sum = [0, 0, 0]; let n = 0;
    for (let i = 0; i < p.w; i++) { const w = vram.words[p.y * 1024 + p.x + i]; if (w) { n++; rgb(w).forEach((q, k) => { sum[k] += q; }); } }
    return sum.map((s) => s / Math.max(1, n)) as RGB;
  };
  const role = (p: Palette) => (p.sky ? 'sky' : p.wet > (p.up + p.side) / 2 ? 'wet' : p.up >= p.side ? 'up' : 'side'), size = (p: Palette) => p.up + p.side;
  const turn: Record<string, RGB[]> = { up: [c.ground, c.second, mix(c.ground, c.second, 0.5)], side: [c.wall, c.rock, mix(c.wall, c.second, 0.35)], wet: [c.liquid ?? c.second], sky: [c.sky ?? c.second] };
  const news = new Map<number, number>();
  for (const kind of ['sky', 'wet', 'up', 'side']) {
    const list = own.filter((p) => role(p) === kind).sort((a, b) => size(b) - size(a) || a.y - b.y || a.x - b.x), all = list.reduce((s, p) => s + size(p), 0);
    const usual = list.reduce((s, p) => s + lum(mean(p)) * size(p), 0) / Math.max(1, all);
    list.forEach((p, i) => {
      const old = mean(p), dark = Math.max(12, lum(old)), to = turn[kind][i % turn[kind].length], level = Math.max(0.6, Math.min(1.5, dark / Math.max(12, usual))), much = kind === 'sky' ? SKY : PICTURE;
      for (let q = 0; q < p.w; q++) {
        const n = p.y * 1024 + p.x + q, w = vram.words[n];
        if (!w || news.has(n)) continue;
        const was = rgb(w), k = (lum(was) / dark) * level;
        // Nothing may become the colour of holes.
        news.set(n, (w & 0x8000) | (word(mix(was, to.map((x) => Math.min(250, x * k)), much)) || 0x0421));
      }
    });
  }
  for (const r of records) for (const b of [r.clut, r.image]) if (b) for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) {
    const w = news.get((b.y + y) * 1024 + b.x + x);
    if (w !== undefined) b.data[y * b.w + x] = w;
  }

  // Light: less coloured, or the old colour would come through. Polygons without a picture are all colour.
  level.models.forEach((m, i) => {
    if (!used.has(i) || m.flags & (0xf0 | CHANGING)) return;
    const sky = isSky(m.flags), flat = sky ? c.sky ?? c.second : c.wall;
    const bare = new Set<number>(), { polys } = modelExtent(out, m.offset), colours = v.getUint16(m.offset + 0xe, true);
    for (let p = polys; p + 4 <= out.length && [0x20, 0x24, 0x28, 0x2c, 0x30, 0x34, 0x38, 0x3c].includes(out[p + 3] & 0xfc);) {
      const pictured = out[p + 3] & 4;
      if (!pictured) for (let k = 0; k < (out[p + 3] & 0x10 ? 4 : 1); k++) bare.add(out[p + 0xc + k]);
      p += pictured ? 0x1c : 0x10;
    }
    for (let q = 0; q < colours; q++) {
      const o = m.offset + 0x18 + q * 4, was = [out[o], out[o + 1], out[o + 2]], l = lum(was), to = bare.has(q) ? flat.map((x) => (x * l) / Math.max(40, lum(flat))) : [l, l, l];
      mix(was, to, LIGHT).forEach((x, k) => { out[o + k] = Math.max(0, Math.min(255, Math.round(x))); });
    }
  });
  return { bytes: out, pack: rebuildPack(pack, records, PACK_MAX_BYTES) };
}

/** A room in the colours of a style, to put all other changes on. */
export function recoloured(from: AssetRoom, pack: Uint8Array, style: string, room: (area: number) => AssetRoom, others: readonly Level[] = []): { room: AssetRoom; pack: Uint8Array } {
  const done = repaintRoom(from.level.bytes, pack, coloursOf(style, room), others), level = parseLevel(done.bytes);
  return { room: { ...from, level, vram: uploadedVram(level, parsePack(done.pack)) }, pack: done.pack };
}
