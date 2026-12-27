/**
 * Stage table: KKIIDDZZ member 0x16, 16 bytes per stage, indexed by stage
 * number (low half of the area table's info word). docs/re/objects.md §3.1.
 */
export const STAGE_TABLE_MEMBER = 0x16;
export const STAGE_ENTRY = 16;

/**
 * Specter Land is one 24-monkey level spread over stages 0x18-0x1D: the game reports a
 * total of 24 for each of them, whatever their table entry says (0x800965EC).
 */
export const SPECTER_LAND_TOTAL = 24;
export const isSpecterLand = (stage: number): boolean => stage >= 0x18 && stage <= 0x1d;

export interface StageEntry {
  stage: number;
  areas: number;
  /** Monkeys in the stage (equals the spawn rows summed over its rooms). */
  monkeys: number;
  /** Captures needed to clear the stage the first time. */
  required: number;
  specterCoins: number;
  /** Used instead of `required` in Time Attack (H). */
  timeAttackTarget: number;
  /** Four descending frame counts (H: Time Attack medals). */
  times: [number, number, number, number];
}

export function parseStageTable(b: Uint8Array): StageEntry[] {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const out: StageEntry[] = [];
  for (let stage = 0; stage * STAGE_ENTRY + STAGE_ENTRY <= b.length && stage < 64; stage++) {
    const o = stage * STAGE_ENTRY;
    out.push({
      stage, areas: b[o], monkeys: b[o + 1], required: b[o + 2], specterCoins: b[o + 3], timeAttackTarget: b[o + 4],
      times: [v.getUint16(o + 8, true), v.getUint16(o + 10, true), v.getUint16(o + 12, true), v.getUint16(o + 14, true)],
    });
  }
  return out;
}

export interface StageEdit {
  type: 'stage';
  stage: number;
  /** New required-capture count. */
  required?: number;
  /** New monkey total (kept in step with added/removed monkeys). */
  monkeys?: number;
  /** New name on the game's own screens. */
  name?: string;
}

/** Apply stage edits to a copy of member 0x16. */
export function applyStageEdits(original: Uint8Array, edits: StageEdit[]): Uint8Array {
  const out = original.slice();
  for (const e of edits) {
    const o = e.stage * STAGE_ENTRY;
    if (o + STAGE_ENTRY > out.length) throw new Error(`Stage ${e.stage} is outside the stage table`);
    if (e.monkeys !== undefined) out[o + 1] = clampByte(e.monkeys, 'Monkeys in stage');
    if (e.required !== undefined) {
      const r = clampByte(e.required, 'Required captures');
      const total = isSpecterLand(e.stage) ? SPECTER_LAND_TOTAL : out[o + 1];
      if (r > total) throw new Error(`Required captures (${r}) cannot exceed the monkeys in the stage (${total}).`);
      out[o + 2] = r;
    }
  }
  return out;
}

function clampByte(n: number, what: string): number {
  if (!Number.isInteger(n) || n < 0 || n > 255) throw new Error(`${what} must be a whole number from 0 to 255`);
  return n;
}
