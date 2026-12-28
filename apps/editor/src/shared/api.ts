/** Types shared by the main process, preload bridge and renderer. */
import type { BarLook } from '@aee/core/src/game/bars';
import type { Motion, OwnMotion } from '@aee/core/src/game/motion';
export type { Motion, OwnMotion };

export interface GameInfo {
  cuePath: string;
  binPath: string;
  sha1: string;
  title: string;
  serial: string;
  region: string;
  supported: boolean;
}

export interface AreaSummary {
  id: number;
  /** Stage grouping code from the executable's area table (see docs/re). */
  stageCode: number;
  stageNumber: number;
  worldNumber: number;
  /** 1-based index of this room within its stage. */
  room: number;
  levelMember?: number;
  textureMember?: number;
  codeMember?: number;
  soundMember?: number;
  /** Bytes of level data in the original room (the most a room can use is LoadedGame.levelMaxBytes). */
  levelBytes: number;
  monkeys: number;
}

export interface StageSummary {
  stageCode: number;
  name?: string;
  era?: string;
  /** False for a part of a level that has no name of its own in the game. */
  nameConfirmed?: boolean;
  /** Its name on the game's own screens, and the stage whose edit changes it. */
  title?: { text: string; stage: number };
  monkeys: number;
  /** Stage number (index into the stage table). */
  stageNumber: number;
  /** Captures needed to clear the stage, from the stage table (undefined for races/hubs). */
  required?: number;
  areas: AreaSummary[];
}

export interface LoadedGame {
  info: GameInfo;
  stages: StageSummary[];
  itemTypes: ItemTypeInfo[];
  /** Most pickups one room can hold. */
  maxItemsPerArea: number;
  /** Most level data the game has memory for, per room. */
  levelMaxBytes: number;
  /** Most monkeys one room can hold. */
  maxMonkeysPerArea: number;
  /** Most active (spawned) objects one room can hold. */
  maxObjectsPerArea: number;
  /** Most hint robots one room can hold. */
  maxHintsPerArea: number;
  /** The game's letters and button pictures (PNG data URL, laid out as in `HINT_ATLAS`). */
  hintFont: string;
  objectTypes: ObjectTypeInfo[];
  monkeyNameMax: number;
  titleMax: number;
  /** Colours of monkeys' clothes, and what monkeys in them usually carry. */
  /** What goes with each colour. */
  monkeyClothes: { id: MonkeyClothes; gear: MonkeyGear[]; temper: MonkeyTemper }[];
  monkeyTemper: Record<MonkeyTrait, { min: number; max: number }>;
  monkeyDescMax: number;
}

export type Vec3 = [number, number, number];

/** Triangle batch in game units (Y down; the renderer flips). */
export interface SceneBatch {
  key: string;
  positions: Float32Array;
  colors: Float32Array;
  uvs?: Float32Array;
  /** Drawn as polished metal: where the surface looks at each corner. The picture is what it mirrors (core's CompactBatch). */
  normals?: Float32Array;
  owners: Int32Array;
  /** RGBA picture for textured batches, 256 × 256 unless `textureSize` says otherwise. */
  texture?: Uint8Array;
  textureSize?: [number, number];
  /** Half transparent: mixed half and half with what is behind it, added to it, taken away from it, or a quarter added (core's Blend). */
  blend?: 0 | 1 | 2 | 3;
  sky: boolean;
}

export type MonkeyClothes = 'red' | 'blue' | 'yellow' | 'turquoise' | 'green' | 'black' | 'white';
/** Weapons a monkey can carry. */
export type MonkeyGear = 'gun' | 'missiles' | 'raygun';
/** Bars on the monkey radar: speed 1–5, attack and alertness 0–5. */
export type MonkeyTrait = 'speed' | 'attack' | 'alert';
export type MonkeyTemper = Record<MonkeyTrait, number>;
/** What a monkey wears and carries and its temper. Left out: its own, or for a new one that of the room's first monkey; gear and temper also go with the clothes. */
export interface MonkeyDress { clothes?: MonkeyClothes; gear?: MonkeyGear[]; temper?: Partial<MonkeyTemper> }
/** A monkey as it is. */
export interface MonkeyState { clothes: MonkeyClothes; gear: MonkeyGear[]; temper: MonkeyTemper }

