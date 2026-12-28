import { create } from 'zustand';
import { pieceBottom } from './pieceBottom';
import { toGameChars } from '@aee/core/src/formats/gameText';
import { DEFAULT_NEAR, type Motion, motionFromWay, onCircle, type PathMotion } from '@aee/core/src/game/motion';
import { BAR_LENGTH, type BarLook, barSpan } from '@aee/core/src/game/bars';
import { isGameEdit, isOriginalOrder, LEVEL_ORDER } from '@aee/core/src/game/levelOrder';
import { type LandTool, redraw } from '@aee/core/src/land/draw';
import type { LandEdit as CoreLand } from '@aee/core/src/land/build';
import type { LandPlan } from '@aee/core/src/land/plan';
import type { LevelEdit as CoreEdit } from '@aee/core/src/project/levelEdits';
import type {
  AddBarEdit, AddHintEdit, AddItemEdit, AddMonkeyEdit, MonkeyDress, MonkeyTemper, MonkeyTrait, AddObjectEdit, AddSceneryEdit, AddVolumeEdit, AreaScene, BuildOutcome, HintEdit, HintInfo, HintRobotKind, LandEdit, LandResult, MotionEdit, OrderEdit, LevelEdit, LoadedGame, LookEdit, MarkerKind, ModelId, MonkeyEdit, MonkeyModelId, PositionEdit, ProjectInfo, AreaSummary, RoomAssets, RoomUsage, SceneBatch, ObjectTypeInfo, SceneMarker,
  StageEdit, StageSummary, SurfaceName, TerrainEdit, TextureInfo, Vec3, MixResult } from '@shared/api';

type AddKind = 'item' | 'monkey' | 'object' | 'scenery' | 'volume' | 'hint' | 'bar';
type RemoveKind = 'item' | 'monkey' | 'object' | 'volume' | 'instance';
type AddEdit = Extract<LevelEdit, { type: 'add' }>;
export type Edits = Record<string, LevelEdit>;

const addKey = (area: number, kind: AddKind, id: string) => `add:${area}:${kind}:${id}`;
const hintKey = (area: number, index: number) => `hint:${area}:hint:${index}`;
const monkeyKey = (area: number, index: number) => `monkey:${area}:monkey:${index}`;
const removeKey = (area: number, kind: RemoveKind, index: number) => `remove:${area}:${kind}:${index}`;
export const editKey = (area: number, m: Pick<SceneMarker, 'target'>) => `position:${area}:${m.target.kind}:${m.target.index}`;
export const lookKey = (area: number) => `look:${area}`;
/** The style whose colours a room has. New land has its own. */
export const coloursIn = (edits: Edits, area: number | null): string | undefined => (area === null || landIn(edits, area) ? undefined : (edits[lookKey(area)] as LookEdit | undefined)?.colours);
const landKey = (area: number) => `land:${area}`;
/** The new land of a room, if it has become a random level. */
export const landIn = (edits: Edits, area: number | null): LandEdit | undefined => (area === null ? undefined : edits[landKey(area)] as LandEdit | undefined);
/** Preview meshes are kept per room and piece. */
const motionKey = (area: number, piece: number) => `motion:${area}:instance:${piece}`;
export const pieceKey = (area: number, piece: ModelId) => `${area}:${piece}`;
/** Same keying as the core library (one entry per edited target). */
export const keyOf = (e: LevelEdit) =>
  e.type === 'terrain' ? `terrain:${e.area}` : e.type === 'look' ? lookKey(e.area) : e.type === 'land' ? landKey(e.area) : e.type === 'stage' ? `stage:${e.stage}` : e.type === 'order' ? 'order'
    : e.type === 'add' ? addKey(e.area, e.kind, e.id) : e.type === 'remove' ? removeKey(e.area, e.kind, e.index) : e.type === 'hint' ? hintKey(e.area, e.index) : e.type === 'monkey' ? monkeyKey(e.area, e.index) : e.type === 'motion' ? motionKey(e.area, e.index)
      : `position:${e.area}:${e.kind}:${e.index}`;

/** What a marker of each kind is called when added to, or removed from, the project. */
const ADD_KIND: Partial<Record<MarkerKind, AddKind>> = { item: 'item', monkey: 'monkey', object: 'object', geometry: 'scenery', volume: 'volume', hint: 'hint', bar: 'bar' };
const REMOVE_KIND: Partial<Record<MarkerKind, RemoveKind>> = { item: 'item', monkey: 'monkey', object: 'object', geometry: 'instance', volume: 'volume', hint: 'volume', bar: 'volume' };
const originalIndex = (m: SceneMarker) => (m.kind === 'monkey' ? m.monkeyRow ?? -1 : m.target.index);
const newMarkerId = (kind: AddKind, id: string) => `${kind}-new-${id}`;

/** What a click in the level places: a pickup type id, a monkey, an object type, a scenery copy (`from` another room), a bar or a box. */
export type Placing = number | 'monkey' | { object: number; from?: number } | { scenery: number; from?: number } | { box: SurfaceName } | { bar: BarLook } | { hint: HintRobotKind } | null;
const placingField = <K extends string, V>(p: Placing, k: K): V | null => (p !== null && typeof p === 'object' && k in p ? (p as unknown as Record<K, V>)[k] : null);
export const placingBox = (p: Placing) => placingField<'box', SurfaceName>(p, 'box');
export const placingBar = (p: Placing) => placingField<'bar', BarLook>(p, 'bar');
export const placingHint = (p: Placing) => placingField<'hint', HintRobotKind>(p, 'hint');
export const placingObject = (p: Placing) => placingField<'object', number>(p, 'object');
export const placingScenery = (p: Placing) => placingField<'scenery', number>(p, 'scenery');
export const placingFrom = (p: Placing) => placingField<'from', number>(p, 'from') ?? undefined;

/** The model that shows a marker's thing. */
export const modelOf = (m: Pick<SceneMarker, 'look' | 'hint' | 'itemType' | 'objectType'>): ModelId | undefined =>
  m.look ?? (m.hint ? `robot-${m.hint.robot}` : m.itemType !== undefined ? `pickup${m.itemType}` : m.objectType);

/** What is needed to draw the thing that is being placed, like the marker it will have. */
export function placedThing(p: Placing, scene: AreaScene | null, type?: ObjectTypeInfo): Pick<SceneMarker, 'look' | 'hint' | 'itemType' | 'objectType' | 'facing'> {
  if (typeof p === 'number') return { itemType: p };
  if (p === 'monkey') return { look: newMonkeyLook(scene), facing: scene?.markers.find((m) => m.kind === 'monkey')?.facing };
  const hint = placingHint(p), object = placingObject(p);
  return hint !== null ? { hint: { robot: hint, angle: 0, pages: [] } } : object !== null ? { objectType: object, facing: type?.facing } : {};
}

/** How far above a clicked surface a new pickup floats, in game units. */
const PICKUP_HOVER = 128;
/** A new bar, and how far above the clicked ground it hangs: Spike reaches it with one jump. */
export const NEW_BAR = { length: 1024, turn: 0 } as const;
const BAR_HEIGHT = 448;

/** Messages from the main process arrive wrapped in Electron's own wording. */
export const errorText = (e: unknown) => String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '');

/** A new monkey is a copy of the room's first one. */
export const newMonkeyLook = (scene: AreaScene | null): MonkeyModelId => (scene?.markers.find((m) => m.kind === 'monkey')?.look as MonkeyModelId | undefined) ?? 'monkey0';

/** A monkey as `own`, dressed as chosen. Nothing changes where monkeys have only one look. */
function dressed(own: Pick<SceneMarker, 'look' | 'dress'>, e: MonkeyDress, game: LoadedGame | null): Pick<SceneMarker, 'look' | 'dress'> {
  if (!own.dress || (!e.clothes && !e.gear && !e.temper)) return { look: own.look, dress: own.dress };
  const usual = e.clothes ? game?.monkeyClothes.find((c) => c.id === e.clothes) : undefined;
  const clothes = e.clothes ?? own.dress.clothes, gear = e.gear ?? usual?.gear ?? own.dress.gear, temper = { ...(usual?.temper ?? own.dress.temper), ...e.temper };
  return { look: e.clothes || e.gear ? `${own.look as `monkey${number}`}/${clothes}/${gear.join('+')}` : own.look, dress: { clothes, gear, temper } };
}

/** The changes to a monkey's temper that differ from what goes with it anyway. */
function ownTemper(own: Pick<SceneMarker, 'look' | 'dress'>, e: MonkeyDress, game: LoadedGame | null): Partial<MonkeyTemper> | undefined {
  const usual = dressed(own, { clothes: e.clothes }, game).dress?.temper;
  const left = Object.entries(e.temper ?? {}).filter(([t, n]) => n !== usual?.[t as MonkeyTrait]);
  return left.length ? Object.fromEntries(left) : undefined;
}

/** Where a monkey path point is now: moved by the user, or put on the ground of a fresh level. */
export function nodePos(edits: Edits, area: number, nodes: Vec3[], i: number): Vec3 | undefined {
  const moved = edits[`position:${area}:monkeyNode:${i}`] as PositionEdit | undefined;
  if (moved) return moved.pos;
  const n = nodes[i];
  const t = edits[`terrain:${area}`] as TerrainEdit | undefined;
  const ground = t?.flatten ?? t?.floor;
  return n && ground !== undefined ? [n[0], ground, n[2]] : n;
}

/** Index of the path point closest to `p` (horizontal distance, then height), skipping `taken`. */
export function nearestNode(edits: Edits, area: number, nodes: Vec3[], p: Vec3, taken?: Set<number>): number {
  let best = -1, bestD = Infinity;
  nodes.forEach((_, i) => {
    if (taken?.has(i)) return;
    const n = nodePos(edits, area, nodes, i)!;
    const d = (n[0] - p[0]) ** 2 + (n[2] - p[2]) ** 2 + ((n[1] - p[1]) ** 2) / 4;
    if (d < bestD) { bestD = d; best = i; }
  });
  return best;
}

