/** Hint robots and what they say, checked against every robot, text and room on the disc. */
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BinImage } from '../src/disc/image.js';
import { findFile, readIso } from '../src/disc/iso9660.js';
import { Hed, readMember } from '../src/game/archive.js';
import { readAreas } from '../src/game/areas.js';
import { PsxExe } from '../src/game/exe.js';
import { fingerprint } from '../src/game/fingerprint.js';
import { HANDLER_ENTRY, HINT_HANDLER, LEVEL_BASE, handlerListWord, hintHandlerIndex, readHandlers } from '../src/game/gimmickHandlers.js';
import { ROBOT_MODEL_ROOMS, readRobotModels, robotModelId, robotModelWord } from '../src/game/robotModels.js';
import { charAdvance, charOf, decodeText, encodeGameText, toGameChars } from '../src/formats/gameText.js';
import { HINT_ROWS, HINT_TEXT_BYTES, HINT_TEXT_COUNT, HINT_TEXT_MEMBER, HINT_WIDTH, HintPage, HintTexts, decodeHintText, encodeHintText, hintProblem, hintRows } from '../src/formats/hintText.js';
import { parseLevel } from '../src/formats/level.js';
import { AddHintEdit, HINT_BOX, LevelEdit, applyLevelEdits, compileLevel, freshLevelEdits, sectionsEnd } from '../src/project/levelEdits.js';
import { compileProject } from '../src/build/build.js';
import { Project } from '../src/project/project.js';
import { SOURCE_BIN, haveSource, tempDir } from './fixture.js';

const say = (text: string, speaker: HintPage['speaker'] = 'professor'): HintPage[] => [{ speaker, text }];
const robot = (area: number, id: string, more: Partial<AddHintEdit> = {}): AddHintEdit => ({ type: 'add', area, kind: 'hint', id, pos: [512, -1000, 256], robot: 'hint', angle: 1024, pages: say('Hello!'), ...more });

function disc() {
  const img = new BinImage(SOURCE_BIN);
  const hed = Hed.read(img);
  const f = findFile(readIso(img), '/SCUS_944.23');
  const exe = new PsxExe(img.read(f.lba, f.size));
  const member = new Map<number, Uint8Array>();
  const read = (i: number) => member.get(i) ?? (member.set(i, readMember(img, hed, i)), member.get(i)!);
  const rooms = readAreas(exe).filter((a) => a.levelMember !== undefined).map((area) => ({
    area, level: parseLevel(read(area.levelMember!)), handlers: readHandlers(exe, area.codeMember === undefined ? undefined : read(area.codeMember), area.id),
  }));
  return { img, hed, exe, read, rooms };
}
const D = haveSource ? disc() : undefined!;
const robotModels = haveSource ? readRobotModels(ROBOT_MODEL_ROOMS.map((a) => D.rooms.find((r) => r.area.id === a)!.level)) : undefined!;
const modelIn = (L: { bytes: Uint8Array; sections: { offset: number }[] }, id: number) => {
  const word = robotModelWord(L, id), size = robotModels.get(id)!.length;
  if (word < 0) return undefined;
  const at = L.sections[3].offset + (Buffer.from(L.bytes.buffer, L.bytes.byteOffset).readUInt32LE(word) >>> 8) * 4;
  return Buffer.from(L.bytes.subarray(at, at + size)).toString('base64');
};
const modelOf = (id: number) => Buffer.from(robotModels.get(id)!).toString('base64');
const roomOf = (id: number) => D.rooms.find((r) => r.area.id === id)!;

describe('game text', () => {
  it('knows punctuation, digits and accents', () => {
    const t = "What?! It's 5:09, OK - (yes) & café.";
    expect(decodeText(encodeGameText(t, 99))).toBe(t);
    expect([...encodeGameText('!,?.09', 9)]).toEqual([0x7e, 0xad, 0x7f, 0xac, 0x6a, 0x7d]);
  });
  it('replaces typographic characters and drops what the font lacks', () => {
    expect(toGameChars('“It’s” – ok…🐒')).toBe('"It\'s" - ok...');
  });
});

