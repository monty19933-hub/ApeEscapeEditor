/** The ground, rocks, walls, slopes, bridges and water of new land, in the game's own formats. */
import type { Vec3 } from '../formats/level.js';
import { HOLE, TERRAIN_TPAGE, tileCorners } from '../formats/terrain.js';
import type { LandLook } from './look.js';
import { MEETINGS } from './pictures.js';
import { CELL, CUTS, DIRS, Kind, LandPlan, SECOND, STEP, ceiling, corners, coverOf, cutOf, dirOf } from './plan.js';

/** Which of the 16 pictures of the ground page is what. */
export const PIC = {
  ground: 0, second: 1, meet: 2, wall: 6, lip: 7, rim: 8, paving: 9, planks: 10, liquid: 11, bed: 12, pavedLip: 13,
} as const;
const page = (pic: number, semi?: number) => ({ tpage: TERRAIN_TPAGE | (semi ?? 0), clut: ((pic + 0xf0) << 6) | 0x37 });

/** Same for the same place and seed: −1…1. */
export function scatter(seed: number, a: number, b: number, c = 0): number {
  let h = (seed ^ Math.imul(a + 971, 0x9e3779b1) ^ Math.imul(b + 577, 0x85ebca6b) ^ Math.imul(c + 353, 0xc2b2ae35)) | 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 0x7fffffff - 1;
}

/** Rolling numbers from −1 to 1 that change over `scale` cells. */
export const rolling = (seed: number) => (x: number, z: number, scale: number): number => {
  const i = Math.floor(x / scale), j = Math.floor(z / scale), ease = (t: number) => t * t * (3 - 2 * t), a = ease(x / scale - i), b = ease(z / scale - j);
  const at = (p: number, q: number) => scatter(seed + scale * 31, i + p, j + q);
  return (at(0, 0) * (1 - a) + at(1, 0) * a) * (1 - b) + (at(0, 1) * (1 - a) + at(1, 1) * a) * b;
};

type RGB = [number, number, number];
interface Corner { p: Vec3; uv: [number, number]; c: RGB }
interface Quad { code: number; tpage: number; clut: number; v: Corner[] }

/** How far down floating land goes. */
const KEEL = 900;
/** How dark a cave is at its mouth, and one, two, three cells further in. */
const GLOOM = [0.86, 0.44, 0.17, 0.05];
/** The sea goes on this many cells outside the map. */
const OFFING = 8;
const MAX_COLOURS = 32, MAX_VERTS = 330, MAX_POLYS = 300;

/** Collects polygons into models as large as the game's own ones. */
class Meshes {
  private quads = new Map<string, Quad[]>();
  /** `out` is where the polygon can be seen from. */
  add(where: string, pic: number, v: Corner[], out: Vec3, semi?: number): void {
    const [a, b, c] = v.map((x) => x.p);
    const e = [0, 1, 2].map((k) => b[k] - a[k]), f = [0, 1, 2].map((k) => c[k] - a[k]);
    const n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
    let towards = n[0] * out[0] + n[1] * out[1] + n[2] * out[2];
    if (v.length === 4 && Math.hypot(...n) < 1) {
      // The first half has no area: judge by the second one.
      const d = v[3].p, g = [0, 1, 2].map((k) => d[k] - b[k]), h = [0, 1, 2].map((k) => c[k] - b[k]);
      towards = (g[1] * h[2] - g[2] * h[1]) * out[0] + (g[2] * h[0] - g[0] * h[2]) * out[1] + (g[0] * h[1] - g[1] * h[0]) * out[2];
    }
    // The game shows the side from which the corners run the other way round.
    const w = towards <= 0 ? v : v.length === 4 ? [v[1], v[0], v[3], v[2]] : [v[1], v[0], v[2]];
    const list = this.quads.get(where) ?? [];
    const u = (pic & 3) * 64, w0 = (pic >> 2) * 64;
    list.push({ code: (v.length === 4 ? 0x3c : 0x34) | (semi === undefined ? 0 : 2), ...page(pic, semi), v: w.map((q) => ({ ...q, uv: [q.uv[0] + u, q.uv[1] + w0] })) });
    this.quads.set(where, list);
  }

  done(): LandModel[] {
    const out: LandModel[] = [];
    for (const [, list] of [...this.quads].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      let part: Quad[] = [], points = new Set<string>();
      const flush = () => { if (part.length) out.push(model(part)); part = []; points = new Set(); };
      for (const q of list) {
        const more = q.v.map((c) => c.p.join()).filter((k) => !points.has(k));
        if (part.length >= MAX_POLYS || points.size + more.length > MAX_VERTS) flush();
        part.push(q);
        q.v.forEach((c) => points.add(c.p.join()));
      }
      flush();
    }
    return out;
  }
}

export interface LandModel { pos: Vec3; bytes: Uint8Array; polys: number }

/** Drawn whatever the camera sees (bits 8–11). */
const ALWAYS = 0xf00;
/** How far the camera looks up and down, in radians. */
const TILTS = [-0.35, -0.15, 0, 0.15, 0.35, 0.6];
/**
 * How large the "radius" of a piece has to be because of one of its corners. The game leaves a piece out when for its
 * middle z + r + 512 is less than 2|x| or 3|y| as the camera sees it. So r is not the distance of the farthest corner:
 * ground with high rock on it has its middle far up, out of the picture, while one stands on it.
 */
function overhangs([x, y, z]: Vec3): number {
  const flat = Math.hypot(x, z);
  let most = Math.sqrt(5) * Math.hypot(flat, y);
  for (const t of TILTS) for (const f of [flat, -flat]) most = Math.max(most, f * Math.cos(t) + y * Math.sin(t) + 3 * Math.abs(y * Math.cos(t) - f * Math.sin(t)));
  return most - 512;
}

