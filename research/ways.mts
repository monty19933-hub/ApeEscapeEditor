/**
 * Finds ways for Spike through rooms with their original layout, from the finished collision data of a disc.
 *   node_modules/.bin/tsx research/ways.mts survey <disc.bin> [rooms, hex...]     what each start reaches on foot
 *   node_modules/.bin/tsx research/ways.mts gaps <disc.bin> <rooms, hex...>       the narrowest places between what he reaches and what not
 *   node_modules/.bin/tsx research/ways.mts map <disc.bin> <room, hex> <x> <z> [r]    the heights around a place
 *   node_modules/.bin/tsx research/ways.mts courses <disc.bin>                    Jake's way through the two races
 *   node_modules/.bin/tsx research/ways.mts rooms <disc.bin>                      rooms, ways out and monkeys for play_mix.py
 *   node_modules/.bin/tsx research/ways.mts serve <disc.bin>                      answers questions, one JSON line each (mix_player.py)
 * A grid of 64 units. What he can do was measured in the running game (docs/re/gameplay-ram.md §7.3).
 */
import * as readline from 'node:readline';
import { BinImage } from '../packages/core/src/disc/image.js';
import { findFile, readIso } from '../packages/core/src/disc/iso9660.js';
import { Hed, readMember } from '../packages/core/src/game/archive.js';
import { readAreas } from '../packages/core/src/game/areas.js';
import { PsxExe } from '../packages/core/src/game/exe.js';
import { parseLevel } from '../packages/core/src/formats/level.js';
import { STAGE_NAMES } from '../packages/core/src/game/levelNames.js';
import { Footing } from '../packages/core/src/game/footing.js';

const G = 64, HEAD = 200, STEEP = 70, HOP = 270, LEAP = 590, OUT_OF_WATER = 520;
/** Heights of a double jump by distance, and of a double jump with the Sky Flyer from its top on. */
const curve = (pts: [number, number][]) => (d: number) => {
  if (d <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) if (d <= pts[i][0]) { const [a, h] = pts[i - 1], [b, k] = pts[i]; return h + ((k - h) * (d - a)) / (b - a); }
  const [a, h] = pts[pts.length - 2], [b, k] = pts[pts.length - 1];
  return k + ((k - h) * (d - b)) / (b - a);
};
const JUMP = curve([[650, 590], [780, 520], [870, 400], [963, 250], [1056, 50], [1120, -60], [1250, -320]]);
/** A double jump from standing (button first, then the stick): he picks up speed only slowly in the air. */
const STAND = curve([[300, 590], [390, 530], [512, 360], [600, 180], [660, 20], [790, -330], [920, -800]]);
const FLY = curve([[200, 1050], [340, 1030], [517, 905], [600, 870], [760, 880], [927, 945], [1096, 945], [1264, 870], [1432, 735], [1768, 455], [2105, 175], [2275, 35], [2400, -80]]);
/** A double jump from the top of a pole, to the side of where he took hold of it: measured from the pole's middle line. */
const POLE = curve([[130, 368], [255, 455], [330, 440], [414, 370], [506, 255], [599, 90], [692, -125], [785, -390], [878, -700], [971, -1060], [1060, -1350]]);
const FAR = { stand: 900, jump: 1300, fly: 2350 };
const NONE: any[] = [];
const DIRS = Array.from({ length: 16 }, (_, k) => [Math.sin((k * Math.PI) / 8), Math.cos((k * Math.PI) / 8)] as const);
const EIGHT = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;

type P = [number, number, number];
interface Node { i: number; j: number; y: number; steep: boolean; wet: boolean; shallow?: boolean }
type How = 'walk' | 'hop' | 'leap' | 'dash' | 'drop' | 'fly' | 'swim' | 'board' | 'ride' | 'off';
/** board: onto a moving piece when it is at `pos`; off: down from it there. */
export interface Step { at: P; how: How; piece?: number; pos?: P; slope?: boolean }
/** A piece on the move: the places of one round, each with the passes since the first. */
interface Ferry { i: number; p: P; at: P[]; t: number[]; loop: boolean; round: number }

