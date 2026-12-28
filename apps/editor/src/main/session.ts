/** An open game image: read-only access to the original disc via @aee/core. */
import { createHash } from 'node:crypto';
import {
  BinImage, Hed, barOf, LEVEL_ORDER, isGameEdit, TITLE_MAX, TITLE_MEMBERS, hasTitle, readTitles, titleOf, titleStage, ITEM_TYPES, LandMaker, WORLDS, canRecolour, canRemake, coloursOf, recolouredOf, isParked, landOf, readLandCode, Mixer, readMixCode, LEVEL_MAX_BYTES, MAX_ITEMS_PER_AREA, MAX_OBJECTS_PER_AREA, OBJECT_TYPES, copyBehaviour, isSpawnedType, isSpecterLand, objectType, MAX_MONKEYS_PER_AREA, MONKEY_DESC_MAX, MONKEY_NAME_MAX, MONKEY_CLOTHES, MonkeyClothes, MonkeyGear, monkeyDress, usualGear, usualTemper, TEMPER_RANGE, MAGIC_TIM, PsxExe, STAGE_NAMES, Vram,
  ALWAYS_LOADED_MEMBER, SMALL_MODELS_MEMBER, MONKEY_FACING, MONKEY_PICTURES_MEMBER, applyLevelEdits, isJake, monkeyMesh, parseMonkeyExtras, parsePickupModels, pickupMesh, robotMesh, applyTextureOverrides, objectMesh, objectStand, canImportModel, groundLooks, objectBarrier, objectKinds, skyPieces, spikeMesh, uploadedVram, binFromCue, buildLevelMesh, collisionBatches, compileLevel, TERRAIN_TPAGE, encodePng, findFile, fingerprint, freshLevelEdits, itemType, parseLevel, parsePack, readAreas, readIso, roomName, roomUsage, sectionsEnd,
  HINT_ROBOTS, HINT_TEXT_BYTES, HINT_TEXT_MEMBER, MAX_HINTS_PER_AREA, decodeHintText, hintFontAtlas, readHandlers, readRobotModels, ROBOT_MODEL_ROOMS,
  asInGame, canBecome, pieceMotion,
  parseStageTable, readMember, recordRgba, STAGE_TABLE_MEMBER, type AreaEntry, type Fingerprint, type Landed, type AssetRoom, type GroundLook, type Level, type LevelEdit as CoreLevelEdit, type MeshBatch, type CompactBatch, type PackRecord,
} from '@aee/core';
import type { HintInfo, HintRobotKind, AreaScene, AreaSummary, CollisionBatch as CollisionBatchOut, LandEdit, LandResult, LevelEdit, LoadedGame, LookEdit, PieceMoves, MixResult, ModelId, RoomAssets, StyleColours, RoomUsage, SceneBatch as SceneBatchOut, SceneMarker, StageSummary, SurfaceName, TextureInfo, Vec3 } from '@shared/api';

/** Supplies the project's texture replacements for a pack member. */
/** The project's replacements in one texture pack, or in all. */
export type TextureOverrideSource = (member?: number) => { member: number; record: number; png: Uint8Array }[];

const toSceneBatch = (b: MeshBatch): SceneBatchOut => ({
  key: b.key, positions: b.positions, colors: b.colors, uvs: b.uvs, owners: b.owners, texture: b.page?.rgba, sky: b.sky, blend: b.blend,
});

/** What a scenery piece does by itself, and what else it could do. */
function pieceMoves(L: Level, index: number): PieceMoves {
  const o = pieceMotion(L, index), exact = o && asInGame(o), canFall = canBecome(L, index, 'fall'), canPush = canBecome(L, index, 'push');
  return {
    ...(o?.motion ? { motion: o.motion } : {}), ...(exact?.how === 'own' ? { own: exact } : {}), ...(o && !exact ? { moves: o.locked ? 'locked' as const : 'own' as const } : {}),
    ...(canFall ? { canFall } : {}), ...(canPush ? { canPush } : {}),
  };
}

const dataUrl = (w: number, h: number, rgba: Uint8Array) => `data:image/png;base64,${Buffer.from(encodePng(w, h, rgba)).toString('base64')}`;

const hex = (n: number, w = 2) => '0x' + n.toString(16).toUpperCase().padStart(w, '0');

export class GameSession {
  /** Set by the owner once a project is open. */
  textureOverrides: TextureOverrideSource = () => [];

