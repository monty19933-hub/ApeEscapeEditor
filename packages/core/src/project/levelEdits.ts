/**
 * Structured level edits, stored in the project as edits.json and compiled into
 * level-member overrides at build time. Only fields whose on-disc encoding is
 * confirmed (docs/re/level-format.md) are editable here; every edit kind must be
 * verified in the emulator before the UI exposes it as finished.
 */
import { homeAt, turnShape } from '../formats/collision.js';
import { Movers, wayOf, type Motion, type MovingPart } from '../game/motion.js';
import { BAR_KIND, BAR_SHAPE, type BarLook, barEnds, barProblem, barShape, barSpan } from '../game/bars.js';
import { barModel } from './barModel.js';
import { encodeGameText } from '../formats/gameText.js';
import { HintPage, HintTexts } from '../formats/hintText.js';
import { Exit, HINT_RECORD_TYPE, isSkyType, Level, parseLevel, TURNED_RENDER_TYPE, Terrain, Vec3, rotate, turnedPoint } from '../formats/level.js';
import { HANDLER_ENTRY, HINT_HANDLER, hintHandlerIndex } from '../game/gimmickHandlers.js';
import { MonkeyDress, PROFILE, monkeyProfile } from '../game/monkeyDress.js';
import { robotModelId, robotModelWord } from '../game/robotModels.js';
import { StageEdit } from '../game/stageTable.js';
import { isGameEdit, type OrderEdit } from '../game/levelOrder.js';
import { type LandEdit, type Landed, landLevel } from '../land/build.js';
import { fillOtherPlaces } from '../land/paths.js';
import { copyBehaviour, isSpawnedType, objectType } from '../game/objectTypes.js';
import { AssetRoom, GroundLook, ImportedObject, Imports, TextureUse, LIBRARY_REACH, groundLooks, modelExtent, skyPieces } from './importAssets.js';
import { recoloured } from './repaint.js';
import { MOVES_RECORDS, MOVES_TYPE, MOVE_SIZE, textureMoves } from '../formats/textureMoves.js';

export type EditTargetKind = 'item' | 'object' | 'start' | 'exit' | 'instance' | 'monkeyNode' | 'volume';

export interface PositionEdit {
  type: 'position';
  area: number;
  kind: EditTargetKind;
  index: number;
  pos: Vec3;
}

/** Add a new pickup. `id` is a project-unique name for the new record. */
export interface AddItemEdit {
  type: 'add';
  area: number;
  kind: 'item';
  id: string;
  itemType: number;
  pos: Vec3;
}

/**
 * Add a monkey. It spawns at navigation node `node` (monkeys move along the
 * level's nav graph) and copies the AI settings of the room's first monkey, or
 * of a monkey in the chosen `clothes`; `gear` is the weapon it carries, `temper`
 * how fast, aggressive and alert it is.
 */
export interface AddMonkeyEdit extends MonkeyDress {
  type: 'add';
  area: number;
  kind: 'monkey';
  id: string;
  node: number;
  name: string;
  description: string;
}

/**
 * Change an original monkey (by its index in the original level). What is left
 * out stays as it was; other `clothes` bring the temper of monkeys who wear them.
 */
export interface MonkeyEdit extends MonkeyDress {
  type: 'monkey';
  area: number;
  kind: 'monkey';
  index: number;
  name?: string;
  description?: string;
  /** Path point it starts at, instead of its own starting places. */
  node?: number;
}

/**
 * Add an object of a type that already exists in the room: the new record copies
 * the room's first record of that type (same model, animation and settings) and
 * gets a new position. If the original follows a route, the copy gets its own,
 * moved by the same distance.
 */
export interface AddObjectEdit {
  type: 'add';
  area: number;
  kind: 'object';
  id: string;
  objectType: number;
  pos: Vec3;
  /** Room to take it from, if this one has none. */
  from?: number;
}

/**
 * Add a scenery piece: a copy of an existing scenery instance (same model and
 * render parameters) at a new position/rotation. With `collision`, the template
 * piece's own collision volumes are copied too, so the new piece is solid; a piece
 * without any gets a box around its model (`pieceBounds`).
 */
export interface AddSceneryEdit {
  type: 'add';
  area: number;
  kind: 'scenery';
  id: string;
  /** Instance index (in the original level) to copy. */
  template: number;
  /** Room the piece comes from, if not this one. */
  from?: number;
  pos: Vec3;
  /** Extra quarter turns (0–3) added to the template's rotation. */
  turn?: number;
  collision: boolean;
  /** Solid part, if it is not all of the piece (of a tree, only the trunk): half width, height and half depth, and the middle of its underside from `pos`. */
  box?: { size: Vec3; at: Vec3 };
  /** How it moves by itself. */
  motion?: Motion;
}

/** Surface attribute words for new collision boxes (docs/re/level-format.md §5.3). */
export const SURFACES = {
  solid: 0x0006,
  /** Low grip, as on the game's own ice. (0x0C only slides downhill: on a flat top Spike would be stuck.) */
  slippery: 0x000a,
  damage: 0x0003,
  pit: 0x0001,
} as const;
export type SurfaceName = keyof typeof SURFACES;

/**
 * Add an invisible collision box (block C, static box). `pos` is the centre in
 * x/z and the **bottom** in y (game Y points down, so the top is y − height);
 * `size` is [half width x, height, half depth z].
 */
export interface AddVolumeEdit {
  type: 'add';
  area: number;
  kind: 'volume';
  id: string;
  pos: Vec3;
  size: Vec3;
  surface: SurfaceName;
  motion?: Motion;
}

/** Add a bar to hang from and climb along (game/bars.ts). `pos` is the middle of the line Spike's hands hold. */
export interface AddBarEdit {
  type: 'add';
  area: number;
  kind: 'bar';
  id: string;
  pos: Vec3;
  length: number;
  /** Eighths of a turn; 0 = along x. */
  turn: number;
  look: BarLook;
  /** Along a path or in a circle, always by itself. */
  motion?: Motion;
}

/** Let an original scenery piece with a solid part of its own move in another way, or stand still. */
export interface MotionEdit {
  type: 'motion';
  area: number;
  kind: 'instance';
  index: number;
  motion: Motion;
}

/** The three kinds of hint robot, in the order of the game's own numbers. */
export const HINT_ROBOTS = ['hint', 'tip', 'gift'] as const;
export type HintRobotKind = (typeof HINT_ROBOTS)[number];

/** Add a hint robot. */
export interface AddHintEdit {
  type: 'add';
  area: number;
  kind: 'hint';
  id: string;
  /** Where it hovers: centre x/z and bottom y. */
  pos: Vec3;
  robot: HintRobotKind;
  /** Direction it faces; 4096 = a full turn. */
  angle: number;
  pages: HintPage[];
}

/** Change an original hint robot, named by its collision volume. What is left out stays as it was. */
export interface HintEdit {
  type: 'hint';
  area: number;
  kind: 'hint';
  index: number;
  robot?: HintRobotKind;
  angle?: number;
  pages?: HintPage[];
}

/**
 * Remove an original pickup, monkey or object, or switch off an original
 * collision volume (by its index in the original level).
 */
export interface RemoveEdit {
  type: 'remove';
  area: number;
  kind: 'item' | 'monkey' | 'object' | 'volume' | 'instance';
  index: number;
}

/**
 * Where removed scenery is parked. Scenery is reached by index from gimmick data
 * and stage code, so pieces are never deleted from the list; instead they are
 * moved far outside every map (never on screen) and their own collision volumes
 * are switched off. Everything gets a place of its own there: some mechanisms divide
 * by the distance between two pieces (room 0x52 crashed when both were in one spot).
 */
export const hiddenPos = (index: number): Vec3 => [-30000 + index * 4, index * 4, -30000 + index * 4];

/**
 * Room-wide ground changes used by "Create Fresh Level": flatten the terrain
 * heightfield to one height (every cell drawn and plain solid ground) and/or
 * clear the fixed wall grid (collision block A: every cell → no records).
 * Monkey path points are put on the new ground, or monkeys would spawn in the
 * air or underneath it.
 */
export interface TerrainEdit {
  type: 'terrain';
  area: number;
  /** Ground height for every terrain corner and centre (game Y; more negative = higher). */
  flatten?: number;
  clearGrid?: boolean;
  /** Ground height in rooms without a heightfield, where a collision box is the floor. */
  floor?: number;
}

/** Sky and ground texture from other rooms. */
export interface LookEdit {
  type: 'look';
  area: number;
  /** Room whose sky, background colour and haze are used. */
  sky?: number;
  /** One of `groundLooks` of a room: covers a flattened room, or all ground of another one, together with that room's next look. */
  ground?: { from: number; look: number };
  /** A style of random land (`WORLDS`) whose colours the room takes: its land and its patterns stay. Not for rooms with new land. */
  colours?: string;
}

/**
 * `mix`: made by the randomizer (project/randomize.ts) from this code, so the next mix may replace it.
 * `made`: part of a random level (land/generate.ts) with this code.
 */
export type LevelEdit = (LandEdit | LookEdit | PositionEdit | AddItemEdit | AddMonkeyEdit | AddObjectEdit | AddSceneryEdit | AddVolumeEdit | AddBarEdit | AddHintEdit | HintEdit | MonkeyEdit | MotionEdit | RemoveEdit | StageEdit | OrderEdit | TerrainEdit) & { mix?: string; made?: string };

export interface EditsFile {
  format: 1;
  edits: LevelEdit[];
}

export const editKey = (e: LevelEdit): string =>
  e.type === 'terrain' || e.type === 'look' || e.type === 'land' ? `${e.type}:${e.area}` : e.type === 'stage' ? `stage:${e.stage}` : e.type === 'order' ? 'order' : e.type === 'add' ? `add:${e.area}:${e.kind}:${e.id}` : `${e.type}:${e.area}:${e.kind}:${e.index}`;

/**
 * Level data loads at 0x80154000, the game's allocator starts where it ends, and
 * GPU packet buffer 0 starts at 0x801A8000 (docs/re/memory-budget.md). The largest
 * retail level is 0x53000 bytes, so staying at or below that is proven safe.
 */
export const LEVEL_MAX_BYTES = 0x53000;
/** Collected-pickup state is a 32-bit mask per area (docs/re/level-format.md). */
export const MAX_ITEMS_PER_AREA = 32;
/** Spawn table and profile table both have 8 fixed slots (docs/re/level-format.md §6). */
export const MAX_MONKEYS_PER_AREA = 8;
/** The spawn loop fills at most 16 object slots per room (docs/re/objects.md §2.1). */
export const MAX_OBJECTS_PER_AREA = 16;
/** The game has places for 4 hint robots per room and stops at a fifth (0x800716EC). */
export const MAX_HINTS_PER_AREA = 4;
/** Type word written into a removed object's record: the loader only spawns types < 0xB7. */
export const DISABLED_OBJECT_TYPE = 0xffff;

/** Longest monkey name / description the profile record holds (bytes, incl. terminator). */
export const MONKEY_NAME_MAX = 11;
export const MONKEY_DESC_MAX = 29;

const SECTION_OFFSETS = 0x4c4;
const SECTION_SIZES = 0x504;
const SECTION_ITEMS = 6;
const ITEM_RECORD = 16;

/** Byte offset and encoding of a target's position within the level member. */
export function positionField(level: Level, kind: EditTargetKind, index: number): { offset: number; width: 2 | 4 } {
  switch (kind) {
    case 'item': return { offset: req(level.items[index], kind, index).offset + 2, width: 2 };
    case 'object': return { offset: req(level.objects[index], kind, index).offset + 2, width: 2 };
    case 'instance': return { offset: req(level.instances[index], kind, index).offset, width: 2 };
    case 'start': return { offset: req(level.starts.find((s) => s.index === index), kind, index).offset, width: 4 };
    case 'exit': return { offset: req(level.exits[index], kind, index).offset + 4, width: 4 };
    case 'volume': return { offset: req(level.collision.volumes[index], kind, index).offset, width: 2 };
    case 'monkeyNode': {
      const nb = level.monkeys.navOffset;
      if (nb === undefined || index < 0 || index >= level.monkeys.navNodeCount) throw new Error(`no monkey nav node ${index}`);
      return { offset: nb + 0x488 + index * 24 + 4, width: 2 };
    }
  }
}

function req<T>(x: T | undefined, kind: string, index: number): T {
  if (x === undefined) throw new Error(`level has no ${kind} #${index}`);
  return x;
}

function checkS16(val: number): number {
  const v = Math.round(val);
  if (v < -32768 || v > 32767) throw new Error(`Something was placed too far from the level (coordinate ${v}; the game allows -32768 to 32767).`);
  return v;
}

