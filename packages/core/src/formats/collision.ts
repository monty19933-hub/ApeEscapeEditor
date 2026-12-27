/**
 * Collision overlay mesh. Port of research/level.py (coll_surface, surface_kind,
 * collision_tris), whose shape maths was verified against the game's own ground
 * query functions (docs/re/level-format.md §5). Game units, Y down.
 */
import { Collision, CollisionVolume, Level, Vec3 } from './level.js';
import { forEachTerrainTri } from './terrain.js';

export type SurfaceKind =
  | 'solid' | 'nograb' | 'slide' | 'lowgrip' | 'barrier' | 'ledge' | 'terrain' | 'volume'
  | 'hazard0' | 'hazard1' | 'hazard2' | 'hazard3' | 'hazard4' | 'hazard5' | 'hazard6' | 'hazard7'
  | 'zone_water' | 'zone' | 'zone_hazard0' | 'zone_hazard1' | 'zone_hazard2' | 'zone_hazard3'
  | 'zone_hazard4' | 'zone_hazard5' | 'zone_hazard6' | 'zone_hazard7';

/** Friendly names and overlay colours per surface kind. */
export const SURFACE_INFO: Record<string, { label: string; color: [number, number, number] }> = {
  solid: { label: 'Walkable / wall', color: [150, 150, 150] },
  volume: { label: 'Walkable (placed volume)', color: [255, 150, 40] },
  terrain: { label: 'Ground', color: [90, 140, 70] },
  nograb: { label: 'No ledge grab', color: [120, 160, 200] },
  slide: { label: 'Slippery slope', color: [80, 220, 255] },
  lowgrip: { label: 'Low grip', color: [60, 120, 255] },
  barrier: { label: 'Invisible barrier', color: [255, 0, 255] },
  ledge: { label: 'Ledge grab line', color: [255, 230, 0] },
  hazard0: { label: 'Pit / drown', color: [255, 0, 0] },
  hazard1: { label: 'Hazard (damage)', color: [255, 90, 0] },
  hazard2: { label: 'Hazard (damage)', color: [200, 0, 120] },
  hazard3: { label: 'Hazard (damage)', color: [255, 0, 90] },
  zone_water: { label: 'Water', color: [40, 90, 255] },
  zone: { label: 'Trigger zone', color: [90, 90, 120] },
};

export function surfaceColor(kind: string): [number, number, number] {
  if (kind.startsWith('zone_hazard')) return surfaceColor(kind.slice(5));
  return SURFACE_INFO[kind]?.color ?? (kind.startsWith('hazard') ? [180, 0, 0] : [200, 200, 200]);
}

const BOX = new Set([0x00, 0x01, 0x02, 0x36, 0x44, 0x4e, 0x4f, 0x50, 0x51]);
const HALF_BOX: Record<number, [number, number]> = { 0x3c: [0, -1], 0x3d: [-1, 0], 0x3e: [0, 1], 0x3f: [1, 0] };
type Seg = [number, number, number, number];
const LEDGE: Record<number, Seg[]> = {
  0x03: [[-1, 0, 1, 0]], 0x05: [[-1, 0, 1, 0]], 0x04: [[0, -1, 0, 1]], 0x06: [[0, -1, 0, 1]],
  0x2a: [[0, 0, 1, 0], [0, 0, 0, 1]], 0x2b: [[0, 0, 1, 0], [0, -1, 0, 0]],
  0x2c: [[-1, 0, 0, 0], [0, -1, 0, 0]], 0x2d: [[-1, 0, 0, 0], [0, 0, 0, 1]],
  0x2e: [[-1, -1, 1, -1]], 0x2f: [[-1, -1, -1, 1]], 0x30: [[-1, 1, 1, 1]], 0x31: [[1, -1, 1, 1]],
  0x32: [[-1, -1, 1, -1], [-1, -1, -1, 1]], 0x33: [[-1, -1, -1, 1], [-1, 1, 1, 1]],
  0x34: [[1, -1, 1, 1], [-1, 1, 1, 1]], 0x35: [[-1, -1, 1, -1], [1, -1, 1, 1]],
  0x37: [[1, -1, -1, 1]], 0x39: [[1, -1, -1, 1]], 0x38: [[-1, -1, 1, 1]], 0x3a: [[-1, -1, 1, 1]],
  0x4a: [], 0x4b: [], 0x4c: [], 0x4d: [],
};
const RING: Record<number, [number, number] | null> = { 0x36: null, 0x44: null, 0x4e: [0, -1], 0x4f: [-1, 0], 0x50: [0, 1], 0x51: [1, 0] };
const NOT_MESHED = new Set([0x46, 0x47, 0x48, 0x49, 0x52, 0x53, 0x54]);

