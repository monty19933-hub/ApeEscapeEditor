/**
 * Random levels: whole new rooms from a few wishes. What comes out are ordinary edits: the land
 * (build.ts) and everything on it, which the user can move, change and delete like anything else.
 */
import type { AreaEntry } from '../game/areas.js';
import { STORY_ROOMS } from '../game/storyEvents.js';
import { isSpecterLand } from '../game/stageTable.js';
import { monkeyDress } from '../game/monkeyDress.js';
import { MONKEY_TRAITS, TEMPER_RANGE, type MonkeyTemper } from '../game/monkeyTemper.js';
import { STAGE_NAMES } from '../game/levelNames.js';
import { type Exit, type Level, type Vec3, rotate } from '../formats/level.js';
import { Dice } from '../project/dice.js';
import { type AssetRoom, objectBarrier, objectKinds, skyPieces } from '../project/importAssets.js';
import { type AddHintEdit, type CompileContext, type LevelEdit, compileLevel } from '../project/levelEdits.js';
import { canMix } from '../project/randomize.js';
import type { LandEdit } from './build.js';
import { type Furniture, type Wanted, furnish } from './furnish.js';
import { type Finish, isRace, raceCourse } from './race.js';
import { LAND_WORLDS, type LandWish, landCode } from './landCode.js';
import { type Mover, addMovers, copyOf, moverEdit, platformsFor } from './movers.js';
import { BUSY, Kind, CELL, DIRS, middle, packPlan } from './plan.js';
import { plantSpots } from './dress.js';
import { PROPS } from './props.js';
import { type Gate, SHAPES, type Shape, type Site, sketchLand } from './shape.js';
import { themeLook } from './themes.js';
import { PLACES, WORLDS, type World, ownWorld } from './worlds.js';

/** The game, for making levels. */
export interface LandGame {
  areas: AreaEntry[];
  room(area: number): AssetRoom;
  context(area: number): CompileContext;
}

export interface MadeRoom {
  area: number;
  edits: LevelEdit[];
  /** What it has become, for the user. */
  name: string;
  world: string;
  shape: Shape;
  counts: { monkeys: number; pickups: number; enemies: number; scenery: number; platforms: number };
}

const COIN = 4, JACKET = 2, CHIP = 3;
/** Ways with a radius instead of a box, and those that open by a script. */
const SPHERE = 0;
const FULL_TURN = 4096;
/** Highest attack of monkeys beside pits, from easy to hard: whoever steps off a bridge and is shoved loses a life. */
const SHOVES = [0, 1, 3];

export const canRemake = (a: Pick<AreaEntry, 'id' | 'info' | 'levelMember' | 'textureMember'>): boolean =>
  a.textureMember !== undefined && (isRace(a.id) ? a.levelMember !== undefined : canMix(a) && !STORY_ROOMS.has(a.id));

/** The demos the game plays by itself: they load the pictures of ordinary levels. */
const DEMOS = [0x63, 0x64, 0x65, 0x66];
/** Rooms whose land has to stay, because bosses, rides or lessons are tied to it, but which can take new colours. */
export const canRecolour = (a: Pick<AreaEntry, 'id' | 'info' | 'levelMember' | 'textureMember'>): boolean =>
  a.textureMember !== undefined && a.levelMember !== undefined && !canRemake(a) && !DEMOS.includes(a.id);

const SIDES = { small: 20, medium: 24, large: 28 } as const;

/** Cells of `Site.lev` without ground. */
const ROCK = -9, OPEN_SEA = -8, WATER = -1;

/** A point of the room: cells, level. */
const at = (site: Site, [x, z]: [number, number], lev: number): Vec3 => { const [a, b] = middle(site.plan, x, z); return [Math.round(a), -(CELL * 2 + 256 * lev), Math.round(b)]; };

