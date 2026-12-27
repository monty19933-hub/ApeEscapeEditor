/**
 * Narrow places between decorations, and between them and walls: whoever jumps down there from above has to be able
 * to get out again. `pitfalls` (shape.ts) looks at whole cells and knows no decorations; this looks closer.
 */
import { groundAt } from './furnish.js';
import { CELL, CUTS, Kind, type LandPlan, corners, cutOf } from './plan.js';
import { OUT_OF_WATER, STEEP } from './shape.js';

type Cell = [number, number];

/** Something solid on the ground: its middle, half its width and depth, and the height of its top. */
export interface Solid { x: number; z: number; sx: number; sz: number; top: number }

const GRID = 128, PER = 4, JUMP = 290;

/** Where one stands at a point: also on slopes, and beside blocks with a cut corner. */
function heightAt(plan: LandPlan, px: number, pz: number): number | undefined {
  const fx = (px + plan.w * 256) / CELL, fz = (pz + plan.h * 256) / CELL, x = Math.floor(fx), z = Math.floor(fz), i = z * plan.w + x, u = fx - x, v = fz - z;
  if (plan.kind[i] === Kind.ramp) {
    const [a, b, c, d] = corners(plan, x, z);
    return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
  }
  const cut = plan.kind[i] === Kind.block ? cutOf(plan.look[i]) : 0;
  return groundAt(plan, px, pz, cut > 0 && CUTS[cut - 1][0] * (u * 2 - 1) + CUTS[cut - 1][1] * (v * 2 - 1) < 0);
}

/** Whether one slides down at a point: ground is four triangles around the middle of each cell, each with a slope of its own. */
function tooSteep(plan: LandPlan, px: number, pz: number): boolean {
  const fx = (px + plan.w * 256) / CELL, fz = (pz + plan.h * 256) / CELL, x = Math.floor(fx), z = Math.floor(fz);
  if (plan.kind[z * plan.w + x] !== Kind.ground) return false;
  const [a, b, c, d] = corners(plan, x, z), u = (fx - x) * 2 - 1, w = (fz - z) * 2 - 1, mid = (a + b + c + d) / 4;
  const [p, q] = Math.abs(u) > Math.abs(w) ? (u > 0 ? [b, d] : [a, c]) : w > 0 ? [c, d] : [a, b];
  return Math.hypot(p + q - 2 * mid, q - p) > STEEP;
}

/** Which of these things have to go so that nobody gets stuck beside them. */
export function closing(plan: LandPlan, from: Cell, solids: readonly Solid[]): Set<number> {
  const W = plan.w * PER, H = plan.h * PER, n = W * H, gone = new Set<number>();
  if (!solids.length) return gone;
  const X = (i: number) => i * GRID + GRID / 2 - plan.w * 256, Z = (j: number) => j * GRID + GRID / 2 - plan.h * 256;
  const bare = new Float64Array(n).fill(NaN), wet = new Uint8Array(n), steep = new Uint8Array(n);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const k = j * W + i, y = heightAt(plan, X(i), Z(j));
    if (y === undefined) continue;
    const kind = plan.kind[(j >> 2) * plan.w + (i >> 2)];
    wet[k] = plan.liquid && kind !== Kind.block && kind !== Kind.bridge && y < plan.liquid - 60 ? 1 : 0;
    steep[k] = !wet[k] && tooSteep(plan, X(i), Z(j)) ? 1 : 0;
    bare[k] = wet[k] ? plan.liquid : y;
  }
  const start = (from[1] * PER + 1) * W + from[0] * PER + 1;
  const stuck = (): Uint8Array => {
    const y = bare.slice(), on = new Uint8Array(n);
    solids.forEach((s, q) => {
      if (gone.has(q)) return;
      const lo = (v: number, size: number) => Math.max(0, Math.ceil((v + size * 256 - GRID / 2) / GRID));
      for (let j = lo(s.z - s.sz, plan.h); j < H && Z(j) <= s.z + s.sz; j++) for (let i = lo(s.x - s.sx, plan.w); i < W && X(i) <= s.x + s.sx; i++) {
        const k = j * W + i;
        if (!Number.isNaN(bare[k])) { y[k] = Math.max(y[k], s.top); on[k] = 1; }
      }
    });
    // Too narrow to walk through: something high on both sides. One can still fall in, or step out at the end.
    const high = (k: number, by: number) => Number.isNaN(y[by]) || y[by] > y[k] + JUMP;
    const tight = y.map((v, k) => (!Number.isNaN(v) && k > W && k < n - W && ((high(k, k - 1) && high(k, k + 1)) || (high(k, k - W) && high(k, k + W))) ? 1 : 0));
    const climbs = (a: number, b: number): boolean => { // from a to b, which lies beside it
      const up = y[b] - y[a];
      if (up >= 0 && ((steep[a] && !on[a]) || (steep[b] && !on[b]))) return false;
      return up <= (wet[a] === 1 && !on[a] ? OUT_OF_WATER : JUMP);
    };
    const all = (back: boolean) => {
      const seen = new Uint8Array(n), todo = [start];
      seen[start] = 1;
      for (const k of todo) {
        const i = k % W, j = (k - i) / W;
        for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
          const q = k + b * W + a;
          if (i + a < 0 || j + b < 0 || i + a >= W || j + b >= H || seen[q] || Number.isNaN(y[q])) continue;
          // Nobody squeezes through where two corners meet.
          if (a && b && back && high(k, k + a) && high(k, k + b * W)) continue;
          if (back ? !tight[k] && climbs(q, k) : climbs(k, q)) { seen[q] = 1; todo.push(q); }
        }
      }
      return seen;
    };
    const there = all(false), home = all(true);
    return there.map((v, k) => (v === 1 && !home[k] ? 1 : 0));
  };
  // What is closed even without them is not their fault.
  solids.forEach((_, q) => gone.add(q));
  const always = stuck();
  gone.clear();
  for (;;) {
    const at = stuck().findIndex((v, k) => v === 1 && !always[k]);
    if (at < 0) return gone;
    const x = X(at % W), z = Z(Math.floor(at / W));
    const near = solids.map((s, q) => ({ q, far: Math.max(0, Math.abs(x - s.x) - s.sx, Math.abs(z - s.z) - s.sz), size: s.sx * s.sz })).filter((s) => !gone.has(s.q));
    const beside = near.filter((s) => s.far <= GRID * 1.5).sort((a, b) => a.size - b.size)[0] ?? near.sort((a, b) => a.far - b.far)[0];
    if (!beside) return gone;
    gone.add(beside.q);
  }
}
