import { describe, expect, it } from 'vitest';
import { BinImage } from '../src/disc/image.js';
import { findFile, readIso } from '../src/disc/iso9660.js';
import { Hed, readMember } from '../src/game/archive.js';
import { PsxExe } from '../src/game/exe.js';
import { readAreas } from '../src/game/areas.js';
import { parseLevel } from '../src/formats/level.js';
import { buildLevelMesh } from '../src/formats/levelMesh.js';
import { parsePack, Vram } from '../src/formats/texturePack.js';
import { SOURCE_BIN, haveSource } from './fixture.js';

function open() {
  const img = new BinImage(SOURCE_BIN), hed = Hed.read(img), f = findFile(readIso(img), '/SCUS_944.23');
  return { img, hed, areas: readAreas(new PsxExe(img.read(f.lba, f.size))) };
}

describe.skipIf(!haveSource)('formats', () => {
  const { img, hed, areas } = haveSource ? open() : ({} as ReturnType<typeof open>);

  it('monkey totals per stage match published counts', () => {
    const per = new Map<number, number>();
    for (const a of areas) {
      if (a.levelMember === undefined) continue;
      const L = parseLevel(readMember(img, hed, a.levelMember));
      per.set(a.info, (per.get(a.info) ?? 0) + L.monkeys.spawns.length);
    }
    expect(per.get(0x10001)).toBe(4);   // Fossil Field
    expect(per.get(0x10002)).toBe(6);   // Primordial Ooze
    expect(per.get(0x10003)).toBe(7);   // Molten Lava
    expect(per.get(0x20004)).toBe(14);  // Thick Jungle
    expect(per.get(0x70011)).toBe(20);  // Crumbling Castle
  });

  it('area 1 (Fossil Field) names its monkeys', () => {
    const L = parseLevel(readMember(img, hed, areas[1].levelMember!));
    expect(L.monkeys.profiles.map((p) => p.name)).toEqual(['Noonan', 'Jorjy', 'Nati', 'Tray C']);
  });

  it('every level parses and builds textured meshes', () => {
    let tris = 0, textured = 0;
    for (const a of areas) {
      if (a.levelMember === undefined) continue;
      const L = parseLevel(readMember(img, hed, a.levelMember));
      const vram = new Vram();
      if (a.textureMember !== undefined) vram.uploadPack(parsePack(readMember(img, hed, a.textureMember)));
      const batches = buildLevelMesh(L, vram);
      for (const b of batches) {
        tris += b.owners.length;
        if (b.page) textured += b.owners.length;
        expect(b.positions.every(Number.isFinite)).toBe(true);
      }
    }
    expect(tris).toBeGreaterThan(50000);
    expect(textured / tris).toBeGreaterThan(0.3);
  });

  it('texture pack for area 3 has 76 records', () => {
    expect(parsePack(readMember(img, hed, 0x60)).length).toBe(76);
  });
});

describe.skipIf(!haveSource)('collision', () => {
  it('matches the research decoder triangle counts', async () => {
    const { collisionTris } = await import('../src/formats/collision.js');
    const img = new BinImage(SOURCE_BIN);
    const hed = Hed.read(img);
    // Counts from research/level.py collision_tris (area → [without zones, with zones]).
    const expected: Record<number, [number, number]> = { 0x5b: [50814, 53526], 0x5e: [124380, 126548], 0x61: [133756, 141652] };
    for (const [member, [plain, withZones]] of Object.entries(expected)) {
      const L = parseLevel(readMember(img, hed, Number(member)));
      expect(collisionTris(L).length, `member ${member}`).toBe(plain);
      expect(collisionTris(L, { zones: true }).length, `member ${member} zones`).toBe(withZones);
    }
  });
});