/** Truncating integer division, as the MIPS code does it. */
const tdiv = (a: number, b: number) => Math.trunc(a / b);
const isqrt = (n: number) => Math.floor(Math.sqrt(Math.max(0, n)));

/**
 * Height above the cell floor of collision shape `shape` at cell-local (lx, lz),
 * or null for no hit. Ground-query semantics of 0x8004E33C…0x8004F330.
 */
export function collSurface(shape: number, p: readonly number[], lx: number, lz: number): number | null {
  const [p0, p1, p2] = p;
  if (BOX.has(shape) || shape in HALF_BOX) {
    const [sx, sz] = HALF_BOX[shape] ?? [0, 0];
    if (p0 === 0 || p2 === 0 || Math.abs(lx - sx * p0) > p0 || Math.abs(lz - sz * p2) > p2) return null;
    return p1;
  }
  const inside = -p0 <= lx && lx <= p0 && -p2 <= lz && lz <= p2;
  const dir = (i: number) => [lz, -lx, -lz, lx][i];
  if (shape >= 0x07 && shape <= 0x0a) return inside ? 256 + dir(shape - 7) : null;
  if (shape >= 0x40 && shape <= 0x43) return inside ? p1 : null;
  if (shape >= 0x0b && shape <= 0x12) {
    if (!inside) return null;
    const i = shape - 0x0b;
    return 128 + 256 * (i % 2) + tdiv(dir(i >> 1), 2);
  }
  if (shape >= 0x13 && shape <= 0x22) {
    if (!inside) return null;
    const i = shape - 0x13;
    return 64 + 128 * (i % 4) + tdiv(dir(i >> 2), 4);
  }
  if (shape === 0x23 || shape === 0x3b || shape === 0x45) return isqrt(lx * lx + lz * lz) < p0 ? p1 : null;
  if (shape === 0x24) return Math.abs(lz) <= p2 && Math.abs(lx) <= p0 ? isqrt(p2 * p2 - lz * lz) : null;
  if (shape === 0x25) return Math.abs(lz) <= p2 && Math.abs(lx) <= p0 ? isqrt(p0 * p0 - lx * lx) : null;
  if (shape >= 0x26 && shape <= 0x29) {
    const d = [lx + lz, lx - lz, -lx - lz, lz - lx][shape - 0x26];
    return inside && d >= 0 ? p1 : null;
  }
  if (shape >= 0x55 && shape <= 0x58) {
    if (!inside) return null;
    if (p0 <= 64 || p2 <= 64) return p1;
    const half = tdiv(p1, 2);
    if (shape === 0x55 || shape === 0x57) {
      const d = tdiv(half * lz, p2);
      return shape === 0x55 ? half + d : half - d;
    }
    const d = tdiv(half * lx, p0);
    return shape === 0x58 ? half + d : half - d;
  }
  return null;
}

/** Shapes that come in four directions: [first, shapes per direction, step of a quarter turn, has rotation bits]. */
const DIRECTIONAL: [number, number, 1 | -1, boolean][] = [
  [0x07, 1, -1, true], [0x0b, 2, -1, true], [0x13, 4, -1, true], [0x40, 1, -1, true], // ramps: +z, −x, −z, +x
  [0x26, 1, 1, true], [0x3c, 1, 1, true], // diagonal and side halves
  [0x4e, 1, 1, false], [0x55, 1, -1, false], // half rings, free-size ramps
];
const ROUND_OR_SQUARE = new Set([0x00, 0x01, 0x02, 0x23, 0x36, 0x3b, 0x44, 0x45, 0x59]);

/**
 * A collision shape after `turn` quarter turns (same direction as scenery instances).
 * The direction is part of the shape number; the word's rotation bits only repeat it (one
 * value per shape on the whole disc). Null for shapes whose orientation is not understood
 * (quarter-circle walls, half-pipes, ledge lines).
 */
export function turnShape(shape: number, turn: number): { shape: number; rot: number } | null {
  const t = turn & 3;
  for (const [first, per, step, bits] of DIRECTIONAL) {
    if (shape < first || shape >= first + per * 4) continue;
    const dir = (((shape - first) / per | 0) + step * t) & 3;
    return { shape: first + dir * per + ((shape - first) % per), rot: bits ? dir : 0 };
  }
  if (ROUND_OR_SQUARE.has(shape)) return { shape, rot: 0 };
  if (shape === 0x24 || shape === 0x25) return { shape: t & 1 ? shape ^ 1 : shape, rot: 0 }; // logs along x / z
  return null;
}