/** Apply edits for one area to a copy of its original level member. */
export function applyLevelEdits(original: Uint8Array, level: Level, edits: LevelEdit[], ctx: CompileContext = {}): Uint8Array {
  return compileLevel(original, level, edits, ctx).bytes;
}

export interface RoomUsage {
  /** Bytes of level data the room needs, and the most the game has memory for. */
  used: number;
  max: number;
  /** Why the room cannot be built as it is, in words for the user. */
  problem?: string;
  /** Video memory taken by textures from other rooms. */
  textures?: TextureUse;
}

/** What a room's edits need from outside its level data. */
export interface CompileContext {
  /** Collects the texts of hint robots and gives them their numbers. */
  texts?: HintTexts;
  /** The room's gimmick handlers (`readHandlers`), for a first hint robot in a room without any. */
  handlers?: Uint8Array;
  /** Models of the hint robots (`readRobotModels`), for a kind the room has none of. */
  robotModels?: Map<number, Uint8Array>;
  /** Any room of the game, to take things from (and the room itself). */
  room?: (area: number) => AssetRoom;
  /** The room's own texture pack, which grows when textures are brought. */
  pack?: Uint8Array;
  /** Other rooms that load the same pack. */
  sharers?: Level[];
  /** Do not move anything to make place for models from other levels. */
  keepPlaces?: boolean;
  /** New land that was already worked out, by its edit as text: it takes a moment. */
  lands?: { get(key: string): Landed | undefined; set(key: string, made: Landed): unknown };
}

/** A room that got new land: all other edits start from here. */
interface OnLand { target: AssetRoom; tail: Tail; numbers: number[] }

export interface CompiledLevel {
  bytes: Uint8Array;
  /** Where the room's data ends (its size in game memory). */
  end: number;
  /** Offset of a new handler list the game has to be pointed at. */
  handlerList?: number;
  /** The room's new texture pack, if things were brought from other rooms. */
  pack?: Uint8Array;
  /** Video memory taken by textures from other rooms. */
  textures?: TextureUse;
  /** The room as it is before all other edits, if it has new land. */
  landed?: Landed;
}

/** New land of a room, from what is already known if possible. */
export function landOf(original: Uint8Array, level: Level, land: LandEdit, ctx: CompileContext): Landed {
  const key = JSON.stringify([land.area, land.theme, land.seed, land.plan, land.starts, land.exits, land.finish]);
  const known = ctx.lands?.get(key);
  if (known) return known;
  const made = landLevel(original, level, land, ctx);
  ctx.lands?.set(key, made);
  return made;
}

/** A room in the colours of a style (`LookEdit.colours`), with its new texture pack. */
export function recolouredOf(area: number, style: string, ctx: CompileContext): { room: AssetRoom; pack: Uint8Array } {
  if (!ctx.room || !ctx.pack) throw new Error('This room has no pictures of its own that could change colour.');
  return recoloured(ctx.room(area), ctx.pack, style, ctx.room, ctx.sharers);
}

/** Compile a room's edits just to see whether they fit and are valid. */
export function roomUsage(level: Level, edits: LevelEdit[], ctx: CompileContext = {}): RoomUsage {
  try {
    const { end, textures } = compileLevel(level.bytes, level, edits, ctx);
    return { used: end, max: LEVEL_MAX_BYTES, ...(textures ? { textures } : {}) };
  } catch (e) {
    return { used: sectionsEnd(level.bytes), max: LEVEL_MAX_BYTES, problem: (e as Error).message };
  }
}

/** As `applyLevelEdits`, plus what else the build has to know. */
export function compileLevel(original: Uint8Array, level: Level, edits: LevelEdit[], ctx: CompileContext = {}): CompiledLevel {
  const land = edits.find((e): e is LandEdit => e.type === 'land');
  const look = edits.find((e): e is LookEdit => e.type === 'look');
  if (!land && look?.colours !== undefined) {
    // First the room gets its new colours, so that what comes from other rooms keeps its own ones.
    const { room, pack } = recolouredOf(look.area, look.colours, ctx), from = ctx.room!;
    const done = compileOn(room.level.bytes, room.level, edits, { ...ctx, pack, room: (a) => (a === look.area ? room : from(a)) });
    return { ...done, pack: done.pack ?? pack };
  }
  if (!land) return compileOn(original, level, edits, ctx);
  const landed = landOf(original, level, land, ctx), { room, pack, tail, numbers } = landed;
  // What the room itself had is brought back like something from another room.
  const rest = edits.filter((e) => e !== land).map((e) => ('from' in e && e.from === e.area ? { ...e, area: NOWHERE } : e));
  const on: OnLand = { target: room, tail: { end: tail.end, free: tail.free?.map((f) => ({ ...f })) }, numbers: [...numbers] };
  const done = compileOn(room.level.bytes, room.level, rest, { ...ctx, pack }, on);
  const monkeys = parseLevel(done.bytes).monkeys;
  fillOtherPlaces(done.bytes, monkeys.navOffset!, monkeys.spawns.map((s) => s.candidates[0]?.node ?? -1));
  return { ...done, pack: done.pack ?? pack, landed };
}
const NOWHERE = -1;

/**
 * In a full room the space behind the level data is too far away for new models. Then everything
 * behind the scenery moves back by just as much as they need, and they take the place next to it.
 */
function compileOn(original: Uint8Array, level: Level, edits: LevelEdit[], ctx: CompileContext, on?: OnLand): CompiledLevel {
  const { space, ...done } = compileIn(original, level, edits, ctx, on);
  if (!space?.far) return done;
  if (on || ctx.keepPlaces) throw tooFull();
  const opened = openBehindScenery(original, level, space.behind);
  const { space: rest, ...again } = compileIn(opened.bytes, parseLevel(opened.bytes), edits, ctx, undefined, opened.gap);
  if (rest!.far) throw tooFull();
  return again;
}

/** Move all sections behind the scenery back, which leaves a gap there (docs/re/level-format.md §9.1). */
export function openBehindScenery(original: Uint8Array, level: Level, size: number): { bytes: Uint8Array; gap: FreeSpace } {
  const at = (level.sections[3].offset + level.sections[3].size + 3) & ~3, end = sectionsEnd(original), by = (size + 3) & ~3;
  if (end + by > LEVEL_MAX_BYTES) throw tooBig(end + by);
  const bytes = new Uint8Array(Math.max(original.length, Math.ceil((end + by) / 2048) * 2048));
  bytes.set(original.subarray(0, at));
  bytes.set(original.subarray(at, end), at + by);
  const v = new DataView(bytes.buffer);
  level.sections.forEach((s, i) => { if (s.offset >= at) v.setUint32(SECTION_OFFSETS + i * 4, s.offset + by, true); });
  return { bytes, gap: { at, size: by } };
}

function compileIn(original: Uint8Array, level: Level, edits: LevelEdit[], ctx: CompileContext, on?: OnLand, gap?: FreeSpace): CompiledLevel & { space?: FreedSpace } {
  let out: Uint8Array = original.slice();
  const tail: Tail = on?.tail ?? { end: sectionsEnd(original) };
  const v = new DataView(out.buffer, out.byteOffset, out.byteLength);
  // Ground first: individual moves (e.g. of a monkey path point) then win over it.
  for (const e of edits) if (e.type === 'terrain') applyTerrain(out, level, e);
  const imports = gatherImports(out, level, edits, ctx, on);
  if (imports && gap) imports.space.gap = gap;
  for (const e of edits) {
    if (e.type !== 'position') continue;
    const f = positionField(level, e.kind, e.index);
    if (e.kind === 'start') {
      // The start record's second vector is its camera point; keep it at the same offset.
      const s = level.starts.find((x) => x.index === e.index)!;
      for (let k = 0; k < 3; k++) v.setInt32(s.offset + 12 + k * 4, s.cam[k] + Math.round(e.pos[k]) - s.pos[k], true);
    }
    for (let k = 0; k < 3; k++) {
      if (f.width === 2) v.setInt16(f.offset + k * 2, checkS16(e.pos[k]), true);
      else v.setInt32(f.offset + k * 4, Math.round(e.pos[k]), true);
    }
    if (e.kind === 'volume') {
      const home = homeAt(level.collision.volumes[e.index], e.pos.map(Math.round) as Vec3);
      for (let k = 0; k < 3; k++) v.setInt16(f.offset + 0x24 + k * 2, checkS16(home[k]), true);
      moveWays(v, level, [level.collision.volumes[e.index]], e.pos);
    }
    if (e.kind === 'instance') {
      // Placed collision volumes name the scenery piece they belong to; move them too
      // (position at +0x00 and the second place at +0x24, docs/re/level-format.md §5.4).
      const ins = level.instances[e.index];
      for (const vol of level.collision.volumes) {
        if (vol.instance !== e.index) continue;
        const to = vol.pos.map((c, k) => c + Math.round(e.pos[k]) - ins.pos[k]) as Vec3, home = homeAt(vol, to);
        for (let k = 0; k < 3; k++) {
          v.setInt16(vol.offset + k * 2, checkS16(to[k]), true);
          v.setInt16(vol.offset + 0x24 + k * 2, checkS16(home[k]), true);
        }
      }
      moveWays(v, level, level.collision.volumes.filter((vol) => vol.instance === e.index), e.pos, ins.pos);
    }
  }

  const adds = edits.filter((e): e is AddItemEdit => e.type === 'add' && e.kind === 'item');
  const removes = new Set(edits.filter((e): e is RemoveEdit => e.type === 'remove' && e.kind === 'item').map((e) => e.index));
  if (adds.length || removes.size) out = rebuildItems(out, level, adds, removes, tail);
  // Before the lists are compacted, while each monkey is still in its own place.
  for (const e of edits) if (e.type === 'monkey') changeMonkey(out, level, e);
  const monkeyAdds = edits.filter((e): e is AddMonkeyEdit => e.type === 'add' && e.kind === 'monkey');
  const monkeyRemoves = new Set(edits.filter((e): e is RemoveEdit => e.type === 'remove' && e.kind === 'monkey').map((e) => e.index));
  if (monkeyAdds.length || monkeyRemoves.size) rebuildMonkeys(out, level, monkeyAdds, monkeyRemoves);
  const objectAdds = edits.filter((e): e is AddObjectEdit => e.type === 'add' && e.kind === 'object');
  const objectRemoves = new Set(edits.filter((e): e is RemoveEdit => e.type === 'remove' && e.kind === 'object').map((e) => e.index));
  const objectMoves = new Map<number, Vec3>();
  for (const e of edits) {
    if (e.type !== 'position' || e.kind !== 'object') continue;
    const from = level.objects[e.index].pos;
    objectMoves.set(e.index, [0, 1, 2].map((k) => Math.round(e.pos[k]) - from[k]) as Vec3);
  }
  if (objectAdds.length || objectRemoves.size || objectMoves.size) out = rebuildObjects(out, level, objectAdds, objectRemoves, objectMoves, tail, imports);
  const instanceRemoves = edits.filter((e): e is RemoveEdit => e.type === 'remove' && e.kind === 'instance');
  for (const r of instanceRemoves) {
    const ins = level.instances[r.index];
    if (!ins) throw new Error(`Scenery piece ${r.index + 1} does not exist in this room.`);
    const iv = new DataView(out.buffer, out.byteOffset, out.byteLength);
    for (let k = 0; k < 3; k++) iv.setInt16(ins.offset + k * 2, hiddenPos(r.index)[k], true);
    for (const vol of level.collision.volumes) {
      if (vol.instance === r.index) parkVolume(iv, vol.offset, hiddenPos(r.index));
    }
  }
  const volumeRemoves = edits.filter((e): e is RemoveEdit => e.type === 'remove' && e.kind === 'volume');
  for (const r of volumeRemoves) {
    const vol = level.collision.volumes[r.index];
    if (!vol) throw new Error(`Collision volume ${r.index + 1} does not exist in this room.`);
    // Flag 0x8000 = not a collider: skipped by the ground query and wall code (§5.4).
    const fv = new DataView(out.buffer, out.byteOffset, out.byteLength);
    fv.setUint16(vol.offset + 0x18, fv.getUint16(vol.offset + 0x18, true) | 0x8000, true);
    if (vol.kind === 9 || vol.kind === BAR_KIND || level.hints.some((h) => h.volume === r.index)) {
      // Trigger zones (water, pits) and bars act by position, and hint robots stand on theirs: park them outside the map.
      for (let k = 0; k < 3; k++) {
        fv.setInt16(vol.offset + k * 2, hiddenPos(r.index)[k], true);
        fv.setInt16(vol.offset + 0x24 + k * 2, hiddenPos(r.index)[k], true);
      }
    }
  }
  const sceneryAdds = edits.filter((e): e is AddSceneryEdit => e.type === 'add' && e.kind === 'scenery');
  const volumeAdds = edits.filter((e): e is AddVolumeEdit => e.type === 'add' && e.kind === 'volume');
  const barAdds = edits.filter((e): e is AddBarEdit => e.type === 'add' && e.kind === 'bar');
  const hintAdds = edits.filter((e): e is AddHintEdit => e.type === 'add' && e.kind === 'hint');
  const goneVolumes = new Set(volumeRemoves.map((r) => r.index));
  const robots = level.hints.filter((h) => !goneVolumes.has(h.volume)).length + hintAdds.length;
  if (robots > MAX_HINTS_PER_AREA) throw new Error(`A room can have at most ${MAX_HINTS_PER_AREA} hint robots; this one would have ${robots}.`);
  const movers = new Movers(level.collision.nodes.length, level.collision.events.length);
  const goneInstances = new Set(instanceRemoves.map((r) => r.index));
  for (const e of edits) {
    if (e.type !== 'motion' || goneInstances.has(e.index)) continue;
    const parts = level.collision.volumes.flatMap((vol, index) => (vol.instance === e.index ? [{ bytes: out.subarray(vol.offset, vol.offset + VOLUME), index }] : []));
    if (!parts.length) throw new Error(`Scenery piece ${e.index + 1} is part of the level's fixed walls and cannot move. A copy of it can.`);
    movers.move(parts, e.motion);
  }
  // Room for models of our own, when nothing comes from other rooms.
  const space: FreedSpace | undefined = imports?.space ?? (barAdds.length ? { ...(on ? { ranges: [], numbers: on.numbers } : freeModels(out, level, unusedModels(level, edits))), behind: 0, gap } : undefined);
  if (sceneryAdds.length || volumeAdds.length || barAdds.length || hintAdds.length || movers.nodes.length || movers.events.length) {
    const gridCleared = edits.some((e) => e.type === 'terrain' && e.clearGrid);
    out = addScenery(out, level, sceneryAdds, tail, hintAdds.map((h) => boxVolume({ ...h, size: HINT_BOX, surface: 'solid' })), volumeAdds, gridCleared, movers, imports, { adds: barAdds, space });
  }
  const look = edits.find((e): e is LookEdit => e.type === 'look');
  if (look?.sky !== undefined && imports) out = replaceSky(out, level, imports, imports.room(look.sky), tail);
  checkTurnedPieces(out, level);
  const hintEdits = edits.filter((e): e is HintEdit => e.type === 'hint');
  let handlerList: number | undefined;
  if (hintAdds.length || hintEdits.length || level.hints.some((h) => goneVolumes.has(h.volume))) {
    ({ bytes: out, handlerList } = rebuildHints(out, level, hintAdds, hintEdits, goneVolumes, ctx, tail));
    const kinds = level.hints.filter((h) => !goneVolumes.has(h.volume)).map((h) => {
      const to = hintEdits.find((e) => e.index === h.volume)?.robot;
      return to === undefined ? h.kind : HINT_ROBOTS.indexOf(to);
    });
    out = addRobotModels(out, level, [...kinds, ...hintAdds.map((h) => HINT_ROBOTS.indexOf(h.robot))], ctx, tail);
  }
  // Last of all, so that nothing else misses this space: without its entries the water stands still.
  if (imports?.set.moves.length) out = addTextureMoves(out, level, imports.set.moves, tail);
  return { bytes: out, end: tail.end, handlerList, ...(imports ? { pack: imports.set.newPack, textures: imports.set.use } : {}), ...(space ? { space } : {}) };
}

