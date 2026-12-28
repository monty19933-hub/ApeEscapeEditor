/**
 * Bars that Spike hangs from and climbs along (docs/re/moving-things.md §5). The game only knows the line; the pole
 * to be seen is a model of our own without pictures, so it needs no video memory.
 */
import type { Vec3 } from '../formats/level.js';
import { type Motion, MOTION_LIMITS, motionProblem, roundTime, wayOf } from './motion.js';

/** What a bar looks like; `hidden`: nothing, for a bar along scenery that is there already. */
export const BAR_LOOKS = ['steel', 'wood', 'bamboo', 'stripes', 'hidden'] as const;
export type BarLook = (typeof BAR_LOOKS)[number];

export interface Bar {
  /** Middle of the line his hands hold. */
  pos: Vec3;
  length: number;
  /** Eighths of a turn: 0 along x, 2 along z, 1 and 3 between them, and so on. The game catches him only on such lines everywhere. */
  turn: number;
  look: BarLook;
}

/** Shape (+0x10) and kind (+0x12) of the volume that is a bar. */
export const BAR_SHAPE = 0x52, BAR_KIND = 0x0e;

export const BAR_LENGTH = [256, 8192] as const;
/** How far below the line Spike's feet are when he hangs. */
export const HANGS = 256;
/** Free height below the line that he needs: lower down the game pulls him into the ground. */
export const BAR_ROOM = 320;
/** How high above the ground he can reach a line with one jump, and with two (measured in the game: 460 and 700). */
export const BAR_REACH = { jump: 450, double: 690 } as const;
/** Seconds a moving bar may take for a round: the game wants its place for each of its 30 passes a second. */
export const BAR_ROUND = 60;

const WAYS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]] as const;
/** From one end of the bar to the other. Slanted ones go exactly as far along x as along z. */
export function barSpan({ length, turn }: Pick<Bar, 'length' | 'turn'>): Vec3 {
  const along = 2 * Math.round(turn % 2 ? length * Math.SQRT1_2 / 2 : length / 2), [x, z] = WAYS[turn & 7];
  return [x * along + 0, 0, z * along + 0];
}

/** The ends of the line. */
export function barEnds(bar: Pick<Bar, 'pos' | 'length' | 'turn'>): [Vec3, Vec3] {
  const span = barSpan(bar), a = bar.pos.map((c, k) => Math.round(c) - span[k] / 2) as Vec3;
  return [a, a.map((c, k) => c + span[k]) as Vec3];
}

/** The bar an original volume is, if it is one. */
export function barOf({ shape, kind, pos, home }: { shape: number; kind: number; pos: Vec3; home: Vec3 }): Omit<Bar, 'pos'> | undefined {
  if (shape !== BAR_SHAPE || kind !== BAR_KIND) return undefined;
  const x = home[0] - pos[0], z = home[2] - pos[2];
  return { length: Math.round(Math.hypot(x, z)), turn: !z ? (x < 0 ? 4 : 0) : !x ? (z < 0 ? 6 : 2) : x > 0 ? (z > 0 ? 1 : 7) : z > 0 ? 3 : 5, look: 'hidden' };
}

/** Why the game could not do this, in words for the user. */
export function barProblem({ length, turn }: Pick<Bar, 'length' | 'turn'>, motion?: Motion): string | undefined {
  if (!(length >= BAR_LENGTH[0] && length <= BAR_LENGTH[1])) return `A bar can be ${BAR_LENGTH[0]} to ${BAR_LENGTH[1]} units long.`;
  if (!Number.isInteger(turn)) return 'A bar can only point along the grid or halfway between.';
  return motion && barMotionProblem(motion);
}

/** Bars go along a path or in a circle, always by themselves. */
export function barMotionProblem(motion: Motion): string | undefined {
  if (motion.how === 'still') return undefined;
  if (motion.how !== 'path' && motion.how !== 'circle') return 'A bar can only go along a path or in a circle.';
  if ((motion.start ?? 'always') !== 'always' || (motion.how === 'path' && motion.back === 'jump')) return 'A moving bar always moves by itself, and it cannot start over at once.';
  const problem = motionProblem(motion), time = problem ? 0 : roundTime(wayOf(motion));
  return problem ?? (time > BAR_ROUND ? `This bar takes ${Math.round(time)} seconds for a round, and ${BAR_ROUND} is the most. Make it faster, its way shorter, or let it wait less.` : undefined);
}

export const barMotionLimits = { ...MOTION_LIMITS, time: [1, BAR_ROUND] } as const;

type Colour = [number, number, number];
export interface BarShape {
  points: Vec3[];
  /** Corners in the order of the game (0, 1, 3, 2 goes round), with their colours. */
  faces: { v: [number, number, number, number]; c: [Colour, Colour, Colour, Colour] }[];
}

const SIDES = 6;
/** Longest stretch of one face: large ones vanish when the camera is close. */
const STRETCH = 512;
/** The pole reaches a little farther than his hands. */
const BEYOND = 32;
/** The middle of the pole is above the line: his fingers are at its underside. */
const ABOVE = 20;

interface Part { long: number; from: number; to: number; colour: Colour }