/** The model of a room's monkey, by its number in the room; dressed differently: `monkey0/red/gun+missiles`. */
export type MonkeyModelId = `monkey${number}` | `monkey${number}/${MonkeyClothes}/${string}`;
/** What a model shows: an object type, a monkey, a type of pickup or a kind of hint robot. */
export type ModelId = number | 'spike' | MonkeyModelId | `pickup${number}` | `robot-${HintRobotKind}`;

export type MarkerKind = 'start' | 'exit' | 'item' | 'object' | 'monkey' | 'geometry' | 'volume' | 'hint' | 'bar';

export type EditTargetKind = 'item' | 'object' | 'start' | 'exit' | 'instance' | 'monkeyNode' | 'volume';

export type SurfaceName = 'solid' | 'slippery' | 'damage' | 'pit';

/** Add an invisible collision box: pos = centre x/z and bottom y; size = [half x, height, half z]. */
export interface AddVolumeEdit {
  type: 'add';
  area: number;
  kind: 'volume';
  id: string;
  pos: Vec3;
  size: Vec3;
  surface: SurfaceName;
  /** How it moves by itself. */
  motion?: Motion;
}

/** Add a bar to hang from and climb along: pos = middle of the line Spike's hands hold, `turn` in eighths (0 = along x). */
export interface AddBarEdit {
  type: 'add';
  area: number;
  kind: 'bar';
  id: string;
  pos: Vec3;
  length: number;
  turn: number;
  look: BarLook;
  /** Along a path or in a circle, always by itself. */
  motion?: Motion;
}

/** Let an original scenery piece with collision of its own move in another way, or stand still. */
export interface MotionEdit {
  type: 'motion';
  area: number;
  kind: 'instance';
  index: number;
  motion: Motion;
}

/** Room-wide ground changes (Create Fresh Level). */
export interface TerrainEdit {
  type: 'terrain';
  area: number;
  flatten?: number;
  clearGrid?: boolean;
  /** Ground height in rooms without a heightfield (an added box is the floor). */
  floor?: number;
}

/** How much of the game's memory a room needs with its edits, and what stops it from being built. */
export interface RoomUsage {
  used: number;
  max: number;
  problem?: string;
  /** Video memory taken by textures from other levels, in bytes. */
  textures?: { used: number; max: number };
}

/** Sky and ground texture from other rooms. */
export interface LookEdit {
  type: 'look';
  area: number;
  /** Room whose sky, background colour and haze are used. */
  sky?: number;
  /** One of the grounds of a room (`RoomAssets.grounds`), for a flattened room or one with ground of its own. */
  ground?: { from: number; look: number };
  /** A style (`StyleColours.id`) whose colours the room takes; its land stays. */
  colours?: string;
}

/** The colours of a style of land, as CSS colours. */
export interface StyleColours { id: string; name: string; ground: string; second: string; wall: string; rock: string; sky?: string }

/** What a scenery piece does by itself in the original game, and what else it could do. */
export interface PieceMoves {
  /** In the editor's words. */
  motion?: Motion;
  /** What it really does, where the words tell only the average speed and rest, or there are none. */
  own?: OwnMotion;
  /** It moves in a way the editor has no words for. `locked`: with the level's own program, so it is left alone. */
  moves?: 'own' | 'locked';
  canFall?: boolean;
  canPush?: boolean;
}

/** What can be taken from a room into another one. */
export interface RoomAssets {
  /** Scenery that can travel (instance numbers), and whether it has a collision shape of its own. */
  pieces: ({ index: number; solid: boolean } & PieceMoves)[];
  /** Kinds of objects, with the place and route of the first one of each. */
  objects: { type: number; pos: Vec3; route?: Vec3[] }[];
  /** The room has a sky of its own. */
  sky: boolean;
  /** The looks of its ground; `png` shows one (data URL). */
  grounds: { look: number; png: string }[];
}

export interface PositionEdit {
  type: 'position';
  area: number;
  kind: EditTargetKind;
  index: number;
  pos: Vec3;
}

/** Add a new pickup; `id` is unique within the project. */
export interface AddItemEdit {
  type: 'add';
  area: number;
  kind: 'item';
  id: string;
  itemType: number;
  pos: Vec3;
}

/** Add a monkey that spawns at navigation node `node`. */
export interface AddMonkeyEdit extends MonkeyDress {
  type: 'add';
  area: number;
  kind: 'monkey';
  id: string;
  node: number;
  name: string;
  description: string;
}

