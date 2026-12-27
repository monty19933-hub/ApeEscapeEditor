import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BinImage } from '../src/disc/image.js';
import { Hed, readMember } from '../src/game/archive.js';
import { Project } from '../src/project/project.js';
import { build, levelTitles } from '../src/build/build.js';
import { TITLE_MEMBERS, hasTitle, readTitles, titleStage, writeTitles } from '../src/game/levelTitles.js';
import type { LevelEdit } from '../src/project/levelEdits.js';
import { SOURCE_BIN, haveSource, tempDir } from './fixture.js';

const fp = { path: SOURCE_BIN, size: 432238800, sha1: '466cce4bcd6992f57227abd270323bcdad2fb7fc',
  known: { title: 'Ape Escape (USA)', serial: 'SCUS-94423', region: 'NTSC-U' as const, size: 432238800, sha1: '466cce4bcd6992f57227abd270323bcdad2fb7fc', supported: true } };

function tmpProject() {
  const dir = tempDir();
  return Project.create(path.join(dir, 'Test.aeproj'), 'Test', SOURCE_BIN.replace(/\.bin$/, '.cue'), fp);
}

describe.skipIf(!haveSource)('build', () => {
  it('an empty project rebuilds a byte-identical image', () => {
    const p = tmpProject();
    const r = build(p, { trustSource: true });
    const a = new BinImage(SOURCE_BIN), b = new BinImage(r.bin);
    expect(b.sectorCount).toBe(a.sectorCount);
    for (const lba of [0, 16, 23, 24, 355, 356, 1000, 29028, 183774]) {
      expect(Buffer.compare(Buffer.from(a.rawSector(lba)), Buffer.from(b.rawSector(lba))), `LBA ${lba}`).toBe(0);
    }
    expect(fs.readFileSync(r.cue, 'utf8')).toContain('MODE2/2352');
  });

  it('places in-place and appended member overrides and keeps the previous build', () => {
    const p = tmpProject();
    const src = new BinImage(SOURCE_BIN);
    const hed = Hed.read(src);
    const small = readMember(src, hed, 0x61).slice();
    small[0x10] ^= 0xff;
    const big = new Uint8Array(hed.extent(0x60).sectors * 2048 + 5000).fill(0x5a);
    p.setMemberOverride(0x61, small);
    p.setMemberOverride(0x60, big);
    build(p, { trustSource: true });
    const r = build(p, { trustSource: true });
    expect(fs.existsSync(path.join(p.buildDir, 'previous'))).toBe(true);
    const out = new BinImage(r.bin);
    const h2 = Hed.read(out);
    expect(h2.extent(0x61).lba).toBe(hed.extent(0x61).lba);
    expect(Buffer.compare(Buffer.from(readMember(out, h2, 0x61)), Buffer.from(small))).toBe(0);
    expect(h2.extent(0x60).lba).toBe(src.sectorCount);
    expect(out.sectorCount).toBe(src.sectorCount + Math.ceil(big.length / 2048));
    expect(Buffer.compare(Buffer.from(readMember(out, h2, 0x60).subarray(0, big.length)), Buffer.from(big))).toBe(0);
    expect(r.manifest.members.map((m) => m.placement).sort()).toEqual(['appended', 'in-place']);
  });
});

describe.skipIf(!haveSource)('level edits', () => {
  it('compiles a position edit into the level member and nothing else', async () => {
    const { parseLevel } = await import('../src/formats/level.js');
    const p = tmpProject();
    const src = new BinImage(SOURCE_BIN);
    const hed = Hed.read(src);
    const orig = readMember(src, hed, 0x5e); // area 2 (Primordial Ooze)
    const L = parseLevel(orig);
    const it0 = L.items[0];
    p.setEdits([{ type: 'position', area: 2, kind: 'item', index: 0, pos: [it0.pos[0] + 512, it0.pos[1], it0.pos[2]] }]);
    const r = build(p, { trustSource: true });
    const out = new BinImage(r.bin);
    const got = readMember(out, Hed.read(out), 0x5e);
    const L2 = parseLevel(got);
    expect(L2.items[0].pos).toEqual([it0.pos[0] + 512, it0.pos[1], it0.pos[2]]);
    let diff = 0;
    for (let i = 0; i < orig.length; i++) if (orig[i] !== got[i]) diff++;
    expect(diff).toBeLessThanOrEqual(2);
    expect(r.manifest.members).toHaveLength(1);
  });
});

