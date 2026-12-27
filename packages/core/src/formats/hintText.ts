/**
 * What hint robots say. Every text is one 2048-byte sector of archive member 0x014 (its number
 * is the sector); docs/re/level-format.md §7.2. No Node imports: the editor window uses this too.
 */
import { charAdvance, charCode, charOf, toGameChars } from './gameText.js';

export const HINT_TEXT_MEMBER = 0x14;
export const HINT_TEXT_BYTES = 2048;
/** The disc has texts 0–99; edited and new ones go behind them, so no original text changes. */
export const HINT_TEXT_COUNT = 100;
/** "Already read" is one bit per text number in 32 saved words at 0x800DFCC0. */
export const HINT_TEXT_LIMIT = 1024;

/** The box in the game: rows on a page, and the widest line the original texts have (pixels). */
export const HINT_ROWS = 8;
export const HINT_WIDTH = 181;
export const HINT_ROW_HEIGHT = 18;

export type HintSpeaker = 'professor' | 'natalie' | 'none';
export interface HintPage {
  speaker: HintSpeaker;
  /** Lines are separated by \n. Pictures are written as {cross}, {L1}, {natalie}, … */
  text: string;
}

/** Pictures that can stand in a text: control bytes and width in pixels. */
const PICTURES: Record<string, { bytes: [number, number]; width: number }> = {
  circle: { bytes: [0x0a, 1], width: 21 },
  triangle: { bytes: [0x0a, 2], width: 21 },
  square: { bytes: [0x0a, 3], width: 21 },
  cross: { bytes: [0x0a, 4], width: 21 },
  L1: { bytes: [0x0a, 5], width: 23 },
  L2: { bytes: [0x0a, 6], width: 23 },
  R1: { bytes: [0x0a, 7], width: 23 },
  R2: { bytes: [0x0a, 8], width: 23 },
  start: { bytes: [0x0a, 9], width: 21 },
  select: { bytes: [0x0a, 10], width: 23 },
  stick: { bytes: [0x0a, 11], width: 22 },
  professor: { bytes: [0x0b, 1], width: 29 },
  natalie: { bytes: [0x0b, 11], width: 29 },
};
export const HINT_PICTURES = Object.keys(PICTURES);
/**
 * Layout of the preview image (formats/hintFont.ts): the letter with code c is 16 x 16 pixels at
 * column c & 15, row c >> 4; below them the pictures, in the order of HINT_PICTURES.
 */
export const HINT_ATLAS = { width: 256, height: 304, picturesY: 256, cellW: 32, cellH: 24 } as const;
const PICTURE_KEY = new Map(HINT_PICTURES.map((k) => [k.toLowerCase(), k]));

/** Where a glyph is in the preview image. */
export function hintGlyphCell(g: HintGlyph): { x: number; y: number; w: number; h: number } {
  if (g.bytes.length === 1) return { x: (g.bytes[0] & 15) * 16, y: g.bytes[0] & 0xf0, w: 16, h: 16 };
  const i = HINT_PICTURES.indexOf(g.key.slice(1, -1)), n = HINT_ATLAS.width / HINT_ATLAS.cellW;
  return { x: (i % n) * HINT_ATLAS.cellW, y: HINT_ATLAS.picturesY + Math.floor(i / n) * HINT_ATLAS.cellH, w: HINT_ATLAS.cellW, h: HINT_ATLAS.cellH };
}

/** One thing on a line: a character or a picture. */
export interface HintGlyph {
  /** The character, or the picture's name in braces. */
  key: string;
  bytes: number[];
  width: number;
  /** The speaker's face, put there by the page's speaker setting. */
  face?: boolean;
}

function glyphs(line: string): HintGlyph[] {
  const out: HintGlyph[] = [];
  for (const part of line.split(/(\{[A-Za-z0-9]+\})/)) {
    const name = part.startsWith('{') ? PICTURE_KEY.get(part.slice(1, -1).toLowerCase()) : undefined;
    if (name) out.push({ key: `{${name}}`, bytes: [...PICTURES[name].bytes], width: PICTURES[name].width });
    else for (const ch of toGameChars(part)) out.push({ key: ch, bytes: [charCode(ch)!], width: charAdvance(charCode(ch)!) });
  }
  return out;
}

const widthOf = (row: HintGlyph[]) => row.reduce((n, g) => n + g.width, 0);

/** The rows of a page as the game will show them: long lines go on in the next row, between words. */
export function hintRows(page: HintPage): HintGlyph[][] {
  const rows: HintGlyph[][] = [];
  page.text.replace(/\r/g, '').replace(/\s+$/, '').split('\n').forEach((line, i) => {
    let row: HintGlyph[] = i === 0 && page.speaker !== 'none'
      ? [{ key: `{${page.speaker}}`, bytes: [...PICTURES[page.speaker].bytes], width: PICTURES[page.speaker].width, face: true }] : [];
    let rest = glyphs(line);
    while (widthOf(row) + widthOf(rest) > HINT_WIDTH) {
      // As much as fits, back to the last space; a single long word is cut.
      let n = 0, w = widthOf(row);
      while (n < rest.length && w + rest[n].width <= HINT_WIDTH) w += rest[n++].width;
      const space = rest.slice(0, n + 1).map((g) => g.key).lastIndexOf(' ');
      const cut = space > 0 ? space : n;
      rows.push([...row, ...rest.slice(0, cut)]);
      rest = rest.slice(cut);
      while (rest[0]?.key === ' ') rest.shift();
      row = [];
    }
    rows.push([...row, ...rest]);
  });
  return rows;
}