/** Add an object: a copy of the room's first one of that type, or of the first one in room `from`. */
export interface AddObjectEdit {
  type: 'add';
  area: number;
  kind: 'object';
  id: string;
  objectType: number;
  pos: Vec3;
  /** Room it comes from, if not this one. */
  from?: number;
}

/** Add a copy of a scenery piece (optionally with its own collision volumes). */
export interface AddSceneryEdit {
  type: 'add';
  area: number;
  kind: 'scenery';
  id: string;
  template: number;
  /** Room the piece comes from, if not this one. */
  from?: number;
  pos: Vec3;
  turn?: number;
  collision: boolean;
  /** How it moves by itself. */
  motion?: Motion;
}

export type HintSpeaker = 'professor' | 'natalie' | 'none';
/** One page of what a hint robot says. Pictures are written as {cross}, {L1}, … */
export interface HintPage { speaker: HintSpeaker; text: string }
/** Talks when Spike comes near, talks when touched, or throws out cookies when hit. */
export type HintRobotKind = 'hint' | 'tip' | 'gift';
export interface HintInfo {
  robot: HintRobotKind;
  /** Direction it faces; 4096 = a full turn. */
  angle: number;
  pages: HintPage[];
}

export interface AddHintEdit extends HintInfo {
  type: 'add';
  area: number;
  kind: 'hint';
  id: string;
  pos: Vec3;
}

/** Change an original hint robot (`index` = its collision volume). */
export interface HintEdit extends Partial<HintInfo> {
  type: 'hint';
  area: number;
  kind: 'hint';
  index: number;
}

/** Change an original monkey (`index` = its number in the room). What is left out stays as it was. */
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

/** Remove an original pickup, monkey, object, collision volume or scenery piece by index. */
export interface RemoveEdit {
  type: 'remove';
  area: number;
  kind: 'item' | 'monkey' | 'object' | 'volume' | 'instance';
  index: number;
}

/** Change a stage's clear requirement (stage table). */
export interface StageEdit {
  type: 'stage';
  stage: number;
  required?: number;
  monkeys?: number;
  /** New name on the game's own screens. */
  name?: string;
}

/** Another order of the levels, for the whole game (`game/levelOrder.ts` in core): stage numbers. */
export interface OrderEdit {
  type: 'order';
  order: number[];
}

/** New land for a whole room. Everything else in the room is counted from what this leaves (`LandEdit` in core). */
export interface LandEdit {
  type: 'land';
  area: number;
  /** What the level is called. */
  name?: string;
  theme: string;
  /** Packed map. */
  plan: string;
  seed: number;
  starts: { index: number; pos: Vec3; angle: number }[];
  exits: { index: number; pos: Vec3; half?: Vec3 }[];
}

/** `mix`: made by the randomizer from this code, `made`: part of a random level with this code; both only until it is changed by hand. */
export type LevelEdit = (PositionEdit | AddItemEdit | AddMonkeyEdit | AddObjectEdit | AddSceneryEdit | AddVolumeEdit | AddBarEdit | AddHintEdit | HintEdit | MonkeyEdit | MotionEdit | RemoveEdit | StageEdit | OrderEdit | TerrainEdit | LookEdit | LandEdit) & { mix?: string; made?: string };

/** What the randomizer made of some rooms. */
export interface MixResult {
  edits: LevelEdit[];
  rooms: number;
  /** How much was changed of each part (`MixPart` in core). */
  counts: Record<string, number>;
}

/** A room that became a random level. */
export interface MadeLand {
  area: number;
  edits: LevelEdit[];
  name: string;
  /** Style and kind of land (`LAND_WORLDS`, `LAND_SHAPES` in core). */
  world: string;
  shape: string;
  counts: { monkeys: number; pickups: number; enemies: number; scenery: number; platforms: number };
}
export interface LandResult {
  rooms: MadeLand[];
  /** Rooms that keep what they had, because nothing would fit. */
  failed: number[];
  /** Rooms that kept their land and got new colours. */
  recoloured: { area: number; edits: LevelEdit[]; world: string }[];
  /** The user stopped before the last room. */
  stopped: boolean;
}

export type ObjectCategory = 'enemy' | 'vehicle' | 'platform' | 'interactive' | 'prop' | 'hazard' | 'character' | 'effect' | 'part';

