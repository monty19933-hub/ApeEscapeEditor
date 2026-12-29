/**
 * A monkey's temper (docs/re/level-format.md §6.3): how fast it is, how often it attacks and how
 * easily it notices Spike. The steps are the bars the monkey radar shows in the game; the numbers
 * behind each step are those of real monkeys with that many bars, or lie between them.
 */
export const MONKEY_TRAITS = ['speed', 'attack', 'alert'] as const;
export type MonkeyTrait = (typeof MONKEY_TRAITS)[number];
export type MonkeyTemper = Record<MonkeyTrait, number>;

/** Steps to choose from. No attack: it never hits, throws or shoots. No alertness: it only notices Spike right next to it. */
export const TEMPER_RANGE: Record<MonkeyTrait, { min: number; max: number }> = {
  speed: { min: 1, max: 5 },
  attack: { min: 0, max: 5 },
  alert: { min: 0, max: 5 },
};

const WALK = 0x02, RUN = 0x04, NOTICE = 0x0e, CARD = 0x1c, ATTACKS = 0x1e;

/** By number of bars: speed while strolling, speed while running away. */
const SPEEDS = [[], [80, 150], [90, 190], [100, 215], [110, 250], [120, 350]];

/**
 * How far away Spike is noticed when he runs, walks or jumps, stands, (unknown), crawls, crouches; the
 * last one always counts, and a monkey calms down at three times that distance.
 * A monkey that waits or sleeps wakes up at three times the last one, and until then neither the net nor the club
 * touches it. So this one is never 0: with 0 it could not be caught at all (in-game, room 0x3F).
 */
const DISTANCES = [
  [0, 0, 0, 0, 0, 0, 100],
  [1500, 1500, 1500, 400, 400, 400, 350],
  [2500, 2500, 2500, 1000, 1000, 400, 350],
  [3000, 3000, 3000, 2000, 2000, 400, 350],
  [3000, 3000, 3000, 2000, 2000, 1000, 1000],
  [3500, 3500, 3500, 3000, 3000, 3000, 9999],
];

/** Chance in % that a monkey takes an opportunity to attack, by kind of attack and number of bars. */
const GUN = [0, 5, 17, 28, 45, 99], MISSILES = [0, 5, 10, 15, 50, 99], THROW = [0, 3, 10, 17, 25, 35], RAYGUN = [0, 5, 8, 13, 18, 30], HIT = [0, 3, 7, 13, 50, 99];
const CHANCES = [GUN, MISSILES, THROW, THROW, THROW, RAYGUN, THROW, HIT];
/** What every monkey that attacks at all can do: throw banana peels and hit. Shots, nearest and farthest distance. */
const BARE_HANDS: Record<number, [number, number, number]> = { 2: [1, 0, 2000], 7: [1, 0, 600] };

const view = (profile: Uint8Array) => new DataView(profile.buffer, profile.byteOffset, profile.byteLength);

/** The bars the radar shows for a profile. */
export function monkeyTemper(profile: Uint8Array): MonkeyTemper {
  const card = view(profile).getUint16(CARD, true);
  return { speed: Math.floor(card / 100) % 10, attack: Math.floor(card / 10) % 10, alert: card % 10 };
}

/** The "Monkey Level" on the radar for a temper, as the game's own monkeys have it. */
export const monkeyLevel = (t: MonkeyTemper) => Math.max(1, Math.round((t.speed + t.attack + t.alert) * 0.45));

/** Give a profile another temper. A trait that is left out, or as it was, keeps the monkey's own numbers. */
export function setTemper(profile: Uint8Array, wanted: Partial<MonkeyTemper>): void {
  const v = view(profile), was = monkeyTemper(profile), now = { ...was };
  for (const trait of MONKEY_TRAITS) {
    const n = wanted[trait];
    if (n === undefined || n === was[trait]) continue;
    const { min, max } = TEMPER_RANGE[trait];
    if (!Number.isInteger(n) || n < min || n > max) throw new Error(`A monkey's ${trait} goes from ${min} to ${max}, not ${n}.`);
    now[trait] = n;
    if (trait === 'speed') {
      v.setUint16(WALK, SPEEDS[n][0], true);
      v.setUint16(RUN, SPEEDS[n][1], true);
    } else if (trait === 'alert') {
      DISTANCES[n].forEach((d, i) => v.setUint16(NOTICE + i * 2, d, true));
    } else {
      CHANCES.forEach((chance, attack) => {
        const at = ATTACKS + attack * 8;
        const bare = BARE_HANDS[attack];
        if (!v.getUint16(at, true) && bare && n) [bare[0], 0, bare[1], bare[2]].forEach((w, i) => v.setUint16(at + i * 2, w, true));
        if (v.getUint16(at, true)) v.setUint16(at + 2, chance[n], true);
      });
    }
  }
  if (MONKEY_TRAITS.some((t) => now[t] !== was[t])) v.setUint16(CARD, monkeyLevel(now) * 1000 + now.speed * 100 + now.attack * 10 + now.alert, true);
}