  private robotModels?: Map<number, Uint8Array>;
  private readonly vrams = new Map<string, Vram>();
  /** Rooms with new land that were made or shown last. */
  private readonly lands = new Map<string, Landed>();
  private alwaysLoaded?: PackRecord[];
  /** Member with the small models that are always loaded: monkeys' faces and gear, pickups. */
  private smallModels?: Uint8Array;

  private constructor(
    private readonly img: BinImage,
    private readonly hed: Hed,
    private readonly areas: AreaEntry[],
    private readonly levels: Map<number, Level>,
    /** Gimmick handlers per room, needed to add hint robots. */
    private readonly handlers: Map<number, Uint8Array>,
    /** What the original hint robots say, by text number. */
    private readonly hintTexts: Uint8Array,
    private readonly loaded: LoadedGame,
    /** Identity of the opened image (for creating projects). */
    readonly source: Fingerprint,
  ) {}

  static async open(cuePath: string, progress: (label: string, f: number) => void): Promise<GameSession> {
    const binPath = binFromCue(cuePath);
    progress('Checking your game image…', 0);
    let last = 0;
    const fp = fingerprint(binPath, (done, total) => {
      const f = done / total;
      if (f - last > 0.02) {
        last = f;
        progress('Checking your game image…', f);
      }
    });
    // The disc that the package check makes (test/package.test.ts) is let in by its exact fingerprint, and nothing else is.
    if (!fp.known && process.env.AEE_TEST_DISC === fp.sha1) fp.known = { title: 'Test disc', serial: 'TEST-00000', region: 'NTSC-U', size: fp.size, sha1: fp.sha1, supported: true };
    if (!fp.known) {
      throw new Error('This disc image was not recognised. The editor currently supports the original Ape Escape (USA) release (SCUS-94423), verified against the Redump checksum.');
    }
    if (!fp.known.supported) throw new Error(`${fp.known.title} is recognised but not supported yet.`);
    progress('Reading game data…', 1);
    const img = new BinImage(binPath);
    const vol = readIso(img);
    const f = findFile(vol, '/SCUS_944.23');
    const exe = new PsxExe(img.read(f.lba, f.size));
    const hed = Hed.read(img);
    const areas = readAreas(exe).filter((a) => a.levelMember !== undefined);

    const stages = new Map<number, StageSummary>();
    const levels = new Map<number, Level>();
    const handlers = new Map<number, Uint8Array>();
    const codes = new Map<number, Uint8Array>();
    const code = (m: number) => codes.get(m) ?? codes.set(m, readMember(img, hed, m)).get(m)!;
    const table = parseStageTable(readMember(img, hed, STAGE_TABLE_MEMBER)), titles = readTitles(TITLE_MEMBERS[0], readMember(img, hed, TITLE_MEMBERS[0]));
    for (const a of areas) {
      let s = stages.get(a.info);
      if (!s) {
        const n = STAGE_NAMES[a.info];
        const entry = table[a.info & 0xffff];
        stages.set(a.info, (s = {
          stageCode: a.info, name: n?.name, era: n?.era, nameConfirmed: n?.confirmed, monkeys: 0, areas: [],
          ...(hasTitle(a.info & 0xffff) ? { title: { text: titleOf(a.info & 0xffff, titles)!, stage: titleStage(a.info & 0xffff)! } } : {}),
          stageNumber: a.info & 0xffff,
          // Specter Land's 24 captures are shared by several stages, so no single stage sets them.
          required: entry && entry.monkeys > 0 && !isSpecterLand(a.info & 0xffff) ? entry.required : undefined,
        }));
      }
      const level = readMember(img, hed, a.levelMember!);
      const parsed = parseLevel(level);
      levels.set(a.id, parsed);
      handlers.set(a.id, readHandlers(exe, a.codeMember === undefined ? undefined : code(a.codeMember), a.id));
      const monkeys = parsed.monkeys.spawns.length;
      s.monkeys += monkeys;
      const summary: AreaSummary = {
        id: a.id,
        stageCode: a.info,
        stageNumber: a.info & 0xffff,
        worldNumber: a.info >>> 16,
        room: s.areas.length + 1,
        levelMember: a.levelMember,
        textureMember: a.textureMember,
        codeMember: a.codeMember,
        soundMember: a.soundMember,
        levelBytes: sectionsEnd(level),
        monkeys,
      };
      s.areas.push(summary);
    }
    const atlas = hintFontAtlas(exe, [3, 6].flatMap((m) => parsePack(readMember(img, hed, m))));
    return new GameSession(img, hed, areas, levels, handlers, readMember(img, hed, HINT_TEXT_MEMBER), {
      info: {
        cuePath, binPath, sha1: fp.sha1,
        title: fp.known.title, serial: fp.known.serial, region: fp.known.region, supported: true,
      },
      stages: [...stages.values()],
      itemTypes: ITEM_TYPES.map(({ id, key, name, description }) => ({ id, key, name, description })),
      maxObjectsPerArea: MAX_OBJECTS_PER_AREA,
      objectTypes: OBJECT_TYPES.map(({ id, name, category, confidence, code }) => ({ id, name, category, confidence, code, spawned: isSpawnedType(id), copy: copyBehaviour(id), ...objectStand(id) })),
      maxItemsPerArea: MAX_ITEMS_PER_AREA,
      maxHintsPerArea: MAX_HINTS_PER_AREA,
      hintFont: dataUrl(atlas.w, atlas.h, atlas.rgba),
      levelMaxBytes: LEVEL_MAX_BYTES,
      maxMonkeysPerArea: MAX_MONKEYS_PER_AREA,
      monkeyNameMax: MONKEY_NAME_MAX, titleMax: TITLE_MAX,
      monkeyClothes: MONKEY_CLOTHES.map((id) => ({ id, gear: usualGear(id), temper: usualTemper(id) })),
      monkeyTemper: TEMPER_RANGE,
      monkeyDescMax: MONKEY_DESC_MAX,
    }, fp);
  }