/** One model in the format of the game's rooms (docs/re/level-format.md §4.3). */
function model(quads: Quad[]): LandModel {
  const all = quads.flatMap((q) => q.v.map((c) => c.p));
  const mid = [0, 1, 2].map((k) => Math.round((Math.min(...all.map((p) => p[k])) + Math.max(...all.map((p) => p[k]))) / 32) * 16) as Vec3;
  const verts: Vec3[] = [], where = new Map<string, number>();
  const vertex = (p: Vec3) => {
    const key = p.join();
    let i = where.get(key);
    if (i === undefined) { where.set(key, (i = verts.length)); verts.push(p.map((x, k) => x - mid[k]) as Vec3); }
    return i;
  };
  const palette = coloursFor(quads.flatMap((q) => q.v.map((c) => c.c)));
  const order = [0x24, 0x2c, 0x34, 0x3c];
  const sorted = quads.map((q, i) => ({ q, i })).sort((a, b) => order.indexOf(a.q.code & 0xfc) - order.indexOf(b.q.code & 0xfc) || a.i - b.i).map((x) => x.q);
  const refs = sorted.map((q) => q.v.map((c) => ({ v: vertex(c.p), uv: c.uv, c: palette.index(c.c) })));
  const colours = palette.colours, vertsAt = 0x18 + colours.length * 4, polysAt = vertsAt + verts.length * 8;
  const b = new Uint8Array(polysAt + sorted.length * 0x1c + 8), v = new DataView(b.buffer);
  const radius = Math.max(1, Math.ceil(Math.max(...verts.map(overhangs)) / 512));
  v.setUint32(0, ((Math.min(15, radius) << 28) | 0x80000 | (radius > 15 ? ALWAYS : 0) | (verts.length <= 63 ? 0x1000 : 0)) >>> 0, true);
  v.setUint16(4, 1, true);
  v.setUint16(6, 1, true);
  v.setUint32(8, 1, true);
  v.setUint16(0xc, polysAt / 4 + sorted.length * 7 + 1, true);
  v.setUint16(0xe, colours.length, true);
  v.setUint16(0x10, vertsAt / 4, true);
  v.setUint16(0x12, verts.length, true);
  v.setUint16(0x14, polysAt / 4, true);
  v.setUint16(0x16, sorted.length * 7, true);
  colours.forEach((c, i) => c.forEach((x, k) => { b[0x18 + i * 4 + k] = x; }));
  verts.forEach((p, i) => p.forEach((x, k) => v.setInt16(vertsAt + i * 8 + k * 2, x, true)));
  sorted.forEach((q, i) => {
    const p = polysAt + i * 0x1c, r = refs[i];
    v.setUint32(p, ((q.code << 24) | 0x10700) >>> 0, true);
    r.forEach((c, k) => v.setUint16(p + 4 + k * 2, c.v, true));
    const uvAt = [0x0c, 0x10, 0x14, 0x16];
    r.forEach((c, k) => { b[p + uvAt[k]] = c.uv[0]; b[p + uvAt[k] + 1] = c.uv[1]; b[p + 0x18 + k] = c.c; });
    v.setUint16(p + 0x0e, q.clut, true);
    v.setUint16(p + 0x12, q.tpage, true);
  });
  return { pos: mid, bytes: b, polys: polysAt };
}

/** At most 32 colours for a model: similar ones become one. */
function coloursFor(all: RGB[]): { colours: RGB[]; index(c: RGB): number } {
  for (let step = 6; ; step += 3) {
    const key = (c: RGB) => c.map((x) => Math.round(x / step)).join();
    const groups = new Map<string, { sum: RGB; n: number }>();
    for (const c of all) {
      const g = groups.get(key(c)) ?? groups.set(key(c), { sum: [0, 0, 0], n: 0 }).get(key(c))!;
      c.forEach((x, k) => { g.sum[k] += x; });
      g.n++;
    }
    if (groups.size > MAX_COLOURS) continue;
    const keys = [...groups.keys()], at = new Map(keys.map((k, i) => [k, i]));
    return {
      colours: keys.map((k) => groups.get(k)!.sum.map((x) => Math.round(x / groups.get(k)!.n)) as RGB),
      index: (c) => at.get(key(c))!,
    };
  }
}

export interface LandMesh { terrain: Uint8Array; models: LandModel[] }

const clampByte = (x: number) => Math.max(0, Math.min(255, Math.round(x)));
/** Direction the light comes from (y counts upwards here). */
const SUN = [-0.42, 0.78, -0.46];