/** How much land one sees from a way in, up to 12: rows of ground ahead, before a wall and not over nothing. */
export function outlook(site: Site, gate: Gate): number {
  const { plan, lev } = site, [dx, dz] = DIRS[gate.dir], at = (x: number, z: number) => (x < 0 || z < 0 || x >= plan.w || z >= plan.h ? undefined : lev[z * plan.w + x]);
  let sum = 0;
  for (const side of [-1, 0, 1]) for (let k = 1; k <= 10; k++) {
    const v = at(Math.floor(gate.arrive[0] + dx * k + dz * side * (1 + k / 5)), Math.floor(gate.arrive[1] + dz * k + dx * side * (1 + k / 5)));
    if (v === undefined || v > gate.level + 1 || v === ROCK) break;
    sum += (v >= 0 ? 1 : v === WATER || v === OPEN_SEA ? 0.6 : 0) * (side ? 0.35 : 0.5);
  }
  return sum;
}

export class LandMaker {
  /** Rooms that can be made anew. */
  readonly areas: number[];
  /** Rooms that keep their land and get new colours. */
  readonly recoloured: number[];
  private stages: number[];
  /** Rooms to take enemies from. Always the same ones, so that a code keeps its meaning when more rooms can be made anew. */
  private homes: number[];

  constructor(private game: LandGame, private wish: LandWish) {
    // The races last: worlds and names of the other levels stay what they were in codes from before.
    const rooms = game.areas.filter(canRemake).sort((a, b) => Number(isRace(a.id)) - Number(isRace(b.id)));
    this.areas = rooms.map((a) => a.id);
    this.stages = [...new Set(rooms.map((a) => a.info))];
    this.recoloured = game.areas.filter(canRecolour).map((a) => a.id);
    this.homes = rooms.filter((a) => !isRace(a.id) && !isSpecterLand(a.info)).map((a) => a.id).concat(0x50, 0x51);
  }

  private stageOf(area: number) { return this.game.areas.find((a) => a.id === area)!.info; }

  /** World, name and shapes are for a whole level, so that its rooms belong together. */
  level(area: number): { world: string; name: string; shapes: Shape[]; first: boolean; nth: number } {
    const { seed, world: wanted, shape } = this.wish, stage = this.stageOf(area), nth = this.stages.indexOf(stage);
    const rooms = this.areas.filter((a) => this.stageOf(a) === stage);
    const deck = new Dice(seed, 'worlds').shuffled(LAND_WORLDS.slice(2));
    const world = wanted === 'any' ? deck[nth % deck.length] : wanted === 'own' ? ownWorld(area) : wanted;
    const about = WORLDS[world], d = new Dice(seed, 'level', stage), wet = !!themeLook(world).liquid;
    const fits = about.shapes.filter((s) => wet || (s !== 'lake' && s !== 'coast'));
    const shapes = isRace(area) ? [shape === 'plain' ? shape : 'track' as const] : shape === 'any' ? spread(d.shuffled(fits), rooms.length) : [shape];
    // Each level takes its own first and second word, so no two have the same name.
    const names = new Dice(seed, 'names', world).shuffled(about.words);
    const same = this.stages.slice(0, nth).filter((s) => { const a = this.areas.find((q) => this.stageOf(q) === s)!; return wanted === 'any' ? deck[this.stages.indexOf(s) % deck.length] === world : wanted === 'own' ? ownWorld(a) === world : true; }).length;
    const places = PLACES[shapes[0]];
    const name = `${names[same % names.length]} ${places[(Math.floor(same / names.length) + d.below(places.length)) % places.length]}`;
    return { world, name, shapes, first: rooms[0] === area, nth: rooms.indexOf(area) };
  }

