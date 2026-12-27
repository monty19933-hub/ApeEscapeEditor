import { describe, expect, it } from 'vitest';
import { BinImage } from '../src/disc/image.js';
import { readIso, findFile } from '../src/disc/iso9660.js';
import { isForm2, regenerate } from '../src/disc/sector.js';
import { Hed, DAT_LBA } from '../src/game/archive.js';
import { PsxExe } from '../src/game/exe.js';
import { readAreas } from '../src/game/areas.js';
import { SOURCE_BIN, haveSource } from './fixture.js';

describe.skipIf(!haveSource)('original disc', () => {
  const img = haveSource ? new BinImage(SOURCE_BIN) : undefined!;

  it('regenerated EDC/ECC reproduces original sectors exactly (sampled form1 + form2)', () => {
    let f1 = 0, f2 = 0;
    for (let lba = 0; lba < img.sectorCount; lba += 97) {
      const raw = img.rawSector(lba);
      const copy = raw.slice();
      regenerate(copy, true);
      expect(Buffer.compare(Buffer.from(copy), Buffer.from(raw)), `LBA ${lba}`).toBe(0);
      isForm2(raw) ? f2++ : f1++;
    }
    expect(f1).toBeGreaterThan(100);
    expect(f2).toBeGreaterThan(100);
  });

  it('parses the ISO9660 tree', () => {
    const vol = readIso(img);
    expect(vol.volumeSpaceSize).toBe(img.sectorCount);
    expect(vol.files.length).toBe(69);
    expect(findFile(vol, '/SCUS_944.23').lba).toBe(24);
    expect(findFile(vol, '/KKIIDDZZ.DAT').lba).toBe(DAT_LBA);
  });

  it('HED members tile DAT and BNS exactly', () => {
    const vol = readIso(img);
    const hed = Hed.read(img);
    const dat = findFile(vol, '/KKIIDDZZ.DAT');
    const bns = findFile(vol, '/KKIIDDZZ.BNS');
    const inPayload = hed.members().filter((m) => m.index < 0x1c0);
    let next = DAT_LBA;
    for (const m of inPayload) {
      expect(m.lba, `member ${m.index}`).toBe(next);
      next += m.sectors;
    }
    expect(next).toBe(bns.lba + bns.size / 2048);
    expect(dat.lba + dat.size / 2048).toBe(bns.lba);
    // STR entries are absolute and match ISO files
    const strLbas = new Set(vol.files.filter((f) => f.path.endsWith('.STR')).map((f) => f.lba));
    for (const m of hed.members().filter((m) => m.index >= 0x1c0)) expect(strLbas.has(m.lba)).toBe(true);
  });

  it('reads the area table', () => {
    const vol = readIso(img);
    const f = findFile(vol, '/SCUS_944.23');
    const exe = new PsxExe(img.read(f.lba, f.size));
    expect(exe.pc0).toBe(0x800a3660);
    const areas = readAreas(exe);
    const a3 = areas[3];
    expect(a3.textureMember).toBe(0x60);
    expect(a3.levelMember).toBe(0x61);
    expect(a3.codeMember).toBe(0x18d);
    expect(a3.soundMember).toBe(0x5f);
    expect(areas.filter((a) => a.levelMember !== undefined).length).toBeGreaterThan(90);
  });
});