describe.skipIf(!haveSource)('adding and removing pickups', () => {
  it('adds a pickup by relocating the item section, and removes one in place', async () => {
    const { parseLevel } = await import('../src/formats/level.js');
    const { applyLevelEdits, MAX_ITEMS_PER_AREA } = await import('../src/project/levelEdits.js');
    const src = new BinImage(SOURCE_BIN);
    const hed = Hed.read(src);
    const orig = readMember(src, hed, 0x5e); // Primordial Ooze, 26 pickups
    const L = parseLevel(orig);
    expect(L.items).toHaveLength(26);

    const added = applyLevelEdits(orig, L, [
      { type: 'add', area: 2, kind: 'item', id: 'a', itemType: 3, pos: [4096, -2752, -2560] },
      { type: 'position', area: 2, kind: 'item', index: 0, pos: [1, 2, 3] },
    ]);
    const A = parseLevel(added);
    expect(A.items).toHaveLength(27);
    expect(A.items[0].pos).toEqual([1, 2, 3]);
    expect(A.items[26]).toMatchObject({ type: 3, pos: [4096, -2752, -2560] });
    expect(A.sections[6].offset).toBeGreaterThan(L.sections[9].offset); // relocated past the last section
    expect(added.length).toBe(orig.length); // fits in the sector slack
    // Everything else is untouched: other sections parse identically.
    expect(A.objects.map((o) => o.pos)).toEqual(L.objects.map((o) => o.pos));
    expect(A.monkeys.profiles).toEqual(L.monkeys.profiles);
    expect(A.instances.length).toBe(L.instances.length);

    const removed = applyLevelEdits(orig, L, [{ type: 'remove', area: 2, kind: 'item', index: 0 }]);
    const R = parseLevel(removed);
    expect(R.items).toHaveLength(25);
    expect(R.items[0].pos).toEqual(L.items[1].pos);
    expect(R.sections[6].offset).toBe(L.sections[6].offset);

    const tooMany = Array.from({ length: MAX_ITEMS_PER_AREA }, (_, i) =>
      ({ type: 'add' as const, area: 2, kind: 'item' as const, id: `n${i}`, itemType: 3, pos: [0, 0, 0] as [number, number, number] }));
    expect(() => applyLevelEdits(orig, L, tooMany)).toThrow(/at most 32/);
  });
});

describe.skipIf(!haveSource)('scenery moves carry their collision volume', () => {
  it('shifts linked block C volumes by the same delta', async () => {
    const { parseLevel } = await import('../src/formats/level.js');
    const { applyLevelEdits } = await import('../src/project/levelEdits.js');
    const src = new BinImage(SOURCE_BIN);
    const hed = Hed.read(src);
    // Find an area with a volume linked to an instance.
    for (const member of [0x5b, 0x5e, 0x61, 0x64, 0x69]) {
      const orig = readMember(src, hed, member);
      const L = parseLevel(orig);
      const vol = L.collision.volumes.find((x) => x.instance >= 0);
      if (!vol) continue;
      const ins = L.instances[vol.instance];
      const out = applyLevelEdits(orig, L, [{ type: 'position', area: 0, kind: 'instance', index: vol.instance, pos: [ins.pos[0] + 256, ins.pos[1] - 128, ins.pos[2]] }]);
      const L2 = parseLevel(out);
      const vol2 = L2.collision.volumes.find((x) => x.offset === vol.offset)!;
      expect(vol2.pos).toEqual([vol.pos[0] + 256, vol.pos[1] - 128, vol.pos[2]]);
      expect(L2.instances[vol.instance].pos).toEqual([ins.pos[0] + 256, ins.pos[1] - 128, ins.pos[2]]);
      // Unlinked volumes are untouched.
      const other = L.collision.volumes.find((x) => x.instance !== vol.instance)!;
      expect(L2.collision.volumes.find((x) => x.offset === other.offset)!.pos).toEqual(other.pos);
      return;
    }
    throw new Error('no linked volume found');
  });
});

