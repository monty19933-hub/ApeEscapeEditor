import { hasGround } from '../formats/terrain.js';
import { TUBE_WALL, atLedge, collSurface, isCurved, isLedge, isTube, volumeSolids } from '../formats/collision.js';
import type { CollisionVolume, Level, Vec3 } from '../formats/level.js';

/** Something solid above a point of the map. Heights count upwards here, unlike in the game's data. */
interface Solid { bottom: number; top: number; bad: boolean }

/** Spike gets up 338 with one jump. */
const LIFT = 290;
/** Room he needs above his feet. */
const BODY = 200;
const STRIDE = 48;
/** Steps without ground that a jump crosses easily. */
const LEAP = 6;
/** Steepest ground he can walk up, for one stride: a rough value that mixes rely on. */
const SLOPE = 64;
/** The true one, measured in the game: 512 up on 512 can be climbed, 576 not. */
const STEEPEST = 1.03;
const SHOULDER = 64;
/** How near to a fence nobody stands: a whole stride, as its line belongs to one of two cells only. Spike stops 76 in front of it. */
const FENCE = STRIDE;
/** How far a path point may hang above the ground, or lie in it. */
const HOVER = 200, SUNK = 100;
/** Where he floats, below the surface of the water. */
const AFLOAT = 100;

/**
 * Says whether Spike can walk somewhere, from the collision data of a room alone. Meant to be on the
 * safe side: moving platforms, slides and harmful ground all count as no way through.
 */
export class Footing {
  private volumes: { v: CollisionVolume; solids: (lx: number, lz: number) => [number, number][]; bad: boolean; more: number }[];
  private water: CollisionVolume[];
  private harm: CollisionVolume[];

  /**
   * @param unseen whether ground counts that is not drawn. It carries Spike all the same, unless it is a hole.
   * Mixes leave it out: nobody should have to look for a monkey across an invisible floor, and old codes stay as they are.
   * @param curves whether curved ramps and tubes can be walked. Codes made before they were understood took them for obstacles.
   * @param fences whether thin walls hold him up. Codes made before that was seen took no notice of them.
   */
  constructor(private level: Level, private unseen = false, curves = true, private fences = true) {
    const all = level.collision.volumes, off = (v: CollisionVolume) => (v.flags & 0x8000) !== 0;
    this.volumes = all.filter((v) => !off(v)).map((v) => {
      const block = !curves && v.cls === 3 && isCurved(v.shape);
      return { v, solids: block ? () => [[0, v.p[1]]] : volumeSolids(v), bad: block || v.kind !== 0 || slippery(v.attr), more: !block && isTube(v.shape) ? TUBE_WALL : 0 };
    });
    this.water = all.filter((v) => v.kind === 9 && off(v) && v.zoneType === 1);
    this.harm = all.filter((v) => v.kind === 9 && off(v) && v.attr & 1);
  }

  /** Whether the path point is under water. */
  wet(p: Vec3): boolean {
    return this.water.some((v) => within(v, p[0], p[2]) && -p[1] < -v.pos[1] + v.p[1] - AFLOAT / 2 && -p[1] >= -v.pos[1] - HOVER);
  }

  /** Whether Spike gets from one point to the other in a straight line, with jumps where they are needed. */
  walk(a: Vec3, b: Vec3): boolean {
    const dx = b[0] - a[0], dz = b[2] - a[2], far = Math.hypot(dx, dz), n = Math.max(1, Math.ceil(far / STRIDE));
    const side: [number, number] = far ? [(-dz / far) * SHOULDER, (dx / far) * SHOULDER] : [SHOULDER, 0];
    // Where he can be after each stride: height, and strides since he left the ground.
    let at = new Map<number, number>(this.floors(a[0], a[2]).filter((f) => f >= -a[1] - HOVER && f <= -a[1] + SUNK).map((f) => [f, 0]));
    for (let i = 1; i <= n; i++) {
      const x = a[0] + (dx * i) / n, z = a[2] + (dz * i) / n;
      const here = this.solids(x, z), floors = this.floors(x, z, here), left = this.solids(x + side[0], z + side[1]), right = this.solids(x - side[0], z - side[1]);
      const ground = this.ground(x, z), next = new Map<number, number>();
      const put = (h: number, air: number) => { if (!((next.get(h) ?? Infinity) <= air)) next.set(h, air); };
      for (const [h, air] of at) {
        for (const f of floors) {
          if (f > h + LIFT || f < h - LIFT || (f === ground && !air && f - h > SLOPE)) continue;
          if (blocked(left, f) && blocked(right, f)) continue;
          put(f, 0);
        }
        if (air < LEAP && !blocked(here, h)) put(h, air + 1);
      }
      at = next;
      if (!at.size) return false;
    }
    return [...at].some(([h, air]) => !air && h >= -b[1] - HOVER && h <= -b[1] + SUNK);
  }