  /** New colours, sky and plants for a room that keeps its land: those of its level, if other rooms of it are made anew. */
  recolour(area: number): { area: number; edits: LevelEdit[]; world: string } {
    const { seed, world: wanted } = this.wish, stage = this.stageOf(area), known = this.stages.includes(stage);
    const world = wanted === 'own' ? undefined : known ? this.level(area).world : wanted === 'any' ? new Dice(seed, 'colours', stage).pick(LAND_WORLDS.slice(2)) : wanted;
    if (!world) return { area, edits: [], world: ownWorld(area) };
    const { level } = this.game.room(area), about = WORLDS[world], d = new Dice(seed, area, 'dress'), look = { type: 'look', area, colours: world } as const;
    const ctx: CompileContext = { ...this.game.context(area), lands: new Map() }, code = landCode(this.wish);
    let room = this.taking(level, [look], ctx, code);
    // Rooms without a sky are closed all round.
    for (const sky of skyPieces(level).length ? d.shuffled(about.skies).filter((s) => s !== area) : []) {
      try { room = this.taking(level, [{ ...look, sky }], ctx, code); break; } catch { /* no space for this one */ }
    }
    const spots = this.wish.shape === 'plain' ? [] : spaced(d.shuffled(plantSpots(level)), PLANTS_APART).slice(0, PLANTS), kinds = d.shuffled(about.plants).slice(0, 3);
    kinds.forEach((prop, n) => { room.take(spots.flatMap((pos, k) => (k % kinds.length === n ? propEdits(area, prop, pos, d.below(4), `land-s${k}`) : []))); });
    return { area, edits: room.edits(), world };
  }

  room(area: number): MadeRoom {
    if (isRace(area)) return this.race(area);
    const { game, wish } = this, { level } = game.room(area), about = this.level(area), world = WORLDS[about.world], ctx: CompileContext = { ...game.context(area), lands: new Map() };
    const code = landCode(wish), wet = !!themeLook(about.world).liquid;
    const doors = this.doors(area, level), base = new Dice(wish.seed, area, 'size');
    const size = SIDES[wish.size === 'any' ? base.pick(['small', 'medium', 'medium', 'large'] as const) : wish.size];
    const least = 4 * Math.ceil((18 + doors.pairs.length * 1.5) / 4 - 0.25); // the game leaves out ground near the camera in other sizes than multiples of four
    let shape = about.shapes[about.nth % about.shapes.length], trouble: unknown;
    for (let round = 0; round < 6; round++) {
      // What does not fit gets smaller, then simpler.
      const side = Math.max(least, size - (round >> 1) * 4), plenty = round < 2 ? 1 : round < 4 ? 0.7 : 0.4;
      if (round === 3 && wish.shape === 'any') shape = new Dice(wish.seed, area, 'other').pick(world.shapes.filter((s) => s !== shape && (wet || (s !== 'lake' && s !== 'coast'))));
      let site: Site | undefined;
      // Of the first few that work, the one with most to see for somebody who has just arrived.
      for (let t = 0, good = 0, best = -1; t < 40 && good < 5 && best < 9; t++) {
        const one = sketchLand({ shape, size: side, gates: doors.pairs.length, closed: doors.closed, built: world.built, liquid: wet }, new Dice(wish.seed, area, shape, round, t));
        if (!one) continue;
        const seen = outlook(one, one.gates[0]);
        good++;
        if (seen > best) { best = seen; site = one; }
      }
      if (!site) { trouble = new Error('No land of this kind has room for all ways in and out.'); continue; }
      // With a rock that only a platform leads to, if there is space for the platform; else without.
      for (const rocks of shape === 'plain' ? [false] : [true, false]) {
        const here = copyOf(site), movers = shape === 'plain' ? [] : addMovers(here, new Dice(wish.seed, area, 'moving', round), rocks);
        if (rocks && !movers.some((m) => m.prize)) continue;
        try {
          return this.finish(area, level, about, world, shape, here, doors, plenty, new Dice(wish.seed, area, 'land', round), ctx, code, movers);
        } catch (e) { trouble = e; }
      }
    }
    throw trouble;
  }

