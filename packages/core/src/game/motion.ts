/**
 * Things that move by themselves: platforms, lifts, wheels, falling and pushed blocks
 * (docs/re/moving-things.md). Places are counted from where the thing stands, in game units (Y down).
 */
import type { CollisionVolume, Level, Vec3 } from '../formats/level.js';

/** What sets it going: `always` by itself, `step` while Spike stands on it, `near` while he is within `near` units. */
export type MotionStart = 'always' | 'step' | 'near';
interface Started { start?: MotionStart; near?: number }

/** Goes to some places, one after the other. */
export interface PathMotion extends Started {
  how: 'path';
  stops: Vec3[];
  /** After the last place: back the same way, straight to the start, or there again at once, as clouds and logs do. */
  back: 'same' | 'straight' | 'jump';
  /** Units a second. */
  speed: number;
  /** Seconds it waits at each place. */
  wait: number;
}
/** Goes round in a circle, lying, or standing along x or z. */
export interface CircleMotion extends Started {
  how: 'circle';
  centre: Vec3;
  plane: 'flat' | 'x' | 'z';
  /** Seconds for a round. */
  time: number;
  reverse?: boolean;
}
/** Goes exactly the way an original piece goes in the game, where speeds and rests can differ from place to place. */
export interface OwnMotion extends Started { how: 'own'; way: Way }
/** Shakes for `delay` seconds and falls; it is back when Spike is farther away than `back` units (0 = never). */
export interface FallMotion {
  how: 'fall';
  start: 'step' | 'near';
  near?: number;
  delay: number;
  back: number;
}
/** Spike can push it around. */
export interface PushMotion { how: 'push' }
/** An original that moves in the game stands still. */
export interface NoMotion { how: 'still' }
export type Motion = PathMotion | CircleMotion | OwnMotion | FallMotion | PushMotion | NoMotion;

/** A way: straight to `to` in `frames` times 1/15 second. */
export interface Leg { to: Vec3; frames: number }
export interface Way { legs: Leg[]; /** At the end it is at its start again at once. */ jump: boolean }

/** The game's steps in a second, for paths: they count pairs of passes. */
export const PATH_RATE = 15;
export const DEFAULT_NEAR = 1500;
/** Straight pieces of a circle. */
const CIRCLE_LEGS = 24;
/** Where Spike is not carried along any more (0x8008AA6C): units in one pass, sideways and up or down. */
const CARRIED = [512, 1024, 512];
export const MOTION_LIMITS = { speed: [16, 6000], wait: [0, 60], time: [1, 120], delay: [0, 10], near: [100, 20000], back: [0, 30000], stops: 24 } as const;

const NONE: Vec3 = [0, 0, 0];
const far = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const same = (a: Vec3, b: Vec3) => a.every((c, k) => c === b[k]);

/** The place on the circle after a part of the round, from where it begins. */
export function onCircle({ centre: c, plane, reverse }: CircleMotion, part: number): Vec3 {
  const a = (reverse ? -1 : 1) * part * 2 * Math.PI, cos = Math.cos(a), sin = Math.sin(a);
  // From the middle to the start, turned in its plane.
  const [i, j] = plane === 'flat' ? [0, 2] : plane === 'x' ? [0, 1] : [2, 1];
  const out: Vec3 = [0, 0, 0];
  out[i] = Math.round(c[i] - c[i] * cos + c[j] * sin);
  out[j] = Math.round(c[j] - c[j] * cos - c[i] * sin);
  return out;
}

/**
 * Whoever stands under a lift is pressed down by it, harmlessly, while it comes down through them. How deep, the game
 * measures from 123 above Spike's feet (half his height, less the 5 he sinks each pass). If the underside is exactly
 * there in some pass, that is 0, and he is shoved aside instead, which kills him at a wall. The unit below is kept free
 * too where that is possible: slow lifts pass nearly every one.
 */
const SHOVES = [[122, 123], [123]];

/** Whether a lift avoids that on its way between two places, if its lower one is on the ground. */
function pressesFairly(from: Vec3, to: Vec3, frames: number, shoves: number[]): boolean {
  const low = Math.max(from[1], to[1]), up = to[1] - from[1];
  for (let t = 1; t < 2 * frames; t++) if (shoves.includes(low - from[1] - Math.trunc((up * t) / (2 * frames)))) return false;
  return true;
}