describe.skipIf(!haveSource)('stage table', () => {
  it('parses the retail table and compiles a required-captures edit', async () => {
    const { parseStageTable, applyStageEdits } = await import('../src/game/stageTable.js');
    const src = new BinImage(SOURCE_BIN);
    const hed = Hed.read(src);
    const table = parseStageTable(readMember(src, hed, 0x16));
    expect(table[1]).toMatchObject({ areas: 1, monkeys: 4, required: 3, specterCoins: 1 });
    expect(table[0x11]).toMatchObject({ monkeys: 20, required: 20 });
    expect(table.slice(0, 0x20).reduce((n, s) => n + s.monkeys, 0)).toBe(204);
    const out = parseStageTable(applyStageEdits(readMember(src, hed, 0x16), [{ type: 'stage', stage: 1, required: 4 }]));
    expect(out[1].required).toBe(4);
    expect(() => applyStageEdits(readMember(src, hed, 0x16), [{ type: 'stage', stage: 1, required: 5 }])).toThrow(/cannot exceed/);
    const p = tmpProject();
    p.setEdits([{ type: 'stage', stage: 2, required: 6 }]);
    const r = build(p, { trustSource: true });
    const built = new BinImage(r.bin);
    expect(parseStageTable(readMember(built, Hed.read(built), 0x16))[2].required).toBe(6);
    expect(r.manifest.members.map((m) => m.index)).toEqual(['0x016']);
  });
});

describe.skipIf(!haveSource)('names of levels on the game\'s screens', () => {
  it('writes new names into all four programs, by hand before those of random levels, and changes nothing else in them', () => {
    const src = new BinImage(SOURCE_BIN), hed = Hed.read(src);
    const original = readTitles(0x186, readMember(src, hed, 0x186));
    expect(original.slice(0, 3)).toEqual(['Fossil Field', 'Primordial Ooze', 'Molten Lava']);
    expect(original[21]).toBe('Peak Point Matrix');
    for (const m of TITLE_MEMBERS) expect(readTitles(m, readMember(src, hed, m))).toEqual(original);
    const names = new Map([[1, 'My  First Level! '], [0x1e, 'The very last battle of all'], [0x18, 'Funfair'], [0x20, 'nowhere'], [2, ' ']]);
    for (const m of TITLE_MEMBERS) {
      const before = readMember(src, hed, m), after = writeTitles(m, before, names), now = readTitles(m, after);
      expect(now).toEqual(['My First Level!', ...original.slice(1, 20), 'Funfair', 'The very last all']);
      expect(after.length).toBe(before.length);
      // Only the new list and the instructions that point to it.
      const changed = [...after.keys()].filter((i) => after[i] !== before[i]);
      expect(changed.filter((i) => i < 0x3000 && i % 4 > 1)).toEqual([]);
    }
    expect([titleStage(0x1b), titleStage(1), titleStage(0x1f), hasTitle(0x07)]).toEqual([0x18, 1, undefined, true]);
    const areas = [{ id: 1, info: 0x10001 }, { id: 2, info: 0x10002 }, { id: 3, info: 0x10002 }];
    const land = (area: number, name: string) => ({ type: 'land', area, name }) as unknown as LevelEdit;
    expect([...levelTitles([land(3, 'Second'), land(2, 'First'), land(1, 'Random'), { type: 'stage', stage: 1, name: 'By hand' }], areas)]).toEqual([[1, 'By hand'], [2, 'First']]);
    src.close();
  });
});