describe('hint text layout', () => {
  it('wraps between words within the width of the box', () => {
    const page = say('The quick brown fox jumps over the lazy dog and runs away from it again')[0];
    const rows = hintRows(page);
    expect(rows.length).toBeGreaterThan(2);
    for (const r of rows) expect(r.reduce((n, g) => n + g.width, 0)).toBeLessThanOrEqual(HINT_WIDTH);
    expect(rows[0][0]).toMatchObject({ key: '{professor}', face: true });
    expect(rows.map((r) => r.filter((g) => !g.face).map((g) => g.key).join('')).join(' ')).toBe(page.text);
  });
  it('cuts a word that is wider than the box and always ends', () => {
    const rows = hintRows(say('W'.repeat(60))[0]);
    expect(rows.flat().filter((g) => g.key === 'W').length).toBe(60);
  });
  it('keeps pictures and treats unknown ones as text', () => {
    expect([...encodeHintText(say('Press {cross} {l1}', 'none'))].slice(0, 12)).toEqual([0x1f, 0x41, 0x34, 0x42, 0x42, 0xff, 0x0a, 4, 0xff, 0x0a, 5, 0x0d]);
    expect(hintRows(say('a {bogus}', 'none')[0]).flat().map((g) => g.key).join('')).toBe('a bogus');
  });
  it('explains what is wrong with a text', () => {
    expect(hintProblem(say(' '))).toMatch(/nothing to say/);
    expect(hintProblem(say(Array(HINT_ROWS + 1).fill('x').join('\n')))).toMatch(/has 9 lines.*shows 8/);
    expect(hintProblem(Array.from({ length: 40 }, () => say(Array(8).fill('abcdefghij').join('\n'))[0]))).toMatch(/too long/);
    expect(hintProblem(say(Array(HINT_ROWS).fill('x').join('\n')))).toBeUndefined();
  });
  it('stores the same text once', () => {
    const t = new HintTexts();
    expect([t.number(say('A')), t.number(say('B')), t.number(say('A'))]).toEqual([100, 101, 100]);
  });
});

