/**
 * Transactional build: Original image → (CoW copy) → apply overrides → verify → publish.
 *
 * Member placement strategy:
 *   - If the new member fits its original sector count, it is written in place.
 *   - Otherwise it is appended after the last sector of the image and the HED
 *     descriptor is redirected. The game reads members by raw LBA from HED, so
 *     no ISO9660 records need to change. (Docs: docs/re/00-disc-and-archive.md)
 *
 * The output directory is only replaced after verification succeeds; the
 * previous successful build is kept as build/previous.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { BinImage, OutputImage } from '../disc/image.js';
import { findFile, readIso } from '../disc/iso9660.js';
import { edc, isForm2 } from '../disc/sector.js';
import { ABSOLUTE_FIRST, DAT_LBA, HED_LBA, Hed, hex } from '../game/archive.js';
import { PsxExe } from '../game/exe.js';
import { sha1File } from '../game/fingerprint.js';
import { ExePatch, Project, atomicWrite } from '../project/project.js';
import { readAreas } from '../game/areas.js';
import { parseLevel } from '../formats/level.js';
import { HINT_TEXT_MEMBER, HintTexts } from '../formats/hintText.js';
import { LEVEL_BASE, handlerListWord, readHandlers } from '../game/gimmickHandlers.js';
import { ROBOT_MODEL_ROOMS, readRobotModels } from '../game/robotModels.js';
import { compileLevel, LevelEdit } from '../project/levelEdits.js';
import { applyTextureOverrides } from '../project/textureEdits.js';
import { AssetRoom } from '../project/importAssets.js';
import { parsePack } from '../formats/texturePack.js';
import { uploadedVram } from '../formats/textureMoves.js';
import { STAGE_TABLE_MEMBER, StageEdit, applyStageEdits, isSpecterLand } from '../game/stageTable.js';
import { roomName } from '../game/levelNames.js';
import { TITLE_MEMBERS, writeTitles } from '../game/levelTitles.js';
import { isGameEdit, type OrderEdit } from '../game/levelOrder.js';
import { orderPrograms } from '../game/orderPrograms.js';
import { switchesPulled } from '../game/storyEvents.js';
import { CASTLE_LOCK_ROOM, CASTLE_STAGE, withoutCastleLock } from '../game/castleLock.js';
import type { LandEdit } from '../land/build.js';

export interface BuildOptions {
  /** Skip hashing the source (only for tests that already verified it). */
  trustSource?: boolean;
  log?: (msg: string) => void;
}

export interface BuildResult {
  cue: string;
  bin: string;
  manifest: BuildManifest;
}

export interface BuildManifest {
  project: string;
  builtAt: string;
  source: { sha1: string };
  members: { index: string; bytes: number; sectors: number; lba: number; placement: 'in-place' | 'appended' }[];
  exePatches: number;
  sectorCount: number;
}

const OUTPUT_NAME = 'Ape Escape (Modified)';