describe.skipIf(!haveSource)('adding and removing monkeys', () => {
  it('fills the next spawn row and profile slot and bumps the stage total', async () => {
    const { parseLevel } = await import('../src/formats/level.js');
    const { parseStageTable } = await import('../src/game/stageTable.js');
    const p = tmpProject();
    p.setEdits([
      { type: 'add', area: 1, kind: 'monkey', id: 'm1', node: 163, name: 'Newbie', description: 'Made in the editor' },
    ]);
    const r = build(p, { trustSource: true });
    const out = new BinImage(r.bin);
    const hed2 = Hed.read(out);
    const L = parseLevel(readMember(out, hed2, 0x5b));
    expect(L.monkeys.spawns.map((s) => s.candidates.map((c) => c.node))).toEqual([[130], [149], [5], [194], [163]]);
    expect(L.monkeys.profiles.map((x) => x.name)).toEqual(['Noonan', 'Jorjy', 'Nati', 'Tray C', 'Newbie']);
    expect(L.monkeys.profiles[4].description).toBe('Made in the editor');
    expect(L.monkeys.profiles[4].params).toEqual(L.monkeys.profiles[0].params);
    expect(parseStageTable(readMember(out, hed2, 0x16))[1]).toMatchObject({ monkeys: 5, required: 3 });
    expect(r.manifest.members.map((m) => m.index).sort()).toEqual(['0x016', '0x05b']);
  });

  it('dresses new monkeys and leaves the others as they are', async () => {
    const { parseLevel } = await import('../src/formats/level.js');
    const { monkeyDress, monkeyProfile, usualTemper } = await import('../src/game/monkeyDress.js');
    const p = tmpProject(), src = new BinImage(SOURCE_BIN), before = parseLevel(readMember(src, Hed.read(src), 0x5b));
    p.setEdits([
      { type: 'add', area: 1, kind: 'monkey', id: 'm1', node: 163, name: 'Red', description: 'Dressed', clothes: 'red' },
      { type: 'add', area: 1, kind: 'monkey', id: 'm2', node: 162, name: 'White', description: 'Armed', clothes: 'white', gear: ['raygun'], temper: { speed: 5, attack: 0 } },
      { type: 'add', area: 1, kind: 'monkey', id: 'm3', node: 161, name: 'Same', description: 'Armed', gear: ['missiles'] },
    ]);
    expect(Project.open(p.dir).edits).toEqual(p.edits);
    const out = new BinImage(build(p, { trustSource: true }).bin), L = parseLevel(readMember(out, Hed.read(out), 0x5b));
    const own = monkeyDress(before, 0)!;
    expect([4, 5, 6].map((i) => monkeyDress(L, i))).toEqual([{ clothes: 'red', gear: ['gun', 'missiles'], temper: usualTemper('red') }, { clothes: 'white', gear: ['raygun'], temper: { ...usualTemper('white'), speed: 5, attack: 0 } }, { ...own, gear: ['missiles'] }]);
    expect(L.monkeys.profiles.slice(4).map((x) => `${x.name}: ${x.description}`)).toEqual(['Red: Dressed', 'White: Armed', 'Same: Armed']);
    for (let i = 0; i < 4; i++) expect(monkeyProfile(L, i)).toEqual(monkeyProfile(before, i));
  });

  it('dresses and renames original monkeys, also when others are removed or added', async () => {
    const { parseLevel } = await import('../src/formats/level.js');
    const { monkeyDress, monkeyProfile, usualTemper } = await import('../src/game/monkeyDress.js');
    const p = tmpProject(), src = new BinImage(SOURCE_BIN), before = parseLevel(readMember(src, Hed.read(src), 0x5b));
    p.setEdits([
      { type: 'monkey', area: 1, kind: 'monkey', index: 0, gear: ['raygun'] },
      { type: 'monkey', area: 1, kind: 'monkey', index: 1, clothes: 'black' },
      { type: 'monkey', area: 1, kind: 'monkey', index: 3, clothes: 'red', gear: [], name: 'Boss', temper: { alert: 0 } },
      { type: 'remove', area: 1, kind: 'monkey', index: 1 },
      { type: 'add', area: 1, kind: 'monkey', id: 'm1', node: 163, name: 'New', description: 'Like the original first' },
    ]);
    expect(Project.open(p.dir).edits).toEqual(p.edits);
    const out = new BinImage(build(p, { trustSource: true }).bin), L = parseLevel(readMember(out, Hed.read(out), 0x5b));
    const own = [0, 1, 2, 3].map((i) => monkeyDress(before, i)!), was = before.monkeys.profiles;
    expect([0, 1, 2, 3].map((i) => monkeyDress(L, i))).toEqual([{ ...own[0], gear: ['raygun'] }, own[2], { clothes: 'red', gear: [], temper: { ...usualTemper('red'), alert: 0 } }, own[0]]);
    expect(L.monkeys.profiles.map((x) => x.name)).toEqual([was[0].name, was[2].name, 'Boss', 'New']);
    expect(L.monkeys.profiles[2].description).toBe(was[3].description);
    // Weapons alone leave the temper alone; the untouched monkey is the same to the byte.
    expect(monkeyProfile(L, 0).slice(0, 0x1e)).toEqual(monkeyProfile(before, 0).slice(0, 0x1e));
    expect(monkeyProfile(L, 1)).toEqual(monkeyProfile(before, 2));
  });

  it('removes a monkey, compacting rows and profiles, and lowers total and required if needed', async () => {
    const { parseLevel } = await import('../src/formats/level.js');
    const { parseStageTable } = await import('../src/game/stageTable.js');
    const p = tmpProject();
    p.setEdits([{ type: 'remove', area: 1, kind: 'monkey', index: 1 }, { type: 'remove', area: 1, kind: 'monkey', index: 2 }]);
    const r = build(p, { trustSource: true });
    const out = new BinImage(r.bin);
    const hed2 = Hed.read(out);
    const L = parseLevel(readMember(out, hed2, 0x5b));
    expect(L.monkeys.profiles.map((x) => x.name)).toEqual(['Noonan', 'Tray C']);
    expect(L.monkeys.spawns.map((s) => s.candidates.map((c) => c.node))).toEqual([[130], [194]]);
    expect(parseStageTable(readMember(out, hed2, 0x16))[1]).toMatchObject({ monkeys: 2, required: 2 });
  });
});