  summary(): LoadedGame {
    return this.loaded;
  }

  private area(id: number): AreaEntry {
    const a = this.areas.find((x) => x.id === id);
    if (!a) throw new Error(`Unknown area ${id}`);
    return a;
  }

  level(areaId: number): Level {
    const L = this.levels.get(areaId);
    if (!L) throw new Error(`Unknown area ${areaId}`);
    return L;
  }

  /** The room's texture pack with the project's replacements applied. */
  private packBytes(areaId: number): Uint8Array | undefined {
    const a = this.area(areaId);
    if (a.textureMember === undefined) return undefined;
    const orig = readMember(this.img, this.hed, a.textureMember);
    const list = this.textureOverrides(a.textureMember);
    return list.length ? applyTextureOverrides(orig, list) : orig;
  }

  packRecords(areaId: number): { member: number; records: PackRecord[] } | null {
    const bytes = this.packBytes(areaId);
    return bytes ? { member: this.area(areaId).textureMember!, records: parsePack(bytes) } : null;
  }

  listTextures(areaId: number): TextureInfo[] {
    const pack = this.packRecords(areaId);
    if (!pack) return [];
    const L = this.level(areaId);
    const replaced = new Set(this.textureOverrides(pack.member).map((o) => o.record));
    // Count faces by the CLUT they reference (each paletted texture has its own CLUT row).
    const faces = new Map<string, number>();
    for (const m of L.models) for (const p of m.polys) {
      if (p.clut === undefined) continue;
      const k = `${(p.clut & 63) * 16}:${p.clut >> 6}`;
      faces.set(k, (faces.get(k) ?? 0) + 1);
    }
    return pack.records.map((r, index) => {
      const { w, h, rgba } = recordRgba(r);
      return {
        index, width: w, height: h, depth: ([4, 8, 16, 16] as const)[r.pmode & 3], compressed: r.magic !== MAGIC_TIM,
        replaced: replaced.has(index),
        usedBy: r.clut ? faces.get(`${r.clut.x}:${r.clut.y}`) ?? 0 : 0,
        png: dataUrl(w, h, rgba),
      };
    });
  }

  /** Collision overlay with project edits applied (exactly what the build compiles). */
  previewCollision(areaId: number, edits: LevelEdit[]): CollisionBatchOut[] {
    const L = this.level(areaId);
    const mine = editsOf(areaId, edits);
    const bytes = mine.length ? applyLevelEdits(L.bytes, L, mine, this.context(areaId)) : L.bytes;
    return collisionBatches(mine.length ? parseLevel(bytes) : L, { zones: true });
  }