export interface ObjectTypeInfo {
  id: number;
  name: string;
  category: ObjectCategory;
  /** How sure the name is: seen in-game, unambiguous model, or a guess. */
  confidence: 'confirmed' | 'model' | 'guess';
  /** Spawned on its own (false for model-only resource types). */
  spawned: boolean;
  /** Where its behaviour code lives: main program (any stage) or the stage's own code. */
  code: 'global' | 'stub' | 'overlay' | 'resource';
  /** What a copy does in the game (`copyBehaviour` in the core package). */
  copy: 'ok' | 'elsewhere' | 'noExtra' | 'untested';
  /** How a new one stands (see SceneMarker). */
  facing: number;
  up: number;
}

export interface ProjectInfo {
  name: string;
  dir: string;
  edits: LevelEdit[];
  /** Number of replaced textures. */
  textures: number;
}

/** One texture of the current room's pack. */
export interface TextureInfo {
  index: number;
  width: number;
  height: number;
  depth: 4 | 8 | 16;
  compressed: boolean;
  /** Replaced by a PNG in this project. */
  replaced: boolean;
  /** Faces in this room that use it. */
  usedBy: number;
  /** PNG data URL of the texture as it currently is. */
  png: string;
}

export interface ItemTypeInfo {
  id: number;
  key: string;
  name: string;
  description: string;
}

export interface BuildOutcome {
  ok: boolean;
  cue?: string;
  message: string;
  details?: string;
  /** The user backed out of a dialog: nothing happened, nothing to report. */
  cancelled?: boolean;
}

/** `fromEnd`: its position is one end, as in the game's own ones, instead of its middle. */
export interface BarInfo { length: number; turn: number; look: BarLook; fromEnd?: boolean }

export interface SceneMarker extends PieceMoves {
  id: string;
  kind: MarkerKind;
  /** What a position edit of this marker changes in the level data. */
  target: { kind: EditTargetKind; index: number };
  /** Set for records created in this project (not on the original disc). */
  addId?: string;
  /** Pickup type id for item markers. */
  itemType?: number;
  /** Object type id for object markers. */
  objectType?: number;
  /** Scenery pieces: has its own collision volume (copies can be solid). */
  /** Scenery: has collision of its own. */
  solid?: boolean;
  /** Scenery copies: the original has a collision shape of its own. */
  ownShape?: boolean;
  /** Objects: direction it looks in (degrees, 0 = +Z, 90 = +X) and height of its model above its place. */
  facing?: number;
  up?: number;
  /** Objects: the route it walks or flies along. It moves with the object. */
  route?: Vec3[];
  /** Hint robots: what they do and say. */
  hint?: HintInfo;
  /** Scenery copies: the original piece they copy. */
  template?: number;
  /** Room a copy was taken from, if not this one. */
  from?: number;
  /** Collision boxes: [half x, height, half z]. */
  size?: Vec3;
  surface?: SurfaceName;
  /** Bars to hang from. */
  bar?: BarInfo;
  /** Scenery: the model is the sky backdrop. */
  sky?: boolean;
  /** Monkey index (spawn row) for monkey markers of the original level. */
  monkeyRow?: number;
  /** Monkeys and player starts: the model that shows them. */
  look?: MonkeyModelId | 'spike';
  /** Monkeys: what they wear and carry, and their temper. The runners in the stadium have only one look. */
  dress?: MonkeyState;
  /** Monkeys: name and description, where the game has them. */
  text?: { name: string; description: string };
  /** Monkeys with several places to start: the game picks one, this is not the first. Player starts: not where one begins. */
  alternative?: boolean;
  /** Exits one touches: half the size of the box one has to be in, around its place. A ball has one number. */
  reach?: Vec3 | [number];
  label: string;
  pos: Vec3;
  /** Extra friendly properties for the inspector. */
  props: Record<string, string | number>;
  /** Raw fields shown only in Advanced mode. */
  advanced: Record<string, string | number>;
}

/** Collision overlay triangles for one surface kind (flat colour). */
export interface CollisionBatch {
  kind: string;
  label: string;
  positions: Float32Array;
  color: [number, number, number];
}

export interface AreaScene {
  areaId: number;
  /** Height of the first player start: where things are placed when nothing is under the mouse. */
  floorY: number;
  /** Monkey navigation nodes (spawn points must be one of these). */
  navNodes: Vec3[];
  batches: SceneBatch[];
  collision: CollisionBatch[];
  markers: SceneMarker[];
  bounds: { min: Vec3; max: Vec3 };
  status: 'decoded' | 'not-yet-supported';
  message?: string;
}