  /** A new track for one of the two races: the longest of a few, from a closed cave to the one where it ends. */
  private race(area: number): MadeRoom {
    const { game, wish } = this, { level } = game.room(area), about = this.level(area), world = WORLDS[about.world], ctx: CompileContext = { ...game.context(area), lands: new Map() };
    const bare = wish.shape === 'plain', shape = about.shapes[0], liquid = !!themeLook(about.world).liquid;
    let trouble: unknown = new Error('No track of this kind has room here.');
    for (let round = 0; round < 6; round++) {
      const d = new Dice(wish.seed, area, 'race', round), size = Math.max(24, (wish.size === 'small' ? 28 : 32) - (round >> 1) * 4), plenty = round < 2 ? 1 : 0.5;
      const track = (site: Site) => {
        const [from, to] = site.gates, start = this.arrival(site, 0, from), front = at(site, [to.arrive[0] - DIRS[to.dir][0] * 0.6, to.arrive[1] - DIRS[to.dir][1] * 0.6], to.level);
        const finish: Finish = { pos: front, half: to.dir & 1 ? [640, 1024] : [1024, 640] };
        return { start, finish, course: raceCourse(site.plan, start, finish) };
      };
      let site: Site | undefined, best = 0;
      for (let t = 0, good = 0; t < 40 && good < 5; t++) {
        const one = sketchLand({ shape, size, gates: 2, closed: 1, built: world.built, liquid }, new Dice(wish.seed, area, shape, round, t)), course = one && track(one).course;
        if (!one || !course) continue;
        good++;
        if (course.length > best) { best = course.length; site = one; }
      }
      if (!site) continue;
      try {
        const furniture = furnish(site, world, { monkeys: 0, plenty, robot: false, jacket: false, coin: false, chips: 0, foes: 0 }, d, false);
        if (bare) this.strip(site);
        const { start, finish } = track(site);
        // Two places for the winner: in front of the cave where the track ends.
        const land: LandEdit = { type: 'land', area, name: about.name, theme: about.world, plan: packPlan(site.plan), seed: d.below(1 << 16), starts: [start, this.arrival(site, 1, site.gates[1]), this.arrival(site, 2, site.gates[1])], exits: [], finish };
        const { edits, take } = this.taking(level, [land], ctx, landCode(wish));
        this.sky(area, world, d, take);
        const scenery = bare ? 0 : this.scenery(area, furniture, take);
        return { area, edits: edits(), name: about.name, world: about.world, shape, counts: { monkeys: 0, pickups: 0, enemies: 0, scenery, platforms: 0 } };
      } catch (e) { trouble = e; }
    }
    throw trouble;
  }

  private arrival(site: Site, index: number, g: Gate) { return { index, pos: at(site, g.arrive, g.level), angle: [0, 3072, 2048, 1024][g.dir] }; }

  /** No ways, no shade of trees that are not there. */
  private strip(site: Site): void {
    site.plan.paint.fill(0);
    site.plan.look.forEach((v, i) => { site.plan.look[i] = v & ~(BUSY | 0x30); });
  }

  /** Starts with what has to be there, and takes more as long as the room has space for it. */
  private taking(level: Level, must: LevelEdit[], context: CompileContext, code: string): { edits: () => LevelEdit[]; take: (more: LevelEdit[]) => boolean } {
    // What fits is part of what a code gives.
    const ctx = { ...context, keepPlaces: true };
    const add = (e: LevelEdit): LevelEdit => ({ ...e, made: code });
    let edits = must.map(add);
    compileLevel(level.bytes, level, edits, ctx);
    return {
      edits: () => edits,
      take: (more) => {
        const next = [...edits, ...more.map(add)];
        if (!more.length) return false;
        try { compileLevel(level.bytes, level, next, ctx); } catch { return false; }
        edits = next;
        return true;
      },
    };
  }

  private sky(area: number, world: World, d: Dice, take: (more: LevelEdit[]) => boolean): void {
    const skies = d.shuffled(world.skies);
    if (!skies.includes(area) || d.below(2)) skies.filter((s) => s !== area).some((sky) => take([{ type: 'look', area, sky }]));
  }