describe.skipIf(!haveSource)('adding and removing objects', () => {
  it('adds copies of an existing type via a new record table and disables removed ones', async () => {
    const { parseLevel } = await import('../src/formats/level.js');
    const { applyLevelEdits } = await import('../src/project/levelEdits.js');
    const src = new BinImage(SOURCE_BIN);
    const hed = Hed.read(src);
    const orig = readMember(src, hed, 0x5e); // Primordial Ooze: 5 records (0x0b, 0x28 ×3, 0x83)
    const L = parseLevel(orig);
    expect(L.objects.map((o) => o.type)).toEqual([0x0b, 0x28, 0x28, 0x28, 0x83]);
    const out = applyLevelEdits(orig, L, [
      { type: 'add', area: 2, kind: 'object', id: 'p1', objectType: 0x28, pos: [3328, -2560, -2816] },
      { type: 'remove', area: 2, kind: 'object', index: 2 },
    ]);
    const A = parseLevel(out);
    expect(A.objects.map((o) => o.type)).toEqual([0x0b, 0x28, 0xffff, 0x28, 0x83, 0x28]);
    expect(A.objects[5].pos).toEqual([3328, -2560, -2816]);
    expect(A.objects[5].link).toBe(-1);
    // Model/animation offsets of the copy equal the template's; nothing else in the level changed.
    const v = (b: Uint8Array, o: number) => new DataView(b.buffer, b.byteOffset).getUint32(o, true);
    expect(v(out, A.objects[5].offset + 0x18)).toBe(v(orig, L.objects[1].offset + 0x18));
    expect(A.monkeys.profiles).toEqual(L.monkeys.profiles);
    expect(A.items.map((i) => i.pos)).toEqual(L.items.map((i) => i.pos));
    expect(() => applyLevelEdits(orig, L, [{ type: 'add', area: 2, kind: 'object', id: 'x', objectType: 0x03, pos: [0, 0, 0] }])).toThrow(/already have one/);
    const many = Array.from({ length: 13 }, (_, i) => ({ type: 'add' as const, area: 2, kind: 'object' as const, id: `n${i}`, objectType: 0x28, pos: [0, 0, 0] as [number, number, number] }));
    expect(() => applyLevelEdits(orig, L, many)).toThrow(/at most 16/);
  });
});

