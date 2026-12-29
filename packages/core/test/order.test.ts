/** Another order of the levels: the rules, and what the game's own programs do with it. */
import { describe, expect, it } from 'vitest';
import path from 'node:path';
import {
  BinImage, Dice, Hed, LEVEL_ORDER, LEVEL_PLACES, Project, PsxExe, RACE_AFTER, TITLE_MEMBERS, binFromCue, build, findFile, fingerprint, orderProblem, orderPrograms,
  readAreas, readIso, readMember, readTitles, shuffledOrder, titleOf, trainingsBefore, trainingsFor,
} from '../src/index.js';
import { SOURCE_BIN, haveSource, tempDir } from './fixture.js';

const HAND = [1, 0x11, 3, 0x16, 2, 8, 0xd, 0xa, 0xf, 4, 0x15, 6, 0xb, 0x10, 5, 9, 0x14, 0xc];
const rolled = (seed: number) => { const d = new Dice(seed, 'order'); return shuffledOrder((x) => d.pick(x)); };

describe('level order rules', () => {
  it('shuffles all levels, with one training at a time', () => {
    const second = new Set<number>(), seen = new Set<string>();
    for (let seed = 0; seed < 500; seed++) {
      const order = rolled(seed), before = trainingsBefore(order);
      expect(orderProblem(order)).toBeUndefined();
      expect(Math.max(...before.map((t) => t.length))).toBe(1);
      expect(before.flat()).toEqual([0, 1, 2, 3, 4, 5]);
      second.add(order[1]);
      seen.add(order.join());
    }
    expect(seen.size).toBe(500);
    expect([...second].sort()).toEqual([2, 3]);
    expect(rolled(7)).toEqual(rolled(7));
  });
  it('puts all missing trainings before a level that comes early', () => {
    expect(trainingsBefore(HAND).map((t) => t.length)).toEqual([0, 5, 0, 1, ...Array(14).fill(0)]);
    expect(trainingsBefore(LEVEL_ORDER).map((t) => t.length).join('')).toBe('010101100010000100');
  });

  it('brings the Sky Flyer before the second race, whose steps are too high without it', () => {
    // The worst order one can make by hand: all levels that bring few trainings first.
    const late = [...LEVEL_ORDER].sort((a, b) => trainingsFor(a) - trainingsFor(b));
    expect(orderProblem(late)).toBeUndefined();
    for (const order of [late, LEVEL_ORDER, HAND]) expect(trainingsBefore(order).slice(0, RACE_AFTER[1] + 1).flat()).toContain(4);
  });
  it('says what is wrong with an order', () => {
    expect(orderProblem([2, 1, ...LEVEL_ORDER.slice(2)])).toMatch(/has to stay first/);
    expect(orderProblem([1, 1, ...LEVEL_ORDER.slice(2)])).toMatch(/exactly once/);
    expect(orderProblem(LEVEL_ORDER.slice(1))).toMatch(/exactly once/);
    expect(orderProblem([...LEVEL_ORDER.slice(0, -1), 7])).toMatch(/exactly once/);
  });
});