  roomUsage(areaId: number, edits: LevelEdit[]): RoomUsage {
    return roomUsage(this.level(areaId), editsOf(areaId, edits), this.context(areaId));
  }

  /** What a room's edits may need from outside the room. */
  private context(areaId: number) {
    const pack = this.area(areaId).textureMember;
    return {
      handlers: this.handlers.get(areaId), robotModels: this.hintRobotModels(),
      room: (id: number) => this.assetRoom(id), pack: this.packBytes(areaId),
      sharers: this.areas.filter((a) => a.id !== areaId && pack !== undefined && a.textureMember === pack).map((a) => this.level(a.id)),
      lands: this.landsWith(this.pictures()),
    };
  }

  /** Lands are kept as long as the project's textures stay the same. */
  private landsWith(pictures: string) {
    const { lands } = this;
    return {
      get: (key: string) => {
        const made = lands.get(pictures + key);
        if (made) { lands.delete(pictures + key); lands.set(pictures + key, made); }
        return made;
      },
      set: (key: string, made: Landed) => {
        lands.set(pictures + key, made);
        if (lands.size > 12) lands.delete(lands.keys().next().value!);
      },
    };
  }

  private landed(land: LandEdit): Landed {
    const L = this.level(land.area);
    return landOf(L.bytes, L, land, this.context(land.area));
  }

  /** Stands for the project's textures: those of one pack, or all of them (new land borrows from any room). */
  private pictures(member?: number): string {
    const look = createHash('sha1');
    for (const o of this.textureOverrides(member)) look.update(`${o.member}:${o.record}:`).update(o.png);
    return look.digest('hex');
  }

  /** A room to take things from, as the build sees it. */
  private assetRoom(id: number): AssetRoom {
    const a = this.area(id);
    return { area: id, stage: a.info & 0xffff, code: a.codeMember, level: this.level(id), vram: this.vram(id) };
  }

  roomAssets(from: number): RoomAssets {
    const { level: L, vram } = this.assetRoom(from);
    const shaped = new Set(L.collision.volumes.map((v) => v.instance));
    return {
      pieces: L.instances.filter((i) => { const m = L.models[i.model]; return m && !skyPieces(L).includes(i.index) && canImportModel(m.renderType); }).map((i) => ({ index: i.index, solid: shaped.has(i.index), ...pieceMoves(L, i.index) })),
      objects: objectKinds(L).map((type) => {
        const o = L.objects.find((x) => x.type === type)!, route = L.routes[o.link];
        return { type, pos: o.pos, ...(route?.length ? { route } : {}) };
      }),
      sky: skyPieces(L).length > 0,
      grounds: groundLooks(L).map((g, look) => ({ look, png: groundPicture(vram, g) })),
    };
  }

  visitors(areaId: number, land?: LandEdit): { type: number; from: number }[] {
    const info = (a: AreaEntry) => ({ stage: a.info & 0xffff, code: a.codeMember });
    const to = info(this.area(areaId)), here = new Set(objectKinds(land ? this.landed(land).room.level : this.level(areaId)));
    const out = new Map<number, number>();
    // On new land the room's own ones are brought back like those of other rooms, and come first.
    for (const a of [...(land ? [this.area(areaId)] : []), ...this.areas]) {
      for (const type of objectKinds(this.level(a.id))) {
        if (!here.has(type) && !out.has(type) && copyBehaviour(type) !== 'noExtra' && !objectBarrier(type, info(a), to)) out.set(type, a.id);
      }
    }
    return [...out].map(([type, from]) => ({ type, from }));
  }

  freshLevel(areaId: number, id: string): LevelEdit[] {
    return freshLevelEdits(this.level(areaId), areaId, id);
  }

  /** Mix rooms by a code. One room at a time, so that the window hears how far it is. */
  async randomize(code: string, areas: number[], order: boolean, progress: (label: string, fraction: number) => void): Promise<MixResult> {
    const mixer = new Mixer({ areas: this.areas, room: (id) => this.assetRoom(id), context: (id) => this.context(id) }, readMixCode(code));
    const rooms = mixer.areas.filter((a) => areas.includes(a));
    const out: MixResult = { edits: [], rooms: 0, counts: {} };
    for (const [i, area] of rooms.entries()) {
      progress(`Mixing ${roomName(this.areas, area)}…`, i / rooms.length);
      await new Promise((r) => setImmediate(r));
      const { edits, counts } = mixer.room(area);
      out.edits.push(...edits);
      if (edits.length) out.rooms++;
      for (const [part, n] of Object.entries(counts)) out.counts[part] = (out.counts[part] ?? 0) + n;
    }
    const levels = order ? mixer.order() : undefined;
    if (levels) {
      out.edits.push(levels);
      out.counts.order = levels.order.filter((stage, i) => stage !== LEVEL_ORDER[i]).length;
    }
    return out;
  }

