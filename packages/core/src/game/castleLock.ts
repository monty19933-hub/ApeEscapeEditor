/**
 * A mistake of the original game in Crumbling Castle (docs/re/story-events.md): whoever catches the fifth monkey of the
 * level in room 0x2E can never move again. The object that opens the two gates there locks Spike until the end of a
 * camera scene, but names no scene (in the other thirteen rooms with such an object there is one).
 *
 * The room also has a counter, an object that opens one gate at a number of catches and locks nobody. So the build makes
 * two counters out of the pair, one for each gate. The display beside the gates reads the first one, as before.
 */
import type { Level } from '../formats/level.js';

export const CASTLE_STAGE = 0x11, CASTLE_LOCK_ROOM = 0x2e;

const GIMMICKS = 4, GROUP = 8, RECORD = 24;
const COUNTER = 9, WATCHER = 10, GATES = [6, 7], CATCHES = 5;
const WAS = [[0, 0, -1, 0, 1, 15, -1], [0, 0, -1, 0, COUNTER, CATCHES - 1, -1, ...GATES]];

/** The room with the mistake corrected, or undefined if the pair is not (or no longer) in it. */
export function withoutCastleLock(level: Level): Uint8Array | undefined {
  const at = level.sections[GIMMICKS]?.offset, { groups, records } = level.gimmicks;
  if (at === undefined || records <= WATCHER) return undefined;
  const bytes = new Uint8Array(level.bytes), v = new DataView(bytes.buffer);
  const record = (i: number) => at + 4 + groups.length * GROUP + i * RECORD;
  if (!WAS.every((words, k) => words.every((w, j) => v.getInt16(record(COUNTER + k) + j * 2, true) === w))) return undefined;
  const counters = groups.findIndex((g) => g.first === COUNTER && g.count === 1), watchers = groups.findIndex((g) => g.first === WATCHER && g.count === 1);
  if (counters < 0 || watchers < 0) return undefined;
  GATES.forEach((gate, k) => [0, 0, -1, 0, 1, CATCHES, gate, 0, 0].forEach((w, j) => v.setInt16(record(COUNTER + k) + j * 2, w, true)));
  v.setInt16(at + 4 + counters * GROUP, 2, true); // both belong to the counters' program now
  v.setInt16(at + 4 + watchers * GROUP, 0, true);
  return bytes;
}