describe.skipIf(!haveSource)('adding scenery with collision', () => {
  it('copies an instance and its own collision volume, appending new tables without overlap', async () => {
    const { parseLevel } = await import('../src/formats/level.js');
    const { applyLevelEdits, sectionsEnd } = await import('../src/project/levelEdits.js');
    const { collisionTris } = await import('../src/formats/collision.js');
    const src = new BinImage(SOURCE_BIN);
    const hed = Hed.read(src);
    const orig = readMember(src, hed, 0x5e); // Primordial Ooze
    const L = parseLevel(orig);
    const tpl = L.instances[122];
    const vols = L.collision.volumes.filter((v) => v.instance === 122);
    expect(vols.length).toBe(1);
    const out = applyLevelEdits(orig, L, [
      { type: 'add', area: 2, kind: 'scenery', id: 's1', template: 122, pos: [4096, -2560, -2560], collision: true },
      // Grow other sections in the same build to check the appended data never overlaps.
      ...Array.from({ length: 6 }, (_, i) => ({ type: 'add' as const, area: 2, kind: 'item' as const, id: `i${i}`, itemType: 3, pos: [i * 100, -2700, 0] as [number, number, number] })),
      { type: 'add', area: 2, kind: 'object', id: 'o1', objectType: 0x28, pos: [0, -2560, 0] },
    ]);
    const A = parseLevel(out);
    expect(A.instances.length).toBe(L.instances.length + 1);
    const ni = A.instances[L.instances.length];
    expect(ni).toMatchObject({ model: tpl.model, rot: tpl.rot, pos: [4096, -2560, -2560] });
    expect(A.collision.volumes.length).toBe(L.collision.volumes.length + 1);
    const nv = A.collision.volumes[A.collision.volumes.length - 1];
    const d = [vols[0].pos[0] - tpl.pos[0], vols[0].pos[1] - tpl.pos[1], vols[0].pos[2] - tpl.pos[2]];
    expect(nv.pos).toEqual([4096 + d[0], -2560 + d[1], -2560 + d[2]]);
    expect(nv).toMatchObject({ p: vols[0].p, shape: vols[0].shape, cls: vols[0].cls, kind: vols[0].kind, attr: vols[0].attr, instance: L.instances.length });
    // Everything else still parses identically.
    expect(A.items.length).toBe(L.items.length + 6);
    expect(A.objects.length).toBe(L.objects.length + 1);
    expect(A.collision.records.length).toBe(L.collision.records.length);
    expect(A.monkeys.profiles).toEqual(L.monkeys.profiles);
    expect(A.instances.slice(0, L.instances.length).map((i) => i.pos)).toEqual(L.instances.map((i) => i.pos));
    expect(collisionTris(A).length).toBeGreaterThan(collisionTris(L).length);
    expect(sectionsEnd(out)).toBeGreaterThan(sectionsEnd(orig));
  });
});

describe.skipIf(!haveSource)('collision boxes', () => {
  it('adds a box, moves and disables original volumes', async () => {
    const { parseLevel } = await import('../src/formats/level.js');
    const { applyLevelEdits } = await import('../src/project/levelEdits.js');
    const { collisionTris } = await import('../src/formats/collision.js');
    const src = new BinImage(SOURCE_BIN);
    const hed = Hed.read(src);
    const orig = readMember(src, hed, 0x5b); // Fossil Field
    const L = parseLevel(orig);
    const free = L.collision.volumes.findIndex((v) => v.instance < 0 && v.kind === 0 && !(v.flags & 0x8000));
    expect(free).toBeGreaterThanOrEqual(0);
    const out = applyLevelEdits(orig, L, [
      { type: 'add', area: 1, kind: 'volume', id: 'b1', pos: [1280, -1536, -2304], size: [512, 384, 256], surface: 'solid' },
      { type: 'position', area: 1, kind: 'volume', index: free, pos: [0, -1536, 0] },
      { type: 'remove', area: 1, kind: 'volume', index: 0 },
    ]);
    const A = parseLevel(out);
    expect(A.collision.volumes.length).toBe(L.collision.volumes.length + 1);
    const nb = A.collision.volumes[A.collision.volumes.length - 1];
    expect(nb).toMatchObject({ pos: [1280, -1536, -2304], p: [512, 384, 256], shape: 0, cls: 0, kind: 0, attr: 6, flags: 1, instance: -1 });
    expect(A.collision.volumes[free].pos).toEqual([0, -1536, 0]);
    expect(A.collision.volumes[0].flags & 0x8000).toBe(0x8000);
    expect(A.instances.length).toBe(L.instances.length); // no instance list rewrite needed
    expect(collisionTris(A).length).not.toBe(collisionTris(L).length);
  });
});