  /** Which ways out belong to which ways in: Spike comes out of the cave through which he would go back. */
  private doors(area: number, level: Level): { pairs: { start?: number; exit?: number }[]; closed: number; others: number[] } {
    const exits = level.exits.filter((e) => e.toArea !== area), out: { start: number; exit: number; far: number }[] = [];
    const between = (s: Level['starts'][number], e: Exit) => Math.hypot(...s.pos.map((c, k) => c - e.pos[k]));
    for (const e of exits) {
      if (!this.game.areas.some((a) => a.id === e.toArea && a.levelMember !== undefined)) continue;
      const back = this.game.room(e.toArea).level.exits.filter((f) => f.toArea === area);
      for (const f of back) { const s = level.starts.find((q) => q.index === f.toStart); if (s) out.push({ start: s.index, exit: e.index, far: between(s, e) }); }
    }
    const pairs: { start?: number; exit?: number }[] = [];
    for (const p of out.sort((a, b) => a.far - b.far)) if (!pairs.some((q) => q.start === p.start || q.exit === p.exit)) pairs.push({ start: p.start, exit: p.exit });
    for (const e of exits) if (!pairs.some((q) => q.exit === e.index)) pairs.push({ exit: e.index });
    // Places to arrive at that other rooms name, and the first one, which the Time Station leads to.
    const named = new Set(this.game.areas.filter((a) => a.levelMember !== undefined && a.id < 0x58).flatMap((a) => this.game.room(a.id).level.exits.filter((f) => f.toArea === area && a.id !== area).map((f) => f.toStart)));
    const lone = level.starts.filter((s) => !pairs.some((q) => q.start === s.index) && (s.index === 0 || named.has(s.index))).map((s) => ({ start: s.index }));
    const others = level.starts.filter((s) => !pairs.some((q) => q.start === s.index) && !lone.some((q) => q.start === s.index)).map((s) => s.index);
    const all = [...lone, ...pairs];
    // Start 0 comes first: distances are counted from there.
    if (!lone.length) all.sort((a, b) => (a.start === 0 ? -1 : 0) - (b.start === 0 ? -1 : 0));
    return { pairs: all, closed: lone.length, others };
  }

  private finish(area: number, level: Level, about: ReturnType<LandMaker['level']>, world: World, shape: Shape, site: Site, doors: ReturnType<LandMaker['doors']>, plenty: number, d: Dice, ctx: CompileContext, code: string, movers: Mover[]): MadeRoom {
    const { game, wish } = this, hard = { easy: 0, normal: 1, hard: 2 }[wish.level], monkeys = level.monkeys.spawns.length, cells = site.steps.filter((s) => s >= 0).length;
    const bare = shape === 'plain';
    const want: Wanted = {
      monkeys, plenty, robot: about.first && !bare,
      jacket: level.items.some((i) => i.type === JACKET), coin: level.items.some((i) => i.type === COIN),
      chips: bare ? 0 : Math.min(26, Math.round(d.between(12, 18) * Math.sqrt(cells / 300))),
      foes: bare ? 0 : Math.min(10, Math.round([d.between(1, 2), d.between(3, 4), d.between(5, 7)][hard] * Math.sqrt(cells / 300))),
    };
    const furniture = furnish(site, world, want, d, shape === 'courts', movers);
    if (bare) this.strip(site);
    const land: LandEdit = {
      type: 'land', area, name: about.name, theme: about.world, plan: packPlan(site.plan), seed: d.below(1 << 16),
      starts: [...doors.pairs.flatMap((p, k) => (p.start === undefined ? [] : [this.arrival(site, p.start, site.gates[k])])), ...doors.others.map((s) => this.arrival(site, s, site.gates[0]))],
      exits: [
        ...doors.pairs.flatMap((p, k) => {
          if (p.exit === undefined) return [];
          const g = site.gates[k], along = g.dir & 1, e = level.exits.find((q) => q.index === p.exit)!;
          return [{ index: p.exit, pos: at(site, g.end, g.level), half: (e.type === SPHERE ? [640, 0, 0] : along ? [384, 1024, 480] : [480, 1024, 384]) as Vec3 }];
        }),
        // Ways that only led about in the room itself are of no use here.
        ...level.exits.filter((e) => e.toArea === area).map((e) => ({ index: e.index, pos: [0, 24000, 0] as Vec3 })),
      ],
    };

    const must: LevelEdit[] = [land];
    if (monkeys) must.push(...this.monkeys(area, level, hard, site.plan.kind.includes(Kind.empty), d));
    must.push(...furniture.items.map((i, k): LevelEdit => ({ type: 'add', area, kind: 'item', id: `land-i${k}`, itemType: i.type, pos: i.pos })));
    // Platforms of one kind for the whole room. Without the one to a rock of its own there is no such rock.
    const kinds = platformsFor(about.world, new Dice(wish.seed, area, 'platforms')), platform = (kind: string) => (m: Mover) => moverEdit(area, m, kind, `land-p${movers.indexOf(m)}`);
    const needed = movers.filter((m) => m.prize), more = movers.filter((m) => !m.prize);
    let room: ReturnType<LandMaker['taking']> | undefined, trouble: unknown, platforms = needed.length;
    for (const kind of needed.length ? kinds : kinds.slice(0, 1)) {
      try { room = this.taking(level, [...must, ...needed.map(platform(kind))], ctx, code); kinds.unshift(kind); break; } catch (e) { trouble = e; }
    }
    if (!room) throw trouble;
    const { edits, take } = room;
    this.sky(area, world, d, take);
    if (more.length && [...new Set(kinds)].some((kind) => take(more.map(platform(kind))))) platforms = movers.length;
    if (furniture.robot) take([this.robot(area, furniture.robot, about.name, monkeys, platforms > 0, d)]);
    const enemies = this.foes(area, world, furniture, d, take);
    const scenery = bare ? 0 : this.scenery(area, furniture, take);
    return { area, edits: edits(), name: about.name, world: about.world, shape, counts: { monkeys, pickups: furniture.items.length, enemies, scenery, platforms } };
  }