/** Add entries to the list of textures that the game moves around while the room is played. */
function addTextureMoves(bytes: Uint8Array, level: Level, entries: Uint8Array[], tail: Tail): Uint8Array {
  const s4 = level.sections[3].offset, read = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength), v = read(bytes);
  const slots = Array.from({ length: 8 }, (_, i) => s4 + MOVES_RECORDS + i * 4), word = (at: number) => v.getUint32(at, true);
  const slot = slots.find((at) => (word(at) & 0xff) === MOVES_TYPE) ?? slots.find((at) => !word(at));
  if (slot === undefined) return bytes;
  const all = [...textureMoves({ ...level, bytes }).map((m) => bytes.slice(m.offset, m.offset + MOVE_SIZE)), ...entries];
  const list = new Uint8Array(all.length * MOVE_SIZE + 4);
  all.forEach((e, i) => list.set(e, i * MOVE_SIZE));
  let placed: { bytes: Uint8Array; offset: number };
  try { placed = appendData(bytes, tail, list, s4); } catch { return bytes; }
  read(placed.bytes).setUint32(slot, ((((placed.offset - s4) / 4) << 8) | MOVES_TYPE) >>> 0, true);
  return placed.bytes;
}

/** What this room takes from other rooms, with its textures already in place. */
interface Gathered { set: Imports; room: (area: number) => AssetRoom; space: FreedSpace }

function gatherImports(bytes: Uint8Array, level: Level, edits: LevelEdit[], ctx: CompileContext, on?: OnLand): Gathered | undefined {
  const look = edits.find((e): e is LookEdit => e.type === 'look');
  const scenery = edits.filter((e): e is AddSceneryEdit & { from: number } => isBrought(e) && e.kind === 'scenery');
  const objects = edits.filter((e): e is AddObjectEdit & { from: number } => isBrought(e) && e.kind === 'object' && !level.objects.some((o) => o.type === e.objectType));
  if (!scenery.length && !objects.length && look?.sky === undefined && !look?.ground) return undefined;
  const area = isGameEdit(edits[0]) ? NOWHERE : edits[0].area;
  if (!ctx.room) throw new Error('Things from other levels cannot be added here.');
  const room = ctx.room;
  const set = new Imports(on?.target ?? room(area), ctx.pack);

  // Everything that is still shown keeps its textures.
  const goneModels = unusedModels(level, edits);
  const flat = edits.some((e) => e.type === 'terrain' && e.flatten !== undefined);
  const t = level.terrain && terrainFields(bytes, level);
  const tiles = new Set<number>();
  if (t && !look?.ground) for (let i = 0; i < t.n; i++) {
    const c = t.v.getUint32(t.cells + i * 4, true);
    if ((c & 3) === 3) tiles.add((c >>> 3) & 15);
  }
  const keep = { goneModels, tiles, others: ctx.sharers ?? [] };

  if (look?.ground) {
    if (!t || (!flat && !groundLooks(level).some((l) => l.tile !== undefined))) throw new Error('This room has no ground of its own that could look different.');
    const from = room(look.ground.from);
    const looks = groundLooks(from.level), g = looks[look.ground.look];
    if (!g) throw new Error('That room has no such ground.');
    const word = (l: GroundLook) => (l.tile === undefined ? 1 : 3 | (set.addGround(from, l.tile, keep) << 3));
    if (flat) {
      const cell = (word(g) | (PLAIN_GROUND << 16)) >>> 0;
      for (let i = 0; i < t.n; i++) t.v.setUint32(t.cells + i * 4, cell, true);
      for (let k = 0; k < t.colours; k++) g.color.forEach((c, j) => t.v.setUint8(t.palette + k * 4 + j, c));
    } else repaintGround(t.v, t, level, g, looks.find((l) => l !== g && l.tile !== undefined && l.tile !== g.tile) ?? g, word);
  }
  for (const e of scenery) {
    const from = room(e.from);
    const ins = from.level.instances[e.template];
    if (!ins) throw new Error(`Scenery piece ${e.template + 1} does not exist in that room.`);
    set.addModel(from, ins.model);
  }
  if (look?.sky !== undefined) {
    const from = room(look.sky);
    const pieces = skyPieces(from.level);
    if (!pieces.length) throw new Error('That room has no sky.');
    for (const i of pieces) set.addModel(from, from.level.instances[i].model);
  }
  for (const e of objects) set.addObject(room(e.from), e.objectType);
  set.finish(keep);
  return { set, room, space: { ...(on ? { ranges: [], numbers: on.numbers } : freeModels(bytes, level, goneModels)), behind: 0 } };
}

/** Models that nothing shows any more: neither originals that were not removed, nor copies of them. */
function unusedModels(level: Level, edits: LevelEdit[]): Set<number> {
  const gone = new Set(edits.filter((e): e is RemoveEdit => e.type === 'remove' && e.kind === 'instance').map((e) => e.index));
  if (edits.some((e) => e.type === 'look' && e.sky !== undefined)) for (const i of skyPieces(level)) gone.add(i);
  const copied = new Set(edits.filter((e): e is AddSceneryEdit => e.type === 'add' && e.kind === 'scenery' && e.from === undefined).map((e) => e.template));
  const out = new Set<number>();
  level.models.forEach((_, m) => {
    const users = level.instances.filter((i) => i.model === m);
    if (users.length && users.every((i) => gone.has(i.index) && !copied.has(i.index))) out.add(m);
  });
  return out;
}

const isBrought = (e: LevelEdit): e is (AddSceneryEdit | AddObjectEdit) & { from: number } =>
  e.type === 'add' && (e.kind === 'scenery' || e.kind === 'object') && e.from !== undefined && e.from !== e.area;

/**
 * Give the ground of a room as it is in the game another look: its commonest texture becomes
 * `main`, all others `second`. Heights, surfaces and shading stay.
 */
function repaintGround(v: DataView, at: { cells: number; palette: number }, level: Level, main: GroundLook, second: GroundLook, word: (l: GroundLook) => number): void {
  const t = level.terrain!, tileOf = (c: number) => (c & 2 ? (c >>> 3) & 15 : -1);
  const drawn = Array.from(t.cells.keys()).filter((i) => t.cells[i] & 1);
  const count = new Map<number, number>();
  for (const i of drawn) count.set(tileOf(t.cells[i]), (count.get(tileOf(t.cells[i])) ?? 0) + 1);
  const common = [...count].sort((a, b) => b[1] - a[1])[0][0];
  // How often each colour is used by the commonest texture (first) and by the others.
  const uses = t.colors.map(() => [0, 0]);
  const words = [word(main), word(second)];
  for (const i of drawn) {
    const other = tileOf(t.cells[i]) === common ? 0 : 1;
    // Bit 2 is how the cell is split when seen from afar; bits 10-15 say where it is a hole (four drawn cells in 0x0B).
    v.setUint32(at.cells + i * 4, ((t.cells[i] & 0xfffffc04) | (words[other] & 0x3fb)) >>> 0, true);
    for (const c of t.cellColors.subarray(i * 8, i * 8 + 8)) if (uses[c]) uses[c][other]++;
  }
  const light = (c: number[]) => c[0] + c[1] + c[2];
  const looks = [main, second].map((l, other) => {
    // What counts as fully lit: a bright colour that is common on these cells.
    const usual = t.colors.map((c, k) => ({ l: light(c), n: uses[k][other] })).filter((x) => x.n).sort((a, b) => b.n - a.n).slice(0, 5);
    return { color: l.color, lit: Math.max(VISIBLE_GROUND, ...usual.map((x) => x.l)) };
  });
  t.colors.forEach((c, k) => {
    const { color, lit } = looks[uses[k][0] >= uses[k][1] ? 0 : 1];
    // Deep shadows that hardly show on one ground are black holes in another: soften them.
    const shade = 0.4 + (0.6 * light(c)) / lit;
    color.forEach((x, j) => v.setUint8(at.palette + k * 4 + j, Math.min(255, Math.round(x * shade))));
  });
}

/** Where the parts of the ground are in the room's current data. */
function terrainFields(bytes: Uint8Array, level: Level): { v: DataView; n: number; cells: number; palette: number; colours: number } {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const s4 = level.sections[3].offset, at = s4 + v.getUint32(s4 + 4, true) * 4;
  const n = v.getUint16(at, true) * v.getUint16(at + 2, true);
  return { v, n, cells: at + 8, palette: at + 8 + n * 4, colours: v.getUint32(at + 4, true) };
}

/** Room in the level data that models of removed scenery took, and their numbers. */
interface FreedSpace {
  ranges: FreeSpace[];
  numbers: number[];
  /** Bytes of all other new models, with their entries in the library; and whether one of them stood too far away. */
  behind: number;
  far?: boolean;
  /** Place made for them behind the scenery. */
  gap?: FreeSpace;
}
export interface FreeSpace { at: number; size: number }

