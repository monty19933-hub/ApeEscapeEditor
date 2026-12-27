/**
 * Camera scenes of a room (third list of its section `CAM.`): 32 bytes each, `from x, y, z, –, to x, y, z, frames,
 * from angles, next scene (byte 22), to angles`. A room's program starts one by its number, for example when all its
 * monkeys are caught, and Spike stands still until it is over. **A scene that is missing never ends**, and he
 * stands still for ever. So new land keeps them all, as short looks at a way out.
 */
import type { Vec3 } from '../formats/level.js';
import { groundAt } from './furnish.js';
import { Kind, type LandPlan } from './plan.js';

const MAGIC = 0x2e4d4143, SCENE = 32, FRAMES = 60, STEP = 128;
/** What one looks at: this much above the ground. */
const UP = 250;
/** How far away the camera stands, best first; how far above the mouth, at least and at best at most; and how far above any ground. */
const AWAY = [3600, 3000, 2400, 1900, 1400], HIGH = 700, TOO_HIGH = 1500, CLEAR = 200;
/** Straight into a cave is best; so many eighths of a half turn to the side cost as much as a camera so much higher. */
const ASIDE = [0, 200, 600];

/** How many scenes a camera section has. */
export const sceneCount = (v: DataView, at: number, size: number): number => (size >= 16 && v.getUint32(at, true) === MAGIC ? v.getUint16(at + 8, true) : 0);

/** The open side of the cave in which a way out lies: a quarter turn (0 = +z, 1 = +x …) and how far away its mouth is. */
export function mouthOf(plan: LandPlan, way: Vec3): { turn: number; far: number } | undefined {
  const kind = (x: number, z: number) => { const i = Math.floor((x + plan.w * 256) / 512), j = Math.floor((z + plan.h * 256) / 512); return i < 0 || j < 0 || i >= plan.w || j >= plan.h ? Kind.rim : (plan.kind[j * plan.w + i] as Kind); };
  if (kind(way[0], way[2]) !== Kind.cave) return undefined;
  let best: { turn: number; far: number } | undefined;
  for (let turn = 0; turn < 4; turn++) {
    const dx = [0, 1, 0, -1][turn], dz = [1, 0, -1, 0][turn];
    let far = 0;
    while (kind(way[0] + dx * far, way[2] + dz * far) === Kind.cave) far += STEP / 4;
    const k = kind(way[0] + dx * far, way[2] + dz * far);
    if (k !== Kind.rim && k !== Kind.empty && k !== Kind.fence && (!best || far < best.far)) best = { turn, far };
  }
  return best;
}

/** From where in the room, and at what, one looks to see a way out: into its cave, over open ground, with nothing in between. */
export function lookout(plan: LandPlan, way: Vec3): { from: Vec3; at: Vec3 } {
  const mouth = mouthOf(plan, way), a0 = mouth ? (mouth.turn * Math.PI) / 2 : 0, far0 = mouth?.far ?? 0;
  const x0 = way[0] + Math.sin(a0) * far0, z0 = way[2] + Math.cos(a0) * far0, foot = (groundAt(plan, x0 + Math.sin(a0) * 32, z0 + Math.cos(a0) * 32) ?? -way[1]) + UP;
  const at: Vec3 = [Math.round(x0), -Math.round(foot), Math.round(z0)];
  let best: { cost: number; from: Vec3 } | undefined;
  for (const away of AWAY) {
    for (let k = mouth ? -2 : 0; k < (mouth ? 3 : 16); k++) {
      const a = a0 + (k * Math.PI) / 8, dx = Math.sin(a), dz = Math.cos(a);
      let high = foot + HIGH;
      // Whatever is no ground, like the rock around the room, is as good as a wall.
      for (let far = STEP; far <= away; far += STEP) {
        const g = groundAt(plan, x0 + dx * far, z0 + dz * far);
        high = Math.max(high, g === undefined ? 20000 : far > away - STEP ? g + HIGH : 0, g === undefined || far < 256 ? 0 : foot + ((g + CLEAR - foot) * away) / far);
      }
      const cost = high - foot + (mouth ? ASIDE[Math.abs(k)] : 0);
      if (!best || cost < best.cost) best = { cost, from: [Math.round(x0 + dx * away), -Math.round(Math.min(high, foot + 2600)), Math.round(z0 + dz * away)] };
    }
    if (best!.cost <= TOO_HIGH) break;
  }
  return { from: best!.from, at };
}

/** No zones with a camera of their own, and every scene a look at one of these places. */
export function newScenes(v: DataView, at: number, size: number, plan: LandPlan, targets: readonly Vec3[]): void {
  const count = sceneCount(v, at, size);
  if (size >= 16 && v.getUint32(at, true) === MAGIC) for (const k of [4, 6]) v.setUint16(at + k, 0, true);
  const list = at + v.getUint16(at + 0x0c, true);
  for (let i = 0; i < count; i++) {
    const { from, at: to } = lookout(plan, targets[i % targets.length]), o = list + i * SCENE, d = to.map((q, k) => q - from[k]);
    const turn = Math.round((Math.atan2(d[0], d[2]) * 2048) / Math.PI), tilt = -Math.round((Math.atan2(d[1], Math.hypot(d[0], d[2])) * 2048) / Math.PI);
    [...from, 0, ...from, FRAMES, tilt, turn, 0, 0, tilt, turn, 0, 0].forEach((n, k) => v.setInt16(o + k * 2, n, true));
  }
}
