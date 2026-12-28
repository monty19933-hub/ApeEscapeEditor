import type { AreaEntry } from '../game/areas.js';
import { MONKEY_CLOTHES, MONKEY_GEAR, monkeyDress } from '../game/monkeyDress.js';
import { MONKEY_TRAITS, TEMPER_RANGE, type MonkeyTemper } from '../game/monkeyTemper.js';
import { monkeyPaths, placesNear } from '../game/monkeyPaths.js';
import { STAGE_NAMES } from '../game/levelNames.js';
import { type OrderEdit, shuffledOrder } from '../game/levelOrder.js';
import type { Level, Vec3 } from '../formats/level.js';
import { type AssetRoom, groundLooks, objectBarrier, objectKinds, skyPieces } from './importAssets.js';
import { type AddItemEdit, type AddObjectEdit, type CompileContext, type LevelEdit, type LookEdit, type MonkeyEdit, type RemoveEdit, compileLevel } from './levelEdits.js';
import { Dice } from './dice.js';
import { MIX_PARTS, type Mix, type MixPart, mixCode } from './mixCode.js';

/**
 * The randomizer: makes ordinary edits from a code. The same code always gives the same mix of
 * the original game; every room and every part has a random sequence of its own, so neither
 * leaving out rooms nor turning off a part changes the rest.
 */

// ---- what may be mixed ----

/** Races (Jake's rooms), the Time Station, the training rooms and the title screen's demos stay as they are. */
const LEFT_ALONE = new Set([0x07, 0x0e, 0x1f, 0x20, 0x21]);
export const canMix = (a: Pick<AreaEntry, 'info' | 'levelMember'>): boolean => a.levelMember !== undefined && !LEFT_ALONE.has(a.info & 0xffff) && a.info in STAGE_NAMES;

/**
 * Enemies that may take each other's place, by how they get about. Not in here: those that follow
 * a route, live in water, belong to a scene or a boss, drop from ceilings, or turn into each other
 * (the pink creatures).
 */
const TROUPES: number[][] = [
  [0x02, 0x03, 0x05, 0x11, 0x14, 0x16, 0x1d, 0x21, 0x26, 0x28, 0x31, 0x38, 0x49],
  [0x0d, 0x10, 0x13, 0x25, 0x47, 0x4b, 0x6f],
];
/** Different kinds in a room; each brings a model and textures. */
const CAST = 3;
/** Monkeys do not start closer together than this. */
const ELBOW_ROOM = 500;
const COIN = 4;

/** The game, for the randomizer. */
export interface MixWorld {
  areas: AreaEntry[];
  room(area: number): AssetRoom;
  context(area: number): CompileContext;
}

export interface RoomMix {
  area: number;
  edits: LevelEdit[];
  /** How much of each part was changed; for weapons, how many monkeys carry one now. */
  counts: Record<MixPart, number>;
}

/** Ground and sky go by level, so that its rooms look alike. */
const THEMES = 12;

export class Mixer {
  private rooms: { area: number; level: Level }[];
  private names = new Map<string, { name: string; description: string }>();
  private pickups = new Map<string, number>();
  private skies: number[];
  private grounds: { from: number; look: number }[];

  constructor(private world: MixWorld, private mix: Mix) {
    this.rooms = world.areas.filter(canMix).map((a) => ({ area: a.id, level: world.room(a.id).level }));
    // Names and pickups are dealt out across the whole game, so nothing is lost or doubled.
    const monkeys = this.rooms.flatMap(({ area, level }) => level.monkeys.spawns.flatMap((_, i) => {
      const p = level.monkeys.profiles[i];
      return p?.name ? [{ key: `${area}/${i}`, name: p.name, description: p.description }] : [];
    }));
    const dealt = new Dice(mix.seed, 'names').shuffled(monkeys);
    monkeys.forEach((m, i) => this.names.set(m.key, dealt[i]));
    // A room's Specter Coin stays in the room: the game remembers coins by room.
    const items = this.rooms.flatMap(({ area, level }) => level.items.filter((i) => i.type !== COIN).map((i) => ({ key: `${area}/${i.index}`, type: i.type })));
    const types = new Dice(mix.seed, 'pickups').shuffled(items.map((i) => i.type));
    items.forEach((i, k) => this.pickups.set(i.key, types[k]));
    this.skies = this.rooms.filter((r) => skyPieces(r.level).length).map((r) => r.area);
    this.grounds = this.rooms.flatMap((r) => {
      const look = groundLooks(r.level).findIndex((l) => l.tile !== undefined && l.share > 0.2);
      return look < 0 ? [] : [{ from: r.area, look }];
    });
  }