/**
 * Models that nothing shows any more make room for new ones. Their pieces still exist (parked
 * outside the map), so they all get the smallest of these models instead. Only fixed pieces:
 * the game may still turn the others through the matrix that belongs to their kind.
 */
export function freeModels(bytes: Uint8Array, level: Level, gone: Set<number>): Pick<FreedSpace, 'ranges' | 'numbers'> {
  const unused = [...gone].filter((m) => level.models[m].renderType === 0).map((m) => ({ m, at: level.models[m].offset, size: modelExtent(level.bytes, level.models[m].offset).size }));
  if (unused.length < 2) return { ranges: [], numbers: [] };
  const stand = unused.reduce((a, b) => (b.size < a.size ? b : a));
  const others = unused.filter((u) => u !== stand).sort((a, b) => a.at - b.at);
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const library = libraryAt(bytes, level);
  const numbers = new Set(others.map((u) => u.m));
  for (const m of numbers) v.setUint32(library + 4 + m * 4, (stand.at - library) / 4, true);
  for (const i of level.instances) if (numbers.has(i.model)) v.setUint16(i.offset - 4, stand.m, true);
  const ranges: FreeSpace[] = [];
  for (const u of others) {
    const last = ranges[ranges.length - 1];
    if (last && last.at + last.size === u.at) last.size += u.size;
    else ranges.push({ at: u.at, size: u.size });
  }
  return { ranges, numbers: [...numbers] };
}

function libraryAt(bytes: Uint8Array, level: Level): number {
  const s4 = level.sections[3].offset;
  return s4 + new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(s4 + 8, true) * 4;
}

/**
 * Give a model from another room a place and a number: those of a removed model if possible,
 * else behind the level data. The game looks a number up in the library without comparing it
 * to the library's length, so the entry can stand anywhere after it; its value counts from
 * the library's start (0x8003244C).
 */
function placeModel(bytes: Uint8Array, level: Level, model: Uint8Array, tail: Tail, space: FreedSpace): { bytes: Uint8Array; number: number } {
  const library = libraryAt(bytes, level);
  const range = space.ranges.filter((r) => r.size >= model.length).sort((a, b) => a.size - b.size)[0];
  if (range && space.numbers.length) {
    const number = space.numbers.pop()!;
    bytes.set(model, range.at);
    new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setUint32(library + 4 + number * 4, (range.at - library) / 4, true);
    range.at += model.length;
    range.size -= model.length;
    return { bytes, number };
  }
  if (tail.free && space.numbers.length) {
    // New land: all the room its scenery took is free, and so are its numbers.
    const placed = appendData(bytes, tail, model, library, library + LIBRARY_REACH), number = space.numbers.pop()!;
    if (placed.offset - library > LIBRARY_REACH) space.far = true;
    new DataView(placed.bytes.buffer, placed.bytes.byteOffset, placed.bytes.byteLength).setUint32(library + 4 + number * 4, (placed.offset - library) / 4, true);
    return { bytes: placed.bytes, number };
  }
  if (space.gap) {
    const { gap } = space, at = gap.at, size = 4 + ((model.length + 3) & ~3);
    if (size > gap.size) throw new Error('The place made for new models is too small.');
    if (at + 4 - library > LIBRARY_REACH) space.far = true;
    new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setUint32(at, (at + 4 - library) / 4, true);
    bytes.set(model, at + 4);
    space.gap = { at: at + size, size: gap.size - size };
    return { bytes, number: (at - library - 4) / 4 };
  }
  const entry = appendData(bytes, tail, new Uint8Array(4), library + 4);
  const placed = appendData(entry.bytes, tail, model, library, library + LIBRARY_REACH);
  space.behind += 4 + ((model.length + 3) & ~3);
  if (placed.offset - library > LIBRARY_REACH) space.far = true;
  new DataView(placed.bytes.buffer, placed.bytes.byteOffset, placed.bytes.byteLength).setUint32(entry.offset, (placed.offset - library) / 4, true);
  return { bytes: placed.bytes, number: (entry.offset - library - 4) / 4 };
}

/** Give the room the sky of another one, with its background colour and haze. */
function replaceSky(bytes: Uint8Array, level: Level, imports: Gathered, from: AssetRoom, tail: Tail): Uint8Array {
  const s4 = level.sections[3].offset, from4 = from.level.sections[3].offset;
  // The haze belongs to the sky, but one still has to see as far as this room is large.
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), far = viewDistance(header, s4);
  // Not the switch at +0x2A (and its colour at +0x24): it fills video memory with faded palettes (0x8005E7EC), where this room may have pictures.
  bytes.set(from.level.bytes.subarray(from4 + 0x18, from4 + 0x24), s4 + 0x18);
  for (const o of [0x28, 0x2c, 0x2e]) bytes.set(from.level.bytes.subarray(from4 + o, from4 + o + 2), s4 + o);
  seeAsFarAs(header, s4, far);
  const entries: Uint8Array[] = [];
  for (const i of skyPieces(from.level)) {
    const ins = from.level.instances[i];
    const placed = placeModel(bytes, level, imports.set.model(from, ins.model), tail, imports.space);
    bytes = placed.bytes;
    const e = from.level.bytes.slice(ins.offset - 4, ins.offset - 4 + INSTANCE);
    new DataView(e.buffer).setUint16(0, placed.number, true);
    entries.push(e);
  }
  // The old sky pieces become the new ones; any left over turn into parked ordinary scenery.
  const plain = level.models.findIndex((m) => m.renderType === 0);
  for (const i of skyPieces(level)) {
    const next = entries.shift();
    const list = instanceList(bytes, level);
    if (next) bytes.set(next, list + 4 + i * INSTANCE);
    else {
      if (plain < 0) throw new Error('The sky of this room cannot be replaced.');
      const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      v.setUint16(list + 4 + i * INSTANCE, plain, true);
      for (let k = 0; k < 3; k++) v.setInt16(list + 8 + i * INSTANCE + k * 2, hiddenPos(i)[k], true);
    }
  }
  return entries.length ? appendInstances(bytes, level, entries, tail) : bytes;
}

/** How far away pieces are still drawn: four times where the haze begins, and a little (0x80032284). */
const viewDistance = (v: DataView, s4: number) => (v.getUint16(s4 + 0x28, true) ? v.getUint16(s4 + 0x2c, true) : 1200) * 4 + 1024;

/** Lets the haze begin so far away that everything up to `distance` is drawn. */
export function seeAsFarAs(v: DataView, s4: number, distance: number): void {
  if (viewDistance(v, s4) >= distance) return;
  v.setUint16(s4 + 0x28, 1, true);
  v.setUint16(s4 + 0x2c, Math.min(0xffff, Math.ceil((distance - 1024) / 4)), true);
}

/** Offset of the instance list the room uses now. */
function instanceList(bytes: Uint8Array, level: Level): number {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const s4 = level.sections[3].offset;
  return s4 + v.getUint32(s4 + 0x0c, true) * 4;
}

/** Write a longer instance list behind the level data and use that one. */
function appendInstances(bytes: Uint8Array, level: Level, entries: Uint8Array[], tail: Tail): Uint8Array {
  const at = instanceList(bytes, level);
  const n = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(at, true);
  const list = new Uint8Array(4 + (n + entries.length) * INSTANCE);
  list.set(bytes.subarray(at, at + 4 + n * INSTANCE));
  new DataView(list.buffer).setUint32(0, n + entries.length, true);
  entries.forEach((e, k) => list.set(e, 4 + (n + k) * INSTANCE));
  const s4 = level.sections[3].offset, placed = appendData(bytes, tail, list, s4);
  new DataView(placed.bytes.buffer, placed.bytes.byteOffset, placed.bytes.byteLength).setUint32(s4 + 0x0c, (placed.offset - s4) / 4, true);
  return placed.bytes;
}

/** The game has places for 32 pieces that face a free direction and stops at one more (0x80032684). */
export const MAX_TURNED_PIECES = 32;
function checkTurnedPieces(bytes: Uint8Array, level: Level): void {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const library = libraryAt(bytes, level), list = instanceList(bytes, level);
  let turned = 0;
  for (let i = 0, n = v.getUint32(list, true); i < n; i++) {
    const model = library + v.getUint16(library + 4 + v.getUint16(list + 4 + i * INSTANCE, true) * 4, true) * 4;
    if ((bytes[model] & 0xff) === TURNED_RENDER_TYPE) turned++;
  }
  if (turned > MAX_TURNED_PIECES) throw new Error(`A room can have at most ${MAX_TURNED_PIECES} scenery pieces of the kind that can face any direction; this one would have ${turned}. Delete some of the slanted ones.`);
}

/**
 * How far above or below its centre an exit still works: boxes (types 1 and 2) use their
 * half height, spheres (type 0) their radius. 0 = opened by a script (type 3), not by touch.
 */
export function exitReach(e: Exit): number {
  return e.type === 3 ? 0 : e.half[1] || e.half[0];
}

/**
 * "Create Fresh Level": everything needed to turn a room into an empty, playable
 * field. Player starts and exits are brought onto the new ground too, so the room
 * can still be entered from, and left to, its neighbours.
 */
export function freshLevelEdits(level: Level, area: number, id: string): LevelEdit[] {
  const start = level.starts.find((s) => s.index === 0) ?? level.starts[0];
  if (!start) throw new Error('This room has no player start, so it cannot be cleared safely.');
  const floor = start.pos[1];
  const out: LevelEdit[] = [];
  const remove = (kind: RemoveEdit['kind'], index: number) => out.push({ type: 'remove', area, kind, index });
  for (const it of level.items) remove('item', it.index);
  for (const o of level.objects) remove('object', o.index);
  // Keep the first monkey so the stage can still be cleared; the stage total follows automatically.
  for (let i = 1; i < level.monkeys.spawns.length; i++) remove('monkey', i);
  for (const ins of level.instances) if (!isSkyType(level.models[ins.model]?.renderType)) remove('instance', ins.index);
  level.collision.volumes.forEach((_, i) => remove('volume', i));
  for (const s of level.starts) {
    if (s.pos[1] !== floor) out.push({ type: 'position', area, kind: 'start', index: s.index, pos: [s.pos[0], floor, s.pos[2]] });
  }
  for (const e of level.exits) {
    const reach = exitReach(e);
    if (reach && Math.abs(e.pos[1] - floor) >= reach / 2) out.push({ type: 'position', area, kind: 'exit', index: e.index, pos: besideStarts(level, e, floor) });
  }
  if (level.terrain) {
    out.push({ type: 'terrain', area, flatten: floor, clearGrid: true });
  } else {
    // Indoor rooms have no ground heightfield: an invisible solid floor under the whole grid.
    const half = (cells: number) => Math.min(0x4000, cells * 256);
    out.push({ type: 'terrain', area, clearGrid: true, floor });
    out.push({ type: 'add', area, kind: 'volume', id: `fresh-floor-${id}`, pos: [0, floor + 256, 0], size: [half(level.collision.w), 256, half(level.collision.h)], surface: 'solid' });
  }
  return out;
}

/**
 * Where an exit goes that came down to the floor. In some rooms it was above or below an entrance:
 * on the same floor the player would be sent back at once, so it moves next to that entrance,
 * behind the player if there is room.
 */
function besideStarts(level: Level, exit: Level['exits'][number], floor: number): Vec3 {
  const GAP = 400;
  const here: Vec3 = [exit.pos[0], floor, exit.pos[2]];
  const half = [exit.half[0], 0, exit.half[2] || exit.half[0]]; // a sphere only has a radius
  const covers = (p: Vec3, s: { pos: Vec3 }) => [0, 2].every((k) => Math.abs(s.pos[k] - p[k]) < half[k] + GAP);
  const start = level.starts.find((s) => covers(here, s));
  if (!start) return here;
  const inRoom = (p: Vec3) => Math.abs(p[0]) + half[0] <= level.collision.w * 256 && Math.abs(p[2]) + half[2] <= level.collision.h * 256;
  const back = [start.cam[0] - start.pos[0], 0, start.cam[2] - start.pos[2]];
  const sides = ([[0, 1], [0, -1], [2, 1], [2, -1]] as const)
    .map(([k, dir]) => {
      const p: Vec3 = [...here];
      p[k] = Math.round(start.pos[k] + dir * (half[k] + GAP + 1));
      return { p, behind: back[k] * dir };
    })
    .sort((a, b) => b.behind - a.behind);
  return sides.find(({ p }) => inRoom(p) && !level.starts.some((s) => covers(p, s)))?.p ?? here;
}