/** A room as it is now: with the doors and platforms where they are. Heights count upwards inside, as in the game outside. */
export class Land {
  W: number; H: number; ox: number; oz: number;
  nodes: Node[] = []; at: number[][]; walls: any[][];
  /** Thin walls between a place and the next one in x, and in z: fences and grilles that lie between two places. */
  private thinX: any[][] = []; private thinZ: any[][] = [];
  constructor(level: any) {
    this.outs = (level.exits ?? []).filter((o: any) => o.toArea > 0 && o.toArea < 0x70);
    this.solids = (level.objects ?? []).filter((o: any) => o.type === 0x44).map((o: any) => [...o.pos, 330]);
    const c = level.collision, t = level.terrain;
    this.poles = level.collision.volumes.filter((v: any) => (v.shape === 0x59 || v.shape === 0x3b) && !(v.flags & 0x8000)).map((v: any) => ({ pos: v.pos, p: v.p, trunk: v.shape === 0x3b }));
    // Trunks among the solids of the grid (rooms 01 and 1D).
    c.cells.forEach((first: number, i: number) => { for (let k = first, g = 0; k >= 0 && g < 64; k = c.records[k].next, g++) { const r = c.records[k]; if (r.shape === 0x3b) this.poles.push({ pos: [c.origin[0] + (i % c.w) * 512 + 256 + r.cx, -(r.cy * 512), c.origin[1] + Math.floor(i / c.w) * 512 + 256 + r.cz], p: r.p, trunk: true }); } });
    this.W = Math.max(c.w, t?.w ?? 0) * 8; this.H = Math.max(c.h, t?.h ?? 0) * 8; this.ox = -this.W * 32; this.oz = -this.H * 32;
    this.at = Array.from({ length: this.W * this.H }, () => []); this.walls = new Array(this.W * this.H); this.scan(level);
  }
  private volumes: any[] = [];
  /** Poles (shape 0x59: he stops 256 below the top) and tree trunks (0x3B: he swings himself onto the top). */
  private poles: any[] = [];
  /** Layers that kill, by place: a pit has one above its floor, and whoever falls through it has fallen. */
  private deadly: [number, number][][] = [];
  private kills = (k: number, from: number, to: number) => this.deadly[k] !== undefined && this.deadly[k].some(([low, top]) => top > from + 5 && low < to);
  /** The room again after something has moved: only the places around that are looked at anew. False: too much of it, build a new one. */
  update(level: any): boolean {
    const now = level.collision.volumes, same = (a: any, b: any) => a.flags === b.flags && a.attr === b.attr && a.pos.every((q: number, k: number) => q === b.pos[k]) && a.p.every((q: number, k: number) => q === b.p[k]);
    const other = now.flatMap((v: any, i: number) => (same(v, this.volumes[i]) ? [] : [v, this.volumes[i]])).filter((v: any) => Math.abs(v.pos[0]) < 29000); if (now.length !== this.volumes.length || this.nodes.length > 600000) return false;
    this.scan(level, other); return true;
  }
  private scan(level: any, around?: any[]): void {
    const foot = new Footing(level, true) as any, c = level.collision, every = foot.volumes; this.volumes = c.volumes;
    const slim = c.volumes.filter((v: any) => !(v.flags & 0x8000) && v.kind !== 9 && Math.min(v.p[0], v.p[2]) < G / 2 + 8);
    const water = foot.water, harm = foot.harm.map((v: any) => ({ v, top: -v.pos[1] + v.p[1], low: -v.pos[1] - 1 }));
    const inside = (v: any, x: number, z: number) => Math.abs(x - v.pos[0]) <= v.p[0] && Math.abs(z - v.pos[2]) <= v.p[2];
    const by = (v: any, x: number, z: number, far: number) => { const r = Math.max(v.p[0], v.p[2]) + far; return Math.abs(x - v.pos[0]) <= r && Math.abs(z - v.pos[2]) <= r; };
    // Eight by eight places at a time, with only the volumes that can matter there.
    for (let J = 0; J < this.H; J += 8) for (let I = 0; I < this.W; I += 8) { const X = this.x(I) + 224, Z = this.z(J) + 224; if (around && !around.some((v) => by(v, X, Z, 640))) continue; foot.volumes = every.filter((q: any) => by(q.v, X, Z, 640)); const thin = slim.filter((v: any) => by(v, X, Z, 640));
    for (let j = J; j < J + 8; j++) for (let i = I; i < I + 8; i++) {
      const x = this.x(i), z = this.z(j), s = foot.solids(x, z), k = j * this.W + i; this.walls[k] = s; this.at[k] = []; delete this.thinX[k]; delete this.thinZ[k];
      const between = (q: any[]) => { const r = q.filter((o) => o.bottom > -30000 && !s.some((w: any) => w.top >= o.top - 8 && w.bottom <= o.bottom + 8)); return r.length ? r : NONE; };
      if (thin.some((v: any) => Math.abs(x + G / 2 - v.pos[0]) <= v.p[0] + G && Math.abs(z - v.pos[2]) <= v.p[2] + G)) this.thinX[k] = between(foot.solids(x + G / 2, z)); if (thin.some((v: any) => Math.abs(x - v.pos[0]) <= v.p[0] + G && Math.abs(z + G / 2 - v.pos[2]) <= v.p[2] + G)) this.thinZ[k] = between(foot.solids(x, z + G / 2));
      const wet = water.filter((v: any) => inside(v, x, z)).map((v: any) => [-v.pos[1], -v.pos[1] + v.p[1] - 100]), bad = harm.filter((q: any) => inside(q.v, x, z)); if (bad.length) this.deadly[k] = bad.map((h: any) => [h.low, h.top]); else delete this.deadly[k];
      const tops = new Map<number, Node>();
      for (const q of s) if (!s.some((o: any) => o.top > q.top && o.bottom < q.top + HEAD)) {
        let y = q.top, w = false, shallow = false; for (const [low, top] of wet) if (y >= low - 300 && y < top - 60) { shallow = y > top - 130; y = top; w = true; }
        if (y > 30000 || (q.harm && !w) || bad.some((h: any) => y > h.low && y <= h.top + 1 /* the ground can lie right at its top, as in 3A */)) continue;
        tops.set(Math.round(y), { i, j, y, steep: q.bad && !w, wet: w, shallow });
      }
      // Open water without a bottom, or with one far below: he floats all the same.
      for (const [, y] of wet) if (![...tops.values()].some((n) => Math.abs(n.y - y) < 60) && !s.some((o: any) => o.top > y && o.bottom < y + HEAD)) tops.set(Math.round(y), { i, j, y, steep: false, wet: true });
      for (const n of tops.values()) { this.at[k].push(this.nodes.length); this.nodes.push(n); }
    } }
  }
  x = (i: number) => this.ox + i * G + G / 2; z = (j: number) => this.oz + j * G + G / 2;
  place = (n: Node): P => [this.x(n.i), -Math.round(n.y), this.z(n.j)];
  cell = (i: number, j: number) => (i < 0 || j < 0 || i >= this.W || j >= this.H ? -1 : j * this.W + i);

  /** The place somebody stands at (y as in the game), or one next to it. */
  near(p: P, reach = 320, up = 330): number {
    const ci = Math.floor((p[0] - this.ox) / G), cj = Math.floor((p[2] - this.oz) / G); let best = -1, cost = Infinity; const r = Math.ceil(reach / G);
    for (let j = cj - r; j <= cj + r; j++) for (let i = ci - r; i <= ci + r; i++) { const k = this.cell(i, j); if (k < 0) continue;
      for (const m of this.at[k]) { const n = this.nodes[m], dy = n.y + p[1]; if (Math.abs(dy) > up) continue; const c = Math.hypot(this.x(i) - p[0], this.z(j) - p[2]) + Math.abs(dy) * (dy > 60 ? 3 : 1) + (n.steep ? 60 : 0); if (c < cost) { cost = c; best = m; } } }
    return best;
  }
  /** Whether something thin stands between two neighbouring places, at a height between two values. */
  private fence(k: number, dx: number, dz: number, from: number, to: number): boolean {
    const no = (w: any[] | undefined) => !!w && w !== NONE && w.some((s) => s.top > from && s.bottom < to);
    return (dx !== 0 && no(this.thinX[dx > 0 ? k : k - 1])) || (dz !== 0 && no(this.thinZ[dz > 0 ? k : k - this.W])) || (dx !== 0 && dz !== 0 && (no(this.thinX[(dx > 0 ? k : k - 1) + dz * this.W]) || no(this.thinZ[(dz > 0 ? k : k - this.W) + dx])));
  }
  private high = (k: number, from: number, to: number) => this.walls[k].some((s: any) => s.top > from && s.bottom < to);

