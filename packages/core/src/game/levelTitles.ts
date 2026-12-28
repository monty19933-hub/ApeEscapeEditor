/**
 * Names of the levels on the game's own screens. Four of its programs each hold the same list of
 * 22 names, one after the other, in the game's own letters, and count along it to the one they
 * need (docs/re/level-titles.md). New lists go into the unused end of each program.
 */
import { decodeText, encodeGameText, toGameChars } from '../formats/gameText.js';

/** Letters in a name: as many as the longest the game has. */
export const TITLE_MAX = 17;
const COUNT = 22;
const BASE = 0x80136000;

interface TitleProgram {
  /** Unused bytes for a longer one. */
  room: number;
  /** Instructions (addiu a0, a0, …) that name the list. */
  uses: number[];
}

const PROGRAMS: Record<number, TitleProgram> = {
  0x186: { room: 0xf600, uses: [0x3104] },
  0x188: { room: 0x5e00, uses: [0x0994] },
  0x189: { room: 0x3e00, uses: [0x0d6c, 0x1464] },
  0x1ad: { room: 0x3600, uses: [0x1518, 0x18fc] },
};
export const TITLE_MEMBERS = Object.keys(PROGRAMS).map(Number);
const ROOM = 0x200;

/** Which name a stage has: the six parts of Specter Land share one. */
const NUMBER: Record<number, number> = {
  ...Object.fromEntries(Array.from({ length: 0x11 }, (_, i) => [i + 1, i])), 0x14: 0x11, 0x15: 0x12, 0x16: 0x13,
  0x18: 0x14, 0x19: 0x14, 0x1a: 0x14, 0x1b: 0x14, 0x1c: 0x14, 0x1d: 0x14, 0x1e: 0x15,
};

export const hasTitle = (stage: number): boolean => NUMBER[stage] !== undefined;
/** The stage whose edit holds the name: the six parts of Specter Land share one. */
export const titleStage = (stage: number): number | undefined => (hasTitle(stage) ? Number(Object.keys(NUMBER).find((s) => NUMBER[Number(s)] === NUMBER[stage])) : undefined);

/** A name as the game can write it: of one that is too long, words in the middle go first. */
export function titleText(name: string): string {
  const words = toGameChars(name).trim().split(/\s+/);
  while (words.length > 2 && words.join(' ').length > TITLE_MAX) words.splice(words.length - 2, 1);
  return words.join(' ').slice(0, TITLE_MAX).trim();
}

/** The names in one of the programs. */
export const titleOf = (stage: number, titles: string[]): string | undefined => (hasTitle(stage) ? titles[NUMBER[stage]] : undefined);
export function readTitles(member: number, bytes: Uint8Array): string[] {
  const p = PROGRAMS[member], v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), out: string[] = [];
  let at = (0x80140000 + v.getInt16(p.uses[0], true)) - BASE;
  for (let i = 0; i < COUNT; i++) {
    const end = bytes.indexOf(0, at);
    out.push(decodeText(bytes.subarray(at, end)));
    at = end + 1;
  }
  return out;
}

/** The program with the same names in another order: at `n` the one that was at `from(n)`. */
export function moveTitles(member: number, bytes: Uint8Array, from: (n: number) => number): Uint8Array {
  const out = bytes.slice(), v = new DataView(out.buffer), start = (0x80140000 + v.getInt16(PROGRAMS[member].uses[0], true)) - BASE;
  const texts: Uint8Array[] = [];
  for (let i = 0, at = start; i < COUNT; i++) { const end = bytes.indexOf(0, at) + 1; texts.push(bytes.slice(at, end)); at = end; }
  let at = start;
  for (let i = 0; i < COUNT; i++) { const t = texts[from(i)]; out.set(t, at); at += t.length; }
  return out;
}

/** The program with new names for some stages. */
export function writeTitles(member: number, bytes: Uint8Array, names: ReadonlyMap<number, string>): Uint8Array {
  const p = PROGRAMS[member], titles = readTitles(member, bytes);
  for (const [stage, name] of names) {
    const text = titleText(name);
    if (hasTitle(stage) && text) titles[NUMBER[stage]] = text;
  }
  const list: number[] = titles.flatMap((t) => [...encodeGameText(t, TITLE_MAX + 1), 0]);
  const out = bytes.slice(), v = new DataView(out.buffer);
  for (const at of p.uses) {
    const word = v.getUint32(at, true);
    if (word >>> 16 !== 0x2484) throw new Error('This disc has other program code than expected, so the names of levels cannot be changed.');
  }
  if (out.length < p.room + ROOM || out.subarray(p.room, p.room + ROOM).some((b) => b !== 0) || list.length > ROOM) throw new Error('The game has no room for these level names.');
  out.set(list, p.room);
  for (const at of p.uses) v.setInt16(at, BASE + p.room - 0x80140000, true);
  return out;
}
