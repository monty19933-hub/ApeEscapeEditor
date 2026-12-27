import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterAll } from 'vitest';
import { BinImage } from '../src/disc/image.js';
import { findFile, readIso } from '../src/disc/iso9660.js';
import { Hed, readMember } from '../src/game/archive.js';
import { AreaEntry, readAreas } from '../src/game/areas.js';
import { PsxExe } from '../src/game/exe.js';
import { Level, parseLevel } from '../src/formats/level.js';
import { uploadedVram } from '../src/formats/textureMoves.js';
import { parsePack } from '../src/formats/texturePack.js';
import { readHandlers } from '../src/game/gimmickHandlers.js';
import { ROBOT_MODEL_ROOMS, readRobotModels } from '../src/game/robotModels.js';
import type { AssetRoom } from '../src/project/importAssets.js';
import type { CompileContext } from '../src/project/levelEdits.js';

/** The user's original image. Tests that need it are skipped when it's absent. */
export const SOURCE_BIN = process.env.AEE_SOURCE_BIN
  ?? path.resolve(__dirname, '../../../Ape Escape (USA)/Ape Escape (USA)/Ape Escape (USA).bin');
export const haveSource = fs.existsSync(SOURCE_BIN);

/** A temp folder deleted when the test file finishes (each built image is over 400 MB). */
const temps: string[] = [];
export function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aee-'));
  temps.push(dir);
  return dir;
}
afterAll(() => { for (const d of temps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

/** Every room on the disc with its parsed level. */
export function allRooms(): { area: AreaEntry; level: Level }[] {
  const img = new BinImage(SOURCE_BIN);
  try {
    const hed = Hed.read(img);
    const f = findFile(readIso(img), '/SCUS_944.23');
    return readAreas(new PsxExe(img.read(f.lba, f.size)))
      .filter((a) => a.levelMember !== undefined)
      .map((area) => ({ area, level: parseLevel(readMember(img, hed, area.levelMember!)) }));
  } finally {
    img.close();
  }
}

/** The game as the randomizer and the maker of random levels want it: rooms, and what a build knows about each. */
export function gameWorld(): { areas: AreaEntry[]; room(id: number): AssetRoom; context(id: number): CompileContext } {
  const rooms = allRooms(), members = new Map<number, Uint8Array>(), known = new Map<number, AssetRoom>();
  const img = new BinImage(SOURCE_BIN), hed = Hed.read(img), f = findFile(readIso(img), '/SCUS_944.23'), exe = new PsxExe(img.read(f.lba, f.size));
  for (const { area: a } of rooms) for (const m of [a.textureMember, a.codeMember]) if (m !== undefined && !members.has(m)) members.set(m, readMember(img, hed, m));
  img.close();
  const entry = (id: number) => rooms.find((r) => r.area.id === id)!;
  const member = (m: number | undefined) => (m === undefined ? undefined : members.get(m));
  const robotModels = readRobotModels(ROBOT_MODEL_ROOMS.map((a) => entry(a).level));
  const room = (id: number): AssetRoom => {
    if (!known.has(id)) {
      const { area, level } = entry(id), pack = member(area.textureMember);
      known.set(id, { area: id, stage: area.info & 0xffff, code: area.codeMember, level, vram: uploadedVram(level, pack ? parsePack(pack) : []) });
    }
    return known.get(id)!;
  };
  const context = (id: number): CompileContext => {
    const { area } = entry(id), t = area.textureMember;
    return { room, pack: member(t), robotModels, handlers: readHandlers(exe, member(area.codeMember), id), sharers: rooms.filter((r) => r.area.id !== id && t !== undefined && r.area.textureMember === t).map((r) => r.level) };
  };
  return { areas: rooms.map((r) => r.area), room, context };
}
