/**
 * Per-room lists of gimmick handlers (docs/re/level-format.md §7.1). Entry i of a room's list
 * (init, update, runtime pointer) looks after group i of the level's gimmick section. The lists
 * are in the main program or in the stage's code; a table in the main program points at them.
 */
import { DEST_CODE } from './areas.js';
import { PsxExe } from './exe.js';

export const HANDLER_TABLE = 0x800af868;
export const HANDLER_ENTRY = 12;
/** Where level data is in memory while a room is played. */
export const LEVEL_BASE = 0x80154000;
/** Init and update of the hint robots (record type 34). */
export const HINT_HANDLER: [number, number] = [0x80091060, 0x80091178];

/** Address of the table word that points at a room's list. */
export const handlerListWord = (area: number) => HANDLER_TABLE + area * 4;

/** A room's handler list without its end mark; `code` is the stage code loaded for the room. */
export function readHandlers(exe: PsxExe, code: Uint8Array | undefined, area: number): Uint8Array {
  const at = exe.u32(handlerListWord(area));
  if (!at) return new Uint8Array(0);
  const inCode = at >= DEST_CODE;
  const from = inCode ? code : exe.bytes;
  const start = inCode ? at - DEST_CODE : exe.offsetOf(at);
  if (!from) throw new Error('This room has no stage code.');
  const v = new DataView(from.buffer, from.byteOffset, from.byteLength);
  let end = start;
  while (v.getUint32(end, true)) end += HANDLER_ENTRY;
  return from.slice(start, end);
}

/** Position of the hint robots' code in a list (-1 = not in it). */
export function hintHandlerIndex(handlers: Uint8Array): number {
  const v = new DataView(handlers.buffer, handlers.byteOffset, handlers.byteLength);
  for (let i = 0; i < handlers.length; i += HANDLER_ENTRY) if (v.getUint32(i, true) === HINT_HANDLER[0]) return i / HANDLER_ENTRY;
  return -1;
}