  /** The room's own monkeys with their names and clothes, at new homes; faster or slower as wished. */
  private monkeys(area: number, level: Level, hard: number, pits: boolean, d: Dice): LevelEdit[] {
    return level.monkeys.spawns.map((_, index): LevelEdit => {
      const p = level.monkeys.profiles[index], own = monkeyDress(level, p?.slot ?? index);
      const temper = own && (Object.fromEntries(MONKEY_TRAITS.map((t) => { const { min, max } = TEMPER_RANGE[t]; return [t, Math.max(min, Math.min(max, own.temper[t] + (hard - 1) * d.between(1, 2)))]; })) as unknown as MonkeyTemper);
      const mood = own && { ...(hard === 1 ? own.temper : temper!) }, most = pits ? SHOVES[hard] : TEMPER_RANGE.attack.max;
      const changed = mood !== undefined && (hard !== 1 || mood.attack > most);
      if (mood) mood.attack = Math.min(mood.attack, most);
      const dress = own ? { clothes: own.clothes, gear: own.gear, temper: mood! } : {};
      const name = p?.name || `Monkey ${index + 1}`, description = p?.description || 'New here';
      return index === 0
        ? { type: 'monkey', area, kind: 'monkey', index, ...(changed ? { temper: mood! } : {}) }
        : { type: 'add', area, kind: 'monkey', id: `land-m${index}`, node: index, name, description, ...dress };
    }).filter((e) => e.type !== 'monkey' || Object.keys(e).length > 4);
  }

  private robot(area: number, pos: Vec3, name: string, monkeys: number, rides: boolean, d: Dice): AddHintEdit {
    const tips = ['Some hide up high.', 'Look behind the rocks!', 'Follow the chips.', 'Watch your step!', 'Use the radar.', ...(rides ? ['Ride the platforms!', 'Ride the platforms!'] : [])];
    return {
      type: 'add', area, kind: 'hint', id: 'land-robot', pos: [pos[0], pos[1] - 300, pos[2]], robot: 'hint', angle: d.below(4) * (FULL_TURN / 4),
      pages: [{ speaker: 'natalie', text: `Welcome to\n${name}!` }, { speaker: 'natalie', text: `${monkeys === 1 ? 'One monkey is here.' : `${monkeys} monkeys are here.`}\n${d.pick(tips)}` }],
    };
  }