/** `land`: drawing hills, water and walls of new land. */
export type Tool = 'select' | 'move' | 'land';

/** Tabs of the library at the bottom of the window. */
export const ASSET_TABS = [
  { key: 'things', label: 'Monkeys & Pickups' },
  { key: 'objects', label: 'Objects' },
  { key: 'platforms', label: 'Platforms & Scenery' },
  { key: 'look', label: 'Sky & Ground' },
  { key: 'boxes', label: 'Boxes & Bars' },
  { key: 'textures', label: 'Textures' },
] as const;
export type AssetTab = (typeof ASSET_TABS)[number]['key'];

export const LAYERS = [
  { key: 'terrain', label: 'Level geometry' },
  { key: 'collision', label: 'Collision' },
  { key: 'boxes', label: 'Added boxes & invisible bars' },
  { key: 'objects', label: 'Objects' },
  { key: 'monkeys', label: 'Monkeys' },
  { key: 'collectibles', label: 'Pickups' },
  { key: 'triggers', label: 'Exits' },
  { key: 'spawns', label: 'Player starts' },
  { key: 'paths', label: 'Monkey paths' },
  { key: 'moves', label: 'Movements' },
  { key: 'sky', label: 'Sky' },
] as const;
export type LayerKey = (typeof LAYERS)[number]['key'];

/** A reversible edit. Every change to level data goes through one of these. */
export interface Command {
  label: string;
  /** Room it changes; undoing it elsewhere goes there first. */
  area?: number;
  apply(): void;
  revert(): void;
}

interface EditorState {
  game: LoadedGame | null;
  loading: { label: string; fraction: number } | null;
  error: string | null;
  areaId: number | null;
  scene: AreaScene | null;
  selection: string | null;
  focusTick: number;
  tool: Tool;
  snap: boolean;
  gridSize: number;
  advanced: boolean;
  layers: Record<LayerKey, boolean>;
  undoStack: Command[];
  redoStack: Command[];
  project: ProjectInfo | null;
  edits: Edits;
  /** Size and validity of the current room with its edits. */
  usage: RoomUsage | null;
  saveFailed: boolean;
  toast: (BuildOutcome & { at: number }) | null;
  building: boolean;
  placing: Placing;
  assetTab: AssetTab;
  textures: TextureInfo[] | null;
  selectedTexture: number | null;
  textureBusy: boolean;
  /** Preview meshes of scenery pieces, by `pieceKey`. */
  pieces: Record<string, SceneBatch[]>;
  /** Models of objects and monkeys, by `pieceKey`. */
  models: Record<string, SceneBatch[]>;
  /** Room whose things the library shows (null = the open one). */
  libraryArea: number | null;
  /** That room as it is in the original game. */
  library: AreaScene | null;
  /** What was read about other rooms so far. */
  assets: Record<number, RoomAssets>;
  /** Objects from other levels that work in the open room. */
  visitors: { type: number; from: number }[];

  setGame(g: LoadedGame | null): void;
  /** Switch to a project (its edits replace the current ones). */
  setProject(p: ProjectInfo | null): void;
  changeProject(how: 'new' | 'open'): Promise<void>;
  /** Current position of a marker, including unbuilt edits. */
  markerPos(m: SceneMarker): Vec3;
  /** Move a marker as an undoable command (autosaved to the project). */
  moveMarker(m: SceneMarker, to: Vec3): void;
  /** The same while it is being dragged: shown at once, but not a change yet. */
  dragMarker(m: SceneMarker, to: Vec3): void;
  dragBox(id: string, pos: Vec3, size: Vec3): void;
  dragBar(id: string, pos: Vec3, length: number): void;
  /** End a drag: keep where it is as one undoable step, or put it back. */
  endDrag(keep: boolean): void;
  setPlacing(p: Placing): void;
  /** Place what is being placed at a point of the level. Returns false when nothing is being placed. */
  placeAt(point: Vec3, keepPlacing: boolean): boolean;
  /** Add a new pickup. Returns false if the room is full (the user is told). */
  addItem(itemType: number, pos: Vec3): boolean;
  /** Add a monkey spawning at the path point nearest `pos`. */
  addMonkey(pos: Vec3, like?: Partial<Pick<AddMonkeyEdit, 'name' | 'description' | 'clothes' | 'gear' | 'temper'>>): boolean;
  /** Add an object, of a type in this room or in room `from`. */
  addObject(objectType: number, pos: Vec3, from?: number): boolean;
  /** Add an invisible collision box with its bottom at `pos`. */
  addBox(surface: SurfaceName, pos: Vec3, size?: Vec3, motion?: Motion): boolean;
  /** Add a bar to hang from; `pos` is its middle. */
  addBar(pos: Vec3, bar: Pick<AddBarEdit, 'length' | 'turn' | 'look' | 'motion'>): boolean;
  /** Add a copy of a scenery piece; solid pieces bring their collision volume, and what moves in the game goes on moving (`motion` null: not). */
  addScenery(template: number, pos: Vec3, turn?: number, solid?: boolean, from?: number, motion?: Motion | null): boolean;
  /** Add a hint robot. */
  addHint(pos: Vec3, info?: Partial<HintInfo>): boolean;
  /** Change what a hint robot does or says. */
  setHint(m: SceneMarker, to: Partial<HintInfo>, label?: string): void;
  /** Give an original hint robot its own text, kind and direction back. */
  /** Give an original hint robot or monkey back what it was in the game. */
  restore(m: SceneMarker): void;
  /** Let something move by itself; undefined = as it did in the original, or not at all. */
  setMotion(m: SceneMarker, motion: Motion | undefined, label?: string): void;
  /** Put copies of something that goes round on its circle, so that there are `count` at equal distances. */
  shareCircle(m: SceneMarker, count: number): void;
  /** Drag one of the places it goes to (`null`: the middle of its circle), `to` in the level. */
  dragStop(m: SceneMarker, stop: number | null, to: Vec3): void;
  setBox(id: string, change: { size?: Vec3; surface?: SurfaceName }, label?: string): void;
  setBar(id: string, change: Partial<Pick<AddBarEdit, 'length' | 'turn' | 'look'>>, label?: string): void;
  setMonkeyText(m: SceneMarker, field: 'name' | 'description', text: string): void;
  /** Change the clothes or the gear of a monkey. */
  dressMonkey(m: SceneMarker, dress: MonkeyDress): void;
  /** Make a scenery copy firm, or something to walk through. */
  setSolid(id: string, on: boolean): void;
  /** Turn the selected scenery copy, box or hint robot by a quarter turn, a bar by half of that. */
  turnSelection(): void;
  /** Turn a scenery copy by a quarter turn. */
  turnScenery(id: string): void;
  /** Clear the room to a blank, playable base (one undoable step). */
  freshLevel(): Promise<void>;
  orderOpen: boolean;
  setOrderOpen(open: boolean): void;
  /** Put the levels in another order: stage numbers, one for each place. */
  setOrder(order: number[], label: string): void;
  mixOpen: boolean;
  setMixOpen(open: boolean): void;
  /** Mix rooms by a code as one undoable step. It takes the place of an earlier mix; rooms changed by hand stay. */
  /** `whole`: the whole game, with the order of the levels. */
  randomize(code: string, areas: number[], whole: boolean): Promise<MixResult | null>;
  /** Give all rooms the original things back that the randomizer changed. */
  unmix(): void;
  /** Window for random levels: for one level, or for the whole game. */
  /** `draw`: to begin with empty land, for drawing. */
  landOpen: 'level' | 'game' | 'draw' | null;
  setLandOpen(open: 'level' | 'game' | 'draw' | null): void;
  /** Turn rooms into random levels by a code, as one undoable step. What was changed in them before goes. */
  randomLand(code: string, areas: number[], name?: string): Promise<LandResult | null>;
  /** Give rooms their original land back, without what was put on the new one. */
  takeLandOut(areas: number[]): void;
  /** True when this room has been cleared with Create Fresh Level. */
  isFresh(): boolean;
  loadPiece(template: number, from?: number): void;
  loadModel(model: ModelId, from?: number): void;
  /** Show the things of another room in the library. */
  setLibrary(areaId: number | null): void;
  loadAssets(areaId: number): void;
  /** Sky or ground from another room; undefined gives the room its own back. */
  setLook(change: Partial<Pick<LookEdit, 'sky' | 'ground' | 'colours'>>): void;
  setAssetTab(t: AssetTab): void;
  selectTexture(i: number | null): void;
  refreshTextures(): Promise<void>;
  /** Re-fetch the room's scene (after a texture change) keeping the selection. */
  reloadScene(): Promise<void>;
  textureAction(action: 'export' | 'replace' | 'revert', index: number): Promise<void>;
  /** Delete the selection. Returns a message when it could not be deleted. */
  deleteSelection(): string | null;
  duplicateSelection(): string | null;
  /** Select the next (or previous) thing of the same kind and look at it. */
  stepSelection(by: 1 | -1): void;
  /** Current clear requirement of a stage, including unbuilt edits. */
  stageRequired(stage: number): number | undefined;
  setStageRequired(stage: number, required: number): void;
  /** A new name for a level on the game's own screens; empty = the original one again. */
  setLevelName(stage: number, name: string): void;
  setToast(t: BuildOutcome | null): void;
  notify(message: string, ok?: boolean): void;
  buildGame(play: boolean): Promise<void>;
  setLoading(l: EditorState['loading']): void;
  setError(e: string | null): void;
  selectArea(id: number): Promise<void>;
  select(id: string | null): void;
  focus(): void;
  setTool(t: Tool): void;
  /** What the pencil for land does, and how wide it is. */
  landTool: LandTool;
  landSize: number;
  setPencil(to: { tool?: LandTool; size?: number }): void;
  /** Put land that was drawn on into the project, with everything that stands on it. */
  drawLand(before: LandPlan, after: LandPlan): void;
  toggleSnap(): void;
  setGridSize(n: number): void;
  setAdvanced(on: boolean): void;
  toggleLayer(k: LayerKey): void;
  run(c: Command): void;
  undo(): void;
  redo(): void;
}