/** `drawGround` false: the ground is only there to stand on, and what one sees of it are models. */
export function buildMesh(plan: LandPlan, look: LandLook, seed: number, drawGround = true): LandMesh {
  const { w, h } = plan, ox = -w * 256, oz = -h * 256;
  const { sun = 1.12, shade = 0.62, tint = [1, 1, 1] } = look.light ?? {};
  const inside = (x: number, z: number) => x >= 0 && z >= 0 && x < w && z < h;
  const kindAt = (x: number, z: number): Kind => (inside(x, z) ? plan.kind[z * w + x] : Kind.empty);
  const lit = (n: number[]) => {
    const len = Math.hypot(...n) || 1, d = (n[0] * SUN[0] + n[1] * SUN[1] + n[2] * SUN[2]) / len;
    return shade + (sun - shade) * Math.max(0, d);
  };
  const base = (p?: { tint?: RGB }): RGB => (p?.tint ?? [128, 128, 128]) as RGB;
  const colour = (of: RGB, f: number): RGB => of.map((x, k) => clampByte(x * f * tint[k])) as RGB;
  const cornerAt = (i: number, j: number) => j * (w + 1) + i;

  /** Rock around the room, with the caves in it. */
  const isRim = (x: number, z: number) => !inside(x, z) || kindAt(x, z) === Kind.rim || kindAt(x, z) === Kind.cave;

  // --- the ground -----------------------------------------------------------------------------
  const slopeLight = (i: number, j: number) => {
    const g = (a: number, b: number) => plan.ground[cornerAt(Math.max(0, Math.min(w, a)), Math.max(0, Math.min(h, b)))];
    return lit([g(i - 1, j) - g(i + 1, j), 1024, g(i, j - 1) - g(i, j + 1)]);
  };
  /** How much blocks and rock around a corner keep the light away. */
  const nook = (i: number, j: number, height: number) => {
    let dark = 0;
    for (const [a, b] of [[-1, -1], [0, -1], [-1, 0], [0, 0]]) {
      const x = i + a, z = j + b, k = kindAt(x, z);
      if (inside(x, z) && (k === Kind.block || k === Kind.rim)) dark += Math.max(0, Math.min(1, (plan.top[z * w + x] * STEP - height) / 1024));
    }
    return 1 - 0.13 * dark;
  };
  const FOUR = [[-1, -1], [0, -1], [-1, 0], [0, 0]] as const;
  const hasCave = (i: number, j: number) => FOUR.some(([a, b]) => kindAt(i + a, j + b) === Kind.cave);
  /** Darkness of caves at a corner. */
  const gloom = (i: number, j: number): number => {
    if (!hasCave(i, j)) return 1;
    for (let r = 0; r < GLOOM.length - 1; r++) {
      for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) if (FOUR.some(([p, q]) => inside(i + a + p, j + b + q) && !isRim(i + a + p, j + b + q))) return GLOOM[r];
    }
    return GLOOM[GLOOM.length - 1];
  };
  const groundLight = (i: number, j: number) => {
    const at = cornerAt(i, j);
    return gloom(i, j) * slopeLight(i, j) * nook(i, j, plan.ground[at]) * (1 - (plan.paint[at] & 127) / 127) * (1 + 0.05 * scatter(seed, i, j, 7));
  };
  const second = (i: number, j: number) => (plan.paint[cornerAt(i, j)] & SECOND ? 1 : 0);
  const drawn = (k: Kind) => k === Kind.ground || k === Kind.cave || k === Kind.liquid || k === Kind.bridge || (k === Kind.fence && plan.liquid > 0);
  const n = w * h, cellWords = new Uint32Array(n), light = new Float32Array(n * 5), of: RGB[] = Array.from({ length: n * 5 }, () => [128, 128, 128] as RGB);
  const heights = new Int16Array((w + 1) * (h + 1) + n);
  const mesh = new Meshes();
  const where = (x: number, z: number, what = '') => `${what}${String(z >> 3).padStart(2, '0')}${String(x >> 3).padStart(2, '0')}`;
  plan.ground.forEach((g, i) => { heights[i] = -g; });
  for (let z = 0; z < h; z++) {
    for (let x = 0; x < w; x++) {
      const i = z * w + x, k = plan.kind[i];
      const at = [cornerAt(x, z), cornerAt(x + 1, z), cornerAt(x, z + 1), cornerAt(x + 1, z + 1)];
      // Next to a cut corner only the low ground shows, not what the block carries behind it.
      heights[(w + 1) * (h + 1) + i] = k === Kind.block && cutOf(plan.look[i]) ? -Math.min(...at.map((a) => plan.ground[a])) : -Math.round(at.reduce((s, a) => s + plan.ground[a], 0) / 4);
      // Blocks with a cut corner stand on ground that shows next to them.
      // Ground that is not drawn still carries: where there is nothing it has to be a hole, under bridges too.
      const hole = k === Kind.empty || (k === Kind.bridge && DIRS.some(([dx, dz]) => kindAt(x + dx, z + dz) === Kind.empty));
      const show = (drawn(k) && !hole) || (k === Kind.block && cutOf(plan.look[i]) > 0) || (k === Kind.rim && plan.top[i] === 0);
      const wet = k === Kind.liquid || k === Kind.fence || (k === Kind.bridge && at.some((a) => plan.ground[a] < plan.liquid));
      const over = [second(x, z), second(x + 1, z), second(x, z + 1), second(x + 1, z + 1)];
      const { tile, turn, sides } = wet && look.bed ? { tile: PIC.bed, turn: 0, sides: [0, 0, 0, 0] } : wet ? { tile: PIC.second, turn: 0, sides: [1, 1, 1, 1] } : groundTile(over);
      cellWords[i] = show ? ((1 | 2 | (tile << 3) | (turn << 7) | (6 << 16)) >>> 0) : (6 << 16) | (hole ? HOLE : 0);
      const shore = look.bed && base(look.bed), dry = shore && [0, 1, 2].map((q) => (shore[q] + [138, 128, 112][q]) / 2) as RGB;
      const tints = sides.map((s) => (wet && shore ? shore : s ? base(look.second) : base(look.ground)));
      const lights = [groundLight(x, z), groundLight(x + 1, z), groundLight(x, z + 1), groundLight(x + 1, z + 1)];
      // Deep water is dark.
      const brink = (c: number) => k === Kind.fence && ((c & 1) + x === 0 || (c & 1) + x === w || (c >> 1) + z === 0 || (c >> 1) + z === h);
      if (wet && plan.liquid) at.forEach((a, c) => { lights[c] *= brink(c) ? 0.3 : Math.max(0.3, (plan.ground[a] < plan.liquid ? 0.62 : 0.9) - Math.max(0, plan.liquid - plan.ground[a]) / 1400); if (dry && plan.ground[a] >= plan.liquid) tints[c] = dry; });
      for (let c = 0; c < 4; c++) { light[i * 5 + c] = lights[c]; of[i * 5 + c] = tints[c]; }
      light[i * 5 + 4] = lights.reduce((s, l) => s + l, 0) / 4;
      of[i * 5 + 4] = [0, 1, 2].map((q) => tints.reduce((s, t) => s + t[q], 0) / 4) as RGB;
      if (show && !drawGround) {
        // Apart from the rock on it: flat pieces are left out more often when one does not see them.
        mesh.add(`${where(x, z)}g`, tile, at.map((a, c) => ({
          p: [ox + (x + (c & 1)) * CELL, -plan.ground[a], oz + (z + (c >> 1)) * CELL] as Vec3,
          uv: [(TURNS[turn][c] & 1) * 63, (TURNS[turn][c] >> 1) * 63] as [number, number], c: colour(tints[c], lights[c]),
        })), [0, -1, 0]);
      }
    }
  }
  const terrain = terrainBlock(w, h, cellWords, heights, Array.from(light, (l, i) => colour(of[i], l)));

  // --- blocks, rock, slopes, bridges ------------------------------------------------------------
  const wob = look.rough ? 1 : 0;
  /**
   * A point of rock, moved a little so that no two walls are alike. All faces that meet at an upright
   * edge ask for the same line: upright, or with a bend every `rows`.
   */
  const rocky = (i: number, j: number, y: number, amount: number, rows = 0): Vec3 => {
    const a = amount * wob, k = rows ? Math.floor(y / rows) : 0, f = rows ? y / rows - k : 0;
    const off = (s: number) => a * ((1 - f) * scatter(s, i, j, k) + (f ? f * scatter(s, i, j, k + 1) : 0));
    return [ox + i * CELL + Math.round(off(seed)), -Math.round(y), oz + j * CELL + Math.round(off(seed + 77))];
  };
  /** Which way it goes from a corner to the cells for which `open` holds: a direction of length 0…1. */
  const openSide = (i: number, j: number, open: (x: number, z: number) => boolean): [number, number] => {
    let a = 0, b = 0;
    for (const [dx, dz] of [[-1, -1], [0, -1], [-1, 0], [0, 0]]) if (open(i + dx, j + dz)) { a += dx * 2 + 1; b += dz * 2 + 1; }
    const len = Math.hypot(a, b);
    return len ? [a / len, b / len] : [0, 0];
  };
  const front = new Map<number, number>(), ridge = rolling(seed + 5);
  /** Height of the rock around the room at a corner: lower where people come, higher behind. */
  const crest = (i: number, j: number): number => {
    const at = cornerAt(i, j);
    let y = front.get(at);
    if (y !== undefined) return y;
    const around = [[-1, -1], [0, -1], [-1, 0], [0, 0]].map(([a, b]) => [i + a, j + b] as const);
    const tops = around.filter(([x, z]) => inside(x, z) && isRim(x, z)).map(([x, z]) => plan.top[z * w + x] * STEP);
    const t = tops.length ? tops.reduce((s, q) => s + q, 0) / tops.length : 0;
    const open = around.some(([x, z]) => !isRim(x, z));
    const peak = 0.75 * ridge(i, j, 4) + 0.35 * scatter(seed + 5, i, j);
    y = Math.round(open ? t * (look.rough ? 0.78 + 0.16 * peak : 0.92) : t * (look.rough ? 1.1 + 0.2 * peak : 1));
    for (const [x, z] of around) if (kindAt(x, z) === Kind.cave) y = Math.max(y, ceiling(plan, x, z) + 260);
    front.set(at, y);
    return y;
  };
  /** Height up to which something stands against the rock at a corner. */
  const against = (i: number, j: number) => FOUR.reduce((m, [a, b]) => (kindAt(i + a, j + b) === Kind.block || kindAt(i + a, j + b) === Kind.ramp ? Math.max(m, plan.top[(j + b) * w + i + a] * STEP) : m), plan.ground[cornerAt(i, j)]);
  /** Which way faces of the rock look at a corner, along x (0) or z (1): 1, -1, 0 = none, undefined = both ways. */
  const facing = (i: number, j: number, axis: 0 | 1): number | undefined => {
    const looks = new Set<number>();
    for (const r of [-1, 0]) {
      const [low, high] = axis ? [isRim(i + r, j - 1), isRim(i + r, j)] : [isRim(i - 1, j + r), isRim(i, j + r)];
      if (low !== high) looks.add(low ? 1 : -1);
    }
    return looks.size > 1 ? undefined : [...looks][0] ?? 0;
  };
  const ROW = CELL * 2, LAP = 50;
  /**
   * Rock around the room leans back the higher it gets. Up to where something stands against it it comes
   * forward a little instead, so that there is never a gap; it bends only every `ROW`.
   */
  const rimAt = (i: number, j: number, row: number): Vec3 => {
    const y = row * ROW, p = rocky(i, j, y, 130, ROW), [a, b] = openSide(i, j, (x, z) => !isRim(x, z));
    const foot = Math.ceil(against(i, j) / ROW) * ROW, over = Math.max(0, y - foot), near = wob * Math.max(0, 1 - over / ROW), back = wob * over * 0.17;
    const move = (off: number, axis: 0 | 1) => {
      const s = facing(i, j, axis);
      return s === undefined ? off * (1 - near) : s ? off + (s * Math.max(Math.abs(off), LAP) - off) * near : off;
    };
    return [Math.round(ox + i * CELL + move(p[0] - ox - i * CELL, 0) - a * back), p[1], Math.round(oz + j * CELL + move(p[2] - oz - j * CELL, 1) - b * back)];
  };
  /** Between the bends the line is straight, for every face that uses it. */
  const rimPoint = (i: number, j: number, y: number): Vec3 => {
    const row = Math.floor(y / ROW), f = y / ROW - row, p = rimAt(i, j, row);
    if (!f) return p;
    const q = rimAt(i, j, row + 1);
    return [Math.round(p[0] + (q[0] - p[0]) * f), -Math.round(y), Math.round(p[2] + (q[2] - p[2]) * f)];
  };
  const byRim = (i: number, j: number) => FOUR.some(([a, b]) => isRim(i + a, j + b));
  /** Sides of floating land: narrower further down. */
  const keelPoint = (top: number, still: boolean) => (i: number, j: number, y: number): Vec3 => {
    const p = rocky(i, j, y, still && y >= top ? 0 : 44), [a, b] = openSide(i, j, (x, z) => kindAt(x, z) === Kind.empty);
    const back = (look.rough ? 0.34 : 0.1) * Math.max(0, top - y);
    return [Math.round(p[0] - a * back), p[1], Math.round(p[2] - b * back)];
  };
  /** Blocks keep still where a slope meets them… */
  const byRamp = (i: number, j: number) => FOUR.some(([a, b]) => kindAt(i + a, j + b) === Kind.ramp);
  /** So do they where ground goes on at the same height. */
  const flush = (i: number, j: number) => FOUR.some(([a, b]) => kindAt(i + a, j + b) === Kind.ground) && FOUR.some(([a, b]) => kindAt(i + a, j + b) === Kind.block && plan.top[(j + b) * w + i + a] * STEP === plan.ground[cornerAt(i, j)]);
  const blockPoint = (i: number, j: number, y: number) => rocky(i, j, y, byRamp(i, j) || flush(i, j) || byRim(i, j) ? 0 : 44), straight = (i: number, j: number, y: number) => rocky(i, j, y, 0);
  const wallTint = base(look.wall), rimTint = base(look.rim ?? look.wall);

  /** Upright face between two corners, from `lo` up to `hi` (heights at both ends), seen from `out`. */
  const face = (cell: [number, number], ends: [number, number][], lo: [number, number], hi: [number, number], out: [number, number], pics: { top: number; rest: number; size: number; tint: RGB; point: (i: number, j: number, y: number) => Vec3; level?: boolean; dark?: (i: number, j: number) => number }) => {
    if (hi[0] - lo[0] < 8 && hi[1] - lo[1] < 8) return;
    const upper = Math.max(...hi), lower = Math.min(...lo) - 40;
    // Pictures of a wall start at its top; along the wall they go on from cell to cell.
    const along = ends[0][0] === ends[1][0] ? ends[0][1] : ends[0][0];
    const wide = pics.size / CELL, u0 = ((((along % wide) + wide) % wide) / wide) * 64, us = [u0, Math.min(63, u0 + 64 / wide)];
    const n = lit([out[0], 0.12, out[1]]);
    // Rock around the room is cut at the same heights everywhere, so that neighbours fit.
    const first = pics.level ? Math.ceil(upper / pics.size) * pics.size : upper;
    for (let y1 = first, row = 0; y1 > lower; y1 -= pics.size, row++) {
      const y0 = Math.max(lower, y1 - pics.size);
      const v = [y1, y0].flatMap((y, r) => ends.map(([i, j], e) => {
        const yy = Math.max(lo[e] - (r ? 40 : 0), Math.min(hi[e], y)), p = pics.point(i, j, yy);
        const foot = Math.min(1, 0.72 + (yy - lo[e]) / 1600);
        return { p, uv: [Math.round(us[e]), Math.round(Math.max(0, Math.min(63, ((y1 - yy) / pics.size) * 64)))] as [number, number], c: colour(pics.tint, (pics.dark?.(i, j) ?? 1) * n * foot * (1 + 0.09 * scatter(seed + 3, i, j, Math.round(yy / 64)))) };
      }));
      const flat = [v[0].p[1] === v[2].p[1], v[1].p[1] === v[3].p[1]];
      if (flat[0] && flat[1]) continue;
      mesh.add(where(...cell), row ? pics.rest : pics.top, flat[0] ? [v[0], v[1], v[3]] : flat[1] ? [v[0], v[1], v[2]] : v, [out[0], 0, out[1]]);
    }
  };

  const topPicture = (cover: number) => (cover === 1 ? PIC.second : cover === 2 && look.paving ? PIC.paving : cover === 3 && look.planks ? PIC.planks : PIC.ground);
  const topTint = (pic: number) => base(pic === PIC.second ? look.second : pic === PIC.paving ? look.paving : pic === PIC.planks ? look.planks : look.ground);
  const slopePicture = look.planks ? PIC.planks : look.paving ? PIC.paving : PIC.second;
  const lipOf = (cover: number) => (cover === 2 && look.paving ? PIC.pavedLip : PIC.lip);

  /** Heights of what stands in a cell at two of its corners, as its neighbour sees it. */
  const seen = (x: number, z: number, side: number, ends: [number, number][]): [number, number] => {
    const k = kindAt(x, z), i = z * w + x;
    if (!inside(x, z)) return [0, 0];
    const flat = ends.map(([a, b]) => plan.ground[cornerAt(a, b)]) as [number, number];
    if (k === Kind.empty || k === Kind.fence) return [0, 0];
    if (k === Kind.block && cutOf(plan.look[i])) {
      // Solid along the two sides that meet in the solid corner.
      const [sx, sz] = CUTS[cutOf(plan.look[i]) - 1], [dx, dz] = DIRS[side];
      return dx * sx + dz * sz > 0 ? [plan.top[i] * STEP, plan.top[i] * STEP] : flat;
    }
    if (k === Kind.rim || k === Kind.cave) return ends.map(([a, b]) => crest(a, b)) as [number, number];
    if (k === Kind.block || k === Kind.ramp) {
      const c = corners(plan, x, z);
      return ends.map(([a, b]) => c[(b - z) * 2 + (a - x)]) as [number, number];
    }
    return flat;
  };

  /** The lowest thing that stands around a corner of the rock. */
  const lowest = (i: number, j: number) => Math.min(...FOUR.filter(([a, b]) => !isRim(i + a, j + b)).map(([a, b]) => {
    const k = kindAt(i + a, j + b);
    return k === Kind.block && !cutOf(plan.look[(j + b) * w + i + a]) ? plan.top[(j + b) * w + i + a] * STEP : k === Kind.empty || k === Kind.fence ? Infinity : plan.ground[cornerAt(i, j)];
  }));

  for (let z = 0; z < h; z++) {
    for (let x = 0; x < w; x++) {
      const i = z * w + x, k = plan.kind[i];
      if (k === Kind.empty || k === Kind.fence) continue;
      if (k !== Kind.bridge && k !== Kind.rim && k !== Kind.cave && !cutOf(k === Kind.block ? plan.look[i] : 0)) {
        // Floating land ends in rock underneath.
        for (const [side, [dx, dz]] of DIRS.entries()) {
          if (kindAt(x + dx, z + dz) !== Kind.empty) continue;
          const ends = edge(x, z, side), mine = seen(x, z, side, ends), top = Math.max(...mine), deep = Math.max(0, top - KEEL - 160 * (1 + scatter(seed + 31, x, z)));
          face([x, z], ends, [deep, deep], mine, [dx, dz], { top: lipOf(k === Kind.block ? coverOf(plan.look[i]) : 0), rest: PIC.wall, size: CELL, tint: wallTint, point: keelPoint(top, k !== Kind.block) });
        }
      }
      if (k === Kind.rim) {
        // Rock at the edge of floating land.
        for (const [side, [dx, dz]] of DIRS.entries()) {
          if (kindAt(x + dx, z + dz) !== Kind.empty || !inside(x + dx, z + dz)) continue;
          const ends = edge(x, z, side), mine = seen(x, z, side, ends), foot = Math.min(...ends.map(([a, b]) => plan.ground[cornerAt(a, b)]));
          const deep = Math.max(0, foot - KEEL - 160 * (1 + scatter(seed + 31, x, z))), below = keelPoint(foot, false);
          face([x, z], ends, [deep, deep], mine, [dx, dz], { top: PIC.rim, rest: PIC.rim, size: CELL * 2, tint: rimTint, level: true, point: (a, b, y) => (y < foot ? below(a, b, y) : rimPoint(a, b, y)) });
        }
      }
      if (k === Kind.cave) {
        const over = ceiling(plan, x, z), cs: [number, number][] = [[x, z], [x + 1, z], [x, z + 1], [x + 1, z + 1]];
        mesh.add(where(x, z), PIC.rim, cs.map(([a, b]) => ({ p: rimPoint(a, b, over), uv: [(a - x) * 32, (b - z) * 32] as [number, number], c: colour(rimTint, 0.5 * gloom(a, b)) })), [0, 1, 0]);
        for (const [side, [dx, dz]] of DIRS.entries()) {
          if (isRim(x + dx, z + dz)) continue;
          face([x, z], edge(x, z, side), [over, over], seen(x, z, side, edge(x, z, side)), [dx, dz], { top: PIC.rim, rest: PIC.rim, size: CELL * 2, tint: rimTint, point: rimPoint, level: true });
        }
        continue;
      }
      if (k === Kind.ground || k === Kind.liquid) continue;
      const t = plan.top[i] * STEP, cut = k === Kind.block ? cutOf(plan.look[i]) : 0, cover = coverOf(plan.look[i]);
      const cs: [number, number][] = [[x, z], [x + 1, z], [x, z + 1], [x + 1, z + 1]];
      if (k === Kind.bridge) {
        const lift = 0, thick = 72, along = dirOf(plan.look[i]) & 1;
        const p = cs.map(([a, b]) => [ox + a * CELL, -(t + lift), oz + b * CELL] as Vec3);
        const uv: [number, number][] = along ? [[0, 0], [0, 63], [63, 0], [63, 63]] : [[0, 0], [63, 0], [0, 63], [63, 63]];
        const c = colour(topTint(slopePicture), lit([0, 1, 0]));
        mesh.add(where(x, z), slopePicture, p.map((q, m) => ({ p: q, uv: uv[m], c })), [0, -1, 0]);
        for (const [side, [dx, dz]] of DIRS.entries()) {
          const nk = kindAt(x + dx, z + dz);
          if (nk === Kind.bridge && plan.top[(z + dz) * w + x + dx] === plan.top[i]) continue;
          const e = edge(x, z, side), dark = colour(topTint(slopePicture), lit([dx, 0, dz]) * 0.8);
          const q = [0, thick].flatMap((down) => e.map(([a, b], m) => ({ p: [ox + a * CELL, -(t + lift - down), oz + b * CELL] as Vec3, uv: [m * 63, down ? 12 : 0] as [number, number], c: dark })));
          mesh.add(where(x, z), slopePicture, q, [dx, 0, dz]);
        }
        continue;
      }
      if (k === Kind.rim) {
        if (!t) continue;
        const ys = cs.map(([a, b]) => crest(a, b));
        // Only where it can be seen: next to open cells, and the row behind.
        const near = [-1, 0, 1].some((a) => [-1, 0, 1].some((b) => inside(x + a, z + b) && !isRim(x + a, z + b)));
        if (near && look.rough) {
          const p = cs.map(([a, b], m) => rimPoint(a, b, ys[m]));
          const nx = (ys[0] + ys[2] - ys[1] - ys[3]) / 2, nz = (ys[0] + ys[1] - ys[2] - ys[3]) / 2, l = lit([nx, CELL, nz]);
          const uv = (a: number, b: number): [number, number] => [(x & 1) * 32 + (a - x) * 31, (z & 1) * 32 + (b - z) * 31];
          mesh.add(where(x, z), PIC.rim, p.map((q, m) => ({ p: q, uv: uv(cs[m][0], cs[m][1]), c: colour(rimTint, l * 0.94 * (1 + 0.1 * scatter(seed + 9, cs[m][0], cs[m][1]))) })), [0, -1, 0]);
        }
      } else if (k === Kind.ramp) {
        const c4 = corners(plan, x, z), [dx, dz] = DIRS[dirOf(plan.look[i])];
        const uvs = cs.map(([a, b]) => {
          // The picture runs up the slope.
          const across = dx ? b - z : a - x, up = dx ? (dx > 0 ? a - x : 1 - (a - x)) : dz > 0 ? b - z : 1 - (b - z);
          return [across * 63, 63 - up * 63] as [number, number];
        });
        const l = lit([-dx * 256, CELL, -dz * 256]);
        mesh.add(where(x, z), slopePicture, cs.map(([a, b], m) => ({ p: rocky(a, b, c4[m], 0), uv: uvs[m], c: colour(topTint(slopePicture), l) })), [0, -1, 0]);
      } else {
        const pic = topPicture(cover), l = lit([0, 1, 0]);
        const point = (a: number, b: number) => ({
          p: blockPoint(a, b, t), uv: [(a - x) * 63, 63 - (b - z) * 63] as [number, number],
          c: colour(topTint(pic), l * nook(a, b, t) * (1 - ((plan.paint[cornerAt(a, b)] & 127) / 127) * 0.8) * (1 + 0.05 * scatter(seed, a, b, 7))),
        });
        const v = cs.map(([a, b]) => point(a, b));
        if (!cut) mesh.add(where(x, z), pic, v, [0, -1, 0]);
        else {
          const [sx, sz] = CUTS[cut - 1];
          const keep = [0, 1, 2, 3].filter((m) => ((m & 1) * 2 - 1) * sx + ((m >> 1) * 2 - 1) * sz >= 0);
          mesh.add(where(x, z), pic, keep.map((m) => v[m]), [0, -1, 0]);
          const ends = keep.filter((m) => ((m & 1) * 2 - 1) * sx + ((m >> 1) * 2 - 1) * sz === 0).map((m) => cs[m]) as [number, number][];
          const g = ends.map(([a, b]) => plan.ground[cornerAt(a, b)]) as [number, number];
          face([x, z], ends, g, [t, t], [-sx, -sz], { top: lipOf(cover), rest: PIC.wall, size: CELL, tint: wallTint, point: blockPoint });
        }
      }
      for (const [side, [dx, dz]] of DIRS.entries()) {
        const nx = x + dx, nz = z + dz;
        if (!inside(nx, nz) && k !== Kind.rim) continue;
        if (!inside(nx, nz) || kindAt(nx, nz) === Kind.empty || (k === Kind.rim && kindAt(nx, nz) === Kind.rim)) continue;
        const ends = edge(x, z, side), mine = seen(x, z, side, ends);
        if (cut) {
          const [sx, sz] = CUTS[cut - 1];
          if (dx * sx + dz * sz < 0) continue;
        }
        if (kindAt(nx, nz) === Kind.cave) {
          const over = ceiling(plan, nx, nz);
          if (k === Kind.rim) face([x, z], ends, ends.map(([a, b]) => plan.ground[cornerAt(a, b)]) as [number, number], [over, over], [dx, dz], { top: PIC.rim, rest: PIC.rim, size: CELL * 2, tint: rimTint, point: rimPoint, level: true, dark: gloom });
          continue;
        }
        const theirs = seen(nx, nz, (side + 2) & 3, ends);
        // Rock goes down behind a ledge as far as next to it, since its edges are not quite upright.
        const lo = mine.map((m, e) => Math.min(m, k === Kind.rim ? lowest(...ends[e]) : theirs[e])) as [number, number];
        if (mine.every((m, e) => m <= (k === Kind.rim ? Math.min(m, theirs[e]) : lo[e]))) continue;
        face([x, z], ends, lo, mine, [dx, dz], k === Kind.rim
          ? { top: PIC.rim, rest: PIC.rim, size: CELL * 2, tint: rimTint, point: rimPoint, level: true }
          : k === Kind.ramp ? { top: PIC.wall, rest: PIC.wall, size: CELL, tint: wallTint, point: straight }
            : { top: lipOf(cover), rest: PIC.wall, size: CELL, tint: wallTint, point: blockPoint });
      }
    }
  }

  // --- water ----------------------------------------------------------------------------------
  if (plan.liquid && look.liquid) {
    const semi = look.liquid.tpage & 0x60, clear = !look.liquid.harm, c = base(look.liquid);
    for (let z = 0; z < h; z++) {
      for (let x = 0; x < w; x++) {
        const i = z * w + x, at = [cornerAt(x, z), cornerAt(x + 1, z), cornerAt(x, z + 1), cornerAt(x + 1, z + 1)];
        const k = plan.kind[i];
        const low = at.some((a) => plan.ground[a] < plan.liquid);
        if (!(k === Kind.liquid || k === Kind.fence || ((k === Kind.bridge || k === Kind.ground || (k === Kind.block && cutOf(plan.look[i]))) && low))) continue;
        // The game sorts polygons by their middles. Next to a bank small ones keep the bank from showing through.
        const n = at.some((a) => plan.ground[a] > plan.liquid - 160) ? 2 : 1;
        for (let q = 0; q < n * n; q++) {
          const v = [0, 1, 2, 3].map((m) => {
            const a = ((q % n) + (m & 1)) / n, b = (Math.floor(q / n) + (m >> 1)) / n;
            const l = [0, 1, 2, 3].reduce((s, e) => s + scatter(seed + 21, x + (e & 1), z + (e >> 1)) * (e & 1 ? a : 1 - a) * (e >> 1 ? b : 1 - b), 0);
            return { p: [ox + (x + a) * CELL, -plan.liquid, oz + (z + b) * CELL] as Vec3, uv: [Math.round(a * 63), Math.round(b * 63)] as [number, number], c: c.map((t) => clampByte(t * (1 + 0.08 * l))) as RGB };
          });
          mesh.add(where(x, z, '~'), PIC.liquid, v, [0, -1, 0], clear ? semi : undefined);
        }
      }
    }
  }
  // The sea goes on where the map ends with it.
  if (plan.liquid && look.liquid && plan.kind.includes(Kind.fence)) {
    const c = base(look.liquid), size = 2;
    for (let z = -OFFING; z < h + OFFING; z += size) {
      for (let x = -OFFING; x < w + OFFING; x += size) {
        const cx = Math.max(0, Math.min(w - 1, x)), cz = Math.max(0, Math.min(h - 1, z));
        if ((x >= 0 && z >= 0 && x < w && z < h) || kindAt(cx, cz) !== Kind.fence) continue;
        const v = [0, 1, 2, 3].map((m) => ({ p: [ox + (x + (m & 1) * size) * CELL, -plan.liquid, oz + (z + (m >> 1) * size) * CELL] as Vec3, uv: [(m & 1) * 63, (m >> 1) * 63] as [number, number], c: c.map((q) => clampByte(q * 0.62)) as RGB }));
        mesh.add(`~sea${Math.floor((x + OFFING) / 8)}${Math.floor((z + OFFING) / 8)}`, PIC.liquid, v, [0, -1, 0]);
      }
    }
  }
  return { terrain, models: mesh.done() };
}

