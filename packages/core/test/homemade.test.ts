import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { build } from '../src/build/build.js';
import { BinImage } from '../src/disc/image.js';
import { findFile, readIso } from '../src/disc/iso9660.js';
import { edc } from '../src/disc/sector.js';
import { parseLevel } from '../src/formats/level.js';
import { Hed, readMember } from '../src/game/archive.js';
import { readAreas } from '../src/game/areas.js';
import { PsxExe } from '../src/game/exe.js';
import { binFromCue, fingerprint, sha1File } from '../src/game/fingerprint.js';
import { STAGE_TABLE_MEMBER } from '../src/game/stageTable.js';
import type { LevelEdit } from '../src/project/levelEdits.js';
import { Project } from '../src/project/project.js';
import { tempDir } from './fixture.js';
import { LEVEL_MEMBER, ROOMS, homemadeDisc } from './homemade.js';

// Needs no game, so it also runs where the packages are made: on a Mac and on Windows.
const EDITS: LevelEdit[] = [
  { type: 'position', area: ROOMS[0], kind: 'item', index: 1, pos: [321, -128, -456] },
  { type: 'position', area: ROOMS[0], kind: 'start', index: 0, pos: [150, 0, 250] },
  { type: 'stage', stage: ROOMS[0], required: 1 },
];

/** A disc and a project in a folder such as people have: with spaces and letters beyond English. */
function begin() {
  const dir = path.join(tempDir(), 'Spiele für Jörg', 'Ape Escape');
  fs.mkdirSync(dir, { recursive: true });
  const { cue } = homemadeDisc(dir), bin = binFromCue(cue), fp = fingerprint(bin);
  const known = { title: 'Homemade', serial: 'HOME-00001', region: 'NTSC-U' as const, size: fp.size, sha1: fp.sha1, supported: true };
  return { dir, bin, cue, sha1: fp.sha1, fp, project: Project.create(path.join(dir, 'Mein Spiel.aeproj'), 'Mein Spiel', cue, { ...fp, known }) };
}

/** What a finished disc says about the things EDITS changes. */
function read(bin: string) {
  const img = new BinImage(bin);
  try {
    const hed = Hed.read(img), level = parseLevel(readMember(img, hed, LEVEL_MEMBER));
    return { item: level.items[1].pos, start: level.starts[0], required: readMember(img, hed, STAGE_TABLE_MEMBER)[ROOMS[0] * 16 + 2], items: level.items.length };
  } finally {
    img.close();
  }
}

describe('a disc made from nothing', () => {
  it('is read like a real one, and is not taken for one', () => {
    const { bin, fp } = begin(), img = new BinImage(bin);
    try {
      const f = findFile(readIso(img), '/SCUS_944.23'), areas = readAreas(new PsxExe(img.read(f.lba, f.size)));
      expect(areas.filter((a) => a.levelMember !== undefined).map((a) => a.id)).toEqual(ROOMS);
      const level = parseLevel(readMember(img, Hed.read(img), LEVEL_MEMBER));
      expect([level.items.length, level.starts.length, level.exits.length, level.terrain?.w]).toEqual([3, 1, 1, 4]);
    } finally {
      img.close();
    }
    expect(fp.known).toBeUndefined();
    expect(() => Project.create(path.join(path.dirname(bin), 'No.aeproj'), 'No', bin, fp)).toThrow(/not a supported/);
  });

  it('goes from an edit to a finished disc and back, twice, and the original stays as it was', () => {
    const { bin, sha1, project } = begin(), before = read(bin);
    project.setEdits(EDITS);
    // As after closing the editor and opening it again.
    const again = Project.open(project.dir);
    expect(again.edits()).toEqual(EDITS);
    const first = build(again);
    expect(read(first.bin)).toMatchObject({ item: [321, -128, -456], required: 1, items: 3, start: { pos: [150, 0, 250] } });
    expect(binFromCue(first.cue)).toBe(first.bin);

    again.setEdits([{ ...EDITS[0], pos: [0, -64, 0] } as LevelEdit]);
    const second = build(again);
    expect(read(second.bin)).toMatchObject({ item: [0, -64, 0], required: before.required, start: { pos: before.start.pos } });
    expect(read(path.join(again.buildDir, 'previous', path.basename(second.bin))).item).toEqual([321, -128, -456]);
    expect(fs.readdirSync(again.buildDir).sort()).toEqual(['latest', 'previous']); // nothing half-finished is left
    expect(fs.readdirSync(path.join(again.dir, 'backups')).some((f) => f.startsWith('edits.json.'))).toBe(true);

    expect(sha1File(bin)).toBe(sha1);
    const img = new BinImage(second.bin);
    try {
      for (let lba = 16; lba < img.sectorCount; lba++) {
        const raw = img.rawSector(lba);
        expect(new DataView(raw.buffer).getUint32(0x818, true), `sector ${lba}`).toBe(edc(raw, 0x10, 0x808));
      }
    } finally {
      img.close();
    }
  });

  it('keeps the last build when a new one fails, and says why', () => {
    const { bin, project } = begin();
    project.setEdits(EDITS);
    const good = build(project);
    project.setEdits([...EDITS, { type: 'stage', stage: ROOMS[1], required: 9 }]);
    expect(() => build(project)).toThrow(/cannot exceed the monkeys/);
    expect(read(good.bin).item).toEqual([321, -128, -456]);
    expect(fs.readdirSync(project.buildDir)).toEqual(['latest']);
    fs.appendFileSync(bin, new Uint8Array(2352));
    expect(() => build(project)).toThrow(/has changed since/);
  });

  it('finds the game again after it has moved', () => {
    const { bin, cue, dir, project } = begin();
    project.setEdits(EDITS);
    const place = path.join(dir, '..', 'Neu');
    fs.mkdirSync(place);
    for (const f of [bin, cue]) fs.renameSync(f, path.join(place, path.basename(f)));
    expect(() => build(project)).toThrow(/was not found/);
    const to = path.join(place, path.basename(cue));
    project.relocateSource(to, binFromCue(to));
    expect(read(build(Project.open(project.dir)).bin).required).toBe(1);
  });

  // Windows does not move a file that another program has open; elsewhere the running game just keeps the old one.
  it('builds again, or says what to do, while an emulator has the last build open', () => {
    const { project } = begin();
    project.setEdits(EDITS);
    const first = build(project), open = fs.openSync(first.bin, 'r');
    try {
      if (process.platform === 'win32') expect(() => build(project)).toThrow(/still open in your emulator/);
      else expect(read(build(project).bin).required).toBe(1);
    } finally {
      fs.closeSync(open);
    }
    expect(read(build(project).bin).item).toEqual([321, -128, -456]);
  });
});