export const HINT_NAME: Record<HintRobotKind, string> = { hint: 'Hint robot', tip: 'Secret tip robot', gift: 'Cookie robot' };

const SURFACE_LABEL: Record<SurfaceName, string> = { solid: 'solid', slippery: 'slippery', damage: 'damaging', pit: 'pit' };

/** The marker for something added in this project. */
function addedMarker(e: AddEdit, { scene, edits, game, assets }: Room & { scene: AreaScene }): SceneMarker {
  const base = { id: newMarkerId(e.kind, e.id), addId: e.id, props: { Status: 'New in this project' } as SceneMarker['props'], advanced: {} as SceneMarker['advanced'] };
  switch (e.kind) {
    case 'volume':
      return { ...base, kind: 'volume', target: { kind: 'volume', index: -1 }, size: e.size, surface: e.surface, ...inWords(e.motion), canFall: true, canPush: true, label: e.id.startsWith('fresh-floor-') ? 'Floor' : `New ${SURFACE_LABEL[e.surface]} box`, pos: e.pos };
    case 'bar':
      return { ...base, kind: 'bar', target: { kind: 'volume', index: -1 }, bar: { length: e.length, turn: e.turn, look: e.look }, ...inWords(e.motion), label: 'New bar', pos: e.pos };
    case 'hint':
      return { ...base, kind: 'hint', target: { kind: 'volume', index: -1 }, hint: { robot: e.robot, angle: e.angle, pages: e.pages }, label: HINT_NAME[e.robot], pos: e.pos };
    case 'scenery': {
      const original = e.from === undefined ? scene.markers.find((m) => m.kind === 'geometry' && !m.addId && m.target.index === e.template) : assets[e.from]?.pieces.find((p) => p.index === e.template);
      const ownShape = !!original?.solid;
      return {
        ...base, ...inWords(e.motion), canFall: !!original?.canFall, canPush: !!original?.canPush && e.collision, ...(e.from === undefined ? {} : { from: e.from }), kind: 'geometry', target: { kind: 'instance', index: -1 }, template: e.template, solid: e.collision, ownShape, label: e.from === undefined ? `Copy of scenery piece ${e.template + 1}` : `Scenery from ${stageLabel(game, e.from)}`, pos: e.pos,
        props: { ...base.props, ...(e.from === undefined ? {} : { From: `${roomLabel(game, e.from)}, piece ${e.template + 1}` }), Collision: e.collision ? 'Solid' : 'None (you can walk through it)' }, advanced: { 'Copied from': e.template + 1 },
      };
    }
    case 'object': {
      const t = game?.objectTypes.find((x) => x.id === e.objectType);
      // The build gives a copy its own route, moved along with it.
      const original = scene.markers.find((m) => m.kind === 'object' && !m.addId && m.objectType === e.objectType)
        ?? (e.from === undefined ? undefined : assets[e.from]?.objects.find((o) => o.type === e.objectType));
      const route = original?.route?.map((p) => p.map((c, k) => c + e.pos[k] - original.pos[k]) as Vec3);
      return {
        ...base, ...(e.from === undefined ? {} : { from: e.from }), kind: 'object', target: { kind: 'object', index: -1 }, objectType: e.objectType, label: t?.name ?? `Object (type ${e.objectType})`, pos: e.pos, facing: t?.facing, up: t?.up, ...(route ? { route } : {}),
        props: { ...base.props, ...(e.from === undefined ? {} : { From: roomLabel(game, e.from) }), Kind: t?.category ?? 'unknown', ...(route ? { Route: `${route.length} points` } : {}) }, advanced: { 'Object type': hex(e.objectType) },
      };
    }
    case 'monkey': {
      const first = scene.markers.find((m) => m.kind === 'monkey');
      return { ...base, kind: 'monkey', target: { kind: 'monkeyNode', index: e.node }, label: e.name || 'New monkey', text: { name: e.name, description: e.description }, ...dressed({ look: newMonkeyLook(scene), dress: first?.dress }, e, game), facing: first?.facing, pos: nodePos(edits, scene.areaId, scene.navNodes, e.node) ?? [0, 0, 0], advanced: { 'Nav node': e.node } };
    }
    case 'item': {
      const t = game?.itemTypes.find((x) => x.id === e.itemType);
      return { ...base, kind: 'item', target: { kind: 'item', index: -1 }, itemType: e.itemType, label: t?.name ?? `Pickup (type ${e.itemType})`, pos: e.pos, advanced: { 'Item type': e.itemType } };
    }
  }
}

/** What the things in a room depend on. */
type Room = Pick<EditorState, 'scene' | 'edits' | 'game' | 'assets'>;

/** The path point for a new monkey near `p`: a free one if there is any, so monkeys do not start inside each other. `self`: the one that moves. */
function monkeyNode(s: Room, p: Vec3, self?: string): number {
  if (!s.scene) return -1;
  const { areaId, navNodes } = s.scene;
  const taken = new Set(effectiveMarkers(s).filter((m) => m.kind === 'monkey' && !(self && m.addId === self)).map((m) => m.target.index));
  const free = nearestNode(s.edits, areaId, navNodes, p, taken);
  return free >= 0 ? free : nearestNode(s.edits, areaId, navNodes, p);
}
let lastMarkers: (Room & { out: SceneMarker[] }) | null = null;
/**
 * Markers of the current room with project edits applied: removed things are
 * dropped and things added in this project are appended.
 */
export function effectiveMarkers({ scene, edits, game, assets }: Room): SceneMarker[] {
  if (!scene) return NO_MARKERS;
  // Many parts of the window ask for the same answer after each change.
  if (lastMarkers?.scene === scene && lastMarkers.edits === edits && lastMarkers.game === game && lastMarkers.assets === assets) return lastMarkers.out;
  const area = scene.areaId;
  const out = scene.markers.filter((m) => {
    const kind = REMOVE_KIND[m.kind];
    // A monkey with a new starting place has only that one.
    if (m.kind === 'monkey' && m.alternative && (edits[monkeyKey(area, originalIndex(m))] as MonkeyEdit | undefined)?.node !== undefined) return false;
    return !kind || !edits[removeKey(area, kind, originalIndex(m))];
  }).map((m) => {
    if (m.kind === 'monkey') {
      const e = edits[monkeyKey(area, originalIndex(m))] as MonkeyEdit | undefined;
      if (!e) return m;
      const text = m.text && { name: e.name ?? m.text.name, description: e.description ?? m.text.description };
      const at = e.node === undefined ? undefined : nodePos(edits, area, scene.navNodes, e.node);
      const place = at && { target: { kind: 'monkeyNode' as const, index: e.node! }, pos: at, props: {}, alternative: undefined, advanced: { ...m.advanced, 'Nav node': e.node! } };
      return { ...m, ...dressed(m, e, game), ...(text ? { text, label: text.name || m.label } : {}), ...place };
    }
    if (m.kind === 'geometry') {
      const e = edits[motionKey(area, m.target.index)] as MotionEdit | undefined;
      return e ? { ...m, own: undefined, moves: undefined, ...inWords(e.motion) } : m;
    }
    if (!m.hint) return m;
    const { robot, angle, pages } = { ...m.hint, ...(edits[hintKey(area, m.target.index)] as HintEdit | undefined) };
    return { ...m, hint: { robot, angle, pages }, label: HINT_NAME[robot] };
  });
  for (const e of Object.values(edits)) if (e.type === 'add' && e.area === area) out.push(addedMarker(e, { scene, edits, game, assets }));
  lastMarkers = { scene, edits, game, assets, out };
  return out;
}
const NO_MARKERS: SceneMarker[] = [];

export function useMarkers(): SceneMarker[] {
  return useEditor(effectiveMarkers);
}

/** Where something ends up when it is dropped on a point of the level. */
export function placementAt(s: Pick<EditorState, 'snap' | 'gridSize' | 'scene' | 'library' | 'edits' | 'game' | 'assets'>, p: Placing, point: Vec3): Vec3 {
  const step = s.snap ? s.gridSize / 4 : 1;
  const q = (v: number) => Math.round(v / step) * step;
  const at: Vec3 = [q(point[0]), Math.round(point[1]), q(point[2])];
  if (typeof p === 'number') return [at[0], at[1] - PICKUP_HOVER, at[2]];
  if (p === 'monkey') {
    return (s.scene && nodePos(s.edits, s.scene.areaId, s.scene.navNodes, monkeyNode(s, point))) ?? at;
  }
  if (placingBar(p) !== null) return [at[0], at[1] - BAR_HEIGHT, at[2]];
  const piece = placingScenery(p), from = placingFrom(p);
  const room = from === undefined ? s.scene : s.library?.areaId === from ? s.library : from === s.scene?.areaId ? s.scene : null;
  // Stand it on the spot, also when its own middle is higher up.
  return piece !== null && room ? [at[0], at[1] - pieceBottom(room, piece), at[2]] : at;
}

/** A stage's monkey total including monkeys added/removed in this project. */
export function stageMonkeys(game: LoadedGame | null, edits: Edits, stage: number): number {
  const st = game?.stages.find((s) => s.stageNumber === stage);
  if (!st) return 0;
  // The whole of a level can hold more than its rooms: those are counted as they are.
  return st.areas.reduce((n, a) => n + roomMonkeys(a, edits) - a.monkeys, st.monkeys);
}

/** A room's monkeys including those added and removed. New land keeps one of the room's own; the others are added to it. */
export function roomMonkeys(a: Pick<AreaSummary, 'id' | 'monkeys'>, edits: Edits): number {
  let n = landIn(edits, a.id) ? Math.min(1, a.monkeys) : a.monkeys;
  for (const e of Object.values(edits)) if ((e.type === 'add' || e.type === 'remove') && e.kind === 'monkey' && e.area === a.id) n += e.type === 'add' ? 1 : -1;
  return n;
}