describe.skipIf(!haveSource)('hint robots on the disc', () => {
  it('uses the character widths of the game', () => {
    for (let c = 0x10; c < 0x100; c++) if (charOf(c)) expect(charAdvance(c) - (c === 0xce ? 0 : 1), `code ${c.toString(16)}`).toBe(D.exe.u8(0x800b3640 + c));
    expect(charAdvance(0xff)).toBe(5);
  });

  it('reads and writes every original text without changing what is shown', () => {
    const all = D.read(HINT_TEXT_MEMBER);
    // Same picture, other code: the professor has faces 1–10, Natalie the rest; 0x0C is the stick again.
    const shown = (s: Uint8Array) => {
      const b = [...s.subarray(0, s.indexOf(0))];
      for (let i = 0; i < b.length; i++) if (b[i] === 0x0a || b[i] === 0x0b) { i++; b[i] = b[i - 1] === 0x0a ? (b[i] === 12 ? 11 : b[i]) : b[i] >= 1 && b[i] <= 10 ? 1 : 11; }
      return b.map((x) => String.fromCharCode(x)).join('').split('\x0f').map((p) => p.replace(/[\r\xff]+$/, '')).filter(Boolean);
    };
    let texts = 0;
    for (let i = 0; i < HINT_TEXT_COUNT; i++) {
      const sector = all.subarray(i * HINT_TEXT_BYTES, (i + 1) * HINT_TEXT_BYTES);
      const pages = decodeHintText(sector);
      if (!pages.length) continue;
      expect(shown(encodeHintText(pages)), `text ${i}`).toEqual(shown(sector));
      texts++;
    }
    expect(texts).toBe(91);
  });

  it('reads every monkey name and description completely', () => {
    let n = 0;
    for (const { level } of D.rooms) {
      const s = level.sections[8];
      if (!s.size) continue;
      for (const p of level.monkeys.profiles) {
        const at = s.offset + 0x2a + p.slot * 0x88;
        for (const [from, to] of [[0x5e, 0x6a], [0x6a, 0x88]]) {
          const raw = level.bytes.subarray(at + from, at + to), end = raw.indexOf(0);
          const used = end < 0 ? raw : raw.subarray(0, end);
          expect([...encodeGameText(decodeText(raw), 99)], decodeText(raw)).toEqual([...used]);
          n++;
        }
      }
    }
    expect(n).toBeGreaterThan(300);
  });

  it('knows the code behind every group of robots', () => {
    const idle: number[] = [];
    for (const { area, level, handlers } of D.rooms) {
      const at = hintHandlerIndex(handlers);
      const group = level.gimmicks.groups.findIndex((g) => level.hints.some((h) => h.record >= g.first && h.record < g.first + g.count));
      if (at >= 0 && group < 0) idle.push(area.id);
      else expect(group, `area ${area.id}`).toBe(at);
    }
    expect(idle).toEqual([0x25]); // code and an empty group, but no robot
  });

  it('finds the same robot model in every room that has robots of a kind', () => {
    const spare: number[] = [];
    for (const { area, level } of D.rooms) {
      for (const id of [16, 17]) {
        const used = level.hints.some((h) => robotModelId(h.kind) === id), model = modelIn(level, id);
        if (used) expect(model, `area ${area.id}`).toBeDefined();
        if (model) expect(model === modelOf(id), `area ${area.id} model ${id}`).toBe(true);
        if (model && !used) spare.push(area.id);
      }
    }
    expect(spare).toEqual([0x0e, 0x16, 0x25]);
  });

  it('brings the model along with a kind of robot the room does not have', () => {
    for (const id of [0x02, 0x10, 0x2e]) {
      const { level, handlers } = roomOf(id);
      const out = compileLevel(level.bytes, level, [...level.hints.map((h): LevelEdit => ({ type: 'remove', area: id, kind: 'volume', index: h.volume })), robot(id, 'a'), robot(id, 'b', { robot: 'gift' })], { handlers, robotModels });
      const A = parseLevel(out.bytes);
      for (const m of [16, 17]) expect(modelIn(A, m) === modelOf(m), `area ${id} model ${m}`).toBe(true);
      // What was in the list stays.
      const list = (L: typeof level) => [...Array(8)].map((_, i) => L.bytes[L.sections[3].offset + 0x34 + i * 4]).filter(Boolean);
      expect(list(A).slice(0, list(level).length)).toEqual(list(level));
      expect(new Set(list(A)).size).toBe(list(A).length);
    }
    const { level } = roomOf(1);
    expect(() => applyLevelEdits(level.bytes, level, [{ type: 'hint', area: 1, kind: 'hint', index: level.hints[0].volume, robot: 'gift' }])).toThrow(/cannot be added/);
  });

  it('adds a robot to every room, next to everything that was there', () => {
    let without = 0;
    const tooBig: number[] = [];
    for (const { area, level, handlers } of D.rooms) {
      const full = level.hints.length === 4;
      const edits: LevelEdit[] = [robot(area.id, 'x')];
      if (full) {
        expect(() => compileLevel(level.bytes, level, edits, { handlers, robotModels })).toThrow(/at most 4 hint robots/);
        edits.unshift({ type: 'remove', area: area.id, kind: 'volume', index: level.hints[0].volume });
      }
      const texts = new HintTexts();
      let out;
      try { out = compileLevel(level.bytes, level, edits, { handlers, texts, robotModels }); } catch (e) {
        expect((e as Error).message, `area ${area.id}`).toMatch(/too big/);
        tooBig.push(area.id);
        continue;
      }
      const A = parseLevel(out.bytes);
      const label = `area ${area.id}`;
      expect(A.hints.length, label).toBe(level.hints.length + (full ? 0 : 1));
      const mine = A.hints.at(-1)!;
      expect([mine.text, mine.angle, mine.kind], label).toEqual([100, 1024, 0]);
      const vol = A.collision.volumes[mine.volume];
      expect([mine.volume, vol.pos, vol.p, vol.flags, vol.instance], label).toEqual([level.collision.volumes.length, [512, -1000, 256], HINT_BOX, 1, -1]);
      expect(A.hints.slice(0, -1).map(({ volume, text, angle, kind }) => ({ volume, text, angle, kind })), label)
        .toEqual(level.hints.slice(full ? 1 : 0).map(({ volume, text, angle, kind }) => ({ volume, text, angle, kind })));
      // Records of everything else keep their number and content.
      const record = (L: typeof level, i: number) => Buffer.from(L.bytes.subarray(L.sections[4].offset + 4 + L.gimmicks.groups.length * 8 + i * 24).subarray(0, 24)).toString('hex');
      const robots = new Set(level.hints.map((h) => h.record));
      for (let i = 0; i < level.gimmicks.records; i++) if (!robots.has(i)) expect(record(A, i), `${label} record ${i}`).toBe(record(level, i));
      if (hintHandlerIndex(handlers) >= 0) { expect(out.handlerList, label).toBeUndefined(); continue; }
      // First robot of a room: the game gets a new list, in which every old group still meets its old code.
      without++;
      const list = out.bytes.subarray(out.handlerList!), lv = new DataView(list.buffer, list.byteOffset);
      const before = new DataView(handlers.buffer, handlers.byteOffset), n = handlers.length / HANDLER_ENTRY;
      expect(out.handlerList! & 3).toBe(0);
      expect(lv.getUint32((n + 1) * HANDLER_ENTRY, true), label).toBe(0);
      const at = Array.from({ length: n + 1 }, (_, i) => lv.getUint32(i * HANDLER_ENTRY, true)).indexOf(HINT_HANDLER[0]);
      expect(A.gimmicks.groups[at], label).toEqual({ count: 1, first: level.gimmicks.records });
      A.gimmicks.groups.forEach((g, i) => {
        if (i === at || !g.count) return;
        const old = i > at ? i - 1 : i;
        expect(g, label).toEqual(level.gimmicks.groups[old]);
        expect(lv.getUint32(i * HANDLER_ENTRY, true), label).toBe(before.getUint32(old * HANDLER_ENTRY, true));
      });
    }
    expect(without).toBeGreaterThan(30);
    // A new box needs a second copy of the collision table, and some rooms the model too: the largest have no space for them.
    expect(tooBig).toEqual([0x03, 0x09, 0x1d, 0x21, 0x23, 0x30, 0x47, 0x4b, 0x50]);
  });

  it('changes what an original robot says, its kind and its direction, and nothing else', () => {
    const { level } = roomOf(1);
    const [a, b, c] = level.hints;
    const texts = new HintTexts();
    const out = applyLevelEdits(level.bytes, level, [
      { type: 'hint', area: 1, kind: 'hint', index: a.volume, pages: say('New text', 'natalie') },
      { type: 'hint', area: 1, kind: 'hint', index: b.volume, robot: 'gift', angle: 3072 },
    ], { texts, robotModels });
    const A = parseLevel(out);
    expect(A.hints).toEqual([{ ...a, text: 100 }, { ...b, text: 0, kind: 2, angle: 3072 }, c]);
    expect(decodeHintText(texts.sectors[0])).toEqual(say('New text', 'natalie'));
    // Within the original data: some bytes of the two records, and the word that names the gift robot's model.
    const end = sectionsEnd(level.bytes);
    expect(level.bytes.subarray(0, end).reduce((n, x, k) => n + (x !== out[k] ? 1 : 0), 0)).toBeLessThan(14);
  });

  it('takes deleted robots out of the group, so others can take their place', () => {
    const { level } = roomOf(2);
    expect(level.hints.length).toBe(4);
    const gone: LevelEdit[] = level.hints.map((h) => ({ type: 'remove', area: 2, kind: 'volume', index: h.volume }));
    expect(parseLevel(applyLevelEdits(level.bytes, level, gone)).hints).toEqual([]);
    const A = parseLevel(applyLevelEdits(level.bytes, level, [...gone, ...['a', 'b', 'c', 'd'].map((id) => robot(2, id))]));
    expect(A.hints.length).toBe(4);
    expect(() => applyLevelEdits(level.bytes, level, [...gone, ...['a', 'b', 'c', 'd', 'e'].map((id) => robot(2, id))])).toThrow(/would have 5/);
  });

  it('works in a fresh level with boxes and scenery copies', () => {
    const { level, handlers } = roomOf(0x0e);
    const solid = level.collision.volumes.find((v) => v.instance >= 0)!;
    const A = parseLevel(applyLevelEdits(level.bytes, level, [
      ...freshLevelEdits(level, 0x0e, 'f'),
      { type: 'add', area: 0x0e, kind: 'scenery', id: 's', template: solid.instance, pos: [0, 0, 0], collision: true },
      { type: 'add', area: 0x0e, kind: 'volume', id: 'v', pos: [0, 0, 0], size: [100, 100, 100], surface: 'solid' },
      robot(0x0e, 'x'),
    ], { handlers }));
    expect(A.collision.volumes[A.hints[0].volume].p).toEqual(HINT_BOX);
    expect(A.collision.volumes[A.hints[0].volume].pos).toEqual([512, -1000, 256]);
  });

  it('puts texts behind the original ones and points the game at new lists in a build', () => {
    const dir = path.join(tempDir(), 'hints.aeproj');
    const p = Project.create(dir, 'hints', SOURCE_BIN.replace(/\.bin$/, '.cue'), fingerprint(SOURCE_BIN));
    p.setEdits([{ type: 'hint', area: 1, kind: 'hint', index: roomOf(1).level.hints[0].volume, pages: say('One') }, robot(0x0e, 'b', { pages: say('Two') }), robot(0x13, 'c', { pages: say('One') })]);
    const { members, exePatches } = compileProject(p, D.img, D.hed);
    const text = members.get(HINT_TEXT_MEMBER)!;
    expect(text.length).toBe(102 * HINT_TEXT_BYTES);
    expect(Buffer.compare(text.subarray(0, 100 * HINT_TEXT_BYTES), D.read(HINT_TEXT_MEMBER))).toBe(0);
    expect([100, 101].map((i) => decodeHintText(text.subarray(i * HINT_TEXT_BYTES))[0].text)).toEqual(['One', 'Two']);
    expect(parseLevel(members.get(roomOf(0x13).area.levelMember!)!).hints[0].text).toBe(100);
    expect(exePatches.map((x) => x.addr)).toEqual([handlerListWord(0x0e), handlerListWord(0x13)]);
    for (const x of exePatches) expect(Buffer.from(x.bytes, 'hex').readUInt32LE()).toBeGreaterThan(LEVEL_BASE);
  });
});