/** The way of something that goes to and fro or round, as the game walks it. */
export function wayOf(m: Motion): Way {
  if (m.how === 'own') return m.way;
  const legs: Leg[] = [];
  let at = NONE;
  if (m.how === 'circle') {
    let done = 0;
    for (let k = 1; k <= CIRCLE_LEGS; k++) {
      const until = Math.max(done + 1, Math.round((m.time * PATH_RATE * k) / CIRCLE_LEGS));
      legs.push({ to: k === CIRCLE_LEGS ? NONE : onCircle(m, k / CIRCLE_LEGS), frames: until - done });
      done = until;
    }
    return { legs, jump: false };
  }
  if (m.how !== 'path') return { legs, jump: false };
  const wait = Math.round(m.wait * PATH_RATE);
  const rest = () => { if (wait) legs.push({ to: at, frames: wait }); };
  const go = (to: Vec3) => {
    if (same(at, to)) return;
    let frames = Math.max(1, Math.round((far(at, to) / m.speed) * PATH_RATE));
    // Straight up or down: a little slower where the pace would shove Spike aside.
    if (at[0] === to[0] && at[2] === to[2]) frames = SHOVES.flatMap((s) => [0, 1, 2, 3, 4, 5, 6].map((k) => frames + k).filter((f) => pressesFairly(at, to, f, s)))[0] ?? frames;
    legs.push({ to, frames });
    at = to;
    rest();
  };
  const jump = m.back === 'jump';
  // Something that appears at its start waits there first, unless Spike has just set it going.
  if (jump && (m.start ?? 'always') === 'always') rest();
  const stops = m.stops.map((s) => s.map(Math.round) as Vec3);
  stops.forEach(go);
  if (m.back === 'same') stops.slice(0, -1).reverse().forEach(go);
  if (!jump) go(NONE);
  return { legs, jump };
}

/** Where it is after some seconds, from where it stands. */
export function placeAt(way: Way, seconds: number): Vec3 {
  const all = way.legs.reduce((n, l) => n + l.frames, 0);
  if (!all) return NONE;
  let t = (seconds * PATH_RATE) % all, from = NONE;
  for (const l of way.legs) {
    if (t < l.frames) return from.map((c, k) => c + ((l.to[k] - c) * t) / l.frames) as Vec3;
    t -= l.frames;
    from = l.to;
  }
  return NONE;
}

/** Seconds for one round. */
export const roundTime = (way: Way): number => way.legs.reduce((n, l) => n + l.frames, 0) / PATH_RATE;

/** Why the game could not do this, in words for the user. */
export function motionProblem(m: Motion): string | undefined {
  if (m.how === 'push' || m.how === 'still') return undefined;
  const within = (n: number, [lo, hi]: readonly [number, number]) => Number.isFinite(n) && n >= lo && n <= hi;
  if (m.start === 'near' && !within(m.near ?? DEFAULT_NEAR, MOTION_LIMITS.near)) return `A moving piece can notice Spike from ${MOTION_LIMITS.near[0]} to ${MOTION_LIMITS.near[1]} units away.`;
  if (m.how === 'fall') return within(m.delay, MOTION_LIMITS.delay) && within(m.back, MOTION_LIMITS.back) ? undefined : 'A falling piece has a time or a distance the game cannot use.';
  if (m.how === 'own') {
    const fine = m.way.legs.length && m.way.legs.every((l) => l.to.every((c) => Math.abs(c) < 65536) && Number.isInteger(l.frames) && l.frames > 0 && l.frames < 32768);
    return fine ? undefined : 'A moving piece has a way the game cannot use.';
  }
  if (m.how === 'circle' ? !within(m.time, MOTION_LIMITS.time) : !within(m.speed, MOTION_LIMITS.speed) || !within(m.wait, MOTION_LIMITS.wait)) return 'A moving piece has a speed or a time the game cannot use.';
  if (m.how === 'path' && m.stops.length > MOTION_LIMITS.stops) return `A moving piece can go to at most ${MOTION_LIMITS.stops} places.`;
  const { legs } = wayOf(m);
  let from = NONE, moves = false;
  for (const l of legs) {
    if (l.to.some((c, k) => Math.abs(c - from[k]) / (2 * l.frames) > CARRIED[k])) return 'A piece moves so fast that Spike could not ride on it. Make it slower.';
    moves ||= !same(l.to, from);
    from = l.to;
  }
  return moves ? undefined : 'A moving piece has nowhere to go. Drag its purple handle to where it should go.';
}

/** Kinds of volumes (+0x12). */
const FALLS = 0, PUSHED = 1, PATH = 2, TURNS = 3;
const NODE = 16, EVENT = 16;
/** Events (docs/re/moving-things.md §3). */
const STEP = 0x4d, NEAR = 0x54, WITH = 0x53, BACK = 0x43;

/** A volume record that belongs to something that moves, and its number in the room. */
export interface MovingPart { bytes: Uint8Array; index: number }

/** Collects what the moving things of a room need besides their volumes: the places of their ways, and what sets them going. */
export class Movers {
  readonly nodes: Uint8Array[] = [];
  readonly events: Uint8Array[] = [];

  /** @param nodeBase how many places and events the room has already */
  constructor(private nodeBase: number, private eventBase: number) {}