/** Active (spawned) objects in the room after edits; the game has 16 slots. */
export const objectCount = (s: Room) => {
  const spawned = new Set((s.game?.objectTypes ?? []).filter((t) => t.spawned).map((t) => t.id));
  return effectiveMarkers(s).filter((m) => m.kind === 'object' && spawned.has(m.objectType ?? -1)).length;
};
/** The room already has as many of this type as the game can handle. */
export const noExtra = (s: Room, type: Pick<ObjectTypeInfo, 'id' | 'copy'>) => {
  const count = (markers: SceneMarker[]) => markers.filter((m) => m.kind === 'object' && m.objectType === type.id).length;
  return type.copy === 'noExtra' && count(effectiveMarkers(s)) >= count(s.scene?.markers ?? []);
};
export const itemCount = (s: Room) => effectiveMarkers(s).filter((m) => m.kind === 'item').length;
export const hintCount = (s: Room) => effectiveMarkers(s).filter((m) => m.kind === 'hint').length;
/** Monkeys in the room after edits (an original monkey can have several possible spawn points). */
export const monkeyCount = (s: Room) =>
  new Set(effectiveMarkers(s).filter((m) => m.kind === 'monkey').map((m) => (m.addId ? `new:${m.addId}` : `row:${m.monkeyRow}`))).size;

/** Number of things changed, as a person would count them (a fresh level is one change, and so is a random one). */
export function changeCount(edits: Edits): number {
  const all = Object.values(edits);
  const fresh = new Set(all.filter((e) => e.type === 'terrain').map((e) => (e as TerrainEdit).area));
  return new Set(all.map((e) => {
    if (isGameEdit(e)) return keyOf(e);
    if (e.type === 'land' || (e.made && landIn(edits, e.area))) return landKey(e.area);
    if (e.type === 'look' || (e.made && edits[lookKey(e.area)])) return lookKey(e.area);
    if (fresh.has(e.area) && (e.type !== 'add' || e.id.startsWith('fresh-floor-'))) return `fresh:${e.area}`;
    return e.type === 'add' || e.type === 'terrain' ? keyOf(e) : `${e.area}:${e.kind}:${e.index}`; // moved then deleted = one
  })).size;
}

const byHand = ({ mix: _, made: __, ...e }: LevelEdit): LevelEdit => e as LevelEdit;

/** The randomizer's code in a project, and how many of its changes are the randomizer's. */
export function mixOf(edits: Edits): { code: string; changes: number } | null {
  const mixed = Object.fromEntries(Object.entries(edits).filter(([, e]) => e.mix));
  const code = Object.values(mixed)[0]?.mix;
  return code ? { code, changes: changeCount(mixed) } : null;
}

/** The order of the levels, by stage number. */
export const orderOf = (edits: Edits): readonly number[] => (edits.order as OrderEdit | undefined)?.order ?? LEVEL_ORDER;
/** The randomizer leaves an order alone that was made by hand. */
export const orderByHand = (edits: Edits): boolean => !!edits.order && !edits.order.mix;

/** Rooms the randomizer leaves alone: changed by hand, or random levels. */
export const roomsByHand = (edits: Edits): Set<number> => new Set(Object.values(edits).flatMap((e) => (e.mix || isGameEdit(e) ? [] : [e.area])));

/** Rooms with changes of the user's own, which a random level would take the place of. */
export const roomsWithOwn = (edits: Edits): Set<number> => new Set(Object.values(edits).flatMap((e) => (e.mix || e.made || isGameEdit(e) ? [] : [e.area])));
/** Everything that changes a room, by key. */
const editsOf = (edits: Edits, areas: Iterable<number>) => { const of = new Set(areas); return Object.entries(edits).filter(([, e]) => !isGameEdit(e) && of.has(e.area)); };

/** What a level is called instead of its original name: by hand, or as a random level. */
export const newLevelName = (edits: Edits, st: StageSummary): string | undefined =>
  (st.title && (edits[`stage:${st.title.stage}`] as StageEdit | undefined)?.name) || st.areas.map((a) => landIn(edits, a.id)?.name).find(Boolean);

/** Name of the level a room belongs to. */
export function stageLabel(game: LoadedGame | null, areaId: number): string {
  const st = game?.stages.find((s) => s.areas.some((a) => a.id === areaId));
  return st ? st.name ?? `Stage ${st.stageNumber}` : 'another level';
}

/** "Molten Lava, Room 2", for messages. */
export function roomLabel(game: LoadedGame | null, areaId: number): string {
  const st = game?.stages.find((s) => s.areas.some((a) => a.id === areaId));
  const a = st?.areas.find((x) => x.id === areaId);
  if (!st || !a) return 'another room';
  return `${st.name ?? `Stage ${st.stageNumber}`}${st.areas.length > 1 ? `, Room ${a.room}` : ''}`;
}

/** How a movement is shown: exact ways of the game also in the editor's own words, if there are any for them. */
function inWords(motion: Motion | undefined): Pick<SceneMarker, 'motion' | 'own'> {
  if (motion?.how !== 'own') return motion ? { motion } : {};
  const { way, start, near } = motion, words = motionFromWay(way);
  return { own: motion, ...(words ? { motion: { ...words, ...(start ? { start } : {}), ...(near === undefined ? {} : { near }) } } : {}) };
}

/** What something does that is told to move in a way it did not before. */
export function firstMotion(how: Exclude<Motion['how'], 'own'>, solid: boolean): Motion {
  const start = solid ? { start: 'step' as const } : {};
  switch (how) {
    case 'path': return { how, stops: [[0, -768, 0]], back: 'same', speed: 700, wait: 1, ...start } satisfies PathMotion;
    case 'circle': return { how, centre: [768, 0, 0], plane: 'flat', time: 8 };
    case 'fall': return { how, ...(solid ? { start: 'step' } : { start: 'near', near: DEFAULT_NEAR }), delay: 0.7, back: 4000 };
    default: return { how };
  }
}

const NEW_TEXT: HintInfo['pages'] = [{ speaker: 'professor', text: 'Welcome to a brand new level!' }];

/** A room of which nothing has been read yet. */
const CLOSED = { scene: null, selection: null, placing: null, textures: null, selectedTexture: null, pieces: {}, models: {}, usage: null, visitors: [] } satisfies Partial<EditorState>;

let nextId = 0;
const newId = () => `${Date.now().toString(36)}${(nextId++).toString(36)}`;

/** The same piece of land, whatever was drawn on it. */
export const sameLand = (a: LandEdit, b: LandEdit) => a.area === b.area && a.seed === b.seed && a.theme === b.theme;
const DRAW = 'Draw land';