  /** Where one gets to from a place: [place, cost, how]. */
  *next(m: number, fly: boolean): Generator<[number, number, Step['how']]> {
    const n = this.nodes[m], here = n.j * this.W + n.i;
    for (const [dx, dz] of EIGHT) {
      const k = this.cell(n.i + dx, n.j + dz); if (k < 0) continue; const far = dx && dz ? 1.41 : 1;
      if (dx && dz && [this.cell(n.i + dx, n.j), this.cell(n.i, n.j + dz)].some((q) => q < 0 || !this.at[q].some((b) => Math.abs(this.nodes[b].y - n.y) < 80))) continue;
      for (const o of this.at[k]) { const b = this.nodes[o], up = b.y - n.y;
        if (this.fence(here, dx, dz, Math.max(n.y, b.y) + 75, Math.max(n.y, b.y) + HEAD)) continue;
        if (n.wet && b.wet) { if (Math.abs(up) < 20) yield [o, far * 1.6, 'swim']; continue; }
        if (Math.abs(up) <= STEEP * far) { if (up > 0 && (b.steep || n.steep)) continue; yield [o, far * (b.steep ? 8 : 1) + this.edge(o), 'walk']; continue; }
        if (dx && dz) continue;
        if (up > 0) { if (b.steep || n.steep || (n.wet && n.shallow) || up > (n.wet ? OUT_OF_WATER : LEAP) || this.high(here, n.y + 60, b.y + HEAD) || this.high(k, b.y + 10, b.y + HEAD)) continue; yield [o, up > HOP ? 16 : 8, up > HOP || n.wet ? 'leap' : 'hop']; }
        else if (!this.high(k, b.y + 5, n.y + HEAD) && !this.kills(k, b.y, n.y)) yield [o, 5 + (up < -900 ? 6 : 0), 'drop'];
      }
    }
    if (n.steep || (n.wet && n.shallow)) return;
    // Across a gap, from its edge; with the flyer also up a wall.
    for (const [ux, uz] of DIRS) {
      let edge = false; { const i = Math.floor((this.x(n.i) + ux * 90 - this.ox) / G), j = Math.floor((this.z(n.j) + uz * 90 - this.oz) / G), k = this.cell(i, j); edge = k < 0 || !this.at[k].some((b) => { const d = this.nodes[b].y - n.y; return d > -130 && d <= STEEP * 1.5; }); }
      if (!edge) continue;
      // dash: with a run-up of three places behind him
      let back = 0; for (let y = n.y; back < 3; back++) { const k = this.cell(Math.floor((this.x(n.i) - ux * 64 * (back + 1) - this.ox) / G), Math.floor((this.z(n.j) - uz * 64 * (back + 1) - this.oz) / G)), b = k < 0 ? undefined : this.at[k].find((q) => Math.abs(this.nodes[q].y - y) < 60 && !this.nodes[q].steep && !this.nodes[q].wet); if (b === undefined) break; y = this.nodes[b].y; }
      for (const how of (['leap', ...(back > 2 ? ['dash'] : []), ...(fly && !n.wet ? ['fly'] : [])] as ('leap' | 'dash' | 'fly')[])) {
        const H = how === 'fly' ? FLY : how === 'dash' ? JUMP : STAND, far = how === 'fly' ? FAR.fly : how === 'dash' ? FAR.jump : FAR.stand, top = how === 'fly' ? 1045 : LEAP; let seen = -1, room = Infinity, li = n.i, lj = n.j;
        for (const s of this.walls[here]) if (s.bottom > n.y + 60) room = Math.min(room, s.bottom - n.y - HEAD);
        const least = how === 'dash' ? 512 : 128; for (let d = 64; d <= far; d += 32) {
          const k = this.cell(Math.floor((this.x(n.i) + ux * d - this.ox) / G), Math.floor((this.z(n.j) + uz * d - this.oz) / G)); if (k < 0) break; if (k === seen) continue; seen = k;
          const h = Math.min(H(d) - (n.wet ? 70 : 0), room), ci = k % this.W, cj = (k - ci) / this.W;
          if (Math.abs(ci - li) < 2 && Math.abs(cj - lj) < 2 && this.fence(lj * this.W + li, ci - li, cj - lj, n.y + h, n.y + h + HEAD)) break; li = ci; lj = cj;
          for (const o of this.at[k]) { const b = this.nodes[o], up = b.y - n.y; if (d >= least && !b.steep && up <= h && up <= Math.min(top, room) && !this.high(k, b.y + 5, n.y + h) && !(n.wet && b.wet) && !this.kills(k, b.y, n.y)) yield [o, (how === 'fly' ? 45 : how === 'dash' ? 32 : 22) + d / 40, how]; }
          if (this.walls[k].some((s: any) => s.top > n.y + h && s.bottom < n.y + h + HEAD)) break;
          // He is 130 wide: nothing may stand beside the line either.
          if ([-52, 52].some((w) => { const q = this.cell(Math.floor((this.x(n.i) + ux * d - uz * w - this.ox) / G), Math.floor((this.z(n.j) + uz * d + ux * w - this.oz) / G)); return q < 0 || this.walls[q].some((s: any) => s.top > n.y + h && s.bottom < n.y + h + HEAD); })) break;
          for (const s of this.walls[k]) if (s.bottom > n.y + 60) room = Math.min(room, s.bottom - n.y - HEAD);
        }
      }
    }
  }
  /** Close to an edge or a wall one would rather not walk. */
  private edges = new Map<number, number>();
  private edge(m: number): number {
    let c = this.edges.get(m); if (c !== undefined) return c; const n = this.nodes[m]; c = 0;
    for (const [dx, dz] of EIGHT) for (const r of [1, 2]) { const k = this.cell(n.i + dx * r, n.j + dz * r); if (k < 0 || !this.at[k].some((b) => Math.abs(this.nodes[b].y - n.y) < 90 * r)) c += r === 1 ? 0.35 : 0.12; }
    this.edges.set(m, c); return c;
  }