  /** Up to three kinds of enemies this room can have. */
  private foes(area: number, world: World, furniture: Furniture, d: Dice, take: (more: LevelEdit[]) => boolean): number {
    if (!furniture.foes.length) return 0;
    const here = this.game.room(area), able: { type: number; from?: number; up: number }[] = [];
    for (const type of [...new Set([...world.foes, 0x03, 0x49, 0x21])]) {
      const homes = this.homes.filter((r) => objectKinds(this.game.room(r).level).includes(type) && !objectBarrier(type, this.game.room(r), here));
      if (homes.length) able.push({ type, from: homes.includes(area) ? area : homes[d.below(homes.length)], up: FLIES[type] ?? 0 });
    }
    let cast = able.slice(0, 3);
    while (cast.length) {
      const list = furniture.foes.map(({ pos, seat }, k): LevelEdit => {
        const kind = cast[seat % cast.length];
        return { type: 'add', area, kind: 'object', id: `land-o${k}`, objectType: kind.type, pos: [pos[0], pos[1] - kind.up, pos[2]], from: kind.from };
      });
      if (take(list)) return list.length;
      cast = cast.slice(0, -1);
    }
    return 0;
  }

  /** Scenery, one kind after the other, the important ones first: what does not fit any more stays away. */
  private scenery(area: number, furniture: Furniture, take: (more: LevelEdit[]) => boolean): number {
    const kinds = [...new Set(furniture.things.map((t) => t.prop))].map((prop) => {
      const all = furniture.things.map((t, k) => ({ t, k })).filter((q) => q.t.prop === prop);
      const edits = all.flatMap(({ t, k }) => propEdits(area, prop, t.pos, t.turn, `land-s${k}`));
      return { rank: Math.min(...all.map((q) => q.t.rank)), n: all.length, edits };
    }).sort((a, b) => a.rank - b.rank);
    if (take(kinds.flatMap((k) => k.edits))) return furniture.things.length;
    return kinds.reduce((sum, k) => sum + (take(k.edits) ? k.n : 0), 0);
  }
}

/** Plants in a room that keeps its land: so many at most, and so far from each other. */
const PLANTS = 12, PLANTS_APART = 900;

/** The edits that put a thing of props.ts somewhere. */
function propEdits(area: number, prop: string, pos: Vec3, turn: number, id: string): LevelEdit[] {
  const p = PROPS[prop];
  return p.parts.map(([piece, x, y, z], n) => {
    const off = rotate([x, y, z], turn);
    return {
      type: 'add', area, kind: 'scenery', id: `${id}${n ? `-${n}` : ''}`, template: piece, from: p.room, pos: pos.map((c, a) => c + off[a]) as Vec3, turn,
      collision: !!p.box && !n, ...(p.box && !n ? { box: { size: p.box, at: [-x, -y, -z] as Vec3 } } : {}),
    };
  });
}

/** Those of a list that are far enough from the ones before them. */
function spaced(all: Vec3[], far: number): Vec3[] {
  const out: Vec3[] = [];
  for (const p of all) if (!out.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < far)) out.push(p);
  return out;
}

/** How high above the ground the flying ones are in the game's own rooms. */
const FLIES: Record<number, number> = { 0x0d: 256, 0x10: 256, 0x13: 420, 0x47: 700, 0x4b: 128 };

/** As many shapes as rooms, the same one only again when all had their turn. */
function spread(deck: Shape[], count: number): Shape[] {
  const kinds = [...new Set(deck)];
  return Array.from({ length: Math.max(1, count) }, (_, k) => kinds[k % kinds.length]);
}

/** Land one can no longer make sense of is not built. */
export const isLandShape = (s: string): s is Shape => s === 'plain' || (SHAPES as readonly string[]).includes(s);
