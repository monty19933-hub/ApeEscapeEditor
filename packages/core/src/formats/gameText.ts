/**
 * The game's own character set, used for monkey names and hint robot texts.
 * Codes: the font sheet (archive member 0x006) and a test page shown in the game.
 * Widths: table at 0x800B3640 (docs/re/level-format.md §7.2). No imports, so the
 * editor window can use this file too.
 */
const RUNS: [string, number][] = [
  ['ABCDEFGHIJKLMNOPQRSTUVWXYZ', 0x10],
  ['abcdefghijklmnopqrstuvwxyz', 0x30],
  ['012345', 0x6a],
  ['6789!?', 0x7a],
  ['ÄÉ', 0x60], ['ÖÜÇÑß', 0x63],
  ['è', 0x71], ['òùçñ', 0x73],
  ['Æéîóúµ¢«°', 0x80], ['+-×/÷=', 0x8a],
  ['àê', 0x90], ['ôû', 0x93], ['£»', 0x96], ['()[]', 0x9c],
  ['áë', 0xa0], ['öü', 0xa3], ['¥¶', 0xa6], ['.,:;', 0xac],
  ['â', 0xb0], ['±', 0xb5], ['¿', 0xb7], ['"\'%', 0xba], ['&', 0xbe],
  ['ä', 0xc0], ['¼', 0xc5], ['¡', 0xc7], ['~', 0xce],
  ['å', 0xd0], ['½', 0xd5], ['ƒ', 0xd7], ['♡☆', 0xde],
  ['æ', 0xe0], ['#$*<>@', 0xea], ['\\|', 0xfd], [' ', 0xff],
  ['↑→←↓', 0x5c],
];

const CODE_OF = new Map<string, number>(RUNS.flatMap(([chars, first]) => [...chars].map((c, i) => [c, first + i] as [string, number])));
const CHAR_OF = new Map<number, string>([...CODE_OF].map(([c, n]) => [n, c]));

/** Pixel widths of codes 0x10–0xFF, as in the game. */
const WIDTHS = [
  '0c0a0c0b0a0a0b0a04090b0a0d0a0c0a', '0c0b0a0b0b0c0e0e0b0b000000000000', '09090a090a080908040809040c080a09', '09080908080a0c0a0a09000000000000',
  '000000000000000000000606090f0f09', '0c0a050c0b0b0a0a0b000a050a0a0a09', '0c0a050a08090800000008090a0a050a', '0f0a060a08090a0906000c0c0c0c0c0d',
  '090a040a08090b090000080806060707', '090a000a08090b0a0000070504050404', '090000080007000a000007050e0f0c0d', '09000000000e0005000005080c0e0d0b',
  '09000000000e000a00000e0f0e0e0f0f', '0e0000000000000600000a0a0b0b0b0f', '070000000000000000000608050c0404',
].join('');

/** How far a character moves the next one, in pixels. */
export const charAdvance = (code: number): number => parseInt(WIDTHS.slice((code - 0x10) * 2, (code - 0x10) * 2 + 2), 16) + (code === 0xcc || code === 0xce ? 0 : 1);

export const charCode = (ch: string): number | undefined => CODE_OF.get(ch);

/** Typing aids: curly quotes, dashes and dots that the font has under another name. */
const LOOKALIKES: [RegExp, string][] = [[/[‘’`´]/g, "'"], [/[“”„]/g, '"'], [/[–—−]/g, '-'], [/…/g, '...'], [/[\u00a0\t]/g, ' '], [/♥/g, '♡'], [/★/g, '☆']];

/** The text as the game can show it: lookalikes replaced, everything else it has no letter for left out. */
export function toGameChars(text: string, keep = ''): string {
  let t = text;
  for (const [from, to] of LOOKALIKES) t = t.replace(from, to);
  return [...t].filter((c) => CODE_OF.has(c) || keep.includes(c)).join('');
}

/** Encode at most `max` characters; characters the game has no letter for are left out. */
export function encodeGameText(text: string, max: number): Uint8Array {
  return Uint8Array.from([...toGameChars(text)].slice(0, max).map((c) => CODE_OF.get(c)!));
}

/** Decode up to the terminating 0. */
export function decodeText(raw: Uint8Array): string {
  const end = raw.indexOf(0);
  return Array.from(end < 0 ? raw : raw.subarray(0, end), (c) => CHAR_OF.get(c) ?? '').join('');
}

export const charOf = (code: number): string | undefined => CHAR_OF.get(code);