function ringSurface(shape: number, p: readonly number[], lx: number, lz: number): number | null {
  const side = RING[shape];
  if (side && lx * side[0] + lz * side[1] <= 0) return null;
  const w = Math.max(64, Math.floor((p[0] * 75) / 1000));
  const d = isqrt(lx * lx + lz * lz);
  return p[0] - (w >> 1) < d && d < p[0] + (w >> 1) ? p[1] : null;
}

/** Classify a surface attribute word (docs/re/level-format.md §5.3). */
export function surfaceKind(attr: number, shape?: number): string {
  if (shape !== undefined && shape in LEDGE && !(attr & 0x8000)) return 'ledge';
  if (attr & 1) return `hazard${(attr >> 1) & 7}`;
  if (attr & 0x8000) return 'barrier';
  const sub = (attr >> 1) & 7;
  if (sub >= 6) return 'slide';
  if (sub === 4 || sub === 5) return 'lowgrip';
  if (attr & 0x4000) return 'nograb';
  return 'solid';
}

export interface CollisionTri {
  tri: [Vec3, Vec3, Vec3];
  kind: string;
  /** Index of the grid record / volume / terrain cell that produced it. */
  source: { type: 'record' | 'volume' | 'terrain'; index: number };
}

type HeightFn = (lx: number, lz: number) => number | null;

/**
 * Sample `height` on a grid over [−half, half]² around (cx, cz); emit top
 * triangles and vertical side walls down to y = bottom.
 */
function shapeMesh(height: HeightFn, bottom: number, cx: number, cz: number, half: number, step: number, out: CollisionTri[], kind: string, source: CollisionTri['source']): void {
  const n = Math.max(1, Math.floor((2 * half) / step));
  const ks = Array.from({ length: n + 1 }, (_, i) => -half + i * step);
  const H: (number | null)[] = [];
  for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) H[i * (n + 1) + j] = height(ks[i], ks[j]);
  const h = (i: number, j: number) => H[i * (n + 1) + j];
  const cen: (number | null)[] = [];
  const c = (i: number, j: number) => (i < 0 || j < 0 || i >= n || j >= n ? undefined : cen[i * n + j]);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const v = height(Math.floor((ks[i] + ks[i + 1]) / 2), Math.floor((ks[j] + ks[j + 1]) / 2));
      cen[i * n + j] = v;
      if (v === null) continue;
      const corners: [number, number][] = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]];
      const pts = corners.map(([a, b]): Vec3 => [cx + ks[a], bottom - (h(a, b) ?? v), cz + ks[b]]);
      out.push({ tri: [pts[0], pts[1], pts[2]], kind, source });
      out.push({ tri: [pts[0], pts[2], pts[3]], kind, source });
    }
  }
  const edges: [number, number, [number, number], [number, number]][] = [];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const v = cen[i * n + j];
      if (v === null) continue;
      edges.length = 0;
      edges.push([-1, 0, [i, j], [i, j + 1]], [1, 0, [i + 1, j], [i + 1, j + 1]], [0, -1, [i, j], [i + 1, j]], [0, 1, [i, j + 1], [i + 1, j + 1]]);
      for (const [di, dj, e0, e1] of edges) {
        const nb = c(i + di, j + dj);
        if (nb !== undefined && nb !== null && Math.abs(nb - v) < step) continue;
        const top = bottom - v;
        const lo = bottom - (nb ?? 0);
        if (lo <= top) continue;
        const q: Vec3[] = [
          [cx + ks[e0[0]], top, cz + ks[e0[1]]], [cx + ks[e1[0]], top, cz + ks[e1[1]]],
          [cx + ks[e1[0]], lo, cz + ks[e1[1]]], [cx + ks[e0[0]], lo, cz + ks[e0[1]]],
        ];
        out.push({ tri: [q[0], q[1], q[2]], kind, source });
        out.push({ tri: [q[0], q[2], q[3]], kind, source });
      }
    }
  }
}

/** Height of a free-placed volume above its bottom, or null for the curved walls that are not understood. */
export function volumeSurface(v: CollisionVolume): HeightFn | null {
  const [p0, p1, p2] = v.p;
  if (v.cls === 3 && NOT_MESHED.has(v.shape)) return null;
  if (v.cls === 3 && v.shape in RING) return (lx, lz) => ringSurface(v.shape, v.p, lx, lz);
  if ((v.cls === 3 || v.cls === 9) && v.shape !== 0x24 && v.shape !== 0x25) return (lx, lz) => (isqrt(lx * lx + lz * lz) < p0 ? p1 : null);
  const shaped = v.cls === 2 || v.cls === 4 || v.cls === 3;
  return (lx, lz) => (Math.abs(lx) <= p0 && Math.abs(lz) <= p2 ? (shaped ? collSurface(v.shape, v.p, lx, lz) : p1) : null);
}