export const useEditor = create<EditorState>((set, get) => {
  /** Set or clear edit entries, and autosave. */
  const writeAll = (changes: Iterable<[string, LevelEdit | undefined]>) => {
    const edits = { ...get().edits };
    for (const [key, e] of changes) {
      if (e) edits[key] = e;
      else delete edits[key];
    }
    const area = get().areaId, land = landIn(edits, area), was = landIn(get().edits, area), other = area !== null && was !== land, colours = coloursIn(edits, area) !== coloursIn(get().edits, area);
    // Land that was only drawn on stays on screen until its new look is there.
    const drawn = other && land && was && sameLand(land, was) && get().scene?.areaId === area;
    // Other land is another room: nothing that was read about the old one holds.
    set({ edits, ...(drawn ? { textures: null, usage: null } : other ? { ...CLOSED, ...(!land && get().libraryArea === area ? { libraryArea: null, library: null } : {}) } : {}) });
    if (other) openRoom(area);
    else if (colours) get().reloadScene().catch((e) => get().notify(errorText(e), false));
    scheduleSave();
    scheduleUsage();
  };
  /** Read the room that is open, as it is with its new land if it has any. */
  const openRoom = async (area: number) => {
    const land = landIn(get().edits, area), colours = coloursIn(get().edits, area), still = () => get().areaId === area && landIn(get().edits, area) === land && coloursIn(get().edits, area) === colours;
    window.aee.visitors(area, land).then((visitors) => { if (still()) set({ visitors }); }, () => {});
    try {
      const scene = await window.aee.loadArea(area, land, colours);
      if (still()) set({ scene });
    } catch (e) {
      // What cannot be built is taken back at once.
      if (still() && get().scene && get().undoStack.at(-1)?.label === DRAW) {
        get().undo();
        set({ redoStack: get().redoStack.slice(0, -1) });
        return get().notify(errorText(e), false);
      }
      if (still()) set({ areaId: null });
      get().notify(`Could not open ${roomLabel(get().game, area)}: ${errorText(e)}`, false);
    }
  };
  /** Change one edit entry as an undoable step. */
  /** Rules and name of a stage stand in one edit; what is undefined goes back to the original. */
  const changeStage = (label: string, stage: number, next: Partial<StageEdit>) => {
    const key = `stage:${stage}`, { required, name } = { ...(get().edits[key] as StageEdit | undefined), ...next };
    change(label, key, required === undefined && name === undefined ? undefined : { type: 'stage', stage, ...(required === undefined ? {} : { required }), ...(name === undefined ? {} : { name }) });
  };
  const change = (label: string, key: string, to: LevelEdit | undefined, area = get().areaId ?? undefined) => {
    const before = get().edits[key];
    // What you change by hand is yours: the next mix leaves it alone.
    const after = to && byHand(to);
    get().run({ label, area, apply: () => writeAll([[key, after]]), revert: () => writeAll([[key, before]]) });
  };
  /** Add something new and select it, as an undoable step. */
  const add = (label: string, e: AddEdit) => {
    const key = keyOf(e), id = newMarkerId(e.kind, e.id);
    get().run({
      label, area: e.area,
      apply: () => { writeAll([[key, e]]); set({ selection: id }); },
      revert: () => { writeAll([[key, undefined]]); if (get().selection === id) set({ selection: null }); },
    });
    return true;
  };
  const refuse = (message: string) => { get().notify(message, false); return false; };
  const selected = () => effectiveMarkers(get()).find((m) => m.id === get().selection);
  /** The edit that puts a marker somewhere else. */
  const moved = (m: SceneMarker, to: Vec3): [string, LevelEdit] | null => {
    const { areaId: area, edits } = get();
    if (area === null) return null;
    if (!m.addId) return [editKey(area, m), { type: 'position', area, kind: m.target.kind, index: m.target.index, pos: to }];
    const key = addKey(area, ADD_KIND[m.kind]!, m.addId);
    const before = edits[key] as AddEdit | undefined;
    if (!before) return null;
    if (before.kind !== 'monkey') return [key, { ...before, pos: to }];
    // New monkeys spawn on a path point: snap to the nearest one that is free.
    const node = monkeyNode(get(), to, m.addId);
    return node >= 0 && node !== before.node ? [key, { ...before, node }] : null;
  };
  /** Dress or rename a monkey. An original one that ends up as it was in the game is no change at all. */
  const changeMonkey = (label: string, m: SceneMarker, to: Partial<Pick<MonkeyEdit, 'clothes' | 'gear' | 'temper' | 'name' | 'description'>>) => {
    const { areaId: area, edits, scene, game } = get();
    if (area === null) return;
    if (m.addId) {
      const key = addKey(area, 'monkey', m.addId), before = edits[key] as AddMonkeyEdit | undefined;
      if (!before) return;
      const next = { ...before, ...to, temper: { ...before.temper, ...to.temper } }, first = scene?.markers.find((x) => x.kind === 'monkey');
      const { temper: _, ...rest } = next, temper = first && ownTemper(first, next, game);
      change(label, key, { ...rest, ...(temper ? { temper } : {}) });
      return;
    }
    const index = originalIndex(m), key = monkeyKey(area, index), own = scene?.markers.find((x) => x.kind === 'monkey' && x.monkeyRow === index);
    if (!own) return;
    const next: MonkeyEdit = { type: 'monkey', area, kind: 'monkey', index, ...(edits[key] as MonkeyEdit | undefined), ...to };
    // Its own clothes come with its own temper, which differs a little from monkey to monkey.
    if (next.clothes === own.dress?.clothes) delete next.clothes;
    if (next.gear?.join() === dressed(own, { clothes: next.clothes }, game).dress?.gear.join()) delete next.gear;
    next.temper = ownTemper(own, { clothes: next.clothes, temper: { ...(edits[key] as MonkeyEdit | undefined)?.temper, ...to.temper } }, game);
    if (!next.temper) delete next.temper;
    if (next.name === own.text?.name) delete next.name;
    if (next.description === own.text?.description) delete next.description;
    const changed = next.clothes ?? next.gear ?? next.temper ?? next.name ?? next.description ?? next.node;
    change(label, key, changed === undefined ? undefined : next);
  };
  /** The edit that lets something move in a way. */
  const withMotion = (m: SceneMarker, motion: Motion | undefined): [string, LevelEdit | undefined] | null => {
    const { areaId: area, edits } = get();
    if (area === null) return null;
    if (!m.addId) return [motionKey(area, m.target.index), motion && { type: 'motion', area, kind: 'instance', index: m.target.index, motion }];
    const key = addKey(area, ADD_KIND[m.kind]!, m.addId), before = edits[key] as AddSceneryEdit | AddVolumeEdit | AddBarEdit | undefined;
    if (!before) return null;
    const { motion: _, ...rest } = before;
    return [key, motion && motion.how !== 'still' ? { ...rest, motion } : rest as AddSceneryEdit];
  };
  /** What is being dragged, and what it was before. */
  let drag: { label: string; key: string; before: LevelEdit | undefined } | null = null;
  const showDrag = (label: string, key: string, now: LevelEdit) => {
    drag ??= { label, key, before: get().edits[key] };
    if (drag.key === key) set({ edits: { ...get().edits, [key]: now } });
  };
  /** After undo/redo in another room, show that room and say what happened. */
  const showWhere = (c: Command, did: string) => {
    if (c.area === undefined || c.area === get().areaId) return;
    get().notify(`${did} “${c.label}” in ${roomLabel(get().game, c.area)}.`);
    get().selectArea(c.area);
  };

  return {
    game: null,
    loading: null,
    error: null,
    areaId: null,
    scene: null,
    selection: null,
    focusTick: 0,
    tool: 'select',
    snap: true,
    gridSize: 256,
    advanced: false,
    layers: Object.fromEntries(LAYERS.map((l) => [l.key, !['sky', 'collision', 'paths'].includes(l.key)])) as Record<LayerKey, boolean>,
    undoStack: [],
    redoStack: [],
    project: null,
    edits: {},
    usage: null,
    saveFailed: false,
    toast: null,
    building: false,
    placing: null,
    assetTab: 'things',
    textures: null,
    selectedTexture: null,
    textureBusy: false,
    pieces: {},
    models: {},
    libraryArea: null,
    library: null,
    assets: {},
    visitors: [],

    setProject(project) {
      set({
        project, edits: Object.fromEntries((project?.edits ?? []).map((e) => [keyOf(e), e])),
        undoStack: [], redoStack: [], selection: null, placing: null, saveFailed: false,
      });
      scheduleUsage();
    },
    async changeProject(how) {
      try {
        await flushSave();
        const p = await (how === 'new' ? window.aee.newProject() : window.aee.openProject());
        if (!p) return;
        get().setProject(p);
        // Each project has its own textures.
        const area = get().areaId;
        set(CLOSED);
        if (area !== null) await openRoom(area);
        if (get().assetTab === 'textures') await get().refreshTextures();
        get().notify(how === 'new' ? `Created “${p.name}”.` : `Opened “${p.name}”.`);
      } catch (e) {
        get().notify(errorText(e), false);
      }
    },
    markerPos(m) {
      const a = get().areaId, { edits, scene } = get();
      if (a === null) return m.pos;
      if (m.kind === 'monkey') return nodePos(edits, a, scene?.navNodes ?? [], m.target.index) ?? m.pos;
      if (m.addId) return m.pos; // already the edited position
      return (edits[editKey(a, m)] as PositionEdit | undefined)?.pos ?? m.pos;
    },
    moveMarker(m, to) {
      const c = moved(m, to);
      if (c) change(`Move ${m.label}`, ...c);
    },
    dragMarker(m, to) {
      const c = moved(m, to);
      if (c) showDrag(`Move ${m.label}`, ...c);
    },
    dragBox(id, pos, size) {
      const key = addKey(get().areaId ?? -1, 'volume', id);
      const before = get().edits[key] as AddVolumeEdit | undefined;
      if (before) showDrag('Change collision box', key, { ...before, pos, size });
    },
    dragBar(id, pos, length) {
      const key = addKey(get().areaId ?? -1, 'bar', id);
      const before = get().edits[key] as AddBarEdit | undefined;
      if (before) showDrag('Change bar', key, { ...before, pos, length });
    },
    endDrag(keep) {
      if (!drag) return;
      const { label, key, before } = drag, after = get().edits[key];
      drag = null;
      const edits = { ...get().edits };
      if (before) edits[key] = before; else delete edits[key];
      set({ edits });
      if (keep && JSON.stringify(after) !== JSON.stringify(before)) change(label, key, after);
    },
    setPlacing(placing) {
      set({ placing, ...(placing !== null && get().tool === 'land' ? { tool: 'select' as const } : {}) });
      const piece = placingScenery(placing);
      if (piece !== null) get().loadPiece(piece, placingFrom(placing));
      const model = modelOf(placedThing(placing, get().scene));
      if (model !== undefined) get().loadModel(model, placingFrom(placing));
    },
    placeAt(point, keepPlacing) {
      const p = get().placing;
      if (p === null) return false;
      const at = placementAt(get(), p, point);
      const placed = typeof p === 'number' ? get().addItem(p, at)
        : p === 'monkey' ? get().addMonkey(point)
        : 'object' in p ? get().addObject(p.object, at, p.from)
        : 'hint' in p ? get().addHint(at, { robot: p.hint })
        : 'scenery' in p ? get().addScenery(p.scenery, at, undefined, undefined, p.from)
        : 'bar' in p ? get().addBar(at, { ...NEW_BAR, look: p.bar })
        : get().addBox(p.box, at);
      if (placed && !keepPlacing) set({ placing: null });
      return true;
    },
    addItem(itemType, pos) {
      const { areaId: area, game } = get();
      if (area === null || !game) return false;
      if (itemCount(get()) >= game.maxItemsPerArea) return refuse(`A room can hold at most ${game.maxItemsPerArea} pickups. Delete one to make space.`);
      return add('Add pickup', { type: 'add', area, kind: 'item', id: newId(), itemType, pos });
    },
    addMonkey(pos, like) {
      const { areaId: area, game, scene, edits } = get();
      if (area === null || !game || !scene) return false;
      if (monkeyCount(get()) >= game.maxMonkeysPerArea) return refuse(`A room can hold at most ${game.maxMonkeysPerArea} monkeys. Delete one to make space.`);
      if (!monkeyCount(get())) return refuse('This room has no monkeys of its own, so there is nothing to base a new one on.');
      const node = monkeyNode(get(), pos);
      if (node < 0) return refuse('This room has no monkey paths, so monkeys cannot be placed here.');
      const n = Object.values(edits).filter((e) => e.type === 'add' && e.kind === 'monkey').length;
      const name = like?.name ?? `New Ape${n ? ` ${n + 1}` : ''}`;
      return add('Add monkey', { type: 'add', area, kind: 'monkey', id: newId(), node, name, description: like?.description ?? 'Made in the editor', ...(like?.clothes ? { clothes: like.clothes } : {}), ...(like?.gear ? { gear: like.gear } : {}), ...(like?.temper ? { temper: like.temper } : {}) });
    },
    addObject(objectType, pos, from) {
      const { areaId: area, game } = get();
      if (area === null || !game) return false;
      const type = game.objectTypes.find((t) => t.id === objectType);
      if (type && from === undefined && noExtra(get(), type)) return refuse(`This room cannot have another ${type.name.replace(/\s*\(.*\)$/, '').toLowerCase()}: one more than it came with can crash the game. You can move the original.`);
      const spawned = type?.spawned ?? true;
      if (spawned && objectCount(get()) >= game.maxObjectsPerArea) return refuse(`A room can have at most ${game.maxObjectsPerArea} active objects. Delete one to make space.`);
      return add('Add object', { type: 'add', area, kind: 'object', id: newId(), objectType, pos, ...(from === undefined || (from === area && !landIn(get().edits, area)) ? {} : { from }) });
    },
    addBox(surface, pos, size = [256, 256, 256], motion) {
      const area = get().areaId;
      return area !== null && add('Add collision box', { type: 'add', area, kind: 'volume', id: newId(), pos, size, surface, ...(motion ? { motion } : {}) });
    },
    addBar(pos, { length, turn, look, motion }) {
      const area = get().areaId;
      return area !== null && add('Add bar', { type: 'add', area, kind: 'bar', id: newId(), pos: pos.map(Math.round) as Vec3, length, turn: turn & 3, look, ...(motion ? { motion } : {}) });
    },
    addScenery(template, pos, turn, solid, from, motion) {
      const area = get().areaId;
      if (area === null) return false;
      // On new land, the room's own pieces come from the original room like those of any other.
      const own = from === undefined || (from === area && !landIn(get().edits, area));
      const t = own ? get().scene?.markers.find((m) => m.kind === 'geometry' && m.target.index === template) : get().assets[from]?.pieces.find((p) => p.index === template);
      get().loadPiece(template, from);
      return add('Add scenery', { type: 'add', area, kind: 'scenery', id: newId(), template, ...(own ? {} : { from }), pos, collision: solid ?? !!t?.solid, ...(turn ? { turn } : {}), ...(motion ?? (motion === undefined && (t?.own ?? t?.motion)) ? { motion: motion ?? t!.own ?? t!.motion! } : {}) });
    },
    addHint(pos, info) {
      const { areaId: area, game } = get();
      if (area === null || !game) return false;
      if (hintCount(get()) >= game.maxHintsPerArea) return refuse(`The game has places for ${game.maxHintsPerArea} hint robots in a room. Delete one to make space.`);
      return add('Add hint robot', { type: 'add', area, kind: 'hint', id: newId(), pos, angle: 0, ...info, robot: info?.robot ?? 'hint', pages: info?.pages?.length ? info.pages : info?.robot === 'gift' ? [] : NEW_TEXT });
    },
    setHint(m, to, label = 'Change hint robot') {
      const area = get().areaId;
      if (area === null || !m.hint) return;
      // A robot that starts to talk needs something to say.
      const talks = (to.robot ?? m.hint.robot) !== 'gift' && !(to.pages ?? m.hint.pages).length ? { pages: NEW_TEXT } : {};
      const next = { ...to, ...talks };
      if (m.addId) {
        const key = addKey(area, 'hint', m.addId);
        const before = get().edits[key] as AddHintEdit | undefined;
        if (before) change(label, key, { ...before, ...next });
      } else {
        const index = m.target.index, key = hintKey(area, index);
        change(label, key, { type: 'hint', area, kind: 'hint', index, ...(get().edits[key] as HintEdit | undefined), ...next });
      }
    },
    restore(m) {
      const area = get().areaId;
      if (area === null) return;
      if (m.kind === 'monkey') change('Restore monkey', monkeyKey(area, originalIndex(m)), undefined);
      else change('Restore hint robot', hintKey(area, m.target.index), undefined);
    },
    setBox(id, { size, surface }, label = 'Change collision box') {
      const area = get().areaId;
      const key = addKey(area ?? -1, 'volume', id);
      const before = get().edits[key] as AddVolumeEdit | undefined;
      if (!before) return;
      const clamped = size?.map((n) => Math.max(16, Math.min(16384, Math.round(n)))) as Vec3 | undefined;
      change(label, key, { ...before, ...(clamped ? { size: clamped } : {}), ...(surface ? { surface } : {}) });
    },
    setBar(id, to, label = 'Change bar') {
      const key = addKey(get().areaId ?? -1, 'bar', id), before = get().edits[key] as AddBarEdit | undefined;
      if (!before) return;
      const next = { ...before, ...to };
      change(label, key, { ...next, length: Math.max(BAR_LENGTH[0], Math.min(BAR_LENGTH[1], Math.round(next.length))) });
    },
    setMotion(m, motion, label = 'Change movement') {
      const c = withMotion(m, motion);
      if (c) change(label, ...c);
    },
    shareCircle(m, count) {
      const { areaId: area, edits } = get(), own = m.motion;
      const e = m.addId && area !== null ? edits[addKey(area, ADD_KIND[m.kind]!, m.addId)] as AddSceneryEdit | AddVolumeEdit | AddBarEdit : undefined;
      if (!e || area === null || own?.how !== 'circle') return;
      const copies = Array.from({ length: count - 1 }, (_, k): [string, LevelEdit] => {
        const off = onCircle(own, (k + 1) / count), copy = { ...e, id: newId(), pos: e.pos.map((c, i) => c + off[i]) as Vec3, motion: { ...own, centre: own.centre.map((c, i) => c - off[i]) as Vec3 } };
        return [keyOf(copy), byHand(copy)];
      });
      get().run({ label: `Put ${count} on the circle`, area, apply: () => writeAll(copies), revert: () => writeAll(copies.map(([key]) => [key, undefined])) });
    },
    dragStop(m, stop, to) {
      const own = m.motion, from = get().markerPos(m), at = to.map((c, k) => c - from[k]) as Vec3;
      if (own?.how === 'circle' && stop === null) {
        const centre: Vec3 = own.plane === 'flat' ? [at[0], 0, at[2]] : own.plane === 'x' ? [at[0], at[1], 0] : [0, at[1], at[2]];
        const c = withMotion(m, { ...own, centre });
        if (c?.[1]) showDrag('Change movement', c[0], c[1]);
      } else if (own?.how === 'path' && stop !== null) {
        const c = withMotion(m, { ...own, stops: own.stops.map((s, k) => (k === stop ? at : s)) });
        if (c?.[1]) showDrag('Change movement', c[0], c[1]);
      }
    },
    setMonkeyText(m, field, text) {
      const { game } = get();
      const max = field === 'name' ? game?.monkeyNameMax ?? 11 : game?.monkeyDescMax ?? 29;
      const clean = toGameChars(text).slice(0, max);
      if (m.text && clean !== m.text[field]) changeMonkey('Rename monkey', m, { [field]: clean });
    },
    dressMonkey(m, dress) {
      if (!m.dress || dress.clothes === m.dress.clothes) return;
      changeMonkey(dress.clothes ? 'Change clothes' : dress.temper ? 'Change temper' : 'Change gear', m, dress);
    },
    setSolid(id, on) {
      const area = get().areaId;
      const key = area === null ? '' : addKey(area, 'scenery', id);
      const before = get().edits[key] as AddSceneryEdit | undefined;
      if (!before) return;
      // Nobody can step on, or push, what is not solid.
      const { motion, ...rest } = before, steps = !on && motion && 'start' in motion && motion.start === 'step';
      const moves = !motion || (!on && motion.how === 'push') ? {} : { motion: steps ? { ...motion, start: 'near' as const, near: motion.near ?? DEFAULT_NEAR } : motion };
      change(on ? 'Make scenery solid' : 'Make scenery walk-through', key, { ...rest, collision: on, ...moves });
    },
    turnSelection() {
      const m = selected();
      if (m?.hint) get().setHint(m, { angle: (m.hint.angle + 1024) & 4095 }, 'Turn hint robot');
      else if (m?.kind === 'geometry' && m.addId) get().turnScenery(m.addId);
      else if (m?.bar && m.addId) get().setBar(m.addId, { turn: (m.bar.turn + 1) & 3 }, 'Rotate bar');
      else if (m?.kind === 'volume' && m.addId && m.size) get().setBox(m.addId, { size: [m.size[2], m.size[1], m.size[0]] }, 'Rotate collision box');
    },
    turnScenery(id) {
      const key = addKey(get().areaId ?? -1, 'scenery', id);
      const before = get().edits[key] as AddSceneryEdit | undefined;
      if (before) change('Rotate scenery', key, { ...before, turn: ((before.turn ?? 0) + 1) & 3 });
    },
    isFresh() {
      const area = get().areaId;
      return area !== null && !!get().edits[`terrain:${area}`];
    },
    orderOpen: false,
    setOrderOpen: (orderOpen) => set({ orderOpen }),
    setOrder(order, label) {
      const before = get().edits.order, after: LevelEdit | undefined = isOriginalOrder(order) ? undefined : { type: 'order', order };
      get().run({ label, apply: () => writeAll([['order', after]]), revert: () => writeAll([['order', before]]) });
    },
    mixOpen: false,
    setMixOpen: (mixOpen) => set({ mixOpen }),
    async randomize(code, areas, whole) {
      const project = get().project;
      try {
        const mine = roomsByHand(get().edits);
        const result = await window.aee.randomize(code, areas.filter((a) => !mine.has(a)), whole && !orderByHand(get().edits));
        // Another project may have been opened, or a room changed, in the meantime.
        if (get().project !== project) return null;
        const now = roomsByHand(get().edits);
        const old = Object.entries(get().edits).filter(([, e]) => e.mix && (isGameEdit(e) ? whole : !now.has(e.area)));
        const made = result.edits.filter((e) => (isGameEdit(e) ? !orderByHand(get().edits) : !now.has(e.area)));
        const after = new Map<string, LevelEdit | undefined>([...old.map(([k]) => [k, undefined] as const), ...made.map((e) => [keyOf(e), e] as const)]);
        const before = new Map([...after.keys()].map((k) => [k, get().edits[k]]));
        get().run({
          label: 'Randomize',
          apply: () => { writeAll(after); set({ selection: null }); },
          revert: () => { writeAll(before); set({ selection: null }); },
        });
        return result;
      } finally {
        set({ loading: null });
      }
    },
    unmix() {
      const { edits } = get();
      // A pickup or enemy that was changed by hand after the mix keeps standing for the original one.
      const mixed = Object.entries(edits).filter(([, e]) => {
        const stand = e.type === 'remove' && (e.kind === 'item' || e.kind === 'object') ? edits[addKey(e.area, e.kind, `mix-${e.kind[0]}${e.index}`)] : undefined;
        return e.mix && !(stand && !stand.mix);
      });
      if (!mixed.length) return;
      get().run({
        label: 'Take the mix out',
        apply: () => { writeAll(mixed.map(([k]) => [k, undefined])); set({ selection: null }); },
        revert: () => { writeAll(mixed); set({ selection: null }); },
      });
    },
    landOpen: null,
    setLandOpen: (landOpen) => set({ landOpen }),
    async randomLand(code, areas, name) {
      const project = get().project;
      try {
        const result = await window.aee.randomLand(code, areas);
        // Another project may have been opened in the meantime.
        if (get().project !== project) return null;
        if (!result.rooms.length && !result.recoloured.length) return result;
        const kept = result.recoloured.map((r) => ({ ...r, was: editsOf(get().edits, [r.area]) }));
        const colours = kept.flatMap(({ area, edits, was }) => {
          // What was changed by hand in rooms that keep their land stays, and has their free space; so do colours chosen by hand.
          const look = get().edits[lookKey(area)];
          if (look && !look.made && !look.mix) return [];
          return was.some(([k, e]) => !e.made && k !== lookKey(area)) ? edits.filter((e) => e.type === 'look').map(({ sky: _, ...e }: LookEdit) => e as LevelEdit) : edits;
        });
        const old = [...editsOf(get().edits, result.rooms.map((r) => r.area)), ...kept.flatMap((k) => k.was.filter(([, e]) => e.made))];
        const made = [...result.rooms.flatMap((r) => r.edits), ...colours].map((e) => (e.type === 'land' && name ? { ...e, name } : e));
        const after = new Map<string, LevelEdit | undefined>([...old.map(([k]) => [k, undefined] as const), ...made.map((e) => [keyOf(e), e] as const)]);
        const before = new Map([...after.keys()].map((k) => [k, get().edits[k]]));
        const rooms = [...result.rooms, ...result.recoloured].map((r) => r.area), here = get().areaId, stages = new Set(rooms.map((a) => get().game?.stages.find((s) => s.areas.some((q) => q.id === a))));
        get().run({
          label: stages.size > 1 ? 'Random game' : 'Random level', ...(stages.size > 1 ? {} : { area: here !== null && rooms.includes(here) ? here : rooms[0] }),
          apply: () => { writeAll(after); set({ selection: null }); },
          revert: () => { writeAll(before); set({ selection: null }); },
        });
        return result;
      } finally {
        set({ loading: null });
      }
    },
    drawLand(before, after) {
      const area = get().areaId, land = landIn(get().edits, area);
      if (area === null || !land) return;
      const own = Object.values(get().edits) as CoreEdit[], { land: next, moved } = redraw(land as CoreLand, before, after, own);
      const to = new Map<string, LevelEdit | undefined>([[landKey(area), byHand(next as LevelEdit)], ...moved.map(([was, now]) => [keyOf(was as LevelEdit), (now ?? undefined) as LevelEdit | undefined] as const)]);
      const from = new Map([...to.keys()].map((k) => [k, get().edits[k]]));
      get().run({ label: DRAW, area, apply: () => writeAll(to), revert: () => writeAll(from) });
      const gone = new Set(moved.filter(([, now]) => !now).map(([e]) => ('id' in e ? e.id.replace(/^(land-s\d+)-\d+$/, '$1') : ''))).size;
      if (gone) get().notify(`${gone === 1 ? 'One thing that stood here is' : `${gone} things that stood here are`} gone, too. Undo brings ${gone === 1 ? 'it' : 'them'} back.`);
    },
    takeLandOut(areas) {
      const { edits, areaId: here } = get(), lands = areas.filter((a) => landIn(edits, a)), painted = areas.filter((a) => !landIn(edits, a) && edits[lookKey(a)]?.made), rooms = [...lands, ...painted];
      if (!rooms.length) return;
      const mine = [...editsOf(edits, lands), ...editsOf(edits, painted).filter(([, e]) => e.made)];
      get().run({
        label: 'Take the new land out', ...(rooms.length === 1 || (here !== null && rooms.includes(here)) ? { area: here !== null && rooms.includes(here) ? here : rooms[0] } : {}),
        apply: () => { writeAll(mine.map(([k]) => [k, undefined])); set({ selection: null }); },
        revert: () => { writeAll(mine); set({ selection: null }); },
      });
    },
    async freshLevel() {
      const area = get().areaId;
      if (area === null) return get().notify('Pick a room first.', false);
      if (get().isFresh()) return get().notify('This room is already a fresh level.', false);
      if (!window.confirm('Create a fresh level in this room?\n\nThis removes every pickup, object, scenery piece and collision volume, keeps one monkey, flattens the ground and clears the walls. You can undo it.')) return;
      try {
        const batch = await window.aee.freshLevel(area, newId());
        // Things the user added earlier would float or be buried: start truly empty.
        const mine = Object.entries(get().edits).filter(([, e]) => !isGameEdit(e) && (e.type !== 'look' || e.mix || e.made) && e.area === area);
        const after = new Map<string, LevelEdit | undefined>([...mine.map(([k]) => [k, undefined] as const), ...batch.map((e) => [keyOf(e), e] as const)]);
        const before = new Map([...after.keys()].map((k) => [k, get().edits[k]]));
        get().run({
          label: 'Create fresh level', area,
          apply: () => { writeAll(after); set({ selection: null }); },
          revert: () => { writeAll(before); set({ selection: null }); },
        });
        get().notify('Fresh level created. Add platforms, boxes, monkeys and pickups to build it up.');
      } catch (e) {
        get().notify(errorText(e), false);
      }
    },
    loadPiece(template, from) {
      const area = get().areaId;
      if (area === null) return;
      const source = from ?? area, key = pieceKey(source, template);
      if (get().pieces[key]) return;
      set({ pieces: { ...get().pieces, [key]: [] } });
      window.aee.scenePiece(source, template).then((b) => {
        if (get().areaId === area) set({ pieces: { ...get().pieces, [key]: b } });
      }, (e) => get().notify(`Could not load scenery piece ${template + 1}: ${errorText(e)}`, false));
    },
    loadModel(model, from) {
      const area = get().areaId;
      if (area === null) return;
      const source = from ?? area, key = pieceKey(source, model);
      if (get().models[key]) return;
      set({ models: { ...get().models, [key]: [] } });
      // Without a model it keeps its marker.
      window.aee.objectModel(source, model).then((b) => {
        if (get().areaId === area) set({ models: { ...get().models, [key]: b } });
      }, () => {});
    },
    setLibrary(areaId) {
      const libraryArea = areaId === get().areaId && !landIn(get().edits, areaId) ? null : areaId;
      if (libraryArea === get().libraryArea) return;
      set({ libraryArea, library: null, placing: null });
      if (libraryArea === null) return;
      get().loadAssets(libraryArea);
      window.aee.loadArea(libraryArea).then((library) => {
        if (get().libraryArea === libraryArea) set({ library });
      }, (e) => {
        if (get().libraryArea === libraryArea) set({ libraryArea: null });
        get().notify(`Could not open ${roomLabel(get().game, libraryArea)}: ${errorText(e)}`, false);
      });
    },
    loadAssets(areaId) {
      if (get().assets[areaId]) return;
      window.aee.roomAssets(areaId).then((a) => set({ assets: { ...get().assets, [areaId]: a } }), () => {});
    },
    setLook(to) {
      const area = get().areaId;
      if (area === null) return;
      const key = lookKey(area);
      const { sky, ground, colours } = { ...(get().edits[key] as LookEdit | undefined), ...to };
      const after: LookEdit | undefined = sky === undefined && !ground && !colours ? undefined : { type: 'look', area, ...(sky === undefined ? {} : { sky }), ...(ground ? { ground } : {}), ...(colours ? { colours } : {}) };
      change('sky' in to ? 'Change the sky' : 'colours' in to ? 'Change the colours' : 'Change the ground', key, after);
      if (to.sky !== undefined) set({ layers: { ...get().layers, sky: true } });
    },
    setAssetTab: (assetTab) => { set({ assetTab }); if (assetTab === 'textures' && !get().textures) get().refreshTextures(); },
    selectTexture: (selectedTexture) => set({ selectedTexture }),
    async refreshTextures() {
      const area = get().areaId;
      if (area === null) return set({ textures: null });
      try {
        const textures = await window.aee.listTextures(area);
        if (get().areaId === area) set({ textures });
      } catch (e) {
        if (get().areaId === area) set({ textures: [] });
        get().notify(`Could not read this room's textures: ${errorText(e)}`, false);
      }
    },
    async reloadScene() {
      const area = get().areaId;
      if (area === null) return;
      const land = landIn(get().edits, area), colours = coloursIn(get().edits, area), scene = await window.aee.loadArea(area, land, colours);
      if (get().areaId !== area || landIn(get().edits, area) !== land || coloursIn(get().edits, area) !== colours) return;
      // Copies of scenery use the room's textures too.
      const keys = (of: object) => Object.keys(of).map((k) => k.split(':'));
      const pieces = keys(get().pieces), models = keys(get().models);
      set({ scene, pieces: {}, models: {} });
      pieces.forEach(([from, t]) => get().loadPiece(Number(t), Number(from)));
      models.forEach(([from, t]) => get().loadModel(/^\d+$/.test(t) ? Number(t) : t as ModelId, Number(from)));
    },
    async textureAction(action, index) {
      const area = get().areaId;
      if (area === null || get().textureBusy) return;
      set({ textureBusy: true });
      try {
        const r = action === 'export' ? await window.aee.exportTexture(area, index)
          : action === 'replace' ? await window.aee.replaceTexture(area, index)
          : await window.aee.revertTexture(area, index);
        if (!r.cancelled) get().setToast(r);
        if (r.ok && action !== 'export') {
          await Promise.all([get().refreshTextures(), get().reloadScene()]);
          const p = await window.aee.project();
          if (p) set({ project: p });
        }
      } catch (e) {
        get().notify(errorText(e), false);
      } finally {
        set({ textureBusy: false });
      }
    },
    deleteSelection() {
      const area = get().areaId;
      const m = selected();
      if (area === null || !m) return 'Nothing is selected.';
      if (m.kind === 'start' || m.kind === 'exit') return "Player starts and exits can be moved, but not deleted: the game's doors lead to them.";
      if (m.sky) return 'The sky backdrop cannot be deleted.';
      if (m.kind === 'monkey' && monkeyCount(get()) <= 1) return "The last monkey in a room can't be deleted.";
      if (m.addId) change(`Delete ${m.label}`, addKey(area, ADD_KIND[m.kind]!, m.addId), undefined);
      else {
        const kind = REMOVE_KIND[m.kind]!, index = originalIndex(m);
        change(`${m.kind === 'volume' || m.kind === 'bar' ? 'Switch off' : 'Delete'} ${m.label}`, removeKey(area, kind, index), { type: 'remove', area, kind, index });
      }
      set({ selection: null });
      return null;
    },
    duplicateSelection() {
      const m = selected();
      if (!m) return 'Nothing is selected.';
      const { edits, areaId, gridSize } = get();
      const p = get().markerPos(m);
      const beside: Vec3 = [p[0] + gridSize, p[1], p[2]];
      const own = m.addId && areaId !== null ? edits[addKey(areaId, ADD_KIND[m.kind]!, m.addId)] : undefined;
      if (m.bar) {
        // Beside it, or from where the game's own one is in the same direction.
        const span = barSpan(m.bar), long = Math.hypot(span[0], span[2]), side = [-span[2] / long, 0, span[0] / long];
        get().addBar(p.map((c, k) => c + (m.bar!.fromEnd ? span[k] / 2 : 0) + side[k] * Math.max(gridSize, 512)) as Vec3, { ...m.bar, look: m.addId ? m.bar.look : 'steel', motion: m.motion });
      } else if (m.kind === 'volume') {
        const size = m.size ?? [256, 256, 256];
        // Beside its long side, so that the copy of a long wall is still in view.
        get().addBox(m.surface ?? 'solid', size[0] <= size[2] ? [p[0] + size[0] * 2, p[1], p[2]] : [p[0], p[1], p[2] - size[2] * 2], size, m.own ?? m.motion);
      } else if (m.kind === 'geometry') {
        if (m.sky) return 'The sky backdrop cannot be copied.';
        get().addScenery(m.template ?? m.target.index, beside, (own as AddSceneryEdit | undefined)?.turn, m.solid, m.from, m.own ?? (m.motion && m.motion.how !== 'still' ? m.motion : null));
      } else if (m.kind === 'hint') get().addHint([p[0] + Math.max(gridSize, 512), p[1], p[2]], m.hint);
      else if (m.kind === 'object' && m.objectType !== undefined) get().addObject(m.objectType, beside, m.from);
      else if (m.kind === 'item' && m.itemType !== undefined) get().addItem(m.itemType, beside);
      else if (m.kind === 'monkey') get().addMonkey(p, (own as AddMonkeyEdit | undefined) ?? m.dress);
      else return "Player starts and exits can't be duplicated.";
      return null;
    },
    stepSelection(by) {
      const m = selected();
      const list = effectiveMarkers(get()).filter((x) => x.kind === m?.kind);
      if (!m || !list.length) return;
      const next = list[(list.findIndex((x) => x.id === m.id) + by + list.length) % list.length];
      set((s) => ({ selection: next.id, focusTick: s.focusTick + 1 }));
    },
    stageRequired(stage) {
      const e = get().edits[`stage:${stage}`] as StageEdit | undefined;
      const original = get().game?.stages.find((s) => s.stageNumber === stage)?.required;
      if (original === undefined) return undefined;
      // The build lowers the requirement if removed monkeys would make it impossible.
      return Math.min(e?.required ?? original, stageMonkeys(get().game, get().edits, stage));
    },
    setStageRequired(stage, required) {
      const original = get().game?.stages.find((s) => s.stageNumber === stage)?.required;
      if (original === undefined || required === get().stageRequired(stage)) return;
      const total = stageMonkeys(get().game, get().edits, stage);
      const n = Math.max(0, Math.min(total, Math.round(required)));
      changeStage('Change required captures', stage, { required: n === original ? undefined : n });
    },
    setLevelName(stage, name) {
      const st = get().game?.stages.find((s) => s.stageNumber === stage);
      if (!st?.title) return;
      const text = toGameChars(name).replace(/\s+/g, ' ').trim().slice(0, get().game!.titleMax).trim(), usual = st.areas.map((a) => landIn(get().edits, a.id)?.name).find(Boolean) ?? st.title.text;
      changeStage('Rename level', st.title.stage, { name: text === '' || text === usual ? undefined : text });
    },
    setToast: (t) => set({ toast: t ? { ...t, at: Date.now() } : null }),
    notify: (message, ok = true) => get().setToast({ ok, message }),
    async buildGame(play) {
      if (get().building || !get().project) return;
      finishTyping();
      set({ building: true });
      try {
        if (!(await flushSave())) return; // already told the user why
        const r = await window.aee.build();
        if (!r.ok || !play || !r.cue) return get().setToast(r);
        const p = await window.aee.play(r.cue);
        get().setToast({ ...r, ok: p.ok, message: `${r.message} ${p.message}` });
      } catch (e) {
        get().notify(`Could not build the game. ${errorText(e)}`, false);
      } finally {
        set({ building: false, loading: null });
      }
    },

    setGame: (game) => set({ game, assets: {}, libraryArea: null, library: null, visitors: [], areaId: null, scene: null, selection: null, usage: null, undoStack: [], redoStack: [] }),
    setLoading: (loading) => set({ loading }),
    setError: (error) => set({ error }),
    async selectArea(id) {
      if (get().areaId === id) return;
      get().endDrag(false);
      set({ areaId: id, ...CLOSED });
      if (get().libraryArea === id && !landIn(get().edits, id)) set({ libraryArea: null, library: null });
      scheduleUsage();
      if (get().assetTab === 'textures') get().refreshTextures();
      await openRoom(id);
    },
    select: (selection) => set({ selection }),
    focus: () => set((s) => ({ focusTick: s.focusTick + 1 })),
    setTool(tool) {
      if (tool !== 'land') return set({ tool });
      const { areaId, edits } = get();
      if (areaId === null) return get().notify('Pick a room first.', false);
      // The game's own land is made of finished pieces; what can be drawn is new land.
      if (!landIn(edits, areaId)) return set({ landOpen: 'draw' });
      set({ tool, selection: null, placing: null });
    },
    landTool: 'raise',
    landSize: 3,
    setPencil: ({ tool, size }) => set({ ...(tool ? { landTool: tool } : {}), ...(size ? { landSize: Math.max(1, Math.min(8, size)) } : {}) }),
    toggleSnap: () => set((s) => ({ snap: !s.snap })),
    setGridSize: (gridSize) => set({ gridSize }),
    setAdvanced: (advanced) => set({ advanced }),
    toggleLayer: (k) => set((s) => ({ layers: { ...s.layers, [k]: !s.layers[k] } })),
    run(c) {
      c.apply();
      set((s) => ({ undoStack: [...s.undoStack.slice(-499), c], redoStack: [] }));
    },
    undo() {
      get().endDrag(false);
      const c = get().undoStack.at(-1);
      if (!c) return;
      c.revert();
      set((s) => ({ undoStack: s.undoStack.slice(0, -1), redoStack: [...s.redoStack, c] }));
      showWhere(c, 'Undid');
    },
    redo() {
      get().endDrag(false);
      const c = get().redoStack.at(-1);
      if (!c) return;
      c.apply();
      set((s) => ({ redoStack: s.redoStack.slice(0, -1), undoStack: [...s.undoStack, c] }));
      showWhere(c, 'Redid');
    },
  };
});