/** Extent of a scenery piece around its position, turned like the piece (plus `turn` quarter turns). */
export function pieceBounds(level: Level, instance: number, turn = 0): { min: Vec3; max: Vec3 } | undefined {
  const ins = level.instances[instance];
  const verts = ins && level.models[ins.model]?.verts;
  if (!verts?.length) return undefined;
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const [x, y, z] of verts) {
    const p = turnedPoint([x, y, z], level.models[ins.model].renderType, ins.param + (turn & 3) * 1024);
    for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], p[k]); max[k] = Math.max(max[k], p[k]); }
  }
  return { min, max };
}

/** A solid box around a scenery piece that has no collision of its own. */
function pieceBox(level: Level, instance: number, turn: number, pos: Vec3): Uint8Array {
  const b = pieceBounds(level, instance, turn);
  if (!b) throw new Error(`Scenery piece ${instance + 1} has no shape, so it cannot be made solid.`);
  const half = (k: 0 | 2) => Math.max(16, Math.round((b.max[k] - b.min[k]) / 2));
  const mid = (k: 0 | 2) => pos[k] + Math.round((b.max[k] + b.min[k]) / 2);
  return boxVolume({ pos: [mid(0), pos[1] + Math.round(b.max[1]), mid(2)], size: [half(0), Math.max(16, Math.round(b.max[1] - b.min[1])), half(2)], surface: 'solid' });
}

/** A static box volume record in the layout every retail static box uses. */
export function boxVolume(a: Pick<AddVolumeEdit, 'pos' | 'size' | 'surface'>): Uint8Array {
  const r = new Uint8Array(VOLUME);
  const v = new DataView(r.buffer);
  const [hx, h, hz] = a.size.map((n) => Math.round(n));
  if (hx < 16 || hz < 16 || h < 16) throw new Error('A collision box must be at least 16 units in each direction.');
  if (hx > 0x4000 || hz > 0x4000 || h > 0x4000) throw new Error('A collision box can be at most 16384 units in each direction.');
  const pos = a.pos.map(checkS16);
  for (let k = 0; k < 3; k++) {
    v.setInt16(k * 2, pos[k], true);
    v.setInt16(0x24 + k * 2, pos[k], true);
  }
  v.setInt16(6, hx, true);
  v.setInt16(8, h, true);
  v.setInt16(10, hz, true);
  v.setInt16(0x0e, -1, true); // no scenery piece
  v.setUint16(0x10, 0, true); // shape 0 (box), class 0
  v.setUint16(0x12, 0, true); // kind 0 = static solid
  v.setUint16(0x14, SURFACES[a.surface], true);
  v.setUint16(0x18, 0x0001, true); // static
  v.setUint16(0x1e, 0xffff, true);
  v.setUint16(0x20, 0xffff, true); // zone mask: everywhere
  v.setInt16(0x22, -1, true); // no path
  v.setInt16(0x30, -1, true); // no event
  return r;
}

const SECTION_OBJECTS = 7;
const OBJECT_RECORD = 0x20;

/** Number of records the game will spawn into object slots. */
export function spawnedObjectCount(types: number[]): number {
  return types.filter(isSpawnedType).length;
}

/**
 * Objects: removed records get a type the loader skips (indices stay stable).
 * Added records are copies of the room's first record of their type.
 *
 * Many objects follow a route (a list of points in absolute coordinates). It
 * moves along with its object, and a copy gets a route of its own: without one
 * most of these types divide by zero in the game (docs/re/objects.md §2.1).
 *
 * New tables are written after the existing data and the section header points
 * at them, so the section with all the models stays where it is.
 */
function rebuildObjects(
  bytes: Uint8Array, level: Level, adds: AddObjectEdit[], removes: Set<number>, moves: Map<number, Vec3>, tail: Tail, imports?: Gathered,
): Uint8Array {
  let sec = level.sections[SECTION_OBJECTS];
  const hasZed = sec.size >= 16 && String.fromCharCode(...bytes.subarray(sec.offset, sec.offset + 4)) === '.ZED';
  if (!hasZed) {
    // Rooms without objects have no list: start an empty one.
    const empty = new Uint8Array(16);
    empty.set([0x2e, 0x5a, 0x45, 0x44]); // '.ZED'
    new DataView(empty.buffer).setUint32(8, 16, true);
    new DataView(empty.buffer).setUint32(12, 16, true);
    const placed = appendData(bytes, tail, empty);
    bytes = placed.bytes;
    sec = { offset: placed.offset, size: empty.length };
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    v.setUint32(SECTION_OFFSETS + SECTION_OBJECTS * 4, sec.offset, true);
    v.setUint32(SECTION_SIZES + SECTION_OBJECTS * 4, sec.size, true);
  }
  const header = new DataView(bytes.buffer, bytes.byteOffset + sec.offset, 16);
  const records: Uint8Array[] = level.objects.map((o) => bytes.slice(o.offset, o.offset + OBJECT_RECORD));
  const setLink = (r: Uint8Array, route: number) => new DataView(r.buffer).setInt16(0x0e, route, true);
  for (const i of removes) {
    if (!records[i]) throw new Error(`Object ${i + 1} does not exist in this room.`);
    new DataView(records[i].buffer).setUint16(0, DISABLED_OBJECT_TYPE, true);
  }

  const shifted = (route: number, by: Vec3) => level.routes[route].map((p) => p.map((c, k) => checkS16(c + by[k])) as Vec3);
  const newRoutes: Vec3[][] = [];
  const addRoute = (points: Vec3[]) => level.routes.length + newRoutes.push(points) - 1;
  level.routes.forEach((points, route) => {
    // Parts of a boss share its route but are not placed by themselves, so only real objects count.
    const users = level.objects.filter((o) => o.link === route && isSpawnedType(o.type) && !removes.has(o.index));
    const by = (index: number): Vec3 => moves.get(index) ?? [0, 0, 0];
    const same = users.every((o) => by(o.index).join() === by(users[0].index).join());
    if (users.length && same) {
      const at = sec.offset + header.getUint32(0x0c, true) + route * 8;
      const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const first = sec.offset + v.getUint32(at + 4, true);
      shifted(route, by(users[0].index)).forEach((p, i) => p.forEach((c, k) => v.setInt16(first + i * 8 + k * 2, c, true)));
      return;
    }
    // Some of the objects on this route moved: those get a route of their own.
    const own = new Map<string, number>();
    for (const o of users) {
      const d = by(o.index);
      if (!d.some((c) => c !== 0) || !points.length) continue;
      if (!own.has(d.join())) own.set(d.join(), addRoute(shifted(route, d)));
      setLink(records[o.index], own.get(d.join())!);
    }
  });

  // Types from other rooms: their models and parts once, then a record for each copy.
  const brought = new Map<string, { record: Uint8Array; from: Vec3; route: Vec3[] }>();
  const parts: Uint8Array[] = [];
  const bring = (a: AddObjectEdit & { from: number }, from: AssetRoom, set: Imports) => {
    const key = `${a.from}:${a.objectType}`;
    const known = brought.get(key);
    if (known) return known;
    set.objects(from, a.objectType).forEach((o: ImportedObject, i) => {
      const record = o.record.slice(), v = new DataView(record.buffer);
      for (const [data, field] of [[o.model, 0x18], [o.anim, 0x1c]] as const) {
        const placed = appendData(bytes, tail, data, sec.offset);
        bytes = placed.bytes;
        v.setUint32(field, placed.offset - sec.offset, true);
      }
      record[0x16] = 0;
      if (i > 0) {
        // Only a store of model data: it is never placed itself.
        v.setInt16(0x0e, -1, true);
        parts.push(record);
        return;
      }
      const source = from.level.objects.find((x) => x.type === a.objectType)!;
      brought.set(key, { record, from: source.pos, route: from.level.routes[source.link] ?? [] });
    });
    return brought.get(key)!;
  };

  for (const a of adds) {
    const template = level.objects.find((o) => o.type === a.objectType);
    if (!template && isBrought(a) && imports) {
      const { record, from, route } = bring(a, imports.room(a.from), imports.set);
      const r = record.slice(), v = new DataView(r.buffer);
      for (let k = 0; k < 3; k++) v.setInt16(2 + k * 2, checkS16(a.pos[k]), true);
      const by = a.pos.map((c, k) => Math.round(c) - from[k]) as Vec3;
      setLink(r, route.length ? addRoute(route.map((p) => p.map((c, k) => checkS16(c + by[k])) as Vec3)) : -1);
      records.push(r);
      continue;
    }
    if (!template) throw new Error(`Objects of type 0x${a.objectType.toString(16)} can only be added in rooms that already have one.`);
    const r = bytes.slice(template.offset, template.offset + OBJECT_RECORD);
    const v = new DataView(r.buffer);
    for (let k = 0; k < 3; k++) v.setInt16(2 + k * 2, checkS16(a.pos[k]), true);
    const by = a.pos.map((c, k) => Math.round(c) - template.pos[k]) as Vec3;
    setLink(r, level.routes[template.link]?.length ? addRoute(shifted(template.link, by)) : -1);
    r[0x16] = 0; // runtime "spawned" flag
    records.push(r);
  }
  records.push(...parts);
  const types = records.map((r) => new DataView(r.buffer).getUint16(0, true));
  for (const type of new Set(adds.map((a) => a.objectType))) {
    const had = level.objects.filter((o) => o.type === type).length;
    if (copyBehaviour(type) === 'noExtra' && types.filter((t) => t === type).length > had) {
      throw new Error(`${objectType(type)!.name}: one more than the room came with can crash the game. Delete the copy, or move the original instead.`);
    }
  }
  const spawned = spawnedObjectCount(types);
  if (spawned > MAX_OBJECTS_PER_AREA) {
    throw new Error(`A room can have at most ${MAX_OBJECTS_PER_AREA} active objects; this one would have ${spawned}.`);
  }
  // Type and route of the originals (positions were written by the caller).
  level.objects.forEach((o, i) => {
    bytes.set(records[i].subarray(0, 2), o.offset);
    bytes.set(records[i].subarray(0x0e, 0x10), o.offset + 0x0e);
  });
  let out = bytes;
  const oldRoutes = sec.offset + new DataView(bytes.buffer, bytes.byteOffset + sec.offset, 16).getUint32(0x0c, true);
  const append = (data: Uint8Array, count: number, countAt: number, offsetAt: number) => {
    const placed = appendData(out, tail, data, sec.offset);
    out = placed.bytes;
    const sv = new DataView(out.buffer, out.byteOffset + sec.offset, 16);
    sv.setUint16(countAt, count, true);
    sv.setUint32(offsetAt, placed.offset - sec.offset, true);
    return placed.offset;
  };
  if (adds.length) {
    const table = new Uint8Array(records.length * OBJECT_RECORD);
    records.forEach((r, i) => table.set(i < level.objects.length ? bytes.subarray(level.objects[i].offset, level.objects[i].offset + OBJECT_RECORD) : r, i * OBJECT_RECORD));
    append(table, records.length, 4, 8);
  }
  if (newRoutes.length) {
    const count = level.routes.length + newRoutes.length;
    const table = new Uint8Array(count * 8 + newRoutes.reduce((n, p) => n + p.length * 8, 0));
    table.set(bytes.subarray(oldRoutes, oldRoutes + level.routes.length * 8));
    const tv = new DataView(table.buffer);
    let at = count * 8;
    const starts = newRoutes.map((points, i) => {
      const from = at;
      tv.setUint16((level.routes.length + i) * 8, points.length, true);
      for (const p of points) {
        p.forEach((c, k) => tv.setInt16(at + k * 2, c, true));
        at += 8;
      }
      return from;
    });
    const placed = append(table, count, 6, 0x0c), ov = new DataView(out.buffer, out.byteOffset, out.byteLength);
    starts.forEach((from, i) => ov.setUint32(placed + (level.routes.length + i) * 8 + 4, placed - sec.offset + from, true));
  }
  return out;
}

/** Put a name and a description into a profile. */
function writeMonkeyText(profile: Uint8Array, name?: string, description?: string): void {
  if (name !== undefined) profile.fill(0, 0x5e, 0x6a).set(encodeGameText(name, MONKEY_NAME_MAX), 0x5e);
  if (description !== undefined) profile.fill(0, 0x6a, PROFILE).set(encodeGameText(description, MONKEY_DESC_MAX), 0x6a);
}