const END = 40, TAPER = 20;
const STYLES: Record<Exclude<BarLook, 'hidden'>, { pole: number; knob: number; colour: Colour; knobColour: Colour; /** Colour of every second stripe, or of the joints. */ second?: Colour; stripe?: number; joint?: number }> = {
  steel: { pole: 25, knob: 40, colour: [168, 178, 196], knobColour: [96, 104, 124] },
  wood: { pole: 28, knob: 40, colour: [164, 108, 58], knobColour: [112, 70, 36] },
  bamboo: { pole: 26, knob: 30, colour: [156, 176, 78], knobColour: [110, 128, 48], second: [98, 112, 40], joint: 384 },
  stripes: { pole: 26, knob: 40, colour: [224, 52, 44], knobColour: [240, 200, 60], second: [236, 236, 236], stripe: 192 },
};

/** The stretches of the pole, from one end to the other. */
function parts(look: Exclude<BarLook, 'hidden'>, length: number): Part[] {
  const s = STYLES[look], out: Part[] = [], inner = length + 2 * (BEYOND - END - TAPER);
  const knob = (a: number, b: number, long: number): Part => ({ long, from: a, to: b, colour: s.knobColour });
  out.push(knob(s.knob, s.knob, END), knob(s.knob, s.pole, TAPER));
  if (s.stripe) {
    const n = 2 * Math.round((inner / s.stripe - 1) / 2) + 1;
    for (let k = 0; k < n; k++) out.push({ long: inner / n, from: s.pole, to: s.pole, colour: k % 2 ? s.second! : s.colour });
  } else {
    const n = Math.max(1, Math.round(inner / (s.joint ?? STRETCH) + 0.2)), ring = s.joint ? 20 : 0;
    for (let k = 0; k < n; k++) {
      out.push({ long: (inner - ring * (n - 1)) / n, from: s.pole, to: s.pole, colour: s.colour });
      if (ring && k < n - 1) out.push({ long: ring, from: s.pole + 5, to: s.pole + 5, colour: s.second! });
    }
  }
  out.push(knob(s.pole, s.knob, TAPER), knob(s.knob, s.knob, END));
  return out;
}

/** The pole, counted from the middle of the line, or from its first end. */
export function barShape({ length, turn, look }: Pick<Bar, 'length' | 'turn' | 'look'>, from: 'middle' | 'end' = 'middle'): BarShape {
  const shape: BarShape = { points: [], faces: [] };
  if (look === 'hidden') return shape;
  const span = barSpan({ length, turn }), long = Math.hypot(span[0], span[2]), way = [span[0] / long, span[2] / long];
  const known = new Map<string, number>();
  const ring = (at: number, r: number) => Array.from({ length: SIDES }, (_, k) => {
    const a = ((k + 0.5) / SIDES) * 2 * Math.PI, side = r * Math.sin(a), up = r * Math.cos(a);
    const p = [at * way[0] - side * way[1], -ABOVE - up, at * way[1] + side * way[0]].map((c) => Math.round(c) + 0) as Vec3, key = p.join();
    let i = known.get(key);
    if (i === undefined) { known.set(key, (i = shape.points.length)); shape.points.push(p); }
    return i;
  });
  // Light from above, the same all along.
  const lit = (c: Colour, k: number) => c.map((x) => Math.min(255, Math.round(x * (0.78 + 0.42 * Math.cos(((k + 0.5) / SIDES) * 2 * Math.PI))))) as Colour;
  /** The game shows the side from which the corners run the other way round. */
  const face = (v: [number, number, number, number], c: BarShape['faces'][number]['c'], out: number[]) => {
    const [p, q, r] = v.map((i) => shape.points[i]), e = q.map((x, k) => x - p[k]), f = r.map((x, k) => x - p[k]);
    const towards = (e[1] * f[2] - e[2] * f[1]) * out[0] + (e[2] * f[0] - e[0] * f[2]) * out[1] + (e[0] * f[1] - e[1] * f[0]) * out[2];
    shape.faces.push(towards <= 0 ? { v, c } : { v: [v[1], v[0], v[3], v[2]], c: [c[1], c[0], c[3], c[2]] });
  };
  const outward = (k: number) => { const a = ((k + 1) / SIDES) * 2 * Math.PI; return [-Math.sin(a) * way[1], -Math.cos(a), Math.sin(a) * way[0]]; };
  const flat = (c: Colour): BarShape['faces'][number]['c'] => [c, c, c, c];
  const cap = (r: number[], colour: Colour, side: 1 | -1) => {
    for (const v of [[0, 1, 3, 2], [0, 3, 5, 4]]) face(v.map((i) => r[i]) as [number, number, number, number], flat(lit(colour, 1)), [side * way[0], 0, side * way[1]]);
  };
  const all = parts(look, long);
  let at = (from === 'end' ? 0 : -long / 2) - BEYOND;
  all.forEach((p, n) => {
    const a = ring(at, p.from), b = ring(at + p.long, p.to), next = all[n + 1];
    if (!n) cap(a, p.colour, -1);
    for (let k = 0; k < SIDES; k++) {
      const j = (k + 1) % SIDES;
      face([a[k], b[k], a[j], b[j]], [lit(p.colour, k), lit(p.colour, k), lit(p.colour, j), lit(p.colour, j)], outward(k));
    }
    if (next && next.from !== p.to) {
      // A step from one width to another.
      const c = ring(at + p.long, next.from), side = next.from > p.to ? -1 : 1, dark = flat(lit(next.from > p.to ? next.colour : p.colour, 1));
      for (let k = 0; k < SIDES; k++) { const j = (k + 1) % SIDES; face([b[k], c[k], b[j], c[j]], dark, [side * way[0], 0, side * way[1]]); }
    }
    if (!next) cap(b, p.colour, 1);
    at += p.long;
  });
  return shape;
}
