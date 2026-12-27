/** Collision of new land: the wall grid (blocks A and B), and water, lava and pits (block C). docs/re/level-format.md §5. */
import { CELL, Kind, LandPlan, STEP, ceiling, cutOf, dirOf } from './plan.js';

const RECORD = 20, VOLUME = 56;
const SOLID = 0x0006, BARRIER = 0x8000;
/** How far walls around the room go up beyond what is seen of them. */
const ABOVE = 3072;
const TALLEST = 10240;

interface Rec { cx: number; cy: number; cz: number; p1: number; attr: number; shape: number; flags: number }

/** Blocks A and B: head of the list of each cell, and the lists. */
export function wallGrid(plan: LandPlan): { a: Uint8Array; b: Uint8Array } {
  const { w, h } = plan, recs: (Rec & { next: number })[] = [], heads = new Int16Array(w * h).fill(-1);
  for (let z = 0; z < h; z++) {
    for (let x = 0; x < w; x++) {
      const i = z * w + x, t = plan.top[i] * STEP, list: Rec[] = [];
      const box = (cy: number, p1: number, attr = SOLID, shape = 0, flags = 0) => list.push({ cx: x, cy, cz: z, p1, attr, shape, flags });
      switch (plan.kind[i]) {
        case Kind.block: {
          const cut = cutOf(plan.look[i]);
          if (cut) box(0, t, SOLID, 0x25 + cut, 0x40 | ((cut - 1) << 2));
          else box(0, t);
          break;
        }
        case Kind.rim: box(0, Math.min(TALLEST, t + ABOVE)); break;
        case Kind.fence: box(0, TALLEST, BARRIER); break;
        case Kind.cave: {
          const from = ceiling(plan, x, z);
          box(from / CELL, Math.min(TALLEST, t + ABOVE) - from);
          break;
        }
        case Kind.ramp: {
          const from = t - 256, cy = from >> 9, dir = dirOf(plan.look[i]);
          if (cy) box(0, cy * CELL);
          box(cy, 512, SOLID, 0x0b + dir * 2 + ((from >> 8) & 1), 0x20 | (dir << 2));
          break;
        }
        case Kind.bridge: {
          const cy = (t - 1) >> 9;
          box(cy, t - cy * CELL);
          break;
        }
      }
      list.forEach((r, k) => {
        if (k === 0) heads[i] = recs.length;
        recs.push({ ...r, next: k < list.length - 1 ? recs.length + 1 : -1 });
      });
    }
  }
  const a = new Uint8Array(4 + w * h * 2), av = new DataView(a.buffer);
  av.setInt16(0, w, true);
  av.setInt16(2, h, true);
  heads.forEach((n, i) => av.setInt16(4 + i * 2, n, true));
  const b = new Uint8Array(2 + recs.length * RECORD), bv = new DataView(b.buffer);
  bv.setUint16(0, recs.length, true);
  recs.forEach((r, i) => {
    const o = 2 + i * RECORD;
    [r.cx, r.cy, r.cz, 256, r.p1, 256].forEach((n, k) => bv.setInt16(o + k * 2, n, true));
    bv.setUint16(o + 12, r.attr, true);
    bv.setInt16(o + 16, r.next, true);
    b[o + 18] = r.shape;
    b[o + 19] = r.flags;
  });
  return { a, b };
}

/** A zone that fills the room up to a height: water to swim in, lava, or the depth one falls into. */
function zone(plan: LandPlan, top: number, bottom: number, type: number, attr: number): Uint8Array {
  const r = new Uint8Array(VOLUME), v = new DataView(r.buffer);
  const half = (cells: number) => Math.min(0x7000, cells * 256 + 2048);
  [0, -bottom, 0].forEach((c, k) => { v.setInt16(k * 2, c, true); v.setInt16(0x24 + k * 2, c, true); });
  v.setInt16(6, half(plan.w), true);
  v.setInt16(8, top - bottom, true);
  v.setInt16(10, half(plan.h), true);
  v.setInt16(0x0e, -1, true);
  v.setUint16(0x12, 9 | (type << 8), true);
  v.setUint16(0x14, attr, true);
  v.setUint16(0x18, 0x8000, true);
  v.setUint16(0x1e, 0xffff, true);
  v.setUint16(0x20, 0xffff, true);
  v.setInt16(0x22, -1, true);
  v.setInt16(0x30, -1, true);
  return r;
}

export function zones(plan: LandPlan, harm: boolean): Uint8Array[] {
  const out: Uint8Array[] = [];
  if (plan.liquid) out.push(harm ? zone(plan, plan.liquid, 0, 4, 5) : zone(plan, plan.liquid, 0, 1, 0));
  if (plan.pit) out.push(zone(plan, plan.pit, -4096, 5, 1));
  return out;
}


