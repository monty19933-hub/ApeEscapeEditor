/**
 * Per-area level data (KKIIDDZZ member loaded at 0x80154000, parsed by 0x80031B60).
 * Port of research/level.py. Field meanings and confidence: docs/re/level-format.md.
 */
import { decodeText } from './gameText.js';

export type Vec3 = [number, number, number];

export interface Poly {
  code: number; // 0x20 F3 … 0x3C GT4
  v: number[];
  c: number[]; // indices into model colours
  uv?: [number, number][];
  tpage?: number;
  clut?: number;
  /** Half transparent (GPU code bit 1). */
  semi?: boolean;
}

export interface Model {
  offset: number;
  flags: number;
  renderType: number;
  colors: [number, number, number][];
  verts: Vec3[];
  polys: Poly[];
}

export interface Instance {
  index: number;
  model: number;
  param: number;
  rot: number;
  pos: Vec3;
  /** File offset of the 12-byte instance record (for in-place edits). */
  offset: number;
}

export interface Terrain {
  offset: number;
  w: number;
  h: number;
  origin: [number, number];
  drawn: boolean;
  cells: Uint32Array;
  colors: [number, number, number][];
  cellColors: Uint8Array; // 8 bytes per cell
  heights: Int16Array;
}

/** Grid collision record (block B, 20 bytes). See docs/re/level-format.md §5.1. */
export interface CollisionRecord {
  offset: number;
  cx: number;
  cy: number;
  cz: number;
  /** p0 half extent x, p1 height, p2 half extent z, attribute word, unused. */
  p: [number, number, number, number, number];
  next: number;
  shape: number;
  flags: number;
}

/** Free-placed collision volume or trigger zone (block C, 56 bytes). §5.4. */
export interface CollisionVolume {
  offset: number;
  /** Centre x/z; y is the bottom (top = y − p1). */
  pos: Vec3;
  p: [number, number, number];
  instance: number;
  shape: number;
  rot: number;
  cls: number;
  kind: number;
  zoneType: number;
  attr: number;
  flags: number;
  /** Usually the position again; the other end of a bar to hang from (shape 0x52); for curved ramps see collision.ts. */
  home: Vec3;
  /** First place of its way in `Collision.nodes`, and first of its events in `Collision.events` (−1 = none). */
  path: number;
  event: number;
}

/** A place on the way of a moving volume: reached in `frames` / 15 seconds (≤ 0 = where a round begins). docs/re/moving-things.md §2 */
export interface PathNode { pos: Vec3; frames: number; next: number; offset: number }

export interface Collision {
  w: number;
  h: number;
  origin: [number, number];
  /** Head record index per cell (−1 = none). */
  cells: Int16Array;
  records: CollisionRecord[];
  volumes: CollisionVolume[];
  nodes: PathNode[];
  /** What sets moving volumes going: 8 words each (docs/re/moving-things.md §3). */
  events: number[][];
}

/**
 * A hint robot (gimmick record type 34, handler 0x80091060). It stands where its collision
 * volume is; every one of the 107 on the disc has a small static box of its own for this.
 */
export interface HintRobot {
  volume: number;
  /** Sector of the text member (formats/hintText.ts). */
  text: number;
  /** Direction it faces; 4096 = a full turn. */
  angle: number;
  /** 0 = hint (talks when Spike comes near), 1 = secret tip (talks when touched), 2 = throws out cookies when hit. */
  kind: number;
  /** Index of its record in the gimmick section. */
  record: number;
}
/** Section 4: groups of 24-byte records, one group per handler of the room (game/gimmickHandlers.ts). */
export interface Gimmicks { groups: { count: number; first: number }[]; records: number }

export interface StartPoint { index: number; pos: Vec3; cam: Vec3; dir: Vec3; offset: number }
export interface Exit { index: number; type: number; pos: Vec3; half: Vec3; toArea: number; toStart: number; offset: number }
export interface ItemRecord { index: number; type: number; pos: Vec3; offset: number }
export interface ObjectRecord { index: number; type: number; pos: Vec3; a4: number; a6: number; link: number; offset: number }
export interface MonkeyProfile { slot: number; name: string; description: string; params: number[] }
export interface MonkeySpawn { row: number; candidates: { node: number; pos: Vec3 }[] }

export interface Level {
  bytes: Uint8Array;
  sections: { offset: number; size: number }[];
  starts: StartPoint[];
  exits: Exit[];
  terrain?: Terrain;
  collision: Collision;
  models: Model[];
  instances: Instance[];
  items: ItemRecord[];
  objects: ObjectRecord[];
  /** Routes that objects walk or fly along; an object names its route in `link`. */
  routes: Vec3[][];
  monkeys: { profiles: MonkeyProfile[]; spawns: MonkeySpawn[]; navOffset?: number; navNodeCount: number };
  hints: HintRobot[];
  gimmicks: Gimmicks;
}

