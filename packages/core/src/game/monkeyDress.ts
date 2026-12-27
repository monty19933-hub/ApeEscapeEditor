/**
 * What a new monkey wears and carries (docs/re/level-format.md §6.3). In the game the colour of the
 * clothes goes with a temper, and each colour has its face, so a colour is the settings of a real
 * monkey in those clothes. A weapon is one of eight attacks a monkey can have: how many shots at a
 * time, how likely (in %), and between which distances.
 */
import type { Level } from '../formats/level.js';
import { isJake } from './monkeyLooks.js';
import { MonkeyTemper, monkeyTemper, setTemper } from './monkeyTemper.js';

/** Colours in the game's order: the first word of a profile is 64 × its number. */
export const MONKEY_CLOTHES = ['red', 'blue', 'yellow', 'turquoise', 'green', 'black', 'white'] as const;
export type MonkeyClothes = (typeof MONKEY_CLOTHES)[number];
/** Weapons one can see. Real monkeys have none, one, or the gun with one of the others. */
export const MONKEY_GEAR = ['gun', 'missiles', 'raygun'] as const;
export type MonkeyGear = (typeof MONKEY_GEAR)[number];

export interface MonkeyDress {
  /** Left out: like the room's first monkey. */
  clothes?: MonkeyClothes;
  /** Left out: what goes with the clothes. */
  gear?: MonkeyGear[];
  /** Bars on the radar. What is left out goes with the clothes. */
  temper?: Partial<MonkeyTemper>;
}

/** A monkey as it is. */
export interface MonkeyState { clothes: MonkeyClothes; gear: MonkeyGear[]; temper: MonkeyTemper }

/** A profile: colour, temper and senses, eight attacks, name, description. */
export const PROFILE = 0x88;
const PROFILES = 0x2a;
const ATTACKS = 0x1e;

/** The monkey each colour is copied from: room and place in its list. Of all in these clothes, it has the most usual settings. */
export const MONKEY_PATTERNS: Record<MonkeyClothes, { room: number; slot: number; settings: number[] }> = {
  red: { room: 0x21, slot: 1, settings: [0, 110, 250, 0, 70, 1, 0, 2500, 2500, 2500, 2000, 2000, 1000, 1000, 5444, 1, 17, 400, 3500, 4, 5, 250, 2000, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 18, 0, 2000, 1, 99, 0, 450] },
  blue: { room: 0x0b, slot: 4, settings: [64, 80, 350, 0, 90, 20, 0, 3000, 3000, 3000, 400, 400, 400, 350, 3413, 0, 0, 0, 0, 0, 0, 0, 0, 1, 5, 0, 2000, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 5, 0, 600] },
  yellow: { room: 0x50, slot: 1, settings: [128, 90, 195, 0, 30, 20, 0, 2000, 2000, 1500, 800, 800, 400, 350, 4331, 0, 0, 0, 0, 0, 0, 0, 0, 1, 17, 0, 2000, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 13, 0, 600] },
  turquoise: { room: 0x26, slot: 1, settings: [192, 90, 150, 0, 30, 20, 0, 1500, 1500, 1500, 400, 400, 400, 350, 1111, 0, 0, 0, 0, 0, 0, 0, 0, 1, 3, 0, 2000, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 3, 0, 600] },
  green: { room: 0x26, slot: 0, settings: [256, 90, 190, 0, 60, 10, 0, 3000, 3000, 3000, 2000, 2000, 400, 350, 4234, 0, 0, 0, 0, 5, 99, 0, 3500, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  black: { room: 0x26, slot: 2, settings: [320, 90, 210, 0, 60, 1, 0, 2500, 2500, 2500, 1000, 1000, 400, 350, 4342, 3, 28, 300, 2000, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 99, 0, 800] },
  white: { room: 0x29, slot: 0, settings: [384, 90, 190, 0, 30, 20, 0, 2000, 2000, 1500, 800, 800, 400, 9999, 3225, 0, 0, 0, 0, 0, 0, 0, 0, 1, 17, 0, 2000, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 10, 0, 600] },
};

/** The attack that goes with each weapon: which of the eight, and settings many monkeys of the game have for it. */
export const MONKEY_WEAPONS: Record<MonkeyGear, { attack: number; settings: number[] }> = {
  gun: { attack: 0, settings: [3, 28, 300, 2000] },
  missiles: { attack: 1, settings: [5, 99, 0, 3500] },
  raygun: { attack: 5, settings: [3, 13, 400, 3500] },
};

/** A copy of a room's profile, with other clothes, weapons or temper if wanted. */
export function monkeyProfile(level: Level, slot: number, dress: MonkeyDress = {}): Uint8Array {
  const at = level.sections[8].offset + PROFILES + slot * PROFILE, profile = level.bytes.slice(at, at + PROFILE);
  const v = new DataView(profile.buffer), put = (o: number, words: number[]) => words.forEach((w, i) => v.setUint16(o + i * 2, w, true));
  if (dress.clothes === undefined && dress.gear === undefined && dress.temper === undefined) return profile;
  if (isJake(level)) throw new Error('The runner in this room has only one look and temper.');
  if (dress.clothes !== undefined) {
    if (!MONKEY_PATTERNS[dress.clothes]) throw new Error(`There are no monkeys in ${dress.clothes} clothes.`);
    put(0, MONKEY_PATTERNS[dress.clothes].settings);
  }
  if (dress.gear !== undefined) {
    const unknown = dress.gear.find((g) => !MONKEY_GEAR.includes(g));
    if (unknown !== undefined) throw new Error(`Monkeys can't carry "${unknown}".`);
    for (const g of MONKEY_GEAR) {
      const { attack, settings } = MONKEY_WEAPONS[g], at = ATTACKS + attack * 8;
      // A weapon that goes with the clothes anyway keeps their settings.
      if (!dress.gear.includes(g)) put(at, [0, 0, 0, 0]);
      else if (!v.getUint16(at, true)) put(at, settings);
    }
  }
  if (dress.temper) setTemper(profile, dress.temper);
  return profile;
}

/** What a monkey of the room wears and carries and its temper, or would if it was changed like that; undefined for Jake, who has his own look. */
export function monkeyDress(level: Level, slot: number, dress?: MonkeyDress): MonkeyState | undefined {
  if (!level.monkeys.spawns.length || isJake(level)) return undefined;
  const profile = monkeyProfile(level, slot, dress), v = new DataView(profile.buffer);
  return {
    clothes: MONKEY_CLOTHES[v.getUint16(0, true) >> 6] ?? 'yellow',
    gear: MONKEY_GEAR.filter((g) => v.getUint16(ATTACKS + MONKEY_WEAPONS[g].attack * 8, true) !== 0),
    temper: monkeyTemper(profile),
  };
}

/** What monkeys in these clothes carry if nothing else is chosen. */
export function usualGear(clothes: MonkeyClothes): MonkeyGear[] {
  const { settings } = MONKEY_PATTERNS[clothes];
  return MONKEY_GEAR.filter((g) => settings[(ATTACKS + MONKEY_WEAPONS[g].attack * 8) / 2] !== 0);
}

/** The temper that comes with these clothes. */
export function usualTemper(clothes: MonkeyClothes): MonkeyTemper {
  const profile = new Uint8Array(new Uint16Array(MONKEY_PATTERNS[clothes].settings).buffer);
  return monkeyTemper(profile);
}