  /** Rooms that can be mixed. */
  get areas(): number[] { return this.rooms.map((r) => r.area); }

  /** The order of the levels, if it is mixed. */
  order(): (OrderEdit & { mix: string }) | undefined {
    const dice = new Dice(this.mix.seed, 'order');
    return this.mix.parts.includes('order') ? { type: 'order', order: shuffledOrder((from) => dice.pick(from)), mix: mixCode(this.mix) } : undefined;
  }

  room(area: number): RoomMix {
    const { world, mix } = this, { level } = this.rooms.find((r) => r.area === area)!;
    const ctx: CompileContext = { ...world.context(area), keepPlaces: mix.old };
    const counts = Object.fromEntries(MIX_PARTS.map((p) => [p, 0])) as Record<MixPart, number>;
    const has = (p: MixPart) => mix.parts.includes(p);
    const dice = (p: string) => new Dice(mix.seed, area, p);
    let edits: LevelEdit[] = [];
    /** Take these edits if the room still works with them; what does not fit is left out. */
    const take = (add: LevelEdit[]): boolean => {
      const next = [...edits.filter((e) => !(e.type === 'look' && add.some((a) => a.type === 'look'))), ...add];
      try {
        compileLevel(level.bytes, level, next, ctx);
      } catch { return false; }
      edits = next;
      return true;
    };

    if (has('pickups')) {
      const swaps = this.swapPickups(area, level, dice('coin'));
      if (swaps.length && take(swaps)) counts.pickups = swaps.length / 2;
    }
    const monkeys = this.mixMonkeys(area, level, has, dice, counts);
    if (monkeys.length && !take(monkeys)) throw new Error(`The monkeys of room ${area} could not be mixed.`);

    // From here on things need textures, and room for them: enemies first, there are fewer of them.
    if (has('enemies')) counts.enemies = this.swapEnemies(area, level, dice, take);
    const stage = world.areas.find((a) => a.id === area)!.info;
    const look: LookEdit = { type: 'look', area };
    if (has('skies') && skyPieces(level).length) {
      const theme = new Dice(mix.seed, stage, 'sky').shuffled(this.skies.filter((a) => world.areas.find((x) => x.id === a)!.info !== stage)).slice(0, THEMES);
      const sky = theme.find((s) => take([{ ...look, sky: s }]));
      if (sky !== undefined) { look.sky = sky; counts.skies = 1; }
    }
    if (has('grounds') && groundLooks(level).some((l) => l.tile !== undefined)) {
      const theme = new Dice(mix.seed, stage, 'ground').shuffled(this.grounds.filter((g) => world.areas.find((x) => x.id === g.from)!.info !== stage)).slice(0, THEMES);
      if (theme.some((ground) => take([{ ...look, ground }]))) counts.grounds = 1;
    }
    const code = mixCode(mix);
    return { area, edits: edits.map((e) => ({ ...e, mix: code })), counts };
  }

  private swapPickups(area: number, level: Level, dice: Dice): LevelEdit[] {
    const now = new Map(level.items.map((i) => [i.index, this.pickups.get(`${area}/${i.index}`) ?? i.type]));
    const coin = level.items.find((i) => i.type === COIN);
    if (coin) {
      const to = dice.pick(level.items);
      now.set(coin.index, now.get(to.index)!);
      now.set(to.index, COIN);
    }
    return level.items.filter((i) => now.get(i.index) !== i.type).flatMap((i): LevelEdit[] => [
      { type: 'remove', area, kind: 'item', index: i.index } as RemoveEdit,
      { type: 'add', area, kind: 'item', id: `mix-i${i.index}`, itemType: now.get(i.index)!, pos: i.pos } as AddItemEdit,
    ]);
  }

