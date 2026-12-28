/**
 * The order of the levels: which one each place of the level choice leads to (docs/re/level-order.md).
 * What it takes in the game's programs is in orderPrograms.ts. No imports here, so that the window can use it too.
 *
 * 18 of the places can be filled anew. The two races, Specter's Land and the last fight keep theirs, because the story
 * leads into them; so does the first level, where a new game begins. What the story does after a level (a race, a film,
 * the Professor and Natalie being gone) stays with the place, not with the level.
 */

/** The levels in the game's own order, by stage number. */
export const LEVEL_ORDER: readonly number[] = [1, 2, 3, 4, 5, 6, 8, 9, 0xa, 0xb, 0xc, 0xd, 0xf, 0x10, 0x11, 0x14, 0x15, 0x16];
/** Where on the screen the 18 places are: world, and which of its levels. */
export const LEVEL_PLACES: readonly (readonly [number, number])[] = [0, 1, 3, 4, 6, 7].flatMap((w) => [0, 1, 2].map((k) => [w, k] as const));
/** The races come after these places. */
export const RACE_AFTER: readonly number[] = [5, 11];
/** After this place the Professor and Natalie are caught. */
export const CAUGHT_AFTER = 14;

/** Trainings that come before a level in the original game, so many of his gadgets Spike has there at the least. */
const FIRST_WITH: readonly number[] = [2, 4, 6, 8, 0xc, 0x14];
export const trainingsFor = (stage: number): number => FIRST_WITH.filter((s) => stage >= s).length;

/** What the trainings are about, in the order in which they come. */
export const TRAININGS = ['Water Net', 'Monkey Radar', 'Slingback Shooter', 'Super Hoop', 'Sky Flyer', 'RC Car'] as const;

export interface OrderEdit {
  type: 'order';
  /** 18 stage numbers, one for each place. */
  order: number[];
}

/** Edits of a level or of the whole game, not of one room. */
export const isGameEdit = <E extends { type: string }>(e: E): e is Extract<E, { type: 'stage' | 'order' }> => e.type === 'stage' || e.type === 'order';

export const isOriginalOrder = (order: readonly number[]): boolean => order.every((s, i) => s === LEVEL_ORDER[i]);

/** What is wrong with an order, or nothing. */
export function orderProblem(order: readonly number[]): string | undefined {
  if (order.length !== LEVEL_ORDER.length || new Set(order).size !== order.length || order.some((s) => !LEVEL_ORDER.includes(s))) return 'Each level has to be in the order exactly once.';
  if (order[0] !== LEVEL_ORDER[0]) return 'The first level has to stay first, because a new game begins there.';
  return undefined;
}

/** For each place, the trainings that come right before it (numbers into TRAININGS). */
export function trainingsBefore(order: readonly number[]): number[][] {
  let had = 0;
  return order.map((stage) => {
    const now = Math.max(had, trainingsFor(stage)), out = Array.from({ length: now - had }, (_, i) => had + i);
    had = now;
    return out;
  });
}

/** A new order. Never more than one training before a level, so the first levels are among the game's easier ones. */
export function shuffledOrder(pick: <T>(from: readonly T[]) => T): number[] {
  const out = [LEVEL_ORDER[0]], left = LEVEL_ORDER.slice(1);
  let had = 0;
  while (left.length) {
    const next = pick(left.filter((s) => trainingsFor(s) <= had + 1));
    left.splice(left.indexOf(next), 1);
    out.push(next);
    had = Math.max(had, trainingsFor(next));
  }
  return out;
}
