/**
 * Codes of the randomizer (randomize.ts): eight letters and digits that say which parts of the
 * game are mixed and how. No other imports here, so that the window can use it too.
 */
export const MIX_PARTS = ['places', 'clothes', 'weapons', 'temper', 'pickups', 'enemies', 'skies', 'grounds'] as const;
export type MixPart = (typeof MIX_PARTS)[number];

export interface Mix { seed: number; parts: MixPart[] }

// ---- codes: XXXX-XXXX, 40 bits: version 3, parts 8, seed 24, check 5 ----

const VERSION = 1, SEEDS = 1 << 24;
/** No I, L, O and U, which are easily misread. */
export const DIGITS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Last digit: finds every single wrong character, and nearly every swapped pair. */
export const check = (n: number) => { let c = 7; for (let k = n; k > 0; k = Math.floor(k / 32)) c = (c * 11 + (k % 32) + 3) % 32; return c; };

export function mixCode({ seed, parts }: Mix): string {
  const bits = MIX_PARTS.reduce((n, p, i) => n + (parts.includes(p) ? 1 << i : 0), 0);
  const body = (VERSION * 256 + bits) * SEEDS + (seed % SEEDS);
  let n = body * 32 + check(body), out = '';
  for (let i = 0; i < 8; i++) { out = DIGITS[n % 32] + out; n = Math.floor(n / 32); }
  return `${out.slice(0, 4)}-${out.slice(4)}`;
}

export function readMixCode(text: string): Mix {
  const clean = text.toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (clean.length !== 8 || [...clean].some((c) => !DIGITS.includes(c))) throw new Error('A mix code has eight letters and digits, like K7Q2-9XPM.');
  const n = [...clean].reduce((a, c) => a * 32 + DIGITS.indexOf(c), 0), body = Math.floor(n / 32);
  if (check(body) !== n % 32) throw new Error('This is not a mix code. Is there a typing mistake in it?');
  const head = Math.floor(body / SEEDS);
  if (head >> 8 !== VERSION) throw new Error('This is not a code of the randomizer. Is it one of a random level?');
  const parts = MIX_PARTS.filter((_, i) => head & (1 << i));
  if (!parts.length) throw new Error('This code does not change anything.');
  return { seed: body % SEEDS, parts };
}

export const randomSeed = () => Math.floor(Math.random() * SEEDS);