/** Dress or rename an original monkey, in place. */
function changeMonkey(bytes: Uint8Array, level: Level, e: MonkeyEdit): void {
  if (!level.monkeys.spawns[e.index]) throw new Error(`Monkey ${e.index + 1} does not exist in this room.`);
  const profile = monkeyProfile(level, e.index, e);
  writeMonkeyText(profile, e.name, e.description);
  bytes.set(profile, level.sections[8].offset + 0x2a + e.index * PROFILE);
  if (e.node === undefined) return;
  if (!(e.node >= 0 && e.node < level.monkeys.navNodeCount)) throw new Error(`Navigation node ${e.node} does not exist in this room.`);
  bytes.set(spawnRow(e.node), level.monkeys.navOffset! + 8 + e.index * 16);
}

/** A row of the spawn table with a single starting place. */
function spawnRow(node: number): Uint8Array {
  const row = new Uint8Array(16);
  const v = new DataView(row.buffer);
  for (let k = 0; k < 8; k++) v.setInt16(k * 2, k === 0 ? node : -1, true);
  return row;
}

const SPAWN_ROWS = 8;

/**
 * Rewrite the fixed-size spawn table (8 rows × 8 node ids) and profile table
 * (8 × 0x88 bytes) of the monkey section in place. Monkey i uses row i and
 * profile i, so both lists are compacted together.
 */
function rebuildMonkeys(bytes: Uint8Array, level: Level, adds: AddMonkeyEdit[], removes: Set<number>): void {
  const sec = level.sections[8];
  const nav = level.monkeys.navOffset;
  if (!sec.size || nav === undefined) throw new Error('This room has no monkey data to add to.');
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const rowAt = (i: number) => nav + 8 + i * 16;
  const profAt = (i: number) => sec.offset + 0x2a + i * PROFILE;
  const original = level.monkeys.spawns.length;
  const rows: Uint8Array[] = [];
  const profiles: Uint8Array[] = [];
  for (let i = 0; i < original; i++) {
    if (removes.has(i)) continue;
    rows.push(bytes.slice(rowAt(i), rowAt(i) + 16));
    profiles.push(bytes.slice(profAt(i), profAt(i) + PROFILE));
  }
  const template = monkeyProfile(level, 0);
  for (const a of adds) {
    if (a.node < 0 || a.node >= level.monkeys.navNodeCount) throw new Error(`Navigation node ${a.node} does not exist in this room.`);
    rows.push(spawnRow(a.node));
    const prof = monkeyProfile(level, 0, a);
    writeMonkeyText(prof, a.name, a.description);
    profiles.push(prof);
  }
  if (rows.length > MAX_MONKEYS_PER_AREA) {
    throw new Error(`A room can hold at most ${MAX_MONKEYS_PER_AREA} monkeys; this one would have ${rows.length}.`);
  }
  if (rows.length === 0) throw new Error("The last monkey in a room can't be deleted.");
  // Unused profile slots keep the bytes of an original empty slot when there is one.
  const empty = Array.from({ length: SPAWN_ROWS }, (_, i) => i).find((i) => i >= original && bytes[profAt(i) + 0x5e] === 0);
  const emptyProfile = empty !== undefined ? bytes.slice(profAt(empty), profAt(empty) + PROFILE) : (() => {
    const p = template.slice();
    p.fill(0, 0x5e, PROFILE);
    return p;
  })();
  for (let i = 0; i < SPAWN_ROWS; i++) {
    if (i < rows.length) bytes.set(rows[i], rowAt(i));
    else for (let k = 0; k < 8; k++) v.setInt16(rowAt(i) + k * 2, -1, true);
    bytes.set(i < profiles.length ? profiles[i] : emptyProfile, profAt(i));
  }
}

/**
 * Rebuild the `.ITM` section: `'.ITM'`, u16 count, u16 0, then 16-byte records
 * `{u16 type, s16 x, y, z, 8 bytes}`. Position edits were already applied to
 * `bytes`, so surviving records are copied from there.
 */
function rebuildItems(bytes: Uint8Array, level: Level, adds: AddItemEdit[], removes: Set<number>, tail: Tail): Uint8Array {
  const sec = level.sections[SECTION_ITEMS];
  const records: Uint8Array[] = [];
  for (const it of level.items) {
    if (!removes.has(it.index)) records.push(bytes.slice(it.offset, it.offset + ITEM_RECORD));
  }
  for (const a of adds) {
    const r = new Uint8Array(ITEM_RECORD);
    const rv = new DataView(r.buffer);
    rv.setUint16(0, a.itemType, true);
    for (let k = 0; k < 3; k++) rv.setInt16(2 + k * 2, checkS16(a.pos[k]), true);
    records.push(r);
  }
  if (records.length > MAX_ITEMS_PER_AREA) {
    throw new Error(`A room can hold at most ${MAX_ITEMS_PER_AREA} pickups; this one would have ${records.length}.`);
  }
  const section = new Uint8Array(8 + records.length * ITEM_RECORD);
  // Rooms without pickups have no section at all (offset 0 = absent, 0x80083500): start one.
  section.set([0x2e, 0x49, 0x54, 0x4d]); // '.ITM'
  new DataView(section.buffer).setUint16(4, records.length, true);
  records.forEach((r, i) => section.set(r, 8 + i * ITEM_RECORD));
  return replaceSection(bytes, level, SECTION_ITEMS, section, tail);
}

/**
 * Replace a top-level section. If the new data fits the old extent it is written
 * in place; otherwise it is placed after the last section (4-byte aligned) and
 * the offset table is redirected. Either way the size table is updated.
 */
export function replaceSection(bytes: Uint8Array, level: Level, index: number, data: Uint8Array, tail: Tail = { end: sectionsEnd(bytes) }): Uint8Array {
  const sec = level.sections[index];
  let out = bytes;
  let offset = sec.offset;
  if (data.length <= sec.size) {
    out.fill(0, sec.offset, sec.offset + sec.size);
  } else {
    const placed = appendData(out, tail, data);
    out = placed.bytes;
    offset = placed.offset;
    out.fill(0, sec.offset, sec.offset + sec.size);
  }
  out.set(data, offset);
  const v = new DataView(out.buffer, out.byteOffset, out.byteLength);
  v.setUint32(SECTION_OFFSETS + index * 4, offset, true);
  v.setUint32(SECTION_SIZES + index * 4, data.length, true);
  return out;
}

/** End of the data appended so far (starts at the end of the last section). */
export interface Tail {
  end: number;
  /** Stretches nothing uses any more, in rooms with new land: filled first. */
  free?: FreeSpace[];
}

const tooFull = () =>
  new Error('This room is too full for more models from other levels. Remove some of its own scenery first, or start with “Create fresh level”.');
const tooBig = (need: number) =>
  new Error(`This room is too big: it needs ${Math.ceil(need / 1024)} KB, and the game has room for ${LEVEL_MAX_BYTES / 1024} KB. Remove some of the scenery, boxes, bars or hint robots you added.`);

/** End of the last non-empty section, from the tables in `bytes`. */
export function sectionsEnd(bytes: Uint8Array): number {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = 0;
  for (let i = 0; i < 10; i++) {
    const size = v.getUint32(SECTION_SIZES + i * 4, true);
    if (size) end = Math.max(end, v.getUint32(SECTION_OFFSETS + i * 4, true) + size);
  }
  return end;
}

/** The unused stretch that `size` bytes fill best. */
function freePlace(tail: Tail, size: number, min: number, max = Infinity) {
  return (tail.free ?? []).map((f) => {
    const at = Math.max((f.at + 3) & ~3, min);
    return { f, at, left: f.at + f.size - at - size };
  }).filter((x) => x.left >= 0 && x.at <= max).sort((a, b) => a.left - b.left)[0];
}

/**
 * Place `data` after everything appended so far (4-byte aligned), growing the
 * member by whole sectors when needed. Nothing exists after the last section in
 * any retail level, so this never overwrites game data. `min`: not before this place,
 * for data that is found by its distance from there.
 */
export function appendData(bytes: Uint8Array, tail: Tail, data: Uint8Array, min = 0, max = Infinity): { bytes: Uint8Array; offset: number } {
  const fits = freePlace(tail, data.length, min, max);
  if (fits) {
    const { f, at } = fits, behind = (at + data.length + 3) & ~3, end = f.at + f.size;
    bytes.set(data, at);
    f.size = at - f.at;
    if (end > behind) tail.free!.push({ at: behind, size: end - behind });
    return { bytes, offset: at };
  }
  const offset = (tail.end + 3) & ~3;
  const need = offset + data.length;
  if (need > LEVEL_MAX_BYTES) throw tooBig(need);
  let out = bytes;
  if (need > out.length) {
    out = new Uint8Array(Math.ceil(need / 2048) * 2048);
    out.set(bytes);
  }
  out.set(data, offset);
  tail.end = need;
  return { bytes: out, offset };
}

/** A volume with this shape has no collision; it only tells the room's program where something goes to and fro. */
const MARK_ONLY = BAR_SHAPE;
const INSTANCE = 12;
const VOLUME = 56;

/**
 * Scenery additions: a new instance list (old entries + copies) and, when any
 * copy brings collision, a new collision sub-table with the copied block C
 * volumes appended, are written after the level data; the geometry header's
 * word offsets (+0x0C instances, +0x10 collision) are redirected to them.
 */
function addScenery(bytes: Uint8Array, level: Level, adds: AddSceneryEdit[], tail: Tail, firstVolumes: Uint8Array[], boxes: AddVolumeEdit[], gridCleared: boolean, movers: Movers, imports?: Gathered, bars?: { adds: AddBarEdit[]; space?: FreedSpace }): Uint8Array {
  const s4 = level.sections[3].offset;
  if (s4 & 3) throw new Error('Unexpected geometry alignment');
  const nIns = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(instanceList(bytes, level), true);
  const newIns: Uint8Array[] = [];
  // Hint robots name their volume by number, so theirs come right after the original ones.
  const newVols: Uint8Array[] = [...firstVolumes];
  const put = (vols: Uint8Array[], motion?: Motion) => {
    const parts: MovingPart[] = vols.map((r, k) => ({ bytes: r, index: level.collision.volumes.length + newVols.length + k }));
    if (motion) movers.move(parts, motion);
    newVols.push(...vols);
  };
  const numbers = new Map<string, number>();
  adds.forEach((a, k) => {
    if (isBrought(a) && imports) {
      const from = imports.room(a.from);
      const t = from.level.instances[a.template];
      const key = `${a.from}:${t.model}`;
      let number = numbers.get(key);
      if (number === undefined) {
        const placed = placeModel(bytes, level, imports.set.model(from, t.model), tail, imports.space);
        bytes = placed.bytes;
        numbers.set(key, (number = placed.number));
      }
      newIns.push(turnedInstance(from.level, a, number));
      const own = !a.collision ? [] : a.box ? [ownBox(a, a.box)] : broughtVolumes(from.level, a, nIns + k);
      put(a.motion ? movingParts(from.level, a, own, nIns + k, a.motion) : own, a.motion);
      return;
    }
    const t = level.instances[a.template];
    if (!t) throw new Error(`Scenery piece ${a.template + 1} does not exist in this room.`);
    // Copy from the original level: other edits (removal, Fresh Level) may have parked the template.
    newIns.push(turnedInstance(level, a));
    const index = nIns + k;
    const own = !a.collision ? [] : a.box ? [ownBox(a, a.box)]
      : level.collision.volumes.filter((vol) => vol.instance === a.template).map((vol) => turnedVolume(level, a, vol, index));
    if (a.collision && !own.length) own.push(pieceBox(level, a.template, (a.turn ?? 0) & 3, a.pos));
    put(a.motion ? movingParts(level, a, own, index, a.motion) : own, a.motion);
  });

  for (const b of boxes) put([boxVolume(b)], b.motion);
  const poles = new Map<string, number>();
  for (const b of bars?.adds ?? []) {
    const problem = barProblem(b, b.motion), motion = b.motion?.how === 'still' ? undefined : b.motion;
    if (problem) throw new Error(problem);
    // What moves is drawn where its volume is, and that is one end of the line.
    const from = motion ? 'end' : 'middle', key = [b.look, b.length, b.turn & 7, from].join(), record = barVolume(b);
    if (b.look !== 'hidden') {
      let number = poles.get(key);
      if (number === undefined) {
        const placed = placeModel(bytes, level, barModel(barShape(b, from)), tail, bars!.space!);
        bytes = placed.bytes;
        poles.set(key, (number = placed.number));
      }
      if (motion) new DataView(record.buffer).setInt16(0x0e, nIns + newIns.length, true);
      newIns.push(pieceAt(number, motion ? barEnds(b)[0] : b.pos));
    }
    if (motion) movers.carry(record, barSpan(b), wayOf(motion));
    newVols.push(record);
  }
  if (newIns.length) bytes = appendInstances(bytes, level, newIns, tail);
  if (newVols.length || movers.nodes.length || movers.events.length) bytes = addVolumes(bytes, s4, newVols, tail, gridCleared, movers);
  return bytes;
}