/** Lines to hang on to, which are neither floor nor wall. */
export const isLedge = (shape: number): boolean => shape in LEDGE;
/** Curved shapes whose surface is not understood. */
export const isCurved = (shape: number): boolean => NOT_MESHED.has(shape);

export interface CollisionMeshOptions {
  step?: number;
  terrain?: boolean;
  volumes?: boolean;
  /** Also emit non-colliding trigger zones (water, pits), which cover large areas. */
  zones?: boolean;
}

export function collisionTris(level: Level, opts: CollisionMeshOptions = {}): CollisionTri[] {
  const step = opts.step ?? 64;
  const c: Collision = level.collision;
  const out: CollisionTri[] = [];
  // Only records the game can reach: through a grid cell's head and the per-column chain.
  const reachable = new Set<number>();
  for (const head of c.cells) {
    for (let i = head, guard = 0; i >= 0 && i < c.records.length && !reachable.has(i) && guard < 4096; guard++) {
      reachable.add(i);
      i = c.records[i].next;
    }
  }
  c.records.forEach((r, index) => {
    if (!reachable.has(index)) return;
    const cxw = c.origin[0] + r.cx * 512 + 256;
    const czw = c.origin[1] + r.cz * 512 + 256;
    const bottom = -r.cy * 512;
    const kind = surfaceKind(r.p[3] & 0xffff, r.shape);
    const source = { type: 'record' as const, index };
    if (r.shape in LEDGE) {
      const segs = LEDGE[r.shape].length ? LEDGE[r.shape] : ([[-1, -1, 1, -1], [1, -1, 1, 1], [1, 1, -1, 1], [-1, 1, -1, -1]] as Seg[]);
      const top = bottom - r.p[1];
      for (const [x0, z0, x1, z1] of segs) {
        const a: Vec3 = [cxw + x0 * 256, top, czw + z0 * 256];
        const b: Vec3 = [cxw + x1 * 256, top, czw + z1 * 256];
        const a2: Vec3 = [a[0], top + 64, a[2]];
        const b2: Vec3 = [b[0], top + 64, b[2]];
        out.push({ tri: [a, b, b2], kind, source });
        out.push({ tri: [a, b2, a2], kind, source });
      }
      return;
    }
    shapeMesh((lx, lz) => collSurface(r.shape, r.p, lx, lz), bottom, cxw, czw, 256, step, out, kind, source);
  });
  if (opts.volumes ?? true) {
    c.volumes.forEach((v, index) => {
      if ((v.flags & 0x8000) && v.kind !== 9) return; // switched off
      const zone = v.kind === 9 && (v.flags & 0x8000) !== 0;
      if (zone && !opts.zones) return;
      if (zone && v.pos[0] <= -30000) return; // parked
      const [x, y, z] = v.pos;
      const [p0, , p2] = v.p;
      let kind = surfaceKind(v.attr) === 'solid' ? 'volume' : surfaceKind(v.attr);
      if (zone) kind = v.zoneType === 1 ? 'zone_water' : kind.startsWith('hazard') ? `zone_${kind}` : 'zone';
      const fn = volumeSurface(v);
      if (!fn) return;
      const half = Math.max(p0, p2, 1);
      const st = Math.max(step, Math.floor((2 * half) / 32));
      shapeMesh(fn, y, x, z, half, st, out, kind, { type: 'volume', index });
    });
  }
  if ((opts.terrain ?? true) && level.terrain) {
    const t = level.terrain;
    forEachTerrainTri(t, ({ cell, v: tri }) => {
      const k = surfaceKind(t.cells[cell] >>> 16);
      out.push({ tri, kind: k === 'solid' ? 'terrain' : k, source: { type: 'terrain', index: cell } });
    });
  }
  return out;
}

export interface CollisionBatch {
  kind: string;
  label: string;
  positions: Float32Array;
  color: [number, number, number];
}

/** Collision triangles grouped by surface kind, ready for a viewport. */
export function collisionBatches(level: Level, opts?: CollisionMeshOptions): CollisionBatch[] {
  const groups = new Map<string, number[]>();
  for (const t of collisionTris(level, opts)) {
    let g = groups.get(t.kind);
    if (!g) groups.set(t.kind, (g = []));
    for (const p of t.tri) g.push(p[0], p[1], p[2]);
  }
  return [...groups].map(([kind, pos]) => ({
    kind,
    label: SURFACE_INFO[kind]?.label ?? (kind.startsWith('zone_hazard') ? `${SURFACE_INFO[kind.slice(5)]?.label ?? 'Hazard'} zone` : kind),
    positions: new Float32Array(pos),
    color: surfaceColor(kind),
  }));
}