export const SKY_RENDER_TYPE = 4;
/** Drawn as part of the sky: the dome, and in four rooms a second layer (type 5). */
export const isSkyType = (renderType: number | undefined): boolean => renderType === SKY_RENDER_TYPE || renderType === 5;
/** Models that can face any direction: an instance's `param` is its angle, 4096 = a full turn (0x80030890). */
export const TURNED_RENDER_TYPE = 3;
/** Gimmick record type of the hint robots. */
export const HINT_RECORD_TYPE = 34;
const POLY_CODES = new Set([0x20, 0x24, 0x28, 0x2c, 0x30, 0x34, 0x38, 0x3c]);

export function parseLevel(b: Uint8Array): Level {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const u16 = (o: number) => v.getUint16(o, true);
  const s16 = (o: number) => v.getInt16(o, true);
  const u32 = (o: number) => v.getUint32(o, true);
  const s32 = (o: number) => v.getInt32(o, true);
  const vec16 = (o: number): Vec3 => [s16(o), s16(o + 2), s16(o + 4)];

  const sections = Array.from({ length: 10 }, (_, i) => ({ offset: u32(0x4c4 + i * 4), size: u32(0x504 + i * 4) }));
  const sec = (i: number) => (sections[i].size ? sections[i].offset : undefined);

  const starts: StartPoint[] = [];
  for (let i = 0; i < 16; i++) {
    const o = i * 0x24;
    const w = Array.from({ length: 9 }, (_, k) => s32(o + k * 4));
    if (w.some((x) => x)) starts.push({ index: i, pos: [w[0], w[1], w[2]], cam: [w[3], w[4], w[5]], dir: [w[6], w[7], w[8]], offset: o });
  }
  const exits: Exit[] = [];
  for (let i = 0, n = u32(0x240); i < n; i++) {
    const o = 0x244 + i * 0x28;
    exits.push({ index: i, type: s32(o), pos: [s32(o + 4), s32(o + 8), s32(o + 12)], half: [s32(o + 20), s32(o + 24), s32(o + 28)], toArea: s32(o + 32), toStart: s32(o + 36), offset: o });
  }

  // Geometry block
  const s4 = sections[3].offset;
  const hw = Array.from({ length: 5 }, (_, i) => u32(s4 + i * 4));
  let terrain: Terrain | undefined;
  if (!(hw[0] & 2)) {
    const tg = s4 + hw[1] * 4;
    const w = u16(tg), h = u16(tg + 2), n = u32(tg + 4);
    const pCell = tg + 8, pCol = pCell + w * h * 4, pCc = pCol + n * 4, pH = pCc + w * h * 8;
    const nh = (w + 1) * (h + 1) + w * h;
    const cells = new Uint32Array(w * h);
    for (let i = 0; i < w * h; i++) cells[i] = u32(pCell + i * 4);
    const heights = new Int16Array(nh);
    for (let i = 0; i < nh; i++) heights[i] = s16(pH + i * 2);
    terrain = {
      offset: tg, w, h, origin: [-w * 256, -h * 256], drawn: !(hw[0] & 1), cells,
      colors: Array.from({ length: n }, (_, i) => [b[pCol + i * 4], b[pCol + i * 4 + 1], b[pCol + i * 4 + 2]]),
      cellColors: b.slice(pCc, pCc + w * h * 8),
      heights,
    };
  }
  // Collision sub-table (docs/re/level-format.md §5)
  const sub = s4 + hw[4] * 4;
  const subOff = Array.from({ length: 5 }, (_, i) => u32(sub + i * 4));
  const ca = sub + subOff[0];
  const cw = s16(ca), ch = s16(ca + 2);
  const cells = new Int16Array(cw * ch);
  for (let i = 0; i < cells.length; i++) cells[i] = s16(ca + 4 + i * 2);
  const rb = sub + subOff[1];
  const records: CollisionRecord[] = [];
  for (let i = 0, n = u16(rb); i < n; i++) {
    const o = rb + 2 + i * 20;
    records.push({
      offset: o, cx: s16(o), cy: s16(o + 2), cz: s16(o + 4),
      p: [s16(o + 6), s16(o + 8), s16(o + 10), u16(o + 12), u16(o + 14)],
      next: s16(o + 16), shape: b[o + 18], flags: b[o + 19],
    });
  }
  const cb = sub + subOff[2];
  const volumes: CollisionVolume[] = [];
  for (let i = 0, n = u16(cb); i < n; i++) {
    const o = cb + 2 + i * 56;
    const w10 = u16(o + 0x10), w12 = u16(o + 0x12);
    volumes.push({
      offset: o, pos: vec16(o), p: [s16(o + 6), s16(o + 8), s16(o + 10)], instance: s16(o + 0xe),
      shape: w10 & 0xff, rot: (w10 >> 10) & 3, cls: w10 >> 12, kind: w12 & 0xff, zoneType: w12 >> 8,
      attr: u16(o + 0x14), flags: u16(o + 0x18), home: vec16(o + 0x24),
      path: s16(o + 0x22), event: s16(o + 0x30),
    });
  }
  const db = sub + subOff[3];
  const nodes: PathNode[] = [];
  for (let i = 0, n = u16(db); i < n; i++) {
    const o = db + 2 + i * 16;
    nodes.push({ pos: vec16(o), frames: s16(o + 12), next: s16(o + 14), offset: o });
  }
  const eb = sub + subOff[4];
  const events = Array.from({ length: u16(eb) }, (_, i) => Array.from({ length: 8 }, (_, k) => s16(eb + 2 + i * 16 + k * 2)));
  const collision: Collision = { w: cw, h: ch, origin: [-cw * 256, -ch * 256], cells, records, volumes, nodes, events };

  const lib = s4 + hw[2] * 4;
  const models: Model[] = [];
  const ownModels = u32(lib);
  for (let i = 0; i < ownModels; i++) models.push(parseModel(b, v, lib + u32(lib + 4 + i * 4) * 4));
  const ins = s4 + hw[3] * 4;
  const instances: Instance[] = [];
  const brought = new Map<number, number>();
  for (let i = 0, n = u32(ins); i < n; i++) {
    const o = ins + 4 + i * 12;
    const param = u16(o + 2);
    let model = u16(o);
    if (model >= ownModels) {
      // Models brought from other rooms have their entry behind the library (docs/re/import.md).
      const entry = lib + 4 + model * 4;
      if (!brought.has(model) && entry + 4 <= b.length) brought.set(model, models.push(parseModel(b, v, lib + u16(entry) * 4)) - 1);
      model = brought.get(model) ?? model;
    }
    instances.push({ index: i, model, param, rot: (param >> 10) & 3, pos: vec16(o + 4), offset: o + 4 });
  }

  const items: ItemRecord[] = [];
  const si = sec(6);
  if (si !== undefined) {
    for (let i = 0, n = u16(si + 4); i < n; i++) {
      const r = si + 8 + i * 16;
      const t = u16(r);
      if (t === 0xff) break;
      items.push({ index: i, type: t, pos: vec16(r + 2), offset: r });
    }
  }
  const objects: ObjectRecord[] = [];
  const routes: Vec3[][] = [];
  const so = sec(7);
  if (so !== undefined && String.fromCharCode(...b.subarray(so, so + 4)) === '.ZED') {
    const ro = u32(so + 8);
    for (let i = 0, n = u16(so + 4); i < n; i++) {
      const r = so + ro + i * 0x20;
      objects.push({ index: i, type: u16(r), pos: vec16(r + 2), a4: u16(r + 8), a6: u16(r + 0xa), link: s16(r + 0xe), offset: r });
    }
    for (let i = 0, n = u16(so + 6), table = so + u32(so + 0xc); i < n; i++) {
      const at = so + u32(table + i * 8 + 4);
      routes.push(Array.from({ length: u16(table + i * 8) }, (_, k) => vec16(at + k * 8)));
    }
  }

  const monkeys: Level['monkeys'] = { profiles: [], spawns: [], navNodeCount: 0 };
  const sm = sec(8);
  if (sm !== undefined) {
    for (let i = 0; i < 8; i++) {
      const r = sm + 0x2a + i * 0x88;
      if (!b[r + 0x5e]) continue;
      monkeys.profiles.push({
        slot: i,
        name: decodeText(b.subarray(r + 0x5e, r + 0x6a)).trim(),
        description: decodeText(b.subarray(r + 0x6a, r + 0x88)).trim(),
        params: Array.from({ length: 8 }, (_, k) => u16(r + k * 2)),
      });
    }
    const nb = sm + (u32(sm + 4) | 0); // the game adds with wrap-around (0x800397C4), so it may also lie before the section
    const off2 = s16(nb + 2);
    const nodeCount = Math.floor((off2 - 0x488) / 24);
    monkeys.navOffset = nb;
    monkeys.navNodeCount = nodeCount;
    const nodePos = (n: number): Vec3 => vec16(nb + 0x488 + n * 24 + 4);
    for (let row = 0; row < 8; row++) {
      const ids: number[] = [];
      for (let k = 0; k < 8; k++) {
        const x = s16(nb + 8 + row * 16 + k * 2);
        if (x !== -1) ids.push(x);
      }
      if (!ids.length) break;
      monkeys.spawns.push({ row, candidates: ids.filter((n) => n < nodeCount).map((n) => ({ node: n, pos: nodePos(n) })) });
    }
  }

  // Gimmicks (section 4, §7): groups, then 24-byte records.
  const hints: HintRobot[] = [];
  const gimmicks: Gimmicks = { groups: [], records: 0 };
  const sg = sec(4);
  if (sg !== undefined) {
    const n = u32(sg);
    gimmicks.groups = Array.from({ length: n }, (_, i) => ({ count: Math.max(0, s16(sg + 4 + i * 8)), first: s16(sg + 8 + i * 8) }));
    gimmicks.records = Math.max(0, ...gimmicks.groups.map((g) => (g.count ? g.first + g.count : 0)));
    for (const g of gimmicks.groups) {
      for (let i = g.first; i < g.first + g.count; i++) {
        const r = sg + 4 + n * 8 + i * 24;
        if (s16(r) === HINT_RECORD_TYPE && s16(r + 4) < collision.volumes.length) hints.push({ volume: s16(r + 4), text: s16(r + 18), angle: s16(r + 12), kind: s16(r + 10), record: i });
      }
    }
  }

  return { bytes: b, sections, starts, exits, terrain, collision, models, instances, items, objects, routes, monkeys, hints, gimmicks };
}