/** The two corners of a side of a cell. */
function edge(x: number, z: number, side: number): [[number, number], [number, number]] {
  return ([[[x, z + 1], [x + 1, z + 1]], [[x, z], [x, z + 1]], [[x, z], [x + 1, z]], [[x + 1, z], [x + 1, z + 1]]] as [[number, number], [number, number]][])[side];
}

const TURNS = Array.from({ length: 8 }, (_, turn) => tileCorners(turn));

/** Which picture shows a cell whose corners have the first (0) or second (1) ground, and how it is turned. */
function groundTile(over: number[]): { tile: number; turn: number; sides: number[] } {
  const sum = over.reduce((a, b) => a + b, 0);
  if (sum === 0) return { tile: PIC.ground, turn: 0, sides: over };
  if (sum === 4) return { tile: PIC.second, turn: 0, sides: over };
  for (const [m, want] of MEETINGS.entries()) {
    for (const [turn, to] of TURNS.entries()) if (over.every((o, c) => ((want >> to[c]) & 1) === o)) return { tile: PIC.meet + m, turn, sides: over };
  }
  throw new Error('No picture for this meeting of grounds.');
}

/** Ground in the game's format (docs/re/level-format.md §4.2). `colours`: five a cell, corners and middle. */
function terrainBlock(w: number, h: number, cells: Uint32Array, heights: Int16Array, colours: RGB[]): Uint8Array {
  const n = w * h;
  let index = new Map<string, number>(), palette: RGB[] = [], keys: string[] = [];
  for (let step = 6; ; step += 2) {
    keys = colours.map((c) => c.map((x) => Math.round(x / step)).join());
    index = new Map();
    palette = [];
    keys.forEach((k, i) => { if (!index.has(k) && cells[Math.floor(i / 5)] & 1) { index.set(k, palette.length); palette.push(colours[i].map((x) => Math.min(255, Math.round(x / step) * step)) as RGB); } });
    if (palette.length <= 128) break;
  }
  if (!palette.length) palette.push([128, 128, 128]);
  const b = new Uint8Array((8 + n * 4 + palette.length * 4 + n * 8 + heights.length * 2 + 3) & ~3), v = new DataView(b.buffer);
  v.setUint16(0, w, true);
  v.setUint16(2, h, true);
  v.setUint32(4, palette.length, true);
  cells.forEach((c, i) => v.setUint32(8 + i * 4, c, true));
  palette.forEach((c, i) => c.forEach((x, k) => { b[8 + n * 4 + i * 4 + k] = x; }));
  const at = 8 + n * 4 + palette.length * 4;
  for (let i = 0; i < n; i++) {
    // Two quads: corners 00, 01, middle, 11 and 00, middle, 10, 11.
    [0, 2, 4, 3, 0, 4, 1, 3].forEach((c, k) => { b[at + i * 8 + k] = index.get(keys[i * 5 + c]) ?? 0; });
  }
  heights.forEach((y, i) => v.setInt16(at + n * 8 + i * 2, y, true));
  return b;
}
