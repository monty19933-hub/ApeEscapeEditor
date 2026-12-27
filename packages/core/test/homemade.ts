import * as fs from 'node:fs';
import * as path from 'node:path';
import { makeForm1Sector } from '../src/disc/sector.js';
import { ABSOLUTE_FIRST, DAT_LBA, HED_LBA } from '../src/game/archive.js';
import { AREA_TABLE, DEST_LEVEL, RECORDS_START } from '../src/game/areas.js';
import { HINT_TEXT_MEMBER } from '../src/formats/hintText.js';
import { TITLE_MEMBERS } from '../src/game/levelTitles.js';
import { MONKEY_PICTURES_MEMBER, SMALL_MODELS_MEMBER } from '../src/game/monkeyLooks.js';
import { ALWAYS_LOADED_MEMBER } from '../src/game/objectLooks.js';
import { STAGE_TABLE_MEMBER } from '../src/game/stageTable.js';

/**
 * A disc made from nothing, with not a byte of the game on it: a file system, the archive, the table of rooms, the
 * table of levels and one little room that two areas share. It cannot be played. It is there so that saving and
 * building are tested on machines without the game, above all on Windows.
 */
export const ROOMS = [0x01, 0x09]; // where the build looks for the hint robots' models
export const LEVEL_MEMBER = 0x40;
const PROGRAM = 0x800a0000, PROGRAM_SIZE = 0x18000, PROGRAM_LBA = 20, SECTOR = 2048;
const EMPTY = [ALWAYS_LOADED_MEMBER, SMALL_MODELS_MEMBER, MONKEY_PICTURES_MEMBER];

const put = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const letters = (b: Uint8Array, at: number, text: string, width = text.length) => {
  for (let i = 0; i < width; i++) b[at + i] = i < text.length ? text.charCodeAt(i) : 0x20;
};

/** Flat ground of 4 × 4 squares, one start, one exit and three things to pick up. */
export function homemadeRoom(): Uint8Array {
  const b = new Uint8Array(0x1400), v = put(b), W = 4, H = 4;
  for (const [i, x] of [100, 0, 200, 0, -500, 900, 0, 0, 4096].entries()) v.setInt32(i * 4, x, true);
  v.setUint32(0x240, 1, true);
  for (const [i, x] of [0, 700, 0, 700, 0, 64, 64, 64, ROOMS[1], 0].entries()) v.setInt32(0x244 + i * 4, x, true);
  const section = (i: number, offset: number, size: number) => {
    v.setUint32(0x4c4 + i * 4, offset, true);
    v.setUint32(0x504 + i * 4, size, true);
  };
  // Geometry: ground, an empty library, no pieces, an empty collision grid.
  const geo = 0x600, ground = geo + 0x20;
  v.setUint16(ground, W, true);
  v.setUint16(ground + 2, H, true);
  v.setUint32(ground + 4, 1, true);
  const colour = ground + 8 + W * H * 4, corners = colour + 4, heights = corners + W * H * 8;
  b.set([90, 160, 70, 0], colour);
  const after = (heights + ((W + 1) * (H + 1) + W * H) * 2 + 3) & ~3;
  const library = after, pieces = library + 8, grid = pieces + 8, squares = grid + 20;
  for (const [i, at] of [ground, library, pieces, grid].entries()) v.setUint32(geo + 4 + i * 4, (at - geo) / 4, true);
  v.setInt16(squares, W, true);
  v.setInt16(squares + 2, H, true);
  for (let i = 0; i < W * H; i++) v.setInt16(squares + 4 + i * 2, -1, true);
  const records = squares + 4 + W * H * 2;
  for (const [i, at] of [squares, records, records + 4, records + 8, records + 8].entries()) v.setUint32(grid + i * 4, at - grid, true);
  const end = records + 16;
  section(3, geo, end - geo);
  // Things to pick up.
  const items = (end + 15) & ~15;
  v.setUint16(items + 4, 3, true);
  for (let i = 0; i < 3; i++) for (const [k, x] of [1, i * 200 - 200, -64, 300].entries()) v.setInt16(items + 8 + i * 16 + k * 2, x, true);
  section(6, items, 8 + 3 * 16);
  return b;
}