  landRooms(): number[] {
    return this.areas.filter(canRemake).map((a) => a.id);
  }

  colourRooms(): number[] {
    return this.areas.filter(canRecolour).map((a) => a.id);
  }

  styleColours(): StyleColours[] {
    const css = (c: readonly number[]) => `rgb(${c.map((x) => Math.round(x)).join(' ')})`;
    return this.styles ??= Object.entries(WORLDS).map(([id, w]) => {
      const c = coloursOf(id, (a) => this.assetRoom(a));
      return { id, name: w.name, ground: css(c.ground), second: css(c.second), wall: css(c.wall), rock: css(c.rock), ...(c.sky ? { sky: css(c.sky) } : {}) };
    });
  }
  private styles?: StyleColours[];

  /** Make rooms anew by a code, one at a time. */
  async randomLand(code: string, areas: number[], progress: (label: string, fraction: number) => void, stop: () => boolean): Promise<LandResult> {
    const maker = new LandMaker({ areas: this.areas, room: (id) => this.assetRoom(id), context: (id) => this.context(id) }, readLandCode(code));
    const rooms = maker.areas.filter((a) => areas.includes(a)), out: LandResult = { rooms: [], failed: [], recoloured: [], stopped: false };
    for (const [i, area] of rooms.entries()) {
      progress(`Growing ${roomName(this.areas, area)}…`, i / rooms.length);
      await new Promise((r) => setImmediate(r));
      if (stop()) { out.stopped = true; break; }
      try {
        out.rooms.push(maker.room(area) as LandResult['rooms'][number]);
      } catch {
        out.failed.push(area);
      }
    }
    if (!out.stopped) for (const area of maker.recoloured.filter((a) => areas.includes(a))) {
      const { edits, world } = maker.recolour(area);
      if (edits.length) out.recoloured.push({ area, edits: edits as LevelEdit[], world });
    }
    return out;
  }

  groundPreview(areaId: number, flatten?: number, ground?: LookEdit['ground']): SceneBatchOut[] {
    const L = this.level(areaId);
    if (!L.terrain) return [];
    const edits: CoreLevelEdit[] = flatten === undefined ? [] : [{ type: 'terrain', area: areaId, flatten }];
    // The other ground on its own: whether everything fits together is for `roomUsage` to say.
    if (ground) edits.push({ type: 'look', area: areaId, ground }, ...L.instances.map((i) => ({ type: 'remove' as const, area: areaId, kind: 'instance' as const, index: i.index })));
    const { bytes, pack } = compileLevel(L.bytes, L, edits, this.context(areaId));
    const flat = parseLevel(bytes);
    return buildLevelMesh(flat, pack ? uploadedVram(flat, parsePack(pack)) : this.vram(areaId), { terrainOnly: true }).map(toSceneBatch);
  }

  skyPreview(areaId: number): SceneBatchOut[] {
    const L = this.level(areaId), vram = this.vram(areaId);
    return skyPieces(L).flatMap((i) => buildLevelMesh(L, vram, { sky: true, only: i }).map((b) => ({ ...toSceneBatch(b), key: `${i}:${b.key}`, sky: true })));
  }

  scenePiece(areaId: number, instance: number): SceneBatchOut[] {
    return buildLevelMesh(this.level(areaId), this.vram(areaId), { sky: true, only: instance }).map(toSceneBatch);
  }

  objectModel(areaId: number, model: ModelId): SceneBatchOut[] {
    return this.modelMesh(this.level(areaId), model, this.vram(areaId, true)).map((b, i) => ({
      key: String(i), positions: b.positions, colors: b.colors, uvs: b.uvs, normals: b.normals, owners: new Int32Array(0), sky: false, blend: b.blend,
      ...(b.picture ? { texture: b.picture.rgba, textureSize: [b.picture.width, b.picture.height] } : {}),
    }));
  }

