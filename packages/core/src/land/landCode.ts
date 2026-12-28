/**
 * Codes of random levels (generate.ts): eight letters and digits, like those of the randomizer.
 * No imports of game data here, so that the window can use it too.
 */
import { DIGITS, check, isMixCode } from '../project/mixCode.js';

export const LAND_SHAPES = ['any', 'valley', 'terraces', 'lake', 'canyon', 'islands', 'courts', 'crater', 'coast', 'mountain', 'plain'] as const;
export type LandShape = (typeof LAND_SHAPES)[number];
export const LAND_WORLDS = ['any', 'own', 'meadow', 'jungle', 'volcano', 'skyruins', 'relics', 'beach', 'coral', 'dinosaur', 'snow', 'dusk', 'icenight', 'temple', 'castle', 'dungeon', 'park', 'factory', 'studio', 'fair', 'western', 'robot'] as const;
export type LandWorld = (typeof LAND_WORLDS)[number];
export const LAND_SIZES = ['any', 'small', 'medium', 'large'] as const;
export type LandSize = (typeof LAND_SIZES)[number];
export const LAND_LEVELS = ['easy', 'normal', 'hard'] as const;
export type LandLevel = (typeof LAND_LEVELS)[number];

/** What the user wants. The same wish always gives the same level. */
export interface LandWish { seed: number; shape: LandShape; world: LandWorld; size: LandSize; level: LandLevel }

/**
 * Versions 4 to 8 lie between the versions of mix codes (mixCode.ts), and 3 has another last digit than those, so that neither is taken for the other.
 * 3: land that could have places nobody gets out of. 4: none of those. 5: with platforms that move.
 */
const VERSION = 5, FIRST = 3, SEEDS = 1 << 20, SHAPES = 12, WORLDS = 22;

export function landCode(w: LandWish): string {
  const head = (((VERSION * WORLDS + LAND_WORLDS.indexOf(w.world)) * SHAPES + LAND_SHAPES.indexOf(w.shape)) * 4 + LAND_SIZES.indexOf(w.size)) * 3 + LAND_LEVELS.indexOf(w.level);
  const body = head * SEEDS + (w.seed % SEEDS);
  let n = body * 32 + check(body), out = '';
  for (let i = 0; i < 8; i++) { out = DIGITS[n % 32] + out; n = Math.floor(n / 32); }
  return `${out.slice(0, 4)}-${out.slice(4)}`;
}

export function readLandCode(text: string): LandWish {
  const clean = text.toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (clean.length !== 8 || [...clean].some((c) => !DIGITS.includes(c))) throw new Error('A level code has eight letters and digits, like 9Q2K-7XPM.');
  const n = [...clean].reduce((a, c) => a * 32 + DIGITS.indexOf(c), 0), body = Math.floor(n / 32);
  if (isMixCode(text)) throw new Error('This is not the code of a random level. Codes of the randomizer belong in its own window.');
  if (check(body) !== n % 32) throw new Error('This is not a level code. Is there a typing mistake in it?');
  let head = Math.floor(body / SEEDS);
  const take = (count: number) => { const v = head % count; head = Math.floor(head / count); return v; };
  const level = LAND_LEVELS[take(3)], size = LAND_SIZES[take(4)], shape = LAND_SHAPES[take(SHAPES)], world = LAND_WORLDS[take(WORLDS)];
  if (head >= FIRST && head < VERSION && shape && world) throw new Error('This code is from an older version of the editor, which made levels a little differently. Levels already in a project stay as they are; for new ones, roll the dice again.');
  if (head !== VERSION || !shape || !world) throw new Error('This is not the code of a random level.');
  return { seed: body % SEEDS, shape, world, size, level };
}

export const randomLandSeed = () => Math.floor(Math.random() * SEEDS);