export type MenuCommand =
  | 'open-game' | 'new-project' | 'open-project' | 'undo' | 'redo' | 'duplicate' | 'delete' | 'focus'
  | 'advanced-on' | 'advanced-off' | 'build' | 'build-and-play' | 'fresh-level' | 'level-order' | 'randomizer' | 'random-level' | 'random-game'
  | 'add:monkey' | 'add:hint' | 'add:bar' | `add:item:${number}` | `add:box:${SurfaceName}`;

export interface EditorApi {
  openGameDialog(): Promise<string | null>;
  loadGame(cuePath: string): Promise<LoadedGame>;
  lastGame(): Promise<string | null>;
  /** `land`: the room's new land, if it has any. */
  /** `colours`: the style whose colours the room has (`LookEdit.colours`). */
  loadArea(areaId: number, land?: LandEdit, colours?: string): Promise<AreaScene>;
  project(): Promise<ProjectInfo | null>;
  /** What other rooms can take from a room. */
  roomAssets(from: number): Promise<RoomAssets>;
  /** Objects from other levels that work in a room, each with the room to take it from. */
  visitors(areaId: number, land?: LandEdit): Promise<{ type: number; from: number }[]>;
  /** Ask where to create a project and switch to it (null = cancelled). */
  newProject(): Promise<ProjectInfo | null>;
  /** Ask for an existing project and switch to it (null = cancelled). */
  openProject(): Promise<ProjectInfo | null>;
  /** Save a project's edits. `dir` guards against saving into a project that was switched away from. */
  saveEdits(dir: string, edits: LevelEdit[]): Promise<void>;
  /** The same, finished before this call returns (used while the window is closing). */
  saveEditsNow(dir: string, edits: LevelEdit[]): void;
  listTextures(areaId: number): Promise<TextureInfo[]>;
  /** The edits that turn a room into an empty, playable field. */
  freshLevel(areaId: number, id: string): Promise<LevelEdit[]>;
  /** The ground of a room, flattened to one height or with the ground of another room, as the build makes it. */
  groundPreview(areaId: number, flatten?: number, ground?: LookEdit['ground']): Promise<SceneBatch[]>;
  /** The sky of a room. */
  skyPreview(areaId: number): Promise<SceneBatch[]>;
  /** Mix rooms by a code of the randomizer (`onProgress` tells how far it is). Rooms that cannot be mixed are left out. `order`: with the order of the levels. */
  randomize(code: string, areas: number[], order: boolean): Promise<MixResult>;
  /** Rooms that can become random levels. */
  landRooms(): Promise<number[]>;
  /** Rooms that have to keep their land, but can get new colours along with a random game. */
  colourRooms(): Promise<number[]>;
  styleColours(): Promise<StyleColours[]>;
  /** Make rooms anew by the code of a random level (`onProgress` tells how far it is). */
  randomLand(code: string, areas: number[]): Promise<LandResult>;
  /** Let `randomLand` stop after the room it is making. */
  stopLand(): void;
  roomUsage(areaId: number, edits: LevelEdit[]): Promise<RoomUsage>;
  /** Collision overlay for a room with the given (unbuilt) edits applied. */
  previewCollision(areaId: number, edits: LevelEdit[]): Promise<CollisionBatch[]>;
  /** One scenery piece's mesh at the origin (with its own rotation), for previews of copies. */
  scenePiece(areaId: number, instance: number): Promise<SceneBatch[]>;
  /** An object or enemy of a room as it stands in the game, around its place and looking along -Z. */
  objectModel(areaId: number, model: ModelId): Promise<SceneBatch[]>;
  exportTexture(areaId: number, index: number): Promise<BuildOutcome>;
  replaceTexture(areaId: number, index: number): Promise<BuildOutcome>;
  revertTexture(areaId: number, index: number): Promise<BuildOutcome>;
  build(): Promise<BuildOutcome>;
  play(cue: string): Promise<BuildOutcome>;
  /** Show a built game in Finder / Explorer. */
  reveal(file: string): Promise<void>;
  onMenu(handler: (cmd: MenuCommand) => void): () => void;
  onProgress(handler: (label: string, fraction: number) => void): () => void;
}

declare global {
  interface Window {
    aee: EditorApi;
  }
}