/**
 * The volumes of a piece that moves. The game puts a piece where its volume is, so only one that is right
 * at the piece may name it. Without such a one, a volume that nothing bumps into takes the piece along.
 */
function movingParts(level: Level, a: AddSceneryEdit, vols: Uint8Array[], index: number, motion: Motion): Uint8Array[] {
  const view = (r: Uint8Array) => new DataView(r.buffer, r.byteOffset, r.byteLength);
  const pos = a.pos.map(Math.round);
  let lead = vols.find((r) => pos.every((c, k) => view(r).getInt16(k * 2, true) === c));
  if (!vols.length && (motion.how === 'push' || ('start' in motion && motion.start === 'step'))) throw new Error(`Spike cannot ${motion.how === 'push' ? 'push' : 'step on'} something that is not solid. Tick “Solid” for this piece.`);
  // What falls or is pushed is a single volume, right where the piece is.
  if (vols.length && (motion.how === 'push' || motion.how === 'fall') && (vols.length > 1 || !lead)) vols = [(lead = centredBox(level, a, motion.how))];
  for (const r of vols) view(r).setInt16(0x0e, r === lead ? index : -1, true);
  if (lead) return vols;
  const guide = boxVolume({ pos: a.pos, size: [16, 16, 16], surface: 'solid' });
  view(guide).setUint16(0x18, 0x8001, true);
  view(guide).setInt16(0x0e, index, true);
  return [guide, ...vols];
}

/** How far a piece that can be pushed may reach below its own place, which the game puts on the ground. */
const PUSHED_FOOT = 48;

/** Whether a piece can fall or be pushed: the game does this with a single volume, and draws the piece where that is. */
export function canBecome(level: Level, instance: number, how: 'fall' | 'push'): boolean {
  const own = level.collision.volumes.filter((v) => v.instance === instance), at = level.instances[instance]?.pos;
  if (own.length === 1 && own[0].pos.every((c, k) => c === at[k])) return true;
  const b = pieceBounds(level, instance);
  return !!b && b.min[1] <= -16 && (how === 'fall' || b.max[1] <= PUSHED_FOOT);
}

/** A box around a piece whose middle is the piece's own place: from there up to its top. */
function centredBox(level: Level, a: AddSceneryEdit, how: 'fall' | 'push'): Uint8Array {
  const b = pieceBounds(level, a.template, (a.turn ?? 0) & 3);
  if (!b || !canBecome(level, a.template, how)) throw new Error(how === 'push' ? 'This piece reaches below its own place, so it would sink into the ground. Use another piece for pushing.' : 'This piece hangs below its own place, so it cannot fall with Spike on it. Use another piece.');
  const half = (k: 0 | 2) => Math.max(16, Math.round(Math.max(Math.abs(b.min[k]), Math.abs(b.max[k]))));
  return boxVolume({ pos: a.pos, size: [half(0), Math.round(-b.min[1]), half(2)], surface: 'solid' });
}

/** Take the ways of original moving volumes along when they are moved. No two volumes of the disc share a way. */
function moveWays(v: DataView, level: Level, vols: Level['collision']['volumes'], to: Vec3, from: Vec3 = vols[0].pos): void {
  const seen = new Set<number>();
  for (const vol of vols) {
    if (vol.kind === 9) continue;
    for (let k = vol.path; level.collision.nodes[k] && !seen.has(k); k = level.collision.nodes[k].next) {
      const n = level.collision.nodes[k];
      seen.add(k);
      n.pos.forEach((c, i) => v.setInt16(n.offset + i * 2, checkS16(c + Math.round(to[i]) - from[i]), true));
    }
  }
}

/** The solid part of a piece that is not solid all over. */
function ownBox(a: AddSceneryEdit, { size, at }: NonNullable<AddSceneryEdit['box']>): Uint8Array {
  const turn = (a.turn ?? 0) & 3, [x, y, z] = rotate(at, turn), [w, h, d] = turn & 1 ? [size[2], size[1], size[0]] : size;
  return boxVolume({ pos: [a.pos[0] + x, a.pos[1] + y, a.pos[2] + z], size: [w, h, d], surface: 'solid' });
}

/** An instance record like the template's, at the place and with the turn asked for. */
function turnedInstance(level: Level, a: AddSceneryEdit, model?: number): Uint8Array {
  const t = level.instances[a.template];
  const e = level.bytes.slice(t.offset - 4, t.offset - 4 + INSTANCE);
  const v = new DataView(e.buffer);
  if (model !== undefined) v.setUint16(0, model, true);
  v.setUint16(2, (v.getUint16(2, true) & ~0xc00) | (((t.rot + (a.turn ?? 0)) & 3) << 10), true);
  for (let i = 0; i < 3; i++) v.setInt16(4 + i * 2, checkS16(a.pos[i]), true);
  return e;
}

/** A copy of one of the template piece's own volumes for the new piece. */
function turnedVolume(level: Level, a: AddSceneryEdit, vol: Level['collision']['volumes'][number], index: number): Uint8Array {
  const t = level.instances[a.template];
  const turn = (a.turn ?? 0) & 3;
  const r = level.bytes.slice(vol.offset, vol.offset + VOLUME);
  const rv = new DataView(r.buffer);
  // Offset from the template piece, rotated with the extra turn (same rule as instances).
  const d: Vec3 = [vol.pos[0] - t.pos[0], vol.pos[1] - t.pos[1], vol.pos[2] - t.pos[2]];
  const rd = [d, [d[2], d[1], -d[0]], [-d[0], d[1], -d[2]], [-d[2], d[1], d[0]]][turn];
  const pos = [a.pos[0] + rd[0], a.pos[1] + rd[1], a.pos[2] + rd[2]].map(checkS16) as Vec3, home = homeAt(vol, pos, turn);
  if (turn & 1) {
    // Swap the x/z half extents.
    const p0 = rv.getInt16(6, true);
    rv.setInt16(6, rv.getInt16(10, true), true);
    rv.setInt16(10, p0, true);
  }
  if (turn) {
    const turned = turnShape(vol.shape, turn);
    if (!turned) throw new Error(`Scenery piece ${a.template + 1} has a ledge to hang on to, which cannot be turned. Turn the copy back, or use another piece.`);
    rv.setUint16(0x10, (rv.getUint16(0x10, true) & 0xf000) | (turned.rot << 10) | turned.shape, true);
  }
  for (let i = 0; i < 3; i++) {
    rv.setInt16(i * 2, pos[i], true);
    rv.setInt16(0x24 + i * 2, checkS16(home[i]), true);
  }
  rv.setInt16(0x0e, index, true);
  if (vol.path >= 0 || (vol.event >= 0 && vol.kind !== 9)) stopVolume(rv); // or it would go the way of the original
  return r;
}

/** The line of a bar, as in the game's own ones. */
export function barVolume(b: Pick<AddBarEdit, 'pos' | 'length' | 'turn'>): Uint8Array {
  const r = new Uint8Array(VOLUME), v = new DataView(r.buffer);
  barEnds(b).forEach((end, i) => end.forEach((c, k) => v.setInt16((i ? 0x24 : 0) + k * 2, checkS16(c), true)));
  for (const o of [6, 8, 10]) v.setInt16(o, 64, true);
  v.setInt16(0x0e, -1, true); // no scenery piece
  v.setUint16(0x10, 0x3000 | MARK_ONLY, true);
  v.setUint16(0x12, BAR_KIND, true);
  v.setUint16(0x14, SURFACES.solid, true);
  v.setUint16(0x18, 1, true);
  for (const o of [0x1e, 0x20, 0x22, 0x30]) v.setInt16(o, -1, true); // everywhere, no path, no event
  return r;
}

/** An ordinary scenery piece that is not turned. */
function pieceAt(model: number, pos: Vec3): Uint8Array {
  const e = new Uint8Array(INSTANCE), v = new DataView(e.buffer);
  v.setUint16(0, model, true);
  pos.forEach((c, k) => v.setInt16(4 + k * 2, checkS16(Math.round(c)), true));
  return e;
}

/** Turn a volume that moves into a plain one. */
function stopVolume(v: DataView): void {
  v.setUint16(0x12, 0, true);
  v.setUint16(0x18, (v.getUint16(0x18, true) & 0x8000) | 1, true);
  v.setUint16(0x20, 0xffff, true); // everywhere
  v.setInt16(0x22, -1, true); // no path
  v.setInt16(0x30, -1, true); // no event
}

/**
 * Collision of a piece from another room: its shapes, standing still. Paths, events and zones
 * are numbers in that room's own lists and would point at something else here.
 */
function broughtVolumes(level: Level, a: AddSceneryEdit, index: number): Uint8Array[] {
  const own = level.collision.volumes.filter((v) => v.instance === a.template && v.kind !== 9 && !(v.flags & 0x8000) && v.shape !== MARK_ONLY);
  if (!own.length) return [pieceBox(level, a.template, (a.turn ?? 0) & 3, a.pos)];
  return own.map((vol) => {
    const r = turnedVolume(level, a, vol, index);
    const v = new DataView(r.buffer);
    stopVolume(v);
    for (let k = 0; k < 3; k++) v.setInt16(0x2a + k * 2, 0, true);
    return r;
  });
}

/**
 * Append volumes (block C) and what moving ones need (blocks D and E) to the collision sub-table. The game
 * finds each block by an offset of its own (0x80032030), so blocks that no longer fit where the three were go
 * behind the level, and the others stay. With the wall grid cleared no cell leads to a block B record any
 * more: its place is used, too, or the largest indoor rooms could not hold even a floor.
 * A block can only be behind the beginning of the table: if there is no free stretch there but one that
 * takes the whole table, this moves.
 */
function addVolumes(bytes: Uint8Array, s4: number, vols: Uint8Array[], tail: Tail, gridCleared: boolean, movers: Movers): Uint8Array {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let sub = s4 + v.getUint32(s4 + 0x10, true) * 4;
  const so = Array.from({ length: 5 }, (_, i) => v.getUint32(sub + i * 4, true));
  const grown = [{ k: 2, size: VOLUME, more: vols }, { k: 3, size: 16, more: movers.nodes }, { k: 4, size: 16, more: movers.events }].map(({ k, size, more }) => {
    const n = v.getUint16(sub + so[k], true), old = bytes.subarray(sub + so[k], sub + so[k] + 2 + n * size);
    const block = new Uint8Array(old.length + more.length * size);
    block.set(old);
    more.forEach((r, i) => block.set(r, old.length + i * size));
    new DataView(block.buffer).setUint16(0, n + more.length, true);
    return { k, block };
  });
  const from = gridCleared ? so[1] + 2 : so[2], to = so[4] + 2 + v.getUint16(sub + so[4], true) * 16;
  // Each block begins with its count; the records behind it lie on whole words.
  const next = (at: number) => at + ((6 - (at & 3)) & 3);
  const room = (which: number) => grown.reduce((at, { block }, i) => (which & (1 << i) ? next(at) + block.length : at), from);
  const size = (which: number) => grown.reduce((n, { block }, i) => (which & (1 << i) ? n + block.length : n), 0);
  let stay = [0, 1, 2, 3, 4, 5, 6, 7].filter((w) => room(w) <= to).reduce((a, b) => (size(b) > size(a) ? b : a));
  bytes.fill(0, sub + from, sub + to);
  if (gridCleared) v.setUint16(sub + so[1], 0, true);
  if (grown.some(({ block }, i) => !(stay & (1 << i)) && !freePlace(tail, block.length + 2, sub)) && freePlace(tail, room(7), s4)) {
    const table = new Uint8Array(room(7));
    table.set(bytes.subarray(sub, sub + from));
    const { offset } = appendData(bytes, tail, table, s4);
    bytes.fill(0, sub, sub + to);
    tail.free!.push({ at: sub, size: to });
    v.setUint32(s4 + 0x10, (offset - s4) / 4, true);
    sub = offset;
    stay = 7;
  }
  let at = from;
  for (const [i, { k, block }] of grown.entries()) {
    let offset: number;
    if (stay & (1 << i)) {
      offset = next(at);
      bytes.set(block, sub + offset);
      at = offset + block.length;
    } else {
      const data = new Uint8Array(block.length + 2);
      data.set(block, 2);
      const placed = appendData(bytes, tail, data, sub);
      bytes = placed.bytes;
      offset = placed.offset + 2 - sub;
    }
    new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setUint32(sub + k * 4, offset, true);
  }
  if (stay !== 7 && at < to) tail.free?.push({ at: sub + at, size: to - at });
  return bytes;
}