  /** Whether a straight line stays under water with nothing solid in the way. */
  swim(a: Vec3, b: Vec3): boolean {
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / STRIDE));
    for (let i = 0; i <= n; i++) {
      const p = a.map((x, k) => x + ((b[k] - x) * i) / n) as Vec3;
      if (!this.wet(p) || this.solids(p[0], p[2]).some((s) => s.top > -p[1] + SHOULDER && s.bottom < -p[1] + BODY)) return false;
    }
    return true;
  }

  /** Whether Spike gets from one point to the other and back without changing between land and water. */
  open(a: Vec3, b: Vec3): boolean {
    const wet = this.wet(a);
    return wet === this.wet(b) && (wet ? this.swim(a, b) && this.swim(b, a) : this.walk(a, b) && this.walk(b, a));
  }

  /** Heights he can stand (or float) at. */
  private floors(x: number, z: number, solids = this.solids(x, z)): number[] {
    const tops = solids.filter((s) => !s.bad).map((s) => s.top);
    for (const v of this.water) if (within(v, x, z)) tops.push(-v.pos[1] + v.p[1] - AFLOAT);
    const harm = this.harm.filter((v) => within(v, x, z));
    return tops.filter((f) => !solids.some((s) => s.top > f && s.bottom < f + BODY) && !harm.some((v) => f >= -v.pos[1] - 1 && f < -v.pos[1] + v.p[1]));
  }

  /** Heights he can stand (or float) at, counted upwards. */
  stands(x: number, z: number): number[] { return [...new Set(this.floors(x, z))]; }

  /** Whether something he cannot step onto rises here above a height. */
  wall(x: number, z: number, h: number): boolean { return blocked(this.solids(x, z), h); }

  private solids(x: number, z: number): Solid[] {
    const c = this.level.collision, out: Solid[] = [];
    const cx = Math.floor((x - c.origin[0]) / 512), cz = Math.floor((z - c.origin[1]) / 512);
    if (cx >= 0 && cz >= 0 && cx < c.w && cz < c.h) {
      const lx = Math.round(x - c.origin[0] - cx * 512 - 256), lz = Math.round(z - c.origin[1] - cz * 512 - 256);
      for (let i = c.cells[cz * c.w + cx], guard = 0; i >= 0 && i < c.records.length && guard < 256; i = c.records[i].next, guard++) {
        const r = c.records[i], bottom = r.cy * 512, attr = r.p[3] & 0xffff;
        // An invisible barrier along a ledge line (curved shapes never stand in the grid): nothing gets through here.
        if (isCurved(r.shape) || (isLedge(r.shape) && attr & 0x8000)) { out.push({ bottom, top: bottom + Math.max(r.p[1], 512), bad: true }); continue; }
        if (isLedge(r.shape)) { if (this.fences && atLedge(r.shape, lx, lz, FENCE)) out.push({ bottom, top: bottom + r.p[1], bad: true }); continue; }
        const h = collSurface(r.shape, r.p, lx, lz);
        if (h !== null) out.push({ bottom, top: bottom + h, bad: slippery(attr) });
      }
    }
    for (const { v, solids, bad, more } of this.volumes) {
      const lx = Math.round(x - v.pos[0]), lz = Math.round(z - v.pos[2]);
      if (Math.abs(lx) > v.p[0] + more || Math.abs(lz) > Math.max(v.p[2], v.cls === 3 || v.cls === 9 ? v.p[0] : 0) + more) continue;
      for (const [from, to] of solids(lx, lz)) out.push({ bottom: -v.pos[1] + from, top: -v.pos[1] + to, bad });
    }
    const g = this.ground(x, z);
    if (g !== undefined) out.push({ bottom: -Infinity, top: g, bad: slippery(this.cell(x, z)! >>> 16) || (this.unseen && this.steep(x, z)) });
    return out;
  }

  /** Height of the highest thing one can stand on here; undefined where one falls. */
  top(x: number, z: number): number | undefined {
    const tops = this.solids(x, z).map((s) => s.top);
    return tops.length ? Math.max(...tops) : undefined;
  }

  private cell(x: number, z: number): number | undefined {
    const t = this.level.terrain;
    if (!t) return undefined;
    const i = Math.floor((x - t.origin[0]) / 512), j = Math.floor((z - t.origin[1]) / 512);
    return i >= 0 && j >= 0 && i < t.w && j < t.h ? t.cells[j * t.w + i] : undefined;
  }

  /** Ground he slides down from, whichever way he goes. */
  private steep(x: number, z: number): boolean {
    // Both points in the triangle of (x, z), so that its own steepness is measured.
    const t = this.level.terrain!, mx = Math.floor((x - t.origin[0]) / 512) * 512 + t.origin[0] + 256, mz = Math.floor((z - t.origin[1]) / 512) * 512 + t.origin[1] + 256;
    const u = x - mx, w = z - mz, flat = Math.abs(u) > Math.abs(w), far = flat ? Math.sign(u) || 1 : Math.sign(w) || 1;
    const at = (a: number, b: number) => this.ground(mx + (flat ? a * far : b), mz + (flat ? b : a * far)), o = at(200, 0), p = at(100, 0), q = at(200, 100);
    return o !== undefined && p !== undefined && q !== undefined && Math.hypot((o - p) / 100, (q - o) / 100) > STEEPEST;
  }

  /** Height of the ground: four triangles around the middle of each cell. */
  private ground(x: number, z: number): number | undefined {
    const word = this.cell(x, z), t = this.level.terrain;
    if (word === undefined || !t || !(word & 1 || this.unseen)) return undefined;
    const i = Math.floor((x - t.origin[0]) / 512), j = Math.floor((z - t.origin[1]) / 512);
    const u = (x - t.origin[0]) / 256 - i * 2 - 1, w = (z - t.origin[1]) / 256 - j * 2 - 1;
    if (this.unseen && !hasGround(word, u, w)) return undefined;
    const corner = (a: number, b: number) => t.heights[(j + b) * (t.w + 1) + i + a], mid = t.heights[(t.w + 1) * (t.h + 1) + j * t.w + i];
    const flat = Math.abs(u) > Math.abs(w), r = flat ? Math.abs(u) : Math.abs(w);
    if (r === 0) return -mid;
    const [p, q] = flat ? [corner(u > 0 ? 1 : 0, 0), corner(u > 0 ? 1 : 0, 1)] : [corner(0, w > 0 ? 1 : 0), corner(1, w > 0 ? 1 : 0)];
    const along = ((flat ? w : u) / r + 1) / 2;
    return -(mid * (1 - r) + (p * (1 - along) + q * along) * r);
  }
}

const within = (v: CollisionVolume, x: number, z: number) => Math.abs(x - v.pos[0]) <= v.p[0] && Math.abs(z - v.pos[2]) <= v.p[2];
/** Harmful ground, and ground that Spike slides down. */
const slippery = (attr: number) => (attr & 1) !== 0 || ((attr >> 1) & 7) >= 6;
const blocked = (solids: Solid[], h: number) => solids.some((s) => s.top > h + LIFT && s.bottom < h + BODY);