export const hex = (n: number, w = 2) => '0x' + n.toString(16).toUpperCase().padStart(w, '0');

/** Text fields apply when you leave them: do that now, before the project is saved or built. */
const finishTyping = () => (document.activeElement as HTMLElement | null)?.blur?.();

let saveTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 400);
}
/** Write unsaved edits. Resolves false (and tells the user) when they could not be saved. */
async function flushSave(): Promise<boolean> {
  const { project, edits, saveFailed } = useEditor.getState();
  if (!saveTimer && !saveFailed) return true;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  if (!project) return true;
  try {
    await window.aee.saveEdits(project.dir, Object.values(edits));
    useEditor.setState({ saveFailed: false });
    return true;
  } catch (e) {
    useEditor.setState({ saveFailed: true });
    useEditor.getState().setToast({ ok: false, message: 'Your latest changes could not be saved to the project.', details: errorText(e) });
    return false;
  }
}
/** Closing, quitting or reloading must not lose the last fraction of a second of work. */
window.addEventListener('beforeunload', () => {
  finishTyping();
  const { project, edits, saveFailed } = useEditor.getState();
  if (project && (saveTimer || saveFailed)) window.aee.saveEditsNow(project.dir, Object.values(edits));
});

let usageTimer: ReturnType<typeof setTimeout> | null = null;
/** Re-check the current room's size and validity shortly after a change. */
function scheduleUsage() {
  if (usageTimer) clearTimeout(usageTimer);
  usageTimer = setTimeout(async () => {
    const { areaId, edits } = useEditor.getState();
    if (areaId === null) return;
    const usage = await window.aee.roomUsage(areaId, Object.values(edits).filter((e) => !isGameEdit(e) && e.area === areaId)).catch(() => null);
    const now = useEditor.getState();
    if (now.areaId === areaId && now.edits === edits) useEditor.setState({ usage });
  }, 250);
}
