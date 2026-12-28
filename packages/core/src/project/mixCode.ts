/**
 * Codes of the randomizer (randomize.ts): eight letters and digits that say which parts of the
 * game are mixed and how. No other imports here, so that the window can use it too.
 */
export const MIX_PARTS = ['places', 'clothes', 'weapons', 'temper', 'pickups', 'enemies', 'skies', 'grounds', 'order'] as const;
export type MixPart = (typeof MIX_PARTS)[number];
/** The parts that mix rooms. The order of the levels is one for the whole game. */
const ROOM_PARTS = MIX_PARTS.filter((p) => p !== 'order');

/**
 * `like`: from a code of an earlier version, whose rules still go for it. 1.0: also 1.1, full rooms
 * took less from other levels. 1.2: up to 1.5, monkeys and enemies near a start were like any others.
 */
export interface Mix { seed: number; parts: MixPart[]; like?: '1.0' | '1.2' }

// ---- codes: XXXX-XXXX, 40 bits: version 3, parts 9, seed 23, check 5 (before version 1.6: parts 8, seed 24) ----

/**
 * Old codes keep giving what they always gave, so all versions stay. Between 1.2 and 1.5 there were two:
 * ORDERED with the order of the levels, SECOND without. Codes of random levels (landCode.ts) lie
 * between 3 and 6. The first of those overlap with VERSION, so its codes have another last digit (SHIFT).
 */
const VERSION = 2, FIRST = 1, SECOND = 7, ORDERED = 0, SEEDS = 1 << 23, OLD_SEEDS = 1 << 24, SHIFT = 16, SPAN = 2 ** 32;
/** No I, L, O and U, which are easily misread. */
export const DIGITS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Last digit: finds every single wrong character, and nearly every swapped pair. */
export const check = (n: number) => { let c = 7; for (let k = n; k > 0; k = Math.floor(k / 32)) c = (c * 11 + (k % 32) + 3) % 32; return c; };

export function mixCode({ seed, parts, like }: Mix): string {
  const bits = (list: readonly MixPart[]) => list.reduce((n, p, i) => n + (parts.includes(p) ? 1 << i : 0), 0), order = parts.includes('order');
  // Version 1.0 could not mix the order: with it, the code is a new one.
  const old = like === '1.2' ? (order ? ORDERED : SECOND) : like === '1.0' && !order ? FIRST : undefined;
  const body = old === undefined ? VERSION * SPAN + bits(MIX_PARTS) * SEEDS + (seed % SEEDS) : old * SPAN + bits(ROOM_PARTS) * OLD_SEEDS + (seed % OLD_SEEDS);
  let n = body * 32 + (check(body) + (old === undefined ? SHIFT : 0)) % 32, out = '';
  for (let i = 0; i < 8; i++) { out = DIGITS[n % 32] + out; n = Math.floor(n / 32); }
  return `${out.slice(0, 4)}-${out.slice(4)}`;
}

export function readMixCode(text: string): Mix {
  const clean = text.toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (clean.length !== 8 || [...clean].some((c) => !DIGITS.includes(c))) throw new Error('A mix code has eight letters and digits, like K7Q2-9XPM.');
  const n = [...clean].reduce((a, c) => a * 32 + DIGITS.indexOf(c), 0), body = Math.floor(n / 32), version = Math.floor(body / SPAN);
  const now = version === VERSION && (check(body) + SHIFT) % 32 === n % 32;
  if (!now && check(body) !== n % 32) throw new Error('This is not a mix code. Is there a typing mistake in it?');
  if (!now && ![FIRST, SECOND, ORDERED].includes(version)) throw new Error('This is not a code of the randomizer. Is it one of a random level?');
  const seeds = now ? SEEDS : OLD_SEEDS, head = Math.floor((body % SPAN) / seeds);
  const parts: MixPart[] = [...(now ? MIX_PARTS : ROOM_PARTS).filter((_, i) => head & (1 << i)), ...(version === ORDERED ? ['order' as const] : [])];
  if (!parts.length) throw new Error('This code does not change anything.');
  return { seed: body % seeds, parts, ...(now ? {} : { like: version === FIRST ? '1.0' as const : '1.2' as const }) };
}

/** Whether something typed is a code of the randomizer, whatever else is wrong with it. */
export const isMixCode = (text: string) => { try { readMixCode(text); return true; } catch { return false; } };

export const randomSeed = () => Math.floor(Math.random() * SEEDS);