  /**
   * Let parts of one thing move together. The game goes through the volumes from the last to the first
   * (0x80088AB8), so the last part leads: those before it start in the same pass and keep in step.
   */
  move(parts: MovingPart[], m: Motion): void {
    const problem = motionProblem(m);
    if (problem) throw new Error(problem);
    // Parts would rest on each other when they fall, and only one is pushed.
    if (parts.length > 1 && (m.how === 'fall' || m.how === 'push')) throw new Error('This piece is made of several solid parts, so it cannot fall or be pushed.');
    const lead = parts[parts.length - 1];
    for (const p of parts) this.movePart(p, m, p === lead ? undefined : lead, parts.filter((o) => o !== p));
  }

  private movePart({ bytes, index }: MovingPart, m: Motion, lead: MovingPart | undefined, others: MovingPart[]): void {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const at = [0, 2, 4].map((o) => v.getInt16(o, true)) as Vec3;
    at.forEach((c, k) => v.setInt16(0x24 + k * 2, c, true));
    for (const o of [0x0c, 0x1c, 0x32, 0x34]) v.setInt16(o, 0, true);
    const kind = m.how === 'push' ? PUSHED : m.how === 'fall' || m.how === 'still' ? FALLS : PATH;
    v.setUint16(0x12, kind, true);
    v.setInt16(0x22, -1, true);
    v.setInt16(0x30, -1, true);
    const goes = m.how === 'push' || (kind === PATH && ((m as Started).start ?? 'always') === 'always');
    v.setUint16(0x18, (v.getUint16(0x18, true) & 0x8000) | (goes ? 2 : 1), true);
    if (m.how === 'push' || m.how === 'still') return;
    if (kind === PATH) v.setInt16(0x22, this.addWay(at, wayOf(m)), true);
    if (goes) return;
    const chain: number[][] = [];
    const near = Math.round(m.near ?? DEFAULT_NEAR);
    if (m.how === 'fall') {
      chain.push(m.start === 'step' ? [STEP, Math.round(m.delay * PATH_RATE * 2)] : [NEAR, -1, near]);
      if (m.back) chain.push([BACK, Math.round(m.back)]);
    } else {
      // "Step" also stops it at the end of a round, so it comes first in every chain.
      chain.push([STEP, 0]);
      if (m.start === 'near' && !lead) chain.push([NEAR, -1, near]);
      for (const o of m.start === 'near' ? (lead ? [lead] : []) : others) chain.push([WITH, o.index]);
    }
    v.setInt16(0x30, this.addEvents(chain), true);
  }

  /**
   * Let a bar go along a way (0x80089D6C). The game puts it at the next place in each of its passes, without anything in
   * between, so it needs one for every pass. `reach`: from its place to its other end. The piece on it is drawn at its place.
   */
  carry(bytes: Uint8Array, reach: Vec3, way: Way): void {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), home = [0, 2, 4].map((o) => v.getInt16(o, true)) as Vec3;
    const first = this.nodeBase + this.nodes.length, places = way.legs.reduce((n, l) => n + 2 * l.frames, 0);
    let from = NONE;
    for (const l of way.legs) {
      for (let t = 1; t <= 2 * l.frames; t++) this.addNode(home, l.to.map((c, k) => Math.round(from[k] + ((c - from[k]) * t) / (2 * l.frames))) as Vec3, 1, this.nodeBase + this.nodes.length + 1, reach);
      from = l.to;
    }
    const last = new DataView(this.nodes[first - this.nodeBase + places - 1].buffer);
    last.setInt16(12, -1, true);
    last.setInt16(14, first, true);
    v.setUint16(0x18, 2, true);
    v.setInt16(0x22, first, true);
    // From these it works out where on the map it is, every pass: so far does it reach from its place.
    reach.forEach((c, k) => v.setInt16(6 + k * 2, Math.max(v.getInt16(6 + k * 2, true), Math.abs(c)), true));
  }

  private addNode(home: Vec3, off: Vec3, frames: number, next: number, reach: Vec3 = NONE): void {
    const r = new Uint8Array(NODE), v = new DataView(r.buffer);
    off.forEach((c, k) => {
      const to = home[k] + c;
      if (Math.min(to, to + reach[k]) < -32768 || Math.max(to, to + reach[k]) > 32767) throw new Error('A piece would move out of the world of the game. Drag its purple handle closer.');
      v.setInt16(k * 2, to, true);
    });
    v.setInt16(12, frames, true);
    v.setInt16(14, next, true);
    this.nodes.push(r);
  }

  private addWay(home: Vec3, way: Way): number {
    const first = this.nodeBase + this.nodes.length;
    way.legs.forEach((l, k) => this.addNode(home, l.to, l.frames, first + k + 1));
    this.addNode(home, NONE, -1, first); // the mark: a new round begins at its place
    return first;
  }

  private addEvents(chain: number[][]): number {
    const first = this.eventBase + this.events.length;
    chain.forEach((e, k) => {
      const r = new Uint8Array(EVENT), v = new DataView(r.buffer);
      v.setInt16(0, 3, true);
      for (let i = 0; i < 6; i++) v.setInt16(2 + i * 2, e[i] ?? 0, true);
      v.setInt16(14, k < chain.length - 1 ? first + k + 1 : -1, true);
      this.events.push(r);
    });
    return first;
  }
}