/** Break a page that is too long into pages that fit, each row as it is shown now. */
export function splitHintPage(page: HintPage): HintPage[] {
  const lines = hintRows(page).map((row) => row.filter((g) => !g.face).map((g) => g.key).join(''));
  const out: HintPage[] = [];
  for (let i = 0; i < lines.length; i += HINT_ROWS) out.push({ speaker: page.speaker, text: lines.slice(i, i + HINT_ROWS).join('\n') });
  return out;
}

const isEmpty = (p: HintPage) => !p.text.trim();

/** Why a text cannot be used as it is (undefined = fine). */
export function hintProblem(pages: HintPage[]): string | undefined {
  if (pages.every(isEmpty)) return 'A hint robot has nothing to say. Write a text for it, or delete it.';
  for (const [i, p] of pages.entries()) {
    const n = hintRows(p).length;
    if (n > HINT_ROWS) return `Page ${i + 1} of a hint robot's text has ${n} lines, and the box in the game shows ${HINT_ROWS}. Shorten it, or move the end to a new page.`;
  }
  if (hintBytes(pages).length >= HINT_TEXT_BYTES) return 'The text of a hint robot is too long. Remove a page or two.';
  return undefined;
}

function hintBytes(pages: HintPage[]): number[] {
  const texts = pages.filter((p) => !isEmpty(p)).map((p) => hintRows(p).flatMap((row, i) => [...(i ? [0x0d] : []), ...row.flatMap((g) => g.bytes)]));
  // As in the originals: a blank row, then 0x0F between pages.
  return texts.flatMap((t, i) => [...t, 0x0d, ...(i < texts.length - 1 ? [0x0d, 0x0f] : [])]);
}

/** One sector with the text. Throws in words for the user when it cannot be shown. */
export function encodeHintText(pages: HintPage[]): Uint8Array {
  const problem = hintProblem(pages);
  if (problem) throw new Error(problem);
  const out = new Uint8Array(HINT_TEXT_BYTES);
  out.set(hintBytes(pages));
  return out;
}

const speakerOf = (n: number): HintSpeaker => (n >= 1 && n <= 10 ? 'professor' : 'natalie');
const PICTURE_OF = new Map(Object.entries(PICTURES).filter(([, p]) => p.bytes[0] === 0x0a).map(([k, p]) => [p.bytes[1], k]));
PICTURE_OF.set(12, 'stick'); // the second drawing of the same moving picture

/** The pages of a text sector. Rows left blank at the end of a page are dropped. */
export function decodeHintText(sector: Uint8Array): HintPage[] {
  const pages: HintPage[] = [];
  let page: HintPage = { speaker: 'none', text: '' }, started = false;
  const finish = () => {
    if (page.text.trim()) pages.push({ ...page, text: page.text.replace(/\s+$/, '') });
    page = { speaker: 'none', text: '' };
    started = false;
  };
  for (let i = 0; i < sector.length && sector[i]; i++) {
    const c = sector[i];
    if (c === 0x0f) { finish(); continue; }
    if (c === 0x0d) page.text += '\n';
    else if (c === 0x0a) { const p = PICTURE_OF.get(sector[++i]); page.text += p ? `{${p}}` : ''; }
    else if (c === 0x0b) {
      const who = speakerOf(sector[++i]);
      if (!started) page.speaker = who;
      else page.text += `{${who}}`;
    } else page.text += charOf(c) ?? '';
    started = true;
  }
  finish();
  return pages;
}

/** New texts of one build: the same text is stored once. */
export class HintTexts {
  readonly sectors: Uint8Array[] = [];
  private readonly known = new Map<string, number>();

  /** The number a robot needs to say this. */
  number(pages: HintPage[]): number {
    const sector = encodeHintText(pages);
    const key = String.fromCharCode(...sector.subarray(0, sector.indexOf(0)));
    let n = this.known.get(key);
    if (n === undefined) {
      n = HINT_TEXT_COUNT + this.sectors.length;
      if (n >= HINT_TEXT_LIMIT) throw new Error(`The game can keep track of ${HINT_TEXT_LIMIT} different hint texts, and this project has more.`);
      this.sectors.push(sector);
      this.known.set(key, n);
    }
    return n;
  }

  /** The text member with the new texts behind the original ones. */
  appendTo(member: Uint8Array): Uint8Array {
    const base = HINT_TEXT_COUNT * HINT_TEXT_BYTES;
    if (member.length !== base) throw new Error('The hint texts of this game image are not where they were expected.');
    const out = new Uint8Array(base + this.sectors.length * HINT_TEXT_BYTES);
    out.set(member);
    this.sectors.forEach((s, i) => out.set(s, base + i * HINT_TEXT_BYTES));
    return out;
  }
}
