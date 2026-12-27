/**
 * Events of the story (docs/re/story-events.md): one saved byte for each, 5 = it has happened. A record of type 0x32
 * keeps it while Spike is in the room where it happens; programs of other rooms ask for it with 0x800963AC(number).
 */
export const EVENT_RECORD = 0x32;

/**
 * Rooms where the story goes on. Their programs know every place in them, and other rooms wait for what happens here:
 * bosses 0x30, 0x44, 0x53, 0x56, 0x57; the gate of Specter Land 0x45, which asks for the three others: the race with Jake
 * 0x46, the Professor 0x47 and Natalie 0x4C; and the rides 0x49–0x4B on the way to her.
 */
export const STORY_ROOMS: ReadonlySet<number> = new Set([0x30, 0x44, 0x45, 0x46, 0x47, 0x49, 0x4a, 0x4b, 0x4c, 0x53, 0x56, 0x57]);

/** The switch in room 0x55, which opens doors in other rooms of the castle. */
const SWITCH_ROOM = 0x55, SWITCH_EVENT = 13, CASTLE_PROGRAM = 0x1a4, ASKED = 6;
const ASK = 0x0c000000 | ((0x800963ac & 0x0fffffff) >>> 2), HAPPENED = 0x24020005; // jal 0x800963AC; addiu $v0, $zero, 5

/** New land has no switch: the castle's program then takes it as pulled, as after a visit to the original room. */
export function switchesPulled(newLand: Iterable<number>, member: (index: number) => Uint8Array): Map<number, Uint8Array> {
  if (![...newLand].includes(SWITCH_ROOM)) return new Map();
  const bytes = new Uint8Array(member(CASTLE_PROGRAM)), v = new DataView(bytes.buffer);
  let n = 0;
  for (let o = 0; o + 8 <= bytes.length; o += 4) {
    if (v.getUint32(o, true) !== ASK) continue;
    // The number is set right after the call (which the console does before it jumps), or shortly before it.
    const number = [o + 4, o - 4, o - 8].find((q) => q >= 0 && v.getUint32(q, true) >>> 16 === 0x2404);
    if (number === undefined || (v.getUint32(number, true) & 0xffff) !== SWITCH_EVENT) continue;
    // What stood after the call was done before it, and may still need the old $v0.
    v.setUint32(o, v.getUint32(o + 4, true), true);
    v.setUint32(o + 4, HAPPENED, true);
    n++;
  }
  if (n !== ASKED) throw new Error('The program of Specter’s castle is not the one this editor knows.');
  return new Map([[CASTLE_PROGRAM, bytes]]);
}