/** Writes the disc and gives back its two files. */
export function homemadeDisc(dir: string): { bin: string; cue: string } {
  const room = homemadeRoom(), stages = new Uint8Array(SECTOR);
  for (let s = 0; s < 0x20; s++) stages.set([0, 3, 2], s * 16);
  const members = new Map<number, Uint8Array>([[STAGE_TABLE_MEMBER, stages], [LEVEL_MEMBER, room]]);
  // What the editor also opens, all of it empty: letters, pictures, models, texts and the programs with the names of levels.
  for (const m of [0x03, 0x06, HINT_TEXT_MEMBER, ...EMPTY]) members.set(m, new Uint8Array(SECTOR));
  for (const m of TITLE_MEMBERS) members.set(m, new Uint8Array(0xa800));

  const program = new Uint8Array(0x800 + PROGRAM_SIZE), p = put(program), at = (a: number) => a - PROGRAM + 0x800;
  letters(program, 0, 'PS-X EXE');
  p.setUint32(0x18, PROGRAM, true);
  p.setUint32(0x1c, PROGRAM_SIZE, true);
  for (const [i, area] of ROOMS.entries()) {
    const chain = RECORDS_START + i * 0x20;
    p.setUint32(at(AREA_TABLE) + area * 8, chain, true);
    p.setUint32(at(AREA_TABLE) + area * 8 + 4, area, true);
    p.setUint16(at(chain), LEVEL_MEMBER, true);
    p.setUint32(at(chain) + 4, DEST_LEVEL, true);
    p.setInt16(at(chain) + 10, -1, true);
  }

  const sectors = new Map<number, Uint8Array>();
  const write = (lba: number, data: Uint8Array) => {
    for (let i = 0; i * SECTOR < data.length; i++) sectors.set(lba + i, data.slice(i * SECTOR, (i + 1) * SECTOR));
    return lba + Math.ceil(data.length / SECTOR);
  };
  const index = new Uint8Array(SECTOR);
  let next = DAT_LBA + 1;
  for (const [m, data] of members) {
    if (m >= ABSOLUTE_FIRST) throw new Error('not a member');
    put(index).setUint32(m * 4, ((Math.ceil(data.length / SECTOR) << 20) | (next - DAT_LBA)) >>> 0, true);
    next = write(next, data);
  }
  write(HED_LBA, index);
  write(PROGRAM_LBA, program);
  const settings = new TextEncoder().encode('BOOT = cdrom:\\SCUS_944.23;1\r\n');
  write(19, settings);

  const entry = (name: string, lba: number, size: number, folder = false) => {
    const r = new Uint8Array((33 + name.length + 1) & ~1), d = put(r);
    r[0] = r.length;
    d.setUint32(2, lba, true);
    d.setUint32(6, lba);
    d.setUint32(10, size, true);
    d.setUint32(14, size);
    r[25] = folder ? 2 : 0;
    r[32] = name.length;
    letters(r, 33, name);
    return r;
  };
  const root = new Uint8Array(SECTOR);
  let o = 0;
  for (const r of [entry('\0', 18, SECTOR, true), entry('\x01', 18, SECTOR, true), entry('SCUS_944.23;1', PROGRAM_LBA, program.length), entry('SYSTEM.CNF;1', 19, settings.length)]) {
    root.set(r, o);
    o += r.length;
  }
  write(18, root);
  const volume = new Uint8Array(SECTOR), total = next + 2;
  volume[0] = 1;
  letters(volume, 1, 'CD001');
  volume[6] = 1;
  letters(volume, 8, 'PLAYSTATION', 32);
  letters(volume, 40, 'HOMEMADE', 32);
  put(volume).setUint32(80, total, true);
  put(volume).setUint32(84, total);
  volume.set(entry('\0', 18, SECTOR, true), 156);
  write(16, volume);

  const empty = new Uint8Array(SECTOR), bin = path.join(dir, 'Homemade.bin'), cue = path.join(dir, 'Homemade.cue');
  fs.writeFileSync(bin, Buffer.concat(Array.from({ length: total }, (_, lba) => makeForm1Sector(lba, sectors.get(lba) ?? empty))));
  fs.writeFileSync(cue, 'FILE "Homemade.bin" BINARY\r\n  TRACK 01 MODE2/2352\r\n    INDEX 01 00:00:00\r\n');
  return { bin, cue };
}