describe.skipIf(!haveSource)('removing scenery', () => {
  it('parks the piece outside the map, keeps indices, and switches off its own volumes', async () => {
    const { parseLevel } = await import('../src/formats/level.js');
    const { applyLevelEdits, hiddenPos } = await import('../src/project/levelEdits.js');
    const src = new BinImage(SOURCE_BIN);
    const hed = Hed.read(src);
    const orig = readMember(src, hed, 0x5e);
    const L = parseLevel(orig);
    const out = applyLevelEdits(orig, L, [{ type: 'remove', area: 2, kind: 'instance', index: 122 }]);
    const A = parseLevel(out);
    expect(A.instances.length).toBe(L.instances.length);
    expect(A.instances[122].pos).toEqual(hiddenPos(122));
    expect(A.instances[121].pos).toEqual(L.instances[121].pos);
    const vol = A.collision.volumes.find((v) => v.instance === 122)!;
    expect(vol.flags & 0x8000).toBe(0x8000);
  });
});

describe.skipIf(!haveSource)('fresh level ground', () => {
  it('flattens the terrain and clears the wall grid', async () => {
    const { parseLevel } = await import('../src/formats/level.js');
    const { applyLevelEdits } = await import('../src/project/levelEdits.js');
    const { collisionTris } = await import('../src/formats/collision.js');
    const src = new BinImage(SOURCE_BIN);
    const hed = Hed.read(src);
    const orig = readMember(src, hed, 0x5e);
    const L = parseLevel(orig);
    const out = applyLevelEdits(orig, L, [{ type: 'terrain', area: 2, flatten: -2560, clearGrid: true }]);
    const A = parseLevel(out);
    expect(new Set(A.terrain!.heights)).toEqual(new Set([-2560]));
    expect([...A.terrain!.cells].every((w) => (w & 1) === 1 && w >>> 16 === 6)).toBe(true);
    expect([...A.collision.cells].every((c) => c === -1)).toBe(true);
    const kinds = new Set(collisionTris(A, { volumes: false }).map((t) => t.kind));
    expect([...kinds]).toEqual(['terrain']);
  });
});

describe.skipIf(!haveSource)('fresh level then build up', () => {
  it('a platform copied after its template was removed is still solid', async () => {
    const { parseLevel } = await import('../src/formats/level.js');
    const { applyLevelEdits } = await import('../src/project/levelEdits.js');
    const src = new BinImage(SOURCE_BIN);
    const hed = Hed.read(src);
    const orig = readMember(src, hed, 0x5e);
    const L = parseLevel(orig);
    const out = applyLevelEdits(orig, L, [
      ...L.instances.map((i) => ({ type: 'remove' as const, area: 2, kind: 'instance' as const, index: i.index })),
      ...L.collision.volumes.map((_, i) => ({ type: 'remove' as const, area: 2, kind: 'volume' as const, index: i })),
      { type: 'terrain', area: 2, flatten: -2560, clearGrid: true },
      { type: 'add', area: 2, kind: 'scenery', id: 's', template: 122, pos: [0, -2560, 0], collision: true },
    ]);
    const A = parseLevel(out);
    const nv = A.collision.volumes[A.collision.volumes.length - 1];
    expect(nv.instance).toBe(L.instances.length);
    expect(nv.flags & 0x8000).toBe(0);
    expect(A.instances[L.instances.length].pos).toEqual([0, -2560, 0]);
    expect(A.collision.volumes.slice(0, L.collision.volumes.length).every((v) => (v.flags & 0x8000) !== 0)).toBe(true);
  });
});