  /** Places to stand at some distance from a point, the roomy ones first. */
  around(p: P, min: number, max: number, high: number): P[] {
    const out: [number, P][] = [], r = Math.ceil(max / G), ci = Math.floor((p[0] - this.ox) / G), cj = Math.floor((p[2] - this.oz) / G);
    for (let j = cj - r; j <= cj + r; j++) for (let i = ci - r; i <= ci + r; i++) { const k = this.cell(i, j), d = Math.hypot(this.x(i) - p[0], this.z(j) - p[2]); if (k < 0 || d < min || d > max) continue; for (const m of this.at[k]) { const n = this.nodes[m], up = Math.abs(n.y + p[1]); if (n.steep || up > high) continue; out.push([this.edge(m) + up / 60 + d / 300, this.place(n)]); } }
    return out.sort((a, b) => a[0] - b[0]).slice(0, 12).map((q) => q[1]);
  }
  private sloped(m: number): boolean { const n = this.nodes[m]; return EIGHT.slice(0, 4).some(([dx, dz]) => { const k = this.cell(n.i + dx, n.j + dz); return k >= 0 && this.at[k].some((b) => { const d = Math.abs(this.nodes[b].y - n.y); return d > 22 && d < 90; }); }); }
  /** Everything within reach of these places. */
  reach(from: number[], fly: boolean): Uint8Array {
    const seen = new Uint8Array(this.nodes.length + this.rides.length), todo = from.filter((m) => m >= 0); for (const m of todo) seen[m] = 1;
    for (const m of todo) for (const [o] of this.moves(m, fly)) if (!seen[o]) { seen[o] = 1; todo.push(o); }
    return seen;
  }
  /** Places within reach from which one sees a point, the best first. face: the axis a thin target looks along ('x' or 'z'). */
  sights(a: number, goal: P, fly: boolean, face?: 'x' | 'z'): P[] {
    const seen = this.reach([a], fly), out: { c: number; p: P }[] = [], from = this.nodes[a], ty = -goal[1];
    for (let m = 0; m < this.nodes.length; m++) { if (!seen[m]) continue; const n = this.nodes[m]; if (n.steep || n.wet || (n.i + n.j) % 2) continue;
      const x = this.x(n.i), z = this.z(n.j), dx = goal[0] - x, dz = goal[2] - z, d = Math.hypot(dx, dz), dy = ty - (n.y + 170); if (d < 350 || d > 2600 || Math.abs(dy) > d * 2.6) continue;
      if (face && Math.abs(face === 'x' ? dx : dz) < d * 0.45) continue;
      let clear = true, nets = 0, last = n.j * this.W + n.i; for (let t = 48; t < d - 130 && clear; t += 40) { const k = this.cell(Math.floor((x + (dx * t) / d - this.ox) / G), Math.floor((z + (dz * t) / d - this.oz) / G)), y = n.y + 170 + (dy * t) / d; if (k < 0 || this.high(k, y - 25, y + 25)) clear = false;
        else if (k !== last) { for (const w of [this.thinX[Math.min(k, last)], this.thinZ[Math.min(k, last)]]) if (w && w !== NONE && w.some((s) => s.top > y - 25 && s.bottom < y + 25)) nets++; last = k; } }
      if (clear) out.push({ c: Math.abs(d - 900) / 2 + Math.hypot(this.x(from.i) - x, this.z(from.j) - z) / 3 + this.edge(m) * 150 + nets * 1500 + Math.abs(dy) / 2, p: this.place(n) }); }
    out.sort((p, q) => p.c - q.c); const best: P[] = []; for (const { p } of out) { if (best.every((q) => Math.hypot(q[0] - p[0], q[2] - p[2]) > 400)) best.push(p); if (best.length >= 6) break; } return best;
  }
  /** Moving pieces: every place of a round is a place of its own behind the places of the land. */
  private rides: { f: Ferry; k: number }[] = []; private boards = new Map<number, [number, number][]>(); private offs: [number, number][][] = [];
  ferries(list: Ferry[], fly: boolean): void {
    this.rides = []; this.boards = new Map(); this.offs = []; const N = this.nodes.length;
    const inset = (v: number, c: number, h: number) => { const q = Math.max(0, h - 110); return Math.min(c + q, Math.max(c - q, v)); };
    for (const f of list) f.at.forEach((c, k) => {
      const id = N + this.rides.length, top = -c[1] + f.p[1], off: [number, number][] = []; this.rides.push({ f, k }); this.offs.push(off);
      const far = fly ? 1500 : 700, i0 = Math.floor((c[0] - f.p[0] - far - this.ox) / G), i1 = Math.ceil((c[0] + f.p[0] + far - this.ox) / G), j0 = Math.floor((c[2] - f.p[2] - far - this.oz) / G), j1 = Math.ceil((c[2] + f.p[2] + far - this.oz) / G);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const q = this.cell(i, j); if (q < 0 || (i + j) % 2) continue; const x = this.x(i), z = this.z(j), d = Math.hypot(inset(x, c[0], f.p[0]) - x, inset(z, c[2], f.p[2]) - z); if (d > far) continue;
        for (const m of this.at[q]) { const n = this.nodes[m]; if (n.steep) continue; const up = top - n.y, h = Math.min(LEAP, STAND(d + 90)) - 40, H = fly ? Math.max(h, Math.min(900, FLY(Math.max(1000, d + 150))) - 60) : h;
          const under = Math.abs(x - c[0]) < f.p[0] + 60 && Math.abs(z - c[2]) < f.p[2] + 60;
          if (d < 640 && up <= (n.wet ? (d < 200 ? 300 : -1) : h) && up > -700 && !this.high(q, n.y + 60, Math.max(n.y, top) + HEAD) && !(under && up > 60)) { const e: [number, number] = [id, 25 + d / 40 + Math.min(80, f.round / 5)]; const b = this.boards.get(m); if (b) b.push(e); else this.boards.set(m, [e]); }
          if (-up <= H && up < 1500 && !(under && up > 0 && up < 60) && !this.high(q, n.y + 5, Math.max(n.y, top) + HEAD)) off.push([m, 25 + d / 40 + (this.edge(m) > 1 ? 10 : 0)]); } }
    });
    // Poles he can climb: he jumps at one, climbs until his feet are 256 below its top, and jumps off to any side.
    this.poles.forEach((q, i) => {
      const id = N + this.rides.length, feet = -q.pos[1] + q.p[1] - (q.trunk ? 0 : 256), off: [number, number][] = [], [x0, , z0] = q.pos; if (feet < -q.pos[1] + 150) return;
      const best = new Map<number, number>(), ci = Math.floor((x0 - this.ox) / G), cj = Math.floor((z0 - this.oz) / G);
      for (let j = cj - 9; j <= cj + 9; j++) for (let k = ci - 9; k <= ci + 9; k++) { const c = this.cell(k, j); if (c < 0) continue; const x = this.x(k), z = this.z(j), d = Math.hypot(x - x0, z - z0); if (d < 290 || d > 560) continue;
        for (const m of this.at[c]) { const n = this.nodes[m]; if (n.steep || n.wet || n.y < -q.pos[1] - 280 || n.y > feet - (q.trunk ? 456 : 200)) continue;
          let clear = true, y = n.y; for (let t = 48; t < d - 90 && clear; t += 32) { const w = this.cell(Math.floor((x + ((x0 - x) * t) / d - this.ox) / G), Math.floor((z + ((z0 - z) * t) / d - this.oz) / G)); clear = w >= 0 && !this.high(w, y + 75, y + HEAD); }
          if (clear) best.set(m, 20 + (feet - n.y) / 32 + d / 60 + this.edge(m)); } }
      if (!best.size) return;
      if (q.trunk) { const top = this.near([x0, -feet, z0], 90, 40); if (top < 0) return; off.push([top, 2]); }
      else for (let a = 0; a < 32; a++) { const ux = Math.sin((a * Math.PI) / 16), uz = Math.cos((a * Math.PI) / 16); let seen = -1;
        for (let d = 96; d <= (fly ? 2100 : 1050); d += 32) { const h = fly ? Math.max(d < 1050 ? POLE(d) : -1e9, Math.min(700, FLY(d + 260) - 200)) : POLE(d), k = this.cell(Math.floor((x0 + ux * d - this.ox) / G), Math.floor((z0 + uz * d - this.oz) / G)); if (k < 0) break; if (k === seen) continue; seen = k;
          for (const m of this.at[k]) { const n = this.nodes[m], up = n.y - feet; if (n.steep || up > h - 30 || up < -900 || d < 200 && up < -300 || this.high(k, n.y + 5, feet + h) || this.kills(k, n.y, feet)) continue; off.push([m, 25 + d / 40 + (this.edge(m) > 1 ? 10 : 0)]); }
          if (this.walls[k].some((s: any) => s.top > feet + h && s.bottom < feet + h + HEAD)) break; } }
      this.rides.push({ f: { i: -1 - i, p: [64, 0, 64], at: [[x0, -feet, z0]], t: [0], loop: false, round: 0 }, k: 0 }); this.offs.push(off);
      for (const [m, c] of best) { const e: [number, number] = [id, c], b = this.boards.get(m); if (b) b.push(e); else this.boards.set(m, [e]); }
    });
    // From one piece to another, wherever both come by.
    this.rides.forEach((a, x) => this.rides.forEach((b, y) => { if (a.f === b.f) return; const p = a.f.at[a.k], q = b.f.at[b.k], gap = Math.hypot(Math.max(0, Math.abs(p[0] - q[0]) - a.f.p[0] - b.f.p[0] + 220), Math.max(0, Math.abs(p[2] - q[2]) - a.f.p[2] - b.f.p[2] + 220)), up = p[1] - a.f.p[1] - (q[1] - b.f.p[1]); if (gap < 600 && up < 420 && up > -700) this.offs[x].push([N + y, 40 + Math.min(80, b.f.round / 5)]); }));
  }
  private *moves(m: number, fly: boolean): Generator<[number, number, How]> {
    const N = this.nodes.length; if (m < N) { yield* this.next(m, fly); for (const [o, c] of this.boards.get(m) ?? []) yield [o, c, 'board']; return; }
    const { f, k } = this.rides[m - N]; for (const [o, c] of this.offs[m - N]) yield [o, c, o >= N ? 'board' : 'off'];
    if (k + 1 < f.at.length) yield [m + 1, (f.t[k + 1] - f.t[k]) / 2.1, 'ride']; else if (f.loop) yield [m - k, 1, 'ride'];
  }
  /** The place on a moving piece somebody rides on. */
  aboard(i: number, p: P): number { let best = -1, d = Infinity; this.rides.forEach((r, x) => { if (r.f.i !== i) return; const c = r.f.at[r.k], e = Math.hypot(c[0] - p[0], c[1] - p[1], c[2] - p[2]); if (e < d) { d = e; best = this.nodes.length + x; } }); return best; }
  private spotOf(m: number): P { const N = this.nodes.length; if (m < N) return this.place(this.nodes[m]); const { f, k } = this.rides[m - N], c = f.at[k]; return [c[0], c[1] - f.p[1], c[2]]; }

  private blocks: number[][] = [];
  /** Igloos (type 0x44): objects, so the land does not tell of them. Their walls keep Spike 330 from the middle (measured in 0x1D). */
  private solids: number[][];
  /** Ways out of the room: whoever steps in there is gone, so a way to somewhere else must go around them. */
  private outs: { pos: number[]; half: number[] }[];
  private out = (x: number, y: number, z: number) => this.outs.findIndex((o) => Math.abs(x - o.pos[0]) <= o.half[0] + 40 && Math.abs(z - o.pos[2]) <= o.half[2] + 40 && Math.abs(-y - o.pos[1]) <= o.half[1]);
  /** The cheapest way, or null and the reachable place nearest to the goal. avoid: leaps that failed before, by "from>to" of places. */
  way(a: number, b: number, fly: boolean, avoid: Set<string> = new Set(), blocks: number[][] = []): { way: Step[] | null; near?: P; cost?: number } {
    const N = this.nodes.length + this.rides.length, cost = new Float64Array(N).fill(Infinity), back = new Int32Array(N).fill(-1), how: How[] = new Array(N), done = new Uint8Array(N), goal = this.nodes[b];
    // Something he ran into that the room's data do not tell of, like an object: [x, y, z, radius].
    const me = this.spotOf(a); this.blocks = [...this.solids, ...blocks].filter((q) => Math.hypot(q[0] - me[0], q[2] - me[2]) > q[3]);
    const shut = (m: number) => { if (m >= this.nodes.length) return false; const n = this.nodes[m], x = this.x(n.i), z = this.z(n.j); return this.blocks.some((q) => Math.hypot(q[0] - x, q[2] - z) < q[3] && Math.abs(q[1] + n.y) < 250); };
    const zone = (m: number) => { if (m >= this.nodes.length || !this.outs.length) return -1; const n = this.nodes[m]; return this.out(this.x(n.i), n.y, this.z(n.j)); };
    const mine = [zone(a), zone(b)], gone = (m: number) => { const o = zone(m); return o >= 0 && !mine.includes(o); }; this.open = mine;
    const guess = (m: number) => (m >= this.nodes.length ? 0 : Math.hypot(this.nodes[m].i - goal.i, this.nodes[m].j - goal.j) * (this.rides.length ? 0.35 : 0.55)), heap: [number, number][] = [];
    const push = (c: number, m: number) => { heap.push([c, m]); let i = heap.length - 1; while (i) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => { const top = heap[0], last = heap.pop()!; if (heap.length) { heap[0] = last; let i = 0; for (;;) { let l = 2 * i + 1; if (l >= heap.length) break; if (l + 1 < heap.length && heap[l + 1][0] < heap[l][0]) l++; if (heap[i][0] <= heap[l][0]) break; [heap[i], heap[l]] = [heap[l], heap[i]]; i = l; } } return top; };
    cost[a] = 0; push(guess(a), a);
    while (heap.length) {
      const [, m] = pop(); if (done[m]) continue; done[m] = 1; if (m === b) break;
      for (const [o, c, w] of this.moves(m, fly)) if (cost[m] + c < cost[o]) { if (this.blocks.length && o !== b && shut(o)) continue; if (gone(o)) continue; if (w !== 'walk' && w !== 'swim' && avoid.size && avoid.has(spot(this.spotOf(m)) + '>' + spot(this.spotOf(o)))) continue; cost[o] = cost[m] + c; back[o] = m; how[o] = w; push(cost[o] + guess(o), o); }
    }
    if (!done[b]) { let best = a, d = Infinity; for (let m = 0; m < this.nodes.length; m++) if (done[m]) { const n = this.nodes[m], e = Math.hypot(n.i - goal.i, n.j - goal.j) * G + Math.abs(n.y - goal.y); if (e < d) { d = e; best = m; } } return { way: null, near: this.spotOf(best) }; }
    const out: Step[] = []; const L = this.nodes.length;
    for (let m = b; m !== a; m = back[m]) { if (how[m] === 'ride') continue; const q = how[m] === 'board' ? m : how[m] === 'off' ? back[m] : -1; out.push({ at: this.spotOf(m), how: how[m], ...(back[m] < L && how[m] !== 'walk' && how[m] !== 'swim' && this.sloped(back[m]) ? { slope: true } : {}), ...(q >= 0 ? { piece: this.rides[q - L].f.i, pos: this.rides[q - L].f.at[this.rides[q - L].k] } : {}) }); }
    out.push({ at: this.spotOf(a), how: a >= L ? 'board' : 'walk' }); out.reverse();
    return { way: this.short(out), cost: cost[b] };
  }
  /** Only corners: the straight stretches between them were checked for ground on both sides. */
  private short(w: Step[]): Step[] {
    const out = [w[0]]; let i = 0;
    while (i < w.length - 1) {
      let k = i + 1;
      if (w[k].how === 'walk' || w[k].how === 'swim') for (let q = Math.min(w.length - 1, i + 24); q > i + 1; q--) if (w.slice(i + 1, q + 1).every((s) => s.how === w[k].how) && this.straight(w[i].at, w[q].at, w[k].how === 'swim')) { k = q; break; }
      out.push(w[k]); i = k;
    }
    return out;
  }
  private open: number[] = [];
  private straight(a: P, b: P, wet: boolean): boolean { if (this.blocks.length && this.blocks.some((o) => { const dx = b[0] - a[0], dz = b[2] - a[2], t = Math.max(0, Math.min(1, ((o[0] - a[0]) * dx + (o[2] - a[2]) * dz) / (dx * dx + dz * dz || 1))); return Math.hypot(a[0] + t * dx - o[0], a[2] + t * dz - o[2]) < o[3]; })) return false;
    const dx = b[0] - a[0], dz = b[2] - a[2], far = Math.hypot(dx, dz), n = Math.ceil(far / 32); if (!n) return true;
    for (const side of far > 200 ? [-80, 0, 80] : [0]) { let y = -a[1];
      for (let s = 0; s <= n; s++) { const x = a[0] + (dx * s) / n - (dz / far) * side, z = a[2] + (dz * s) / n + (dx / far) * side, k = this.cell(Math.floor((x - this.ox) / G), Math.floor((z - this.oz) / G)); if (k < 0) return false; const o = this.outs.length ? this.out(x, y, z) : -1; if (o >= 0 && !this.open.includes(o)) return false;
        const here = this.at[k].map((m) => this.nodes[m]).filter((q) => Math.abs(q.y - y) <= 75 && q.wet === wet && !q.steep); if (!here.length) return false; y = here.reduce((p, q) => (Math.abs(q.y - y) < Math.abs(p - y) ? q.y : p), Infinity); } }
    return true;
  }
}
const spot = (p: P) => `${Math.round(p[0] / 128)},${Math.round(p[1] / 128)},${Math.round(p[2] / 128)}`;