/**
 * What moves an original piece. `way`: exactly as in the game. `motion`: the same in the editor's own words, if it has
 * words for it. `locked`: the level's own program has a hand in it, so it is left alone.
 */
export interface Original { way?: Way; motion?: Motion; locked?: true }

const isEvent = (e: number[] | undefined, what: number) => e?.[0] === 3 && e[1] === what;

/** How an original volume moves; undefined if it stands still. */
export function originalMotion(level: Level, vol: CollisionVolume): Original | undefined {
  if (vol.kind === 9 || (vol.flags & 15) === 3) return undefined;
  if (vol.kind === PATH) {
    const legs: Leg[] = [], nodes = level.collision.nodes;
    let from = vol.home, k = vol.path;
    for (let n = 0; n <= nodes.length && nodes[k]; n++) {
      if (nodes[k].frames <= 0) break;
      from = nodes[k].pos;
      legs.push({ to: from.map((c, i) => c - vol.home[i]) as Vec3, frames: nodes[k].frames });
      k = nodes[k].next;
    }
    if (!legs.some((l) => !same(l.to, NONE))) return {}; // turns where it is
    const way = { legs, jump: !same(from, vol.home) };
    return { way, motion: motionFromWay(way) };
  }
  if (vol.kind === FALLS) {
    const chain: number[][] = [];
    for (let e = vol.event; level.collision.events[e] && chain.length < 9; e = chain[chain.length - 1][7]) chain.push(level.collision.events[e]);
    const step = chain.find((e) => isEvent(e, STEP)), back = chain.find((e) => isEvent(e, BACK));
    if (!step) return chain.length ? { locked: true } : undefined;
    return { motion: { how: 'fall', start: 'step', delay: Math.round((step[2] / PATH_RATE / 2) * 10) / 10, back: back?.[2] ?? 0 } };
  }
  if (vol.kind === PUSHED) return { motion: { how: 'push' } };
  return vol.kind === TURNS ? {} : { locked: true };
}

/** A way in the editor's own words. Ways with different speeds or waits get the average of them. */
export function motionFromWay({ legs, jump }: Way): PathMotion | undefined {
  let at = NONE, length = 0, moving = 0, waiting = 0;
  const stops: Vec3[] = [];
  for (const l of legs) {
    if (same(l.to, at)) { waiting += l.frames; continue; }
    length += far(at, l.to);
    moving += l.frames;
    stops.push((at = l.to));
  }
  if (!stops.length) return undefined;
  // It rests at every place, and before it starts over: as long in all as it does now.
  const rests = stops.length + (jump ? 1 : 0);
  if (!jump) stops.pop();
  let back: PathMotion['back'] = jump ? 'jump' : 'straight';
  // The same places on the way back as on the way there.
  if (!jump && stops.length % 2 && stops.every((s, k) => same(s, stops[stops.length - 1 - k]))) { back = 'same'; stops.length = (stops.length + 1) / 2; }
  if (!stops.length || stops.length > MOTION_LIMITS.stops) return undefined;
  const clamp = (n: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, n));
  const words: PathMotion = {
    how: 'path', stops, back,
    speed: clamp(Math.round((length / moving) * PATH_RATE), MOTION_LIMITS.speed),
    wait: clamp(Math.round((waiting / rests / PATH_RATE) * 10) / 10, MOTION_LIMITS.wait),
  };
  // Words that tell another pace than the game's are none.
  const time = roundTime({ legs, jump });
  return Math.abs(roundTime(wayOf(words)) - time) <= 0.05 * time + 0.5 ? words : undefined;
}

/** What to tell a copy, so that it moves exactly as the original does. */
export function asInGame({ way, motion }: Original): Motion | undefined {
  if (!way) return motion;
  const own = motion && wayOf(motion);
  return own && own.jump === way.jump && JSON.stringify(own.legs) === JSON.stringify(way.legs) ? motion : { how: 'own', way };
}

/** How an original scenery piece moves, by its own volumes. */
export function pieceMotion(level: Level, instance: number): Original | undefined {
  for (const vol of level.collision.volumes) {
    const m = vol.instance === instance ? originalMotion(level, vol) : undefined;
    if (m) return m;
  }
  return undefined;
}