/** Runs a piece of a program until it leaves [from, to). Only the instructions that occur there. */
function run(mem: { read(a: number, size: number, signed: boolean): number; write(a: number, v: number, size: number): void }, from: number, to: number, regs: Record<number, number> = {}, calls: Record<number, (r: Int32Array) => void> = {}, low = from): { pc: number; r: Int32Array } {
  const r = new Int32Array(32);
  for (const [k, v] of Object.entries(regs)) r[Number(k)] = v;
  let pc = from, next = from + 4, lo = 0, call = 0;
  for (let n = 0; n < 2000; n++) {
    if (pc < low || pc >= to) return { pc, r };
    const w = mem.read(pc, 4, false), op = w >>> 26, s = (w >>> 21) & 31, t = (w >>> 16) & 31, d = (w >>> 11) & 31, sh = (w >>> 6) & 31, imm = (w << 16) >> 16, at = (r[s] + imm) >>> 0;
    let after = next + 4;
    if (op === 0) {
      const f = w & 63;
      if (f === 0) r[d] = r[t] << sh;
      else if (f === 2) r[d] = r[t] >>> sh;
      else if (f === 4) r[d] = r[t] << (r[s] & 31);
      else if (f === 8) after = r[s] >>> 0;
      else if (f === 0x12) r[d] = lo;
      else if (f === 0x18) lo = Math.imul(r[s], r[t]);
      else if (f === 0x25) r[d] = r[s] | r[t];
      else if (f === 0x23) r[d] = r[s] - r[t];
      else if (f === 0x21) r[d] = r[s] + r[t];
      else if (f === 0x24) r[d] = r[s] & r[t];
      else if (f === 0x26) r[d] = r[s] ^ r[t];
      else if (f === 0x2a) r[d] = Number(r[s] < r[t]);
      else if (f === 0x2b) r[d] = Number(r[s] >>> 0 < r[t] >>> 0);
      else throw new Error(`function ${f.toString(16)} at ${pc.toString(16)}`);
    } else if (op === 1) { if ((t & 1) === Number(r[s] >= 0)) after = next + imm * 4; }
    else if (op === 2) after = ((next & 0xf0000000) | ((w & 0x3ffffff) << 2)) >>> 0;
    else if (op === 3) { call = ((next & 0xf0000000) | ((w & 0x3ffffff) << 2)) >>> 0; r[0] = 0; pc = next; next = after; continue; }
    else if (op === 4) { if (r[s] === r[t]) after = next + imm * 4; }
    else if (op === 5) { if (r[s] !== r[t]) after = next + imm * 4; }
    else if (op === 6) { if (r[s] <= 0) after = next + imm * 4; }
    else if (op === 9) r[t] = r[s] + imm;
    else if (op === 0xb) r[t] = Number(r[s] >>> 0 < imm >>> 0);
    else if (op === 0xa) r[t] = Number(r[s] < imm);
    else if (op === 0xc) r[t] = r[s] & (w & 0xffff);
    else if (op === 0xe) r[t] = r[s] ^ (w & 0xffff);
    else if (op === 0xf) r[t] = w << 16;
    else if (op === 0x20) r[t] = (mem.read(at, 1, false) << 24) >> 24;
    else if (op === 0x21) r[t] = mem.read(at, 2, true);
    else if (op === 0x23) r[t] = mem.read(at, 4, true);
    else if (op === 0x24) r[t] = mem.read(at, 1, false);
    else if (op === 0x25) r[t] = mem.read(at, 2, false);
    else if (op === 0x28) mem.write(at, r[t], 1);
    else if (op === 0x29) mem.write(at, r[t], 2);
    else throw new Error(`instruction ${op.toString(16)} at ${pc.toString(16)}`);
    r[0] = 0;
    if (call) { calls[call](r); call = 0; } // after its delay slot
    pc = next;
    next = after;
  }
  throw new Error('does not end');
}