function parseModel(b: Uint8Array, v: DataView, mo: number): Model {
  const u16 = (o: number) => v.getUint16(o, true);
  const flags = v.getUint32(mo, true);
  const m: Model = { offset: mo, flags, renderType: flags & 0xff, colors: [], verts: [], polys: [] };
  if (flags & 0xf0) return m; // not a standard mesh (0x80015C34 skips pointer setup)
  const nColors = u16(mo + 0xe), vertOff = u16(mo + 0x10) * 4, nVerts = u16(mo + 0x12), polyOff = u16(mo + 0x14) * 4;
  for (let i = 0; i < nColors; i++) m.colors.push([b[mo + 0x18 + i * 4], b[mo + 0x19 + i * 4], b[mo + 0x1a + i * 4]]);
  for (let i = 0; i < nVerts; i++) {
    const o = mo + vertOff + i * 8;
    m.verts.push([v.getInt16(o, true), v.getInt16(o + 2, true), v.getInt16(o + 4, true)]);
  }
  m.polys = parsePolys(b, v, mo + polyOff);
  return m;
}

/** A polygon stream (docs/re/level-format.md §4.3), as room models and object models have it. */
export function parsePolys(b: Uint8Array, v: DataView, at: number): Poly[] {
  const u16 = (o: number) => v.getUint16(o, true);
  const out: Poly[] = [];
  let p = at;
  while (p + 4 <= b.length) {
    const code = b[p + 3] & 0xfc, semi = b[p + 3] & 2 ? { semi: true } : {};
    if (!POLY_CODES.has(code)) break;
    const nv = code & 8 ? 4 : 3;
    const idx = Array.from({ length: nv }, (_, k) => u16(p + 4 + k * 2));
    if (code & 4) {
      const uv: [number, number][] = [[b[p + 0xc], b[p + 0xd]], [b[p + 0x10], b[p + 0x11]], [b[p + 0x14], b[p + 0x15]]];
      if (nv === 4) uv.push([b[p + 0x16], b[p + 0x17]]);
      out.push({ code, v: idx, c: Array.from(b.subarray(p + 0x18, p + 0x18 + nv)), uv, clut: u16(p + 0xe), tpage: u16(p + 0x12), ...semi });
      p += 0x1c;
    } else {
      out.push({ code, v: idx, c: Array.from(b.subarray(p + 0xc, p + 0xc + nv)), ...semi });
      p += 0x10;
    }
  }
  return out;
}

/** A point of an instance's model, turned as the game does. */
export function turnedPoint(p: Vec3, renderType: number, param: number): Vec3 {
  if (renderType !== TURNED_RENDER_TYPE || !(param & 0x3ff)) return rotate(p, (param >> 10) & 3);
  const a = (param & 4095) * Math.PI / 2048, c = Math.cos(a), s = Math.sin(a);
  return [p[0] * c + p[2] * s, p[1], p[2] * c - p[0] * s];
}

/** Instance rotation (param bits 10–11), from 0x80016294. */
export function rotate([x, y, z]: Vec3, rot: number): Vec3 {
  switch (rot & 3) {
    case 1: return [z, y, -x];
    case 2: return [-x, y, -z];
    case 3: return [-z, y, x];
    default: return [x, y, z];
  }
}