  private mixMonkeys(area: number, level: Level, has: (p: MixPart) => boolean, dice: (p: string) => Dice, counts: Record<MixPart, number>): LevelEdit[] {
    const points = monkeyPaths(level), at: Vec3[] = [];
    const placeDice = dice('places'), clothesDice = dice('clothes'), weaponDice = dice('weapons'), temperDice = dice('temper');
    return level.monkeys.spawns.flatMap((spawn, index): LevelEdit[] => {
      const own = monkeyDress(level, level.monkeys.profiles[index]?.slot ?? index);
      if (!own) return [];
      const e: MonkeyEdit = { type: 'monkey', area, kind: 'monkey', index };
      if (has('places')) {
        const from = spawn.candidates.map((c) => c.node);
        const free = placesNear(level, points, from, !this.mix.old).filter((n) => !from.includes(n) && at.every((p) => Math.hypot(points[n].pos[0] - p[0], points[n].pos[1] - p[1], points[n].pos[2] - p[2]) > ELBOW_ROOM));
        if (free.length) { e.node = placeDice.pick(free); counts.places++; }
        at.push(points[e.node ?? from[0]]?.pos ?? spawn.candidates[0].pos);
      }
      if (has('clothes')) {
        const clothes = clothesDice.pick(MONKEY_CLOTHES), who = this.names.get(`${area}/${index}`);
        // Only the colour changes; weapons and temper are for the other parts.
        if (clothes !== own.clothes) Object.assign(e, { clothes, gear: own.gear, temper: own.temper });
        if (who) Object.assign(e, { name: who.name, description: who.description });
        counts.clothes++;
      }
      if (has('weapons')) { e.gear = weaponDice.below(2) ? [weaponDice.pick(MONKEY_GEAR)] : []; counts.weapons += e.gear.length; }
      if (has('temper')) {
        e.temper = Object.fromEntries(MONKEY_TRAITS.map((t) => [t, temperDice.between(TEMPER_RANGE[t].min, TEMPER_RANGE[t].max)])) as unknown as MonkeyTemper;
        counts.temper++;
      }
      return Object.keys(e).length > 4 ? [e] : [];
    });
  }

  private swapEnemies(area: number, level: Level, dice: (p: string) => Dice, take: (add: LevelEdit[]) => boolean): number {
    const here = this.world.room(area), kinds = objectKinds(level);
    let changed = 0;
    TROUPES.forEach((troupe, k) => {
      const enemies = level.objects.filter((o) => troupe.includes(o.type));
      if (!enemies.length) return;
      const d = dice(`enemies${k}`);
      const guests = d.shuffled(troupe.flatMap((type) => {
        if (kinds.includes(type)) return [{ type }];
        const homes = this.rooms.filter((r) => objectKinds(r.level).includes(type) && !objectBarrier(type, this.world.room(r.area), here));
        return homes.length ? [{ type, from: d.pick(homes).area }] : [];
      }));
      // Who is where is decided before what fits, so that the room's own enemies can step in for a kind that does not.
      let cast = guests.slice(0, CAST);
      const spare = guests.slice(CAST);
      const seats = enemies.map((o) => ({ o, seat: d.below(CAST) }));
      const swapsNow = () => seats.flatMap(({ o, seat }): LevelEdit[] => {
        const kind = cast[seat % cast.length];
        if (kind.type === o.type) return [];
        return [
          { type: 'remove', area, kind: 'object', index: o.index } as RemoveEdit,
          { type: 'add', area, kind: 'object', id: `mix-o${o.index}`, objectType: kind.type, pos: o.pos, ...('from' in kind ? { from: kind.from } : {}) } as AddObjectEdit,
        ];
      });
      while (cast.length) {
        const swaps = swapsNow();
        if (!swaps.length || take(swaps)) { changed += swaps.length / 2; return; }
        // Too much for the room: another kind instead of the last one from elsewhere, then fewer kinds.
        const last = cast.map((c) => 'from' in c).lastIndexOf(true);
        if (last < 0) return;
        const next = spare.shift();
        cast = next ? cast.map((c, i) => (i === last ? next : c)) : cast.filter((_, i) => i !== last);
      }
    });
    return changed;
  }
}