  private modelMesh(level: Level, model: ModelId, vram: Vram): CompactBatch[] {
    if (typeof model === 'number') return objectMesh(level, model, vram);
    if (model.startsWith('robot-')) return robotMesh(HINT_ROBOTS.indexOf(model.slice('robot-'.length) as HintRobotKind), this.hintRobotModels(), vram);
    this.smallModels ??= readMember(this.img, this.hed, SMALL_MODELS_MEMBER);
    if (model === 'spike') return spikeMesh(this.smallModels, vram);
    if (model.startsWith('pickup')) return pickupMesh(Number(model.slice('pickup'.length)), parsePickupModels(this.smallModels), vram);
    const [slot, clothes, gear] = model.slice('monkey'.length).split('/');
    const dress = clothes === undefined ? undefined : { clothes: clothes as MonkeyClothes, gear: gear.split('+').filter(Boolean) as MonkeyGear[] };
    return monkeyMesh(level, Number(slot), parseMonkeyExtras(this.smallModels), vram, dress);
  }

  private hintRobotModels(): Map<number, Uint8Array> {
    return (this.robotModels ??= readRobotModels(ROBOT_MODEL_ROOMS.map((a) => this.level(a))));
  }

  /**
   * Video memory as the game sets it up for a room, with the project's textures. The last few rooms
   * are kept. `objects`: with the pictures that are always loaded, which only objects and monkeys use.
   */
  private vram(areaId: number, objects = false): Vram {
    const key = `${areaId}:${objects}:${this.pictures(this.area(areaId).textureMember ?? -1)}`;
    const known = this.vrams.get(key);
    if (known) return known;
    this.alwaysLoaded ??= [ALWAYS_LOADED_MEMBER, MONKEY_PICTURES_MEMBER].flatMap((m) => parsePack(readMember(this.img, this.hed, m)));
    const made = uploadedVram(this.level(areaId), [...(objects ? this.alwaysLoaded : []), ...(this.packRecords(areaId)?.records ?? [])]);
    this.vrams.set(key, made);
    if (this.vrams.size > 8) this.vrams.delete(this.vrams.keys().next().value!);
    return made;
  }

  loadArea(areaId: number, land?: LandEdit, colours?: string): AreaScene {
    const landed = land && this.landed(land), painted = !land && colours !== undefined ? recolouredOf(areaId, colours, this.context(areaId)).room : undefined;
    const L = landed?.room.level ?? painted?.level ?? this.level(areaId);
    // On new land, what the room had is put away where nobody comes, and the pieces that make up the land are ground.
    const isLand = (i: number) => !!landed && i >= landed.first && i < landed.first + landed.count;
    const shown = landed ? { ...L, instances: L.instances.filter((i) => L.models[i.model]?.renderType === 4 || !isParked(i)) } : L;
    const batches = buildLevelMesh(shown, landed?.room.vram ?? painted?.vram ?? this.vram(areaId), { sky: true }).map((b) => {
      if (landed) b.owners.forEach((o, t) => { if (isLand(o)) b.owners[t] = -1; });
      return toSceneBatch(b);
    });
    const min: Vec3 = [Infinity, Infinity, Infinity];
    const max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const b of batches) {
      if (b.sky) continue;
      for (let i = 0; i < b.positions.length; i += 3) {
        for (let k = 0; k < 3; k++) {
          min[k] = Math.min(min[k], b.positions[i + k]);
          max[k] = Math.max(max[k], b.positions[i + k]);
        }
      }
    }
    const navNodes: Vec3[] = [];
    const nb = L.monkeys.navOffset;
    if (nb !== undefined) {
      const v = new DataView(L.bytes.buffer, L.bytes.byteOffset, L.bytes.byteLength);
      for (let i = 0; i < L.monkeys.navNodeCount; i++) {
        const o = nb + 0x488 + i * 24 + 4;
        navNodes.push([v.getInt16(o, true), v.getInt16(o + 2, true), v.getInt16(o + 4, true)]);
      }
    }
    return {
      areaId, navNodes, floorY: L.starts[0]?.pos[1] ?? 0,
      batches, collision: collisionBatches(L, { zones: true }), markers: markers(areaId, { ...shown, instances: shown.instances.filter((i) => !isLand(i.index)), exits: L.exits.filter((e) => !landed || e.pos[1] < AWAY) }, this.areas, (n) => decodeHintText(this.hintTexts.subarray(n * HINT_TEXT_BYTES, (n + 1) * HINT_TEXT_BYTES))), bounds: { min, max }, status: 'decoded' };
  }

  close(): void {
    this.img.close();
  }
}