export function build(project: Project, opts: BuildOptions = {}): BuildResult {
  const log = opts.log ?? (() => {});
  const src = project.meta.source;
  if (!fs.existsSync(src.bin)) throw new Error(`The original game image was not found at ${src.bin}`);
  if (!opts.trustSource) {
    log('Verifying original game image…');
    const sha1 = sha1File(src.bin);
    if (sha1 !== src.sha1) throw new Error('The original game image has changed since this project was created (hash mismatch).');
  }

  fs.mkdirSync(project.buildDir, { recursive: true });
  removeStaleStaging(project.buildDir);
  const stage = fs.mkdtempSync(path.join(project.buildDir, '.staging-'));
  try {
    const binPath = path.join(stage, `${OUTPUT_NAME}.bin`);
    const out = OutputImage.createFrom(src.bin, binPath);
    const touched = new Set<number>();
    const manifest: BuildManifest = {
      project: project.meta.name,
      builtAt: new Date().toISOString(),
      source: { sha1: src.sha1 },
      members: [],
      exePatches: 0,
      sectorCount: 0,
    };
    try {
      const hed = Hed.read(out);
      const { members: overrides, exePatches } = compileProject(project, out, hed);
      let appendLba = out.sectorCount;
      for (const [index, data] of [...overrides].sort((a, b) => a[0] - b[0])) {
        if (index >= ABSOLUTE_FIRST) throw new Error(`member ${hex(index)} is a movie stream and cannot be overridden this way`);
        const orig = hed.extent(index);
        const sectors = Math.max(1, Math.ceil(data.length / 2048));
        let lba = orig.lba;
        let placement: 'in-place' | 'appended' = 'in-place';
        if (!orig.sectors || sectors > orig.sectors) {
          lba = appendLba;
          appendLba += sectors;
          placement = 'appended';
        }
        const padded = new Uint8Array(sectors * 2048);
        padded.set(data);
        // In-place: clear the member's whole original extent so no stale bytes remain.
        if (placement === 'in-place' && orig.sectors > sectors) {
          out.writeForm1(lba + sectors, new Uint8Array((orig.sectors - sectors) * 2048));
          for (let i = sectors; i < orig.sectors; i++) touched.add(lba + i);
        }
        out.writeForm1(lba, padded);
        for (let i = 0; i < sectors; i++) touched.add(lba + i);
        hed.set(index, lba, placement === 'in-place' ? orig.sectors : sectors);
        manifest.members.push({ index: hex(index, 3), bytes: data.length, sectors, lba, placement });
        log(`Member ${hex(index, 3)}: ${data.length} bytes, ${placement} at LBA ${lba}`);
      }
      out.writeForm1(HED_LBA, hed.toBytes());
      touched.add(HED_LBA);

      const patches = [...project.exePatches(), ...exePatches];
      if (patches.length) {
        const vol = readIso(out);
        const f = findFile(vol, '/SCUS_944.23');
        const bytes = out.read(f.lba, f.size).slice();
        const exe = new PsxExe(bytes);
        for (const p of patches) {
          const b = Buffer.from(p.bytes, 'hex');
          bytes.set(b, exe.offsetOf(p.addr));
        }
        out.writeForm1(f.lba, bytes);
        for (let i = 0; i < Math.ceil(f.size / 2048); i++) touched.add(f.lba + i);
        manifest.exePatches = patches.length;
      }

      if (out.sectorCount > 0 && appendLba > out.sectorCount) out.extendTo(appendLba);
      if (appendLba > readIso(out).volumeSpaceSize) {
        // Keep the PVD volume size consistent with the image length (LE + BE fields).
        const pvd = out.read(16, 2048).slice();
        const v = new DataView(pvd.buffer);
        v.setUint32(80, out.sectorCount, true);
        v.setUint32(84, out.sectorCount, false);
        out.writeForm1(16, pvd);
        touched.add(16);
      }
      manifest.sectorCount = out.sectorCount;
    } finally {
      out.close();
    }

    log('Verifying build…');
    verify(binPath, project, touched);

    const cuePath = path.join(stage, `${OUTPUT_NAME}.cue`);
    fs.writeFileSync(cuePath, `FILE "${OUTPUT_NAME}.bin" BINARY\n  TRACK 01 MODE2/2352\n    INDEX 01 00:00:00\n`);
    atomicWrite(path.join(stage, 'build-manifest.json'), JSON.stringify(manifest, null, 2));

    // Publish: latest → previous, staging → latest.
    const latest = path.join(project.buildDir, 'latest');
    const previous = path.join(project.buildDir, 'previous');
    if (fs.existsSync(latest)) {
      try {
        fs.rmSync(previous, { recursive: true, force: true });
        fs.renameSync(latest, previous);
      } catch (e) {
        // Windows does not move a file that a running emulator holds open.
        if (!['EBUSY', 'EPERM', 'EACCES'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
        throw new Error('The last build is still open in your emulator. Close the emulator and build again.');
      }
    }
    fs.renameSync(stage, latest);
    log('Build complete.');
    return {
      cue: path.join(latest, `${OUTPUT_NAME}.cue`),
      bin: path.join(latest, `${OUTPUT_NAME}.bin`),
      manifest,
    };
  } catch (e) {
    fs.rmSync(stage, { recursive: true, force: true });
    throw e;
  }
}

/** Delete half-finished builds left behind by a crash (each is a full-size image). */
function removeStaleStaging(buildDir: string): void {
  for (const f of fs.readdirSync(buildDir)) {
    if (!f.startsWith('.staging-')) continue;
    const dir = path.join(buildDir, f);
    if (Date.now() - fs.statSync(dir).mtimeMs > 60 * 60_000) fs.rmSync(dir, { recursive: true, force: true });
  }
}

export interface CompiledProject {
  members: Map<number, Uint8Array>;
  /** Changes to the main program that the edits need. */
  exePatches: ExePatch[];
}

/** The changed archive members alone. */
export const compileOverrides = (project: Project, img: BinImage, hed: Hed, fromOutput = false): Map<number, Uint8Array> =>
  compileProject(project, img, hed, fromOutput).members;

/**
 * Member overrides = explicit binary overrides + level edits compiled on top of
 * the (overridden or original) level member. Pass `fromOutput` when `img` is a
 * built image so the original source is used as the edit base.
 */
export function compileProject(project: Project, img: BinImage, hed: Hed, fromOutput = false): CompiledProject {
  const overrides = project.memberOverrides();
  const exePatches: ExePatch[] = [];
  const edits = project.edits();
  const textures = project.textureOverrides();
  if (!edits.length && !textures.length) return { members: overrides, exePatches };
  const src = fromOutput ? new BinImage(project.meta.source.bin) : img;
  try {
    const srcHed = fromOutput ? Hed.read(src) : hed;
    const byMember = new Map<number, { record: number; png: Uint8Array }[]>();
    for (const t of textures) {
      const png = new Uint8Array(fs.readFileSync(path.join(project.dir, t.png)));
      byMember.set(t.member, [...(byMember.get(t.member) ?? []), { record: t.record, png }]);
    }
    for (const [member, list] of byMember) {
      const base = overrides.get(member) ?? src.read(srcHed.extent(member).lba, srcHed.extent(member).sectors * 2048);
      overrides.set(member, applyTextureOverrides(base, list));
    }
    if (!edits.length) return { members: overrides, exePatches };
    const exeFile = findFile(readIso(src), '/SCUS_944.23');
    const exe = new PsxExe(src.read(exeFile.lba, exeFile.size));
    const areas = readAreas(exe);
    const replaced = new Map(overrides); // what the project replaced itself, before any room changes
    const source = (member: number) => src.read(srcHed.extent(member).lba, srcHed.extent(member).sectors * 2048);
    const original = (member: number) => overrides.get(member) ?? source(member);
    const texts = new HintTexts();
    let models: Map<number, Uint8Array> | undefined;
    const robotModels = () => (models ??= readRobotModels(ROBOT_MODEL_ROOMS.map((a) => parseLevel(src.read(srcHed.extent(areas[a].levelMember!).lba, srcHed.extent(areas[a].levelMember!).sectors * 2048)))));
    // Rooms that things are taken from are read as they are in the game, except for replaced textures.
    const assetRooms = new Map<number, AssetRoom>();
    const room = (areaId: number): AssetRoom => {
      const known = assetRooms.get(areaId);
      if (known) return known;
      const a = areas[areaId];
      if (a?.levelMember === undefined) throw new Error('Something was taken from a room that does not exist in this game.');
      const level = parseLevel(replaced.get(a.levelMember) ?? source(a.levelMember));
      const made = { area: areaId, stage: a.info & 0xffff, code: a.codeMember, level, vram: uploadedVram(level, a.textureMember === undefined ? [] : parsePack(replaced.get(a.textureMember) ?? source(a.textureMember))) };
      assetRooms.set(areaId, made);
      return made;
    };
    const byArea = new Map<number, LevelEdit[]>();
    for (const e of edits) if (!isGameEdit(e)) byArea.set(e.area, [...(byArea.get(e.area) ?? []), e]);
    // Monkeys added/removed change the stage total in the stage table (docs/re/objects.md §3.1).
    const stageDelta = new Map<number, number>();
    for (const [areaId, list] of byArea) {
      const member = areas[areaId]?.levelMember;
      if (member === undefined) throw new Error(`Edits refer to area ${areaId}, which has no level data`);
      const base = original(member);
      const level = parseLevel(base);
      try {
        const code = areas[areaId].codeMember;
        const handlers = readHandlers(exe, code === undefined ? undefined : original(code), areaId);
        const packMember = areas[areaId].textureMember;
        const sharers = areas.filter((a) => a.id !== areaId && a.textureMember !== undefined && a.textureMember === packMember && a.levelMember !== undefined);
        const compiled = compileLevel(base, level, list, {
          texts, handlers, robotModels: robotModels(), room, pack: packMember === undefined ? undefined : original(packMember),
          sharers: list.some((e) => 'from' in e || e.type === 'look' || e.type === 'land') ? sharers.map((a) => parseLevel(source(a.levelMember!))) : [],
        });
        overrides.set(member, compiled.bytes);
        if (compiled.pack) overrides.set(packMember!, compiled.pack);
        if (compiled.handlerList !== undefined) {
          const word = Buffer.alloc(4);
          word.writeUInt32LE(LEVEL_BASE + compiled.handlerList);
          exePatches.push({ addr: handlerListWord(areaId), bytes: word.toString('hex') });
        }
      } catch (e) {
        throw new Error(`${roomName(areas, areaId)}: ${(e as Error).message}`);
      }
      // Counted in the finished room: a level whose rooms hold fewer monkeys than it asks for could never be completed.
      const d = parseLevel(overrides.get(member)!).monkeys.spawns.length - level.monkeys.spawns.length;
      if (d) stageDelta.set(areas[areaId].info & 0xffff, (stageDelta.get(areas[areaId].info & 0xffff) ?? 0) + d);
    }
    // Whoever changes something in Crumbling Castle gets it without the original's one fatal catch.
    if ([...byArea.keys()].some((a) => (areas[a].info & 0xffff) === CASTLE_STAGE)) {
      const member = areas[CASTLE_LOCK_ROOM].levelMember!, free = withoutCastleLock(parseLevel(original(member)));
      if (free) overrides.set(member, free);
    }
    if (texts.sectors.length) overrides.set(HINT_TEXT_MEMBER, texts.appendTo(original(HINT_TEXT_MEMBER)));
    const stageEdits = edits.filter((e): e is StageEdit => e.type === 'stage');
    if (stageEdits.length || stageDelta.size) {
      const base = original(STAGE_TABLE_MEMBER);
      const totals: StageEdit[] = [...stageDelta].map(([stage, d]) => ({ type: 'stage', stage, monkeys: base[stage * 16 + 1] + d }));
      // Totals first so a required-captures edit is checked against the new total.
      const table = applyStageEdits(base, totals);
      for (const [stage] of stageDelta) {
        const o = stage * 16;
        // Specter Land's requirement covers all its stages together, so it is not tied to this entry's total.
        if (isSpecterLand(stage)) continue;
        if (!stageEdits.some((e) => e.stage === stage && e.required !== undefined) && table[o + 2] > table[o + 1]) table[o + 2] = table[o + 1];
      }
      overrides.set(STAGE_TABLE_MEMBER, applyStageEdits(table, stageEdits));
    }
    const titles = levelTitles(edits, areas);
    if (titles.size) for (const member of TITLE_MEMBERS) overrides.set(member, writeTitles(member, original(member), titles));
    const order = edits.find((e): e is OrderEdit => e.type === 'order');
    if (order) {
      const { members, patches } = orderPrograms(order.order, exe, (m) => overrides.get(m) ?? original(m)); // names go along
      for (const [member, bytes] of members) overrides.set(member, bytes);
      exePatches.push(...patches);
    }
    const newLand = edits.flatMap((e) => (e.type === 'land' ? [e.area] : []));
    for (const [member, bytes] of switchesPulled(newLand, (m) => overrides.get(m) ?? original(m))) overrides.set(member, bytes);
  } finally {
    if (fromOutput) src.close();
  }
  return { members: overrides, exePatches };
}

/** Names of stages on the game's screens: those given by hand, else that of a random level in it. */
export function levelTitles(edits: readonly LevelEdit[], areas: readonly { id: number; info: number }[]): Map<number, string> {
  const out = new Map<number, string>();
  for (const a of areas) {
    const stage = a.info & 0xffff, land = edits.find((e): e is LandEdit => e.type === 'land' && e.area === a.id);
    if (land?.name && !out.has(stage) && !isSpecterLand(stage)) out.set(stage, land.name); // its six parts share one name
  }
  for (const e of edits) if (e.type === 'stage' && e.name) out.set(e.stage, e.name);
  return out;
}

/** Re-open the output and check structure, contents, and sector integrity. */
function verify(binPath: string, project: Project, touched: Set<number>): void {
  const img = new BinImage(binPath);
  try {
    const vol = readIso(img);
    findFile(vol, '/SYSTEM.CNF');
    const hed = Hed.read(img);
    const { members, exePatches } = compileProject(project, img, hed, true);
    for (const [index, data] of members) {
      const e = hed.extent(index);
      const got = img.read(e.lba, data.length);
      if (Buffer.compare(Buffer.from(got), Buffer.from(data)) !== 0) throw new Error(`Build verification failed: member ${hex(index)} content mismatch`);
    }
    // No two payload members may overlap.
    const ext = hed.members().filter((m) => m.index < ABSOLUTE_FIRST).sort((a, b) => a.lba - b.lba);
    for (let i = 1; i < ext.length; i++) {
      if (ext[i].lba < ext[i - 1].lba + ext[i - 1].sectors) throw new Error(`Build verification failed: members ${hex(ext[i - 1].index)} and ${hex(ext[i].index)} overlap`);
    }
    if (ext[0].lba < DAT_LBA) throw new Error('Build verification failed: member before DAT start');
    for (const lba of touched) {
      const raw = img.rawSector(lba);
      if (isForm2(raw)) throw new Error(`Build verification failed: touched sector ${lba} is Form 2`);
      const want = edc(raw, 0x10, 0x808);
      const got = new DataView(raw.buffer).getUint32(0x818, true);
      if (want !== got) throw new Error(`Build verification failed: EDC mismatch at LBA ${lba}`);
    }
    const f = findFile(vol, '/SCUS_944.23');
    const exe = new PsxExe(img.read(f.lba, f.size));
    for (const p of exePatches) {
      const at = exe.offsetOf(p.addr);
      if (Buffer.from(exe.bytes.subarray(at, at + p.bytes.length / 2)).toString('hex') !== p.bytes) throw new Error('Build verification failed: the game program was not changed as planned');
    }
  } finally {
    img.close();
  }
}
