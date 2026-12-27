/** Pictures of the game's letters and button icons, for previews of hint texts. */
import { PsxExe } from '../game/exe.js';
import { PackRecord, Vram } from './texturePack.js';
import { HINT_ATLAS, HINT_PICTURES } from './hintText.js';

/** Letters: texture page x 448, y 256; low codes use palette row 496, high codes row 497 (0x8008DC30). */
const FONT_PAGE = 0x17;
const FONT_CLUT = (496 << 6) | 28;
/** {palette, u | v << 8, width, height} per icon, from code 1; the two faces have entries of their own. */
const ICON_TABLE = 0x800b3738;
const PROFESSOR = 0x800b37a0;
const NATALIE = 0x800b37c0;

/** `records`: the font and icon images, members 0x006 and 0x003. */
export function hintFontAtlas(exe: PsxExe, records: PackRecord[]): { w: number; h: number; rgba: Uint8Array } {
  const vram = new Vram();
  vram.uploadPack(records);
  const { width: w, height: h, cellW, cellH, picturesY } = HINT_ATLAS;
  const rgba = new Uint8Array(w * h * 4);
  const copy = (page: Uint8Array, u: number, v: number, x: number, y: number, cw: number, ch: number) => {
    for (let j = 0; j < ch; j++) rgba.set(page.subarray(((v + j) * 256 + u) * 4, ((v + j) * 256 + u + cw) * 4), ((y + j) * w + x) * 4);
  };
  copy(vram.decodePage(FONT_PAGE, FONT_CLUT), 0, 0, 0, 0, 256, 128);
  copy(vram.decodePage(FONT_PAGE, FONT_CLUT + 64), 0, 0, 0, 128, 256, 128);
  HINT_PICTURES.forEach((name, i) => {
    const at = name === 'professor' ? PROFESSOR : name === 'natalie' ? NATALIE : ICON_TABLE + (i + 1) * 8;
    const uv = exe.u16(at + 2);
    const perRow = Math.floor(w / cellW);
    copy(vram.decodePage(FONT_PAGE, exe.u16(at)), uv & 255, uv >> 8, (i % perRow) * cellW, picturesY + Math.floor(i / perRow) * cellH, exe.u16(at + 4), exe.u16(at + 6));
  });
  return { w, h, rgba };
}