describe.skipIf(!haveSource)('level order in the game', () => {
  // Skipped tests still run this part, so without the disc nothing may be read here.
  const img = haveSource ? new BinImage(SOURCE_BIN) : (undefined as never), hed = haveSource ? Hed.read(img) : (undefined as never);
  const exe = haveSource ? (({ lba, size }) => new PsxExe(img.read(lba, size)))(findFile(readIso(img), '/SCUS_944.23')) : (undefined as never);
  const areas = haveSource ? readAreas(exe) : [];
  const member = (i: number) => readMember(img, hed, i);
  const firstRoom = (stage: number) => Math.min(...areas.filter((a) => (a.info & 0xffff) === stage).map((a) => a.id));
  /** Memory with one program loaded, for an order. */
  const memory = (order: readonly number[], program: number) => {
    const { members, patches } = orderPrograms(order, exe, member), ram = new Uint8Array(0x200000), v = new DataView(ram.buffer), k = (a: number) => a & 0x1fffff;
    for (let a = 0x80090000; a < 0x800c0000; a += 4) { try { v.setUint32(k(a), exe.u32(a), true); } catch { /* not in the file */ } }
    for (const p of patches) ram.set(Buffer.from(p.bytes, 'hex'), k(p.addr));
    ram.set(members.get(program) ?? member(program), k(0x80136000));
    return {
      read: (a: number, size: number, signed: boolean) => (size === 1 ? v.getUint8(k(a)) : size === 2 ? (signed ? v.getInt16(k(a), true) : v.getUint16(k(a), true)) : signed ? v.getInt32(k(a), true) : v.getUint32(k(a), true)),
      write: (a: number, x: number, size: number) => (size === 2 ? v.setInt16(k(a), x, true) : size === 1 ? v.setInt8(k(a), x) : v.setInt32(k(a), x, true)),
    };
  };
  const orders = [LEVEL_ORDER, HAND, ...[1, 2, 3].map(rolled), [1, ...LEVEL_ORDER.slice(1).reverse()]];

  it('changes nothing for the original order', () => {
    expect(orderPrograms(LEVEL_ORDER, exe, member)).toEqual({ members: new Map(), patches: [] });
  });

  it('asks for the trainings that are missing, in their order', () => {
    // Both the original's routine and the new one, for every room.
    const rooms = new Map(LEVEL_ORDER.map((stage) => [firstRoom(stage), stage]));
    const asks = (mem: ReturnType<typeof memory>, room: number, done: number) => { mem.write(0x800dfdcc, done, 4); return run(mem, 0x800977bc, 0x80097820, { 4: room, 16: 1, 31: 0x1000 }).r[2]; };
    const original = memory(LEVEL_ORDER, 0x18b), changed = memory(HAND, 0x18b);
    // Along the original order both agree.
    let done = 0;
    for (const [room, stage] of rooms) {
      expect(asks(original, room, done), `original, ${stage}`).toBe(Number(trainingsFor(stage) > 31 - Math.clz32(done + 1)));
      expect(asks(changed, room, done), `changed, ${stage}`).toBe(asks(original, room, done));
      done = (1 << trainingsFor(stage)) - 1;
    }
    for (const { id, info } of areas) {
      const need = rooms.has(id) || LEVEL_ORDER.includes(info & 0xffff) ? trainingsFor(info & 0xffff) : 0;
      for (let had = 0; had <= 7; had++) expect(asks(changed, id, (1 << had) - 1), `room ${id.toString(16)} after ${had}`).toBe(Number(had < need));
    }
    // It keeps where to go afterwards, and how.
    asks(changed, 0x35, 0);
    expect([changed.read(0x800b38bc, 2, true), changed.read(0x800b38ba, 2, true)]).toEqual([0x35, 1]);
    // Which training room: the first that is missing.
    const targets = [0x80136304, 0x80136338, 0x80136374, 0x801363c8, 0x80136404, 0x80136440, 0x8013648c];
    for (let had = 0; had < 7; had++) {
      changed.write(0x800dfdcc, (1 << had) - 1, 4);
      expect(run(changed, 0x801362d8, 0x80136304, { 2: 0x80140000 | 0 }).pc).toBe(targets[had]);
    }
    // After any training it asks again, and goes on by the answer.
    for (let n = 0; n < 7; n++) expect(changed.read(0x800a67d0 + n * 4, 4, false)).toBe(0x800979bc);
    for (const [answer, state] of [[0, 8], [1, 0xa], [2, 0x10], [3, 0x12]]) {
      for (const mem of answer === 0 || answer === 2 ? [changed] : [original, changed]) {
        run(mem, 0x800979ec, 0x80097a0c, { 2: answer, 16: 0x800f4350 | 0 });
        expect(mem.read(0x800f4470, 2, true), `answer ${answer}`).toBe(state);
      }
    }
  });

  it('goes on with the story after the same places', () => {
    for (const order of orders) {
      const mem = memory(order, 0x187);
      const after = (stage: number) => { mem.write(0x800f4474, stage, 2); return run(mem, 0x801367b4, 0x801367e8, { 4: 0x800f4350 | 0 }).pc; };
      const story = new Map([[order[RACE_AFTER[0]], 0x801367e8], [order[RACE_AFTER[1]], 0x80136824], [order[14], 0x80136898], ...[0x18, 0x19, 0x1a, 0x1b, 0x1c, 0x1d].map((s) => [s, 0x80136868] as const)]);
      for (let stage = 0; stage < 0x40; stage++) expect(after(stage), `${order} after ${stage.toString(16)}`).toBe(story.get(stage) ?? 0x801368c8);
      // The Professor and Natalie are gone from there on.
      for (const [program, at] of [[0x187, 0x80138f88], [0x187, 0x80138fbc], [0x18a, 0x80136cfc], [0x18a, 0x80136d28]]) expect(memory(order, program).read(at, 4, false)).toBe(0x24040000 | order[14]);
    }
  });

  it('gives each place of the choice its level, with name, world and island', () => {
    const plain = readTitles(TITLE_MEMBERS[0], member(TITLE_MEMBERS[0])), islands = member(0x2b), choice = memory(LEVEL_ORDER, 0x189);
    const numbers = [0, 1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12, 14, 15, 16, 17, 18, 19];
    for (const order of orders) {
      const { members } = orderPrograms(order, exe, member), program = members.get(0x189) ?? member(0x189), mem = memory(order, 0x189), titles = readTitles(0x189, program), moved = members.get(0x2b) ?? islands, results = memory(order, 0x1ad);
      LEVEL_PLACES.forEach(([page, k], i) => {
        const stage = order[i], room = mem.read(0x80138b4c + page * 348 + mem.read(0x80139915 + page * 9 + k * 2, 1, false) * 2, 2, true);
        expect(room).toBe(firstRoom(stage));
        expect(titles[numbers[i]]).toBe(titleOf(stage, plain));
        const entry = (from: Uint8Array, n: number) => Buffer.from(from.subarray(4 + (9 + n) * 4, 8 + (9 + n) * 4)).toString('hex');
        expect(entry(moved, numbers[i])).toBe(entry(islands, numbers[LEVEL_ORDER.indexOf(stage)]));
        if (order !== LEVEL_ORDER) {
          mem.write(0x80139bcc, k, 4);
          const { pc, r } = run(mem, 0x80139840, 0x80139860, { 5: page });
          expect([pc, r[5]]).toEqual([0x801387fc, LEVEL_PLACES[LEVEL_ORDER.indexOf(stage)][0]]);
        }
        if (i) expect(mem.read(0x801399a8 + page * 4 + k, 1, false), 'opens after').toBe(order[i - 1]);
        expect(results.read(0x80139214 + page * 3 + k, 1, false)).toBe(stage);
      });
      for (const [page, before] of [[2, order[5]], [5, order[11]], [8, order[17]]]) expect(mem.read(0x801399a8 + page * 4, 1, false)).toBe(before);
      // Pages with one level keep everything.
      for (const page of [2, 5, 8, 9]) expect(mem.read(0x80138b4c + page * 348 + mem.read(0x80139915 + page * 9, 1, false) * 2, 2, true)).toBe(choice.read(0x80138b4c + page * 348 + choice.read(0x80139915 + page * 9, 1, false) * 2, 2, true));
      expect([titles[6], titles[13], titles[20]]).toEqual([plain[6], plain[13], plain[20]]);
    }
  });

  it('names a saved game after the furthest place', () => {
    const last = (mem: ReturnType<typeof memory>, open: readonly number[]) => {
      for (let s = 0; s < 0x20; s++) mem.write(0x800e1880 + 2 * 0x7a0 + 0x1a8 + s, Number(open.includes(s)), 1);
      return run(mem, 0x801399e4, 0x80139a3c, { 4: 2, 31: 0x1000 }).r[2];
    };
    const original = memory(LEVEL_ORDER, 0x186), walk = (o: readonly number[]) => [...o.slice(0, 6), 7, ...o.slice(6, 12), 0xe, ...o.slice(12), 0x18];
    for (const order of orders.slice(1)) {
      const mem = memory(order, 0x186), way = walk(order), usual = walk(LEVEL_ORDER);
      for (let n = 0; n <= way.length; n++) {
        expect(last(mem, way.slice(0, n))).toBe(way[Math.max(0, n - 1)]);
        expect(last(original, usual.slice(0, n))).toBe(usual[Math.max(0, n - 1)]);
      }
    }
  });

  it('puts the pages of the album in the new order, up to the last open one', () => {
    for (const order of orders) {
      const mem = memory(order, 0x1ad), pages = [...order, 0x18];
      const worldOf = (stage: number) => memory(LEVEL_ORDER, 0x1ad).read(0x801391ec + LEVEL_ORDER.indexOf(stage), 1, false);
      pages.forEach((stage, i) => {
        expect(mem.read(0x80139200 + i, 1, false)).toBe(stage);
        if (stage !== 0x18) expect(mem.read(0x801391ec + i, 1, false)).toBe(worldOf(stage));
      });
      for (let open = 1; open <= pages.length; open++) {
        const state = (r: Int32Array) => { const at = pages.indexOf(r[4]); r[2] = at < 0 || at >= open ? 0 : at === open - 1 ? 1 : 2; };
        // The page to start with is the place chosen last.
        const place = Math.min(open - 1, 17), [w, k] = LEVEL_PLACES[place];
        mem.write(0x800f461c, w, 1); mem.write(0x800f461d, k, 1);
        run(mem, 0x80136d88, 0x80136ed0, { 2: 0x80140000 | 0 }, { 0x80096580: state }, 0x80136d60);
        expect(mem.read(0x801391ba, 2, true), `page, ${open} open`).toBe(place);
        for (const s of pages) expect(mem.read(0x80139340 + s, 1, false), `${s} cleared`).toBe(Number(pages.indexOf(s) < open - 1));
        // On and on to the right: as far as the last open page.
        for (const [from, to, stop] of [[0x80137764, 0x80137798, 0x801377b4], [0x80137a8c, 0x80137ac0, 0x80137ad0]]) {
          for (let page = 0; page < pages.length; page++) {
            mem.write(0x801391ba, page, 2);
            const { pc } = run(mem, from, to);
            expect(pc === stop, `right from ${page}, ${open} open`).toBe(page + 1 >= open);
          }
        }
        for (let page = 0; page < open; page++) {
          mem.write(0x801391ba, page, 2);
          expect(run(mem, 0x80138304, 0x80138330, { 5: 0x80140000 | 0 }).pc === 0x801383ac, `arrow on ${page}, ${open} open`).toBe(page + 1 >= open);
        }
      }
    }
  });

  it('refuses other program code', () => {
    const other = (i: number) => { const b = new Uint8Array(member(i)); if (i === 0x187) b[0x7bc] ^= 1; return b; };
    expect(() => orderPrograms(HAND, exe, other)).toThrow(/other program code/);
  });

  it('builds, together with new names', () => {
    const p = Project.create(path.join(tempDir(), 'Order.aeproj'), 'Order', SOURCE_BIN.replace(/\.bin$/, '.cue'), fingerprint(SOURCE_BIN));
    p.setEdits([{ type: 'order', order: HAND }, { type: 'stage', stage: 0x11, name: 'Gate Two' }]);
    const { cue } = build(p, { trustSource: true }), built = new BinImage(binFromCue(cue)), h = Hed.read(built);
    for (const m of TITLE_MEMBERS) {
      const titles = readTitles(m, readMember(built, h, m));
      expect(titleOf(0x11, titles), `program ${m.toString(16)}`).toBe(m === 0x189 ? 'Dark Ruins' : 'Gate Two');
      if (m === 0x189) expect(titles[1]).toBe('Gate Two');
    }
  });
});