/** Loose pieces as they are in memory now (56 bytes each) instead of as on the disc. */
function moved(level: any, raw: Buffer): any {
  const volumes = level.collision.volumes.map((v: any, i: number) => { const o = i * 56; if (o + 56 > raw.length) return v;
    return { ...v, kind: v.kind === 2 || v.kind === 3 ? 0 : v.kind /* at rest it is ground like any other; what moves was parked far away */, pos: [raw.readInt16LE(o), raw.readInt16LE(o + 2), raw.readInt16LE(o + 4)], attr: raw.readUInt16LE(o + 0x14), flags: raw.readUInt16LE(o + 0x18), p: [raw.readInt16LE(o + 6), raw.readInt16LE(o + 8), raw.readInt16LE(o + 10)] }; });
  return { ...level, collision: { ...level.collision, volumes } };
}

const [mode, bin, ...only] = process.argv.slice(2);
const img = new BinImage(bin), hed = Hed.read(img), exe = findFile(readIso(img), '/SCUS_944.23')!;
const areas = readAreas(new PsxExe(img.read(exe.lba, exe.size))) as any[];
const load = (a: number): any => parseLevel(readMember(img, hed, areas.find((q) => q.id === a)!.levelMember!));
const hex = (a: number) => a.toString(16).padStart(2, '0');

