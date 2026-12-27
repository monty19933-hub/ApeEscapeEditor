/** What land looks like: which pictures it uses, and how it is lit. */
import type { PictureAt } from './pictures.js';

/** A picture of the game: the room it is in, where it lies there, and a tint over it (128 = as it is). */
export interface PictureOf extends PictureAt { room: number; tint?: [number, number, number] }

export interface LandLook {
  /** The ground, and the second one (paths, sand…). */
  ground: PictureOf;
  second: PictureOf;
  /** Sides of blocks. */
  wall: PictureOf;
  /** Top row of the sides of blocks, if it has a picture of its own. */
  lip?: PictureOf;
  /** Rock around the room; left out: as `wall`. */
  rim?: PictureOf;
  /** Top of blocks, if not the ground: paving, planks… */
  paving?: PictureOf;
  /** Slopes and bridges; left out: as the paving or the second ground. */
  planks?: PictureOf;
  liquid?: PictureOf & { harm?: boolean };
  /** Ground under water; left out: the second ground. */
  bed?: PictureOf;
  /** How walls end at the top: the ground hangs over them, a course of lighter stone, or nothing. */
  edge: 'overhang' | 'cap' | 'plain';
  /** Walls lean and bulge (rock), or are straight (built). */
  rough: boolean;
  /** Colour and strength of the light: brightness of what faces it, and of what is turned away. */
  light?: { sun: number; shade: number; tint?: [number, number, number] };
}