/** Ways out below this are not used (land/generate.ts puts them there). */
const AWAY = 20000;

/** One tile of ground as a small picture. */
function groundPicture(vram: Vram, g: GroundLook): string {
  const size = 64, out = new Uint8Array(size * size * 4);
  const page = g.tile === undefined ? undefined : vram.decodePage(TERRAIN_TPAGE, ((240 + g.tile) << 6) | (880 >> 4));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const o = (y * size + x) * 4;
    const at = g.tile === undefined ? 0 : (((g.tile >> 2) * 64 + y) * 256 + (g.tile & 3) * 64 + x) * 4;
    for (let k = 0; k < 3; k++) out[o + k] = page ? Math.min(255, (page[at + k] * g.color[k]) / 128) : g.color[k];
    out[o + 3] = 255;
  }
  return dataUrl(size, size, out);
}

const editsOf = (areaId: number, edits: LevelEdit[]) => edits.filter((e) => !isGameEdit(e) && e.area === areaId) as CoreLevelEdit[];

function markers(areaId: number, L: Level, areas: AreaEntry[], hintText: (n: number) => HintInfo['pages']): SceneMarker[] {
  const out: SceneMarker[] = [];
  for (const s of L.starts) {
    out.push({
      id: `start-${s.index}`, kind: 'start', target: { kind: 'start', index: s.index }, label: `Player start ${s.index + 1}`, pos: s.pos,
      look: 'spike', facing: Math.round(Math.atan2(s.dir[0], s.dir[2]) * 180 / Math.PI), ...(s.index ? { alternative: true } : {}),
      props: { Entrance: s.index + 1 }, advanced: { 'File offset': hex(s.offset, 4), Facing: s.dir.join(', ') },
    });
  }
  for (const e of L.exits) {
    out.push({
      id: `exit-${e.index}`, kind: 'exit', target: { kind: 'exit', index: e.index }, label: `Exit ${e.index + 1}`, pos: e.pos,
      ...(e.type === 3 ? {} : { reach: e.type === 0 ? [e.half[0]] as [number] : e.half }),
      props: { 'Leads to': roomName(areas, e.toArea), 'Arrives at': `Player start ${e.toStart + 1}`, ...(e.type === 3 ? { Opens: 'By an event in the level, not by touch' } : {}) },
      advanced: { 'Leads to area': hex(e.toArea), 'File offset': hex(e.offset, 4), Type: e.type, 'Half size': e.half.join(', ') },
    });
  }
  for (const it of L.items) {
    out.push({
      id: `item-${it.index}`, kind: 'item', target: { kind: 'item', index: it.index }, itemType: it.type,
      label: itemType(it.type)?.name ?? `Pickup (type ${it.type})`, pos: it.pos,
      props: {}, advanced: { 'Item type': it.type, 'Original index': it.index, 'File offset': hex(it.offset, 4) },
    });
  }
  for (const o of L.objects) {
    out.push({
      id: `object-${o.index}`, kind: 'object', target: { kind: 'object', index: o.index }, objectType: o.type,
      label: objectType(o.type)?.name ?? `Object (type ${hex(o.type)})`, pos: o.pos,
      props: {
        Kind: objectType(o.type)?.category ?? 'unknown',
        ...(isSpawnedType(o.type) ? {} : { Note: 'Model part used by another object' }),
        ...(L.routes[o.link]?.length ? { Route: `${L.routes[o.link].length} points` } : {}),
      },
      ...objectStand(o.type, { area: areaId, index: o.index }),
      ...(L.routes[o.link]?.length ? { route: L.routes[o.link] } : {}),
      advanced: { 'Object type': hex(o.type), 'Name confidence': objectType(o.type)?.confidence ?? 'unknown', 'Detection radius (a4)': o.a4, 'Leash radius (a6)': o.a6, 'File offset': hex(o.offset, 4) },
    });
  }
  const linked = new Set(L.collision.volumes.map((v) => v.instance));
  for (const ins of L.instances) {
    const m = L.models[ins.model];
    out.push({
      id: `instance-${ins.index}`, kind: 'geometry', target: { kind: 'instance', index: ins.index },
      label: m?.renderType === 4 ? 'Sky' : `Scenery piece ${ins.index + 1}`, pos: ins.pos, solid: linked.has(ins.index), sky: m?.renderType === 4, ...(m && m.renderType !== 4 ? pieceMoves(L, ins.index) : {}),
      props: {
        Triangles: m ? m.polys.reduce((n, p) => n + (p.v.length === 4 ? 2 : 1), 0) : 0,
        Collision: linked.has(ins.index) ? 'Solid (moves with it)' : 'Part of the level’s fixed walls',
      },
      advanced: { Model: ins.model, Rotation: `${ins.rot * 90}°`, 'Render type': m?.renderType ?? '?', 'File offset': hex(ins.offset, 4) },
    });
  }
  const SURFACE_NAMES: Record<number, string> = { 6: 'Solid', 0xa: 'Slippery', 0xc: 'Slide (downhill)', 0xe: 'Slide (downhill)', 3: 'Damaging', 1: 'Pit / drown', 0x8000: 'Invisible barrier', 0x4000: 'Solid (no ledge grab)', 0x4006: 'Solid (no ledge grab)' };
  const SURFACE_KEYS: Record<number, SurfaceName> = { 6: 'solid', 0xa: 'slippery', 0xc: 'slippery', 0xe: 'slippery', 3: 'damage', 1: 'pit' };
  const hints = new Map(L.hints.map((h) => [h.volume, h]));
  L.collision.volumes.forEach((v, i) => {
    const hint = hints.get(i);
    if (hint) {
      out.push({
        id: `hint-${i}`, kind: 'hint', target: { kind: 'volume', index: i }, label: 'Hint robot', pos: v.pos,
        hint: { robot: HINT_ROBOTS[hint.kind] ?? 'hint', angle: hint.angle, pages: hint.kind === 2 ? [] : hintText(hint.text) },
        props: {}, advanced: { 'Text number': hint.text, Angle: hint.angle, Volume: i + 1 },
      });
      return;
    }
    const bar = v.instance < 0 && !(v.flags & 0x8000) ? barOf(v) : undefined;
    if (bar) {
      out.push({
        id: `volume-${i}`, kind: 'bar', target: { kind: 'volume', index: i }, label: 'Bar to hang from', pos: v.pos, bar: { ...bar, fromEnd: true },
        props: {}, advanced: { Volume: i + 1, 'File offset': hex(v.offset, 4) },
      });
      return;
    }
    if (v.instance >= 0 || v.flags & 0x8000) return; // pieces' own volumes move with the piece; zones are not solid
    out.push({
      id: `volume-${i}`, kind: 'volume', target: { kind: 'volume', index: i }, label: `Collision volume ${i + 1}`, pos: v.pos,
      size: [v.p[0], v.p[1], v.p[2]], surface: SURFACE_KEYS[v.attr],
      props: { Size: `${v.p[0] * 2} × ${v.p[1]} × ${v.p[2] * 2}`, Surface: SURFACE_NAMES[v.attr] ?? `attribute ${hex(v.attr, 4)}`, Shape: v.cls === 0 ? 'Box' : v.cls === 3 ? 'Cylinder / ring' : v.cls === 4 ? 'Wedge' : v.cls === 2 ? 'Ramp' : 'Other' },
      advanced: { Kind: v.kind, Class: v.cls, Shape: hex(v.shape), Flags: hex(v.flags, 4), 'File offset': hex(v.offset, 4) },
    });
  });
  const jake = isJake(L);
  L.monkeys.spawns.forEach((sp, i) => {
    const prof = L.monkeys.profiles[i], dress = monkeyDress(L, prof?.slot ?? i);
    sp.candidates.forEach((c, k) => {
      out.push({
        id: `monkey-${i}-${k}`, kind: 'monkey', target: { kind: 'monkeyNode', index: c.node }, monkeyRow: i,
        label: prof ? prof.name : jake ? 'Jake' : `Monkey ${i + 1}`,
        pos: c.pos, look: `monkey${prof?.slot ?? i}`, ...(dress ? { dress } : {}), ...(prof ? { text: { name: prof.name, description: prof.description } } : {}), facing: MONKEY_FACING, ...(k ? { alternative: true } : {}),
        props: sp.candidates.length > 1 ? { 'Starting place': `${k + 1} of ${sp.candidates.length}` } : {},
        advanced: { 'Spawn row': sp.row, 'Nav node': c.node },
      });
    });
  });
  return out;
}