if (mode === 'survey') {
  const want = only.length ? only.map((a) => parseInt(a, 16)) : areas.filter((q) => q.levelMember !== undefined && q.id <= 0x55 && ![0x13, 0x24, 0x30, 0x44, 0x45, 0x46, 0x47, 0x49, 0x4a, 0x4c, 0x53].includes(q.id)).map((q) => q.id);
  for (const a of want) {
    const t0 = Date.now(), level = load(a), land = new Land(level), out: string[] = [], at = (p: any) => land.near(p, 400, 420);
    const goals = [...level.exits.filter((x: any) => x.toArea > 0 && x.toArea < 0x70).map((x: any) => ({ n: '>' + hex(x.toArea), m: land.near(x.pos, 700, 700) })), ...level.monkeys.spawns.map((s: any, i: number) => ({ n: 'm' + i, m: at(s.candidates[0].pos) }))];
    for (const [k, s] of level.starts.entries()) {
      const from = at(s.pos), foot = (land.ferries([], false), land.reach([from], false)), fly = (land.ferries([], true), land.reach([from], true));
      const no = goals.filter((g) => g.m < 0 || !foot[g.m]).map((g) => g.n + (g.m < 0 ? '?' : fly[g.m] ? '(fly)' : ''));
      out.push(`   start ${s.index ?? k} at ${s.pos}: ${from < 0 ? 'NO GROUND' : foot.reduce((q, v) => q + v, 0)} places; ${goals.length - no.length} of ${goals.length} on foot${no.length ? ', not ' + no.join(' ') : ''}`);
    }
    console.log(hex(a), `${land.nodes.length} places, ${Date.now() - t0} ms`); console.log(out.join('\n'));
  }
} else if (mode === 'gaps') {
  // Between what the first start reaches and what it does not (seen from the goals there): the narrowest places.
  for (const a of only.map((q) => parseInt(q, 16))) {
    const level = load(a), land = new Land(level), v = level.collision.volumes as any[], groups: { name: string; seen: Uint8Array }[] = [];
    const add = (name: string, p: any, r = 420) => { const m = land.near(p, r, r); if (m < 0) { console.log('   ', name, 'at', String(p), 'has no ground'); return; } const g = groups.find((q) => q.seen[m]); if (g) { g.name += ' ' + name; return; } groups.push({ name, seen: land.reach([m], false) }); };
    console.log(hex(a)); level.starts.forEach((s: any) => add('s' + s.index, s.pos)); level.monkeys.spawns.forEach((s: any, i: number) => add('m' + i, s.candidates[0].pos)); level.exits.forEach((x: any) => x.toArea > 0 && x.toArea < 0x70 && add('>' + hex(x.toArea), x.pos, 700));
    groups.forEach((g, k) => console.log('   part', k, g.seen.reduce((q, w) => q + w, 0), 'places:', g.name));
    groups.forEach((g, i) => groups.forEach((h, j) => { if (i === j) return; const best: any[] = [];
      const cells = new Map<number, number[]>(); land.nodes.forEach((n, m) => { if (h.seen[m] && !g.seen[m]) { const k = (n.j >> 2) * 4096 + (n.i >> 2); (cells.get(k) ?? cells.set(k, []).get(k)!).push(m); } });
      land.nodes.forEach((n, m) => { if (!g.seen[m] || n.steep || (n.i + n.j) % 2) return; for (let dj = -8; dj <= 8; dj++) for (let di = -8; di <= 8; di++) for (const o of cells.get(((n.j >> 2) + dj) * 4096 + (n.i >> 2) + di) ?? []) { const b = land.nodes[o]; if ((b.i + b.j) % 3 || b.steep) continue; const up = b.y - n.y, far = Math.hypot(b.i - n.i, b.j - n.j) * 64, c = Math.max(0, up - 400) + Math.max(0, far - 600) * 0.7 + Math.max(0, -up - 1500) * 0.3; if (best.length < 3 || c < best[2].c) { const p = land.place(n), q = land.place(b), same = best.findIndex((x) => Math.hypot(x.p[0] - p[0], x.p[2] - p[2]) < 700); if (same >= 0) { if (c < best[same].c) best[same] = { c, p, q, up, far }; } else best.push({ c, p, q, up, far }); best.sort((x, y) => x.c - y.c); best.length = Math.min(best.length, 3); } } });
      console.log(`   ${i} -> ${j}:`, best.map((x) => `${x.p} -> ${x.q} (up ${Math.round(x.up)}, far ${Math.round(x.far)})`).join('  |  ') || 'far apart'); }));
    const near = (q: any) => `${q.pos}/${q.p}`; console.log('   moving:', v.map((q: any, i: number) => [i, q]).filter(([, q]: any) => (q.kind && q.kind !== 9) || (q.event !== -1 && q.kind !== 9)).map(([i, q]: any) => `#${i} k${q.kind} f${(q.flags & 0xffff).toString(16)} ${near(q)}`).slice(0, 14).join('  '));
    console.log('   objects:', level.objects.map((o: any) => `${o.type.toString(16)}@${o.pos}`).join('  '));
  }
} else if (mode === 'map') {
  // The heights he can stand at around a place: x to the right, z downwards. s: steep, w: water, ##: solid with nothing to stand on
  const [a, x0, z0, r = 8] = [parseInt(only[0], 16), Number(only[1]), Number(only[2]), Number(only[3] ?? 8)], land = new Land(load(a)), ci = Math.floor((x0 - land.ox) / G), cj = Math.floor((z0 - land.oz) / G);
  console.log('z \\ x '.padStart(8) + Array.from({ length: 2 * r + 1 }, (_, k) => String(land.x(ci - r + k)).padStart(8)).join(''));
  for (let j = cj - r; j <= cj + r; j++) console.log(String(land.z(j)).padStart(7) + ' ' + Array.from({ length: 2 * r + 1 }, (_, q) => { const k = land.cell(ci - r + q, j); if (k < 0) return 'out'; const t = land.at[k].map((m) => land.nodes[m]); return t.length ? t.map((n) => Math.round(n.y) + (n.steep ? 's' : '') + (n.wet ? 'w' : '')).join('/') : land.walls[k].length ? '##' + Math.round(Math.max(...land.walls[k].map((s: any) => s.top))) : '-'; }).map((t) => t.padStart(8)).join(''));
} else if (mode === 'courses') {
  // Jake's way through the two races, for play_game.py: [x, y, z, how he gets to the next point] (docs/re/races.md)
  const out: any = {};
  for (const id of [0x13, 0x24]) {
    const l = load(id), nav = l.monkeys.navOffset, v = new DataView(l.bytes.buffer, l.bytes.byteOffset, l.bytes.byteLength), n = l.monkeys.navNodeCount, kinds = new Map<string, number>(); let at = nav + v.getInt16(nav + 2, true);
    const pts = Array.from({ length: n }, (_, i) => { const o = nav + 0x488 + i * 24, links = Array.from({ length: v.getUint8(o + 10) }, () => { const w = v.getUint16(at, true); at += 2; return w; }); return { p: [v.getInt16(o + 4, true), v.getInt16(o + 6, true), v.getInt16(o + 8, true)], out: links.filter((w) => w & 0x4000).map((w) => w & 0x3ff) }; });
    const edges = nav + v.getInt16(nav + 6, true); for (let i = 0; i < v.getUint16(nav + 4, true); i++) kinds.set(v.getInt16(edges + i * 12, true) + '>' + v.getInt16(edges + i * 12 + 2, true), v.getInt16(edges + i * 12 + 4, true));
    const goal = v.getInt16(nav + 0x88, true), first = l.monkeys.spawns[0].candidates[0].node ?? pts.reduce((b, q, i) => (Math.hypot(q.p[0] - l.monkeys.spawns[0].candidates[0].pos[0], q.p[2] - l.monkeys.spawns[0].candidates[0].pos[2]) < Math.hypot(pts[b].p[0] - l.monkeys.spawns[0].candidates[0].pos[0], pts[b].p[2] - l.monkeys.spawns[0].candidates[0].pos[2]) ? i : b), 0);
    const cost = pts.map(() => Infinity), back = pts.map(() => -1), open = new Set([first]); cost[first] = 0;
    while (open.size) { const m = [...open].reduce((a, b) => (cost[a] <= cost[b] ? a : b)); open.delete(m); for (const o of pts[m].out) { const c = cost[m] + Math.hypot(pts[o].p[0] - pts[m].p[0], pts[o].p[2] - pts[m].p[2]); if (c < cost[o]) { cost[o] = c; back[o] = m; open.add(o); } } }
    const way = []; for (let m = goal; m >= 0; m = back[m]) way.push(m); way.reverse(); out[id] = way.map((m, i) => [...pts[m].p, i + 1 < way.length ? kinds.get(m + '>' + way[i + 1]) ?? 0 : 0]);
    console.error(hex(id), n, 'points, from', first, 'to', goal, 'way of', way.length, 'length', Math.round(cost[goal]), 'start of Spike', String(l.starts[0].pos), 'kinds', JSON.stringify(out[id].reduce((q: any, w: any) => ({ ...q, [w[3].toString(16)]: (q[w[3].toString(16)] ?? 0) + 1 }), {})));
  }
  console.log(JSON.stringify(out));
} else if (mode === 'rooms') {
  const names = STAGE_NAMES as any, out: any = {};
  for (const a of areas) { if (a.levelMember === undefined || a.id > 0x55 || [0x30, 0x44, 0x45, 0x46, 0x47, 0x49, 0x4a, 0x4b, 0x4c, 0x53].includes(a.id)) continue; const l = load(a.id);
    out[a.id] = { stage: a.info & 0xffff, name: names[a.info]?.name, monkeys: l.monkeys.spawns.length, records: l.gimmicks.records, starts: l.starts.map((s: any) => s.pos), exits: l.exits.filter((x: any) => x.toArea > 0 && x.toArea < 0x58).map((x: any) => ({ to: x.toArea, start: x.toStart, pos: x.pos, half: x.half })) }; }
  console.log(JSON.stringify(out));
} else if (mode === 'serve') {
  const levels = new Map<number, any>(); let last = '', land: Land, room = -1;
  readline.createInterface({ input: process.stdin }).on('line', (line) => {
    try {
      const q = JSON.parse(line), key = q.room + ':' + (q.volumes ?? ''); if (!levels.has(q.room)) levels.set(q.room, load(q.room));
      if (key !== last) { const l = q.volumes ? moved(levels.get(q.room), Buffer.from(q.volumes, 'base64')) : levels.get(q.room); if (room !== q.room || !land.update(l)) land = new Land(l); last = key; room = q.room; }
      land.ferries(q.ferries ?? [], !!q.fly);
      const a = q.on !== undefined && q.on !== null ? land.aboard(q.on, q.onAt) : land.near(q.from, 400, 420), tos = q.to.map((p: P) => { const m = land.near(p, q.reach ?? 400, q.high ?? 420); return m < 0 && q.hang ? land.near(p, 230, 880) : m; }), avoid = new Set<string>(q.avoid ?? []);
      if (q.ask === 'ground') { console.log(JSON.stringify({ places: land.around(q.to[0], q.min ?? 0, q.max ?? 400, q.high ?? 300) })); return; }
      if (q.ask === 'sights') { console.log(JSON.stringify({ places: a < 0 ? [] : land.sights(a, q.to[0], !!q.fly, q.face) })); return; }
      if (q.ask === 'reach') { const r = land.reach([a], !!q.fly); console.log(JSON.stringify({ from: a < 0 ? null : land.place(land.nodes[a]), reach: tos.map((m: number) => m >= 0 && !!r[m]) })); return; }
      const got = tos.map((m: number) => (a < 0 || m < 0 ? { way: null, near: null, why: a < 0 ? 'no ground here' : 'no ground there' } : land.way(a, m, !!q.fly, avoid, q.blocks ?? [])));
      console.log(JSON.stringify({ from: a < 0 ? null : 1, ways: got }));
    } catch (e) { console.log(JSON.stringify({ error: String(e) })); }
  });
}
