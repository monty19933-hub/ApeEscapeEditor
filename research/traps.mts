/**
 * Places in the rooms of a random game that one can get into but not out of, from the finished collision data of a disc:
 *   node_modules/.bin/tsx research/traps.mts <disc.bin> <map.json of the random game> [rooms, hex...]
 * A grid of 64 units: up at most one jump, never up ground one slides down from. It is on the safe side: of what it
 * names, some can be left diagonally or lies in gaps too narrow for Spike, so try each place in the game.
 */
import * as fs from 'node:fs';
import { BinImage } from '../packages/core/src/disc/image.js';
import { findFile, readIso } from '../packages/core/src/disc/iso9660.js';
import { Hed, readMember } from '../packages/core/src/game/archive.js';
import { readAreas } from '../packages/core/src/game/areas.js';
import { PsxExe } from '../packages/core/src/game/exe.js';
import { parseLevel } from '../packages/core/src/formats/level.js';
import { Footing } from '../packages/core/src/game/footing.js';

const [bin, map, ...only] = process.argv.slice(2);
const img = new BinImage(bin), hed = Hed.read(img), f = findFile(readIso(img), '/SCUS_944.23')!;
const rooms = JSON.parse(fs.readFileSync(map, 'utf8')), want = only.length ? only.map((a) => parseInt(a, 16)) : Object.keys(rooms).map(Number);
const G = 64; let total = 0;
for (const a of readAreas(new PsxExe(img.read(f.lba, f.size))).filter((q: any) => want.includes(q.id)) as any[]) {
  const level = parseLevel(readMember(img, hed, a.levelMember!)) as any, foot = new Footing(level, true) as any, t = level.terrain;
  const W = t.w * 8, H = t.h * 8, X = (i: number) => t.origin[0] + i * G + G / 2, Z = (j: number) => t.origin[1] + j * G + G / 2;
  const nodes: { k: number; y: number; bad: boolean; wet: boolean }[] = [], at: number[][] = Array.from({ length: W * H }, () => []);
  const walls: any[] = [];
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = X(i), z = Z(j), s = foot.solids(x, z), wet = foot.water.filter((v: any) => Math.abs(x - v.pos[0]) <= v.p[0] && Math.abs(z - v.pos[2]) <= v.p[2]).map((v: any) => -v.pos[1] + v.p[1]);
    const surface = Math.max(-1e9, ...wet), k = j * W + i, tops = new Set<number>();
    for (const q of s) if (!s.some((o: any) => o.top > q.top && o.bottom < q.top + 200)) {
      const y = Math.max(q.top, surface); if (tops.has(y) || y > 4000) continue; tops.add(y);
      at[k].push(nodes.length); nodes.push({ k, y, bad: q.bad && y !== surface, wet: y === surface && q.top < surface - 60 });
    }
    walls.push(s);
  }
  const harm = level.collision.volumes.filter((v: any) => v.kind === 9 && v.flags & 0x8000 && v.attr & 1).map((v: any) => -v.pos[1] + v.p[1]);
  const lost = (y: number) => harm.some((h: number) => y < h - 20);
  /** Nothing in the way of a fall from height `y` down to `to`, such as the bridge above a pool. */
  const clear = (k: number, y: number, to: number) => !walls[k].some((s: any) => s.top > to + 5 && s.bottom < y + 200);
  const on: number[][] = nodes.map(() => []), back: number[][] = nodes.map(() => []);
  nodes.forEach((n, q) => {
    const i = n.k % W, j = (n.k - i) / W;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const u = i + dx, w = j + dz; if (u < 0 || w < 0 || u >= W || w >= H) continue;
      for (const m of at[w * W + u]) {
        const b = nodes[m], up = b.y - n.y;
        if (up > (n.wet ? 320 : 290) || ((n.bad || b.bad) && up > 0)) continue;
        if (up < 0 && !clear(b.k, n.y, b.y)) continue;
        on[q].push(m); back[m].push(q);
      }
    }
  });
  const src = level.starts.map((s: any) => { const p = s.pos ?? s, i = Math.floor((p[0] - t.origin[0]) / G), j = Math.floor((p[2] - t.origin[1]) / G); return (at[j * W + i] ?? []).sort((q, r) => Math.abs(nodes[q].y + p[1]) - Math.abs(nodes[r].y + p[1]))[0]; }).filter((q: any) => q !== undefined);
  const flood = (g: number[][], from: number[]) => { const seen = new Uint8Array(nodes.length), todo = [...from]; from.forEach((q) => (seen[q] = 1)); for (const q of todo) for (const r of g[q]) if (!seen[r]) { seen[r] = 1; todo.push(r); } return seen; };
  const there = flood(on, src), home = flood(back, [...src, ...nodes.map((n, q) => (lost(n.y) ? q : -1)).filter((q) => q >= 0)]);
  const stuck = nodes.map((_, q) => q).filter((q) => there[q] && !home[q]);
  // clusters
  const left = new Set(stuck), out: string[] = [];
  while (left.size) { const g = [left.values().next().value!]; left.delete(g[0]); for (const q of g) for (const r of [...on[q], ...back[q]]) if (left.has(r)) { left.delete(r); g.push(r); } const m = g.map((q) => nodes[q]), low = m.reduce((p, n) => (n.y < p.y ? n : p)); out.push(`${g.length} at (${X(low.k % W)}, ${-Math.round(low.y)}, ${Z(Math.floor(low.k / W))})${m.every((n) => n.bad) ? ' steep' : low.wet ? ' wet' : ''}`); }
  total += out.length;
  if (out.length || only.length) console.log(a.id.toString(16).padStart(2, '0'), src.length + ' starts,', there.reduce((s, v) => s + v, 0), 'reached;', out.length, 'spots:', out.slice(0, 12).join('  '));
}
console.log('rooms', want.length, 'spots', total);