/** Bring the models of hint robots the room does not have: without its model a robot stops the game. */
function addRobotModels(bytes: Uint8Array, level: Level, kinds: number[], ctx: CompileContext, tail: Tail): Uint8Array {
  for (const id of new Set(kinds.map(robotModelId))) {
    if (robotModelWord({ bytes, sections: level.sections }, id) >= 0) continue;
    const model = ctx.robotModels?.get(id);
    const word = robotModelWord({ bytes, sections: level.sections }, 0);
    if (!model || word < 0) throw new Error('This kind of hint robot cannot be added to this room.');
    const placed = appendData(bytes, tail, model, level.sections[3].offset);
    bytes = placed.bytes;
    const from = (placed.offset - level.sections[3].offset) / 4;
    new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setUint32(word, ((from << 8) | id) >>> 0, true);
  }
  return bytes;
}

const SECTION_GIMMICKS = 4;
const GROUP = 8;
const GIMMICK = 24;
/** Every robot on the disc has this static box: [half width, height, half depth]. */
export const HINT_BOX: Vec3 = [128, 256, 128];
/** How near Spike must come before a hint robot starts to talk (so on 113 of the 115 on the disc). */
const HINT_REACH = 512;

/**
 * Hint robots: their group gets the surviving robots plus the new ones. All other records keep
 * their place (stage code may count on it); when the group grows it moves behind them. Deleted
 * robots leave the group, because a parked one would still take one of the four places.
 *
 * Which code looks after which group is written in a list outside the level data. A room that
 * never had a robot gets a copy of that list with the robots' code in it, inside the level.
 */
function rebuildHints(
  bytes: Uint8Array, level: Level, adds: AddHintEdit[], edits: HintEdit[], goneVolumes: Set<number>, ctx: CompileContext, tail: Tail,
): { bytes: Uint8Array; handlerList?: number } {
  const texts = ctx.texts ?? new HintTexts();
  const { groups, records } = level.gimmicks;
  const sec = level.sections[SECTION_GIMMICKS];
  const recordAt = (i: number) => sec.offset + 4 + groups.length * GROUP + i * GIMMICK;
  const change = (r: Uint8Array, e: Pick<HintEdit, 'robot' | 'angle' | 'pages'>) => {
    const v = new DataView(r.buffer, r.byteOffset, r.byteLength);
    if (e.robot !== undefined) {
      v.setInt16(0x08, e.robot === 'hint' ? 0 : 1, true); // 1 = waits to be touched
      v.setInt16(0x0a, HINT_ROBOTS.indexOf(e.robot), true);
    }
    if (e.angle !== undefined) v.setInt16(0x0c, Math.round(e.angle) & 4095, true);
    // A cookie robot has no text (number 0, as in the originals).
    if (v.getInt16(0x0a, true) === HINT_ROBOTS.indexOf('gift')) v.setInt16(0x12, 0, true);
    else if (e.pages) v.setInt16(0x12, texts.number(e.pages), true);
    return r;
  };

  const kept: Uint8Array[] = [];
  for (const h of level.hints) {
    if (goneVolumes.has(h.volume)) continue;
    const r = bytes.slice(recordAt(h.record), recordAt(h.record) + GIMMICK);
    const e = edits.find((x) => x.index === h.volume);
    if (e && h.kind === HINT_ROBOTS.indexOf('gift') && e.robot !== undefined && e.robot !== 'gift' && !e.pages) throw new Error('A hint robot has nothing to say. Write a text for it, or delete it.');
    kept.push(e ? change(r, e) : r);
  }
  const added = adds.map((a, i) => {
    const r = new Uint8Array(GIMMICK);
    const v = new DataView(r.buffer);
    v.setInt16(0x00, HINT_RECORD_TYPE, true);
    v.setInt16(0x04, level.collision.volumes.length + i, true);
    v.setInt16(0x0e, HINT_REACH, true);
    return change(r, a);
  });
  const mine = [...kept, ...added];

  const table = groups.map((g) => ({ ...g }));
  let group = groups.findIndex((g) => level.hints.some((h) => h.record >= g.first && h.record < g.first + g.count));
  let handlerList: number | undefined;
  // One room has the code and an empty group for it.
  if (group < 0 && ctx.handlers) group = hintHandlerIndex(ctx.handlers);
  if (group >= table.length) throw new Error('Hint robots cannot be added to this room.');
  if (group < 0) {
    if (!ctx.handlers) throw new Error('Hint robots cannot be added to this room.');
    const handlers = ctx.handlers.length / HANDLER_ENTRY;
    // Groups and handlers go by position, and either list may be the longer one.
    group = Math.min(groups.length, handlers);
    table.splice(group, 0, { count: 0, first: records });
    const list = new Uint8Array(ctx.handlers.length + HANDLER_ENTRY * 2); // ends with an empty entry
    const entry = new Uint8Array(HANDLER_ENTRY);
    HINT_HANDLER.forEach((a, k) => new DataView(entry.buffer).setUint32(k * 4, a, true));
    list.set(ctx.handlers.subarray(0, group * HANDLER_ENTRY));
    list.set(entry, group * HANDLER_ENTRY);
    list.set(ctx.handlers.subarray(group * HANDLER_ENTRY), (group + 1) * HANDLER_ENTRY);
    const placed = appendData(bytes, tail, list);
    bytes = placed.bytes;
    handlerList = placed.offset;
  }
  const first = mine.length > table[group].count ? records : table[group].first;
  const all = new Uint8Array(4 + table.length * GROUP + Math.max(records, first + mine.length) * GIMMICK);
  const v = new DataView(all.buffer);
  const base = 4 + table.length * GROUP;
  if (records) all.set(bytes.subarray(recordAt(0), recordAt(records)), base);
  mine.forEach((r, i) => all.set(r, base + (first + i) * GIMMICK));
  table[group] = { count: mine.length, first };
  v.setUint32(0, table.length, true);
  table.forEach((g, i) => {
    v.setInt16(4 + i * GROUP, g.count, true);
    v.setInt16(4 + i * GROUP + 4, g.first, true);
  });
  return { bytes: replaceSection(bytes, level, SECTION_GIMMICKS, all, tail), handlerList };
}

/**
 * Take a removed piece's own collision volume away with it. The loader (0x80088758) puts every
 * linked piece at its volume's position, so a volume left behind would bring the piece back.
 * It also becomes a plain static one: moving platforms would travel back along their path.
 */
function parkVolume(v: DataView, at: number, spot: Vec3): void {
  for (let k = 0; k < 3; k++) {
    v.setInt16(at + k * 2, spot[k], true);
    v.setInt16(at + 0x24 + k * 2, spot[k], true);
  }
  v.setUint16(at + 0x12, v.getUint16(at + 0x12, true) & 0xff00, true); // kind 0
  v.setUint16(at + 0x18, 0x8001, true); // static, not a collider
}

/** Ground attribute for plain solid terrain (the most common retail value). */
const PLAIN_GROUND = 0x0006;
/** Least brightness (sum of red, green and blue) of ground that can be seen well. */
const VISIBLE_GROUND = 150;

/** Two stone tones for the ground of rooms that never had one. */
const STONE: [number, number, number][] = [[112, 116, 128], [88, 92, 106]];

/**
 * 40 indoor rooms carry a placeholder height grid: never drawn, one palette colour, black.
 * Give it a second colour and lay it out as tiles, so distances can be judged. The block
 * starts one word earlier for this, in header space that is zero in every room and that the
 * loader (0x8003244C) skips, so nothing after it moves and the level does not grow.
 */
function paintPlaceholderGround(v: DataView, s4: number, t: Terrain): void {
  const from = t.offset, to = from - 4, n = t.w * t.h;
  if (t.colors.length !== 1 || v.getUint32(to, true) !== 0) throw new Error('This room has an unusual ground layout and cannot be flattened.');
  v.setUint32(s4 + 4, (to - s4) / 4, true);
  v.setUint16(to, t.w, true);
  v.setUint16(to + 2, t.h, true);
  v.setUint32(to + 4, STONE.length, true);
  for (let i = 0; i < n; i++) v.setUint32(to + 8 + i * 4, (1 | (PLAIN_GROUND << 16)) >>> 0, true);
  STONE.forEach((c, k) => c.forEach((x, j) => v.setUint8(to + 8 + n * 4 + k * 4 + j, x)));
  const colourAt = from + 8 + n * 4 + 4;
  for (let i = 0; i < n; i++) {
    // 2 x 2 cells a tile: the game merges cells in such blocks further away.
    const tone = (((i % t.w) >> 1) + (Math.floor(i / t.w) >> 1)) & 1;
    for (let k = 0; k < 8; k++) v.setUint8(colourAt + i * 8 + k, tone);
  }
}

function applyTerrain(bytes: Uint8Array, level: Level, e: TerrainEdit): void {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (e.flatten !== undefined) {
    const t = level.terrain;
    if (!t) throw new Error('This room has no ground heightfield to flatten (indoor rooms use collision boxes for floors).');
    const y = checkS16(e.flatten);
    const s4 = level.sections[3].offset;
    const heightsAt = t.offset + 8 + t.w * t.h * 12 + t.colors.length * 4;
    for (let i = 0; i < t.heights.length; i++) v.setInt16(heightsAt + i * 2, y, true);
    // Some rooms carry a heightfield the game is told not to draw (header flag bit 0).
    v.setUint32(s4, v.getUint32(s4, true) & ~1, true);
    if (t.colors.every((c) => !c[0] && !c[1] && !c[2])) paintPlaceholderGround(v, s4, t);
    else paintGround(bytes, v, t, level.starts.find((s) => s.index === 0) ?? level.starts[0]);
  }
  const ground = e.flatten ?? e.floor;
  if (ground !== undefined && level.monkeys.navOffset !== undefined) {
    for (let i = 0; i < level.monkeys.navNodeCount; i++) v.setInt16(positionField(level, 'monkeyNode', i).offset + 2, checkS16(ground), true);
  }
  if (e.clearGrid) {
    const s4 = level.sections[3].offset;
    const sub = s4 + v.getUint32(s4 + 0x10, true) * 4;
    const a = sub + v.getUint32(sub, true);
    const n = v.getInt16(a, true) * v.getInt16(a + 2, true);
    for (let i = 0; i < n; i++) v.setInt16(a + 4 + i * 2, -1, true);
  }
}

/**
 * Many cells were hidden under scenery and have dark colours or odd textures: give every
 * cell the look of the one the player starts on (or of the most common one, if that is a rarity)
 * and a bright colour that is common on such cells.
 */
function paintGround(bytes: Uint8Array, v: DataView, t: Terrain, start?: { pos: Vec3 }): void {
  const cellsAt = t.offset + 8, n = t.w * t.h;
  const drawn = Array.from(t.cells.keys()).filter((i) => t.cells[i] & 1);
  const tally = <T,>(xs: T[]) => {
    const m = new Map<T, number>();
    for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1);
    return [...m].sort((p, q) => q[1] - p[1]).map(([x]) => x);
  };
  const lookOf = (i: number) => t.cells[i] & 0xffff;
  let look = drawn.length ? tally(drawn.map(lookOf))[0] : 1;
  if (start) {
    const cx = Math.floor((start.pos[0] - t.origin[0]) / 512), cz = Math.floor((start.pos[2] - t.origin[1]) / 512);
    const at = cz * t.w + cx;
    if (cx >= 0 && cz >= 0 && cx < t.w && cz < t.h && t.cells[at] & 1 && drawn.filter((i) => lookOf(i) === lookOf(at)).length * 20 >= drawn.length) look = lookOf(at);
  }
  const light = (c: number) => { const [r, g, b] = t.colors[c] ?? [0, 0, 0]; return r + g + b; };
  const bright = (cells: number[]) => tally(cells.flatMap((i) => Array.from(t.cellColors.subarray(i * 8, i * 8 + 8)))).slice(0, 5).sort((p, q) => light(q) - light(p))[0] ?? 0;
  const own = bright(drawn.filter((i) => lookOf(i) === look)), any = bright(drawn);
  const colourIdx = light(own) >= VISIBLE_GROUND ? own : any;
  for (let i = 0; i < n; i++) v.setUint32(cellsAt + i * 4, ((look | 1) | (PLAIN_GROUND << 16)) >>> 0, true);
  const colourAt = cellsAt + n * 4 + t.colors.length * 4;
  bytes.fill(colourIdx, colourAt, colourAt + n * 8);
}
