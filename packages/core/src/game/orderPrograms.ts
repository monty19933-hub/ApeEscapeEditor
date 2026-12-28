/**
 * The game's programs for another order of the levels (levelOrder.ts; docs/re/level-order.md).
 */
import type { PsxExe } from './exe.js';
import { CAUGHT_AFTER, isOriginalOrder, LEVEL_ORDER, orderProblem, LEVEL_PLACES, RACE_AFTER, trainingsFor } from './levelOrder.js';
import { moveTitles } from './levelTitles.js';

const CHOICE = 0x189, ISLANDS = 0x2b, AFTER_LEVEL = 0x187, TRAINING = 0x18b, STATUS = 0x18a, SAVES = 0x186, ALBUM = 0x1ad, BASE = 0x80136000;

/** Number of a level in the lists of islands and names, where the races are counted too. */
const numberOf = (stage: number) => LEVEL_ORDER.indexOf(stage) + RACE_AFTER.filter((p) => LEVEL_ORDER.indexOf(stage) > p).length;

/** One of the programs, being changed. Everything that is replaced is compared with what the original has there. */
class Program {
  readonly bytes: Uint8Array;
  private readonly v: DataView;
  constructor(original: Uint8Array) {
    this.bytes = new Uint8Array(original);
    this.v = new DataView(this.bytes.buffer);
  }
  u8(a: number) { return this.bytes[a - BASE]; }
  word(a: number) { return this.v.getUint32(a - BASE, true); }
  put(a: number, was: number, now: number) {
    if (this.u8(a) !== was) throw unknown();
    this.bytes[a - BASE] = now;
  }
  put16(a: number, was: number, now: number) {
    if (this.v.getUint16(a - BASE, true) !== was) throw unknown();
    this.v.setUint16(a - BASE, now, true);
  }
  words(a: number, was: readonly number[], now: readonly number[]) {
    was.forEach((w, i) => { if (this.word(a + i * 4) !== w) throw unknown(); });
    now.forEach((w, i) => this.v.setUint32(a - BASE + i * 4, w, true));
  }
}
const unknown = () => new Error('This disc has other program code than expected, so the order of the levels cannot be changed.');

const NOP = 0;
/** The level choice names the world above the level. It took the page's; now it is the world the level belongs to. */
const WORLD_NAME = {
  at: 0x80137ed4, was: 0x0c04e1ff, now: 0x0c04e610, // jal 0x801387fc -> jal 0x80139840
  /** Unused space of the program. */
  code: 0x80139840,
  routine: [
    0x3c028014, // lui   v0, 0x8014
    0x8c439bcc, // lw    v1, -0x6434(v0)   which level of the page
    0x00052880, // sll   a1, a1, 2         a1: the page
    0x00a22821, // addu  a1, a1, v0
    0x00a32821, // addu  a1, a1, v1
    0x90a59860, // lbu   a1, -0x67a0(a1)
    0x0804e1ff, // j     0x801387fc
    NOP,
  ],
  pages: 10,
};
/** Which training comes: the first that is missing. In the original this went by the room that was chosen. */
const TRAINING_PICK = {
  at: 0x801362d8,
  was: [0x2463fffe, 0x2c620034, 0x1040006a, 0x3c028014, 0x24428888, 0x00031880, 0x00621821, 0x8c620000, NOP, 0x00400008, NOP],
  now: [
    0x3c04800e, // lui   a0, 0x800e
    0x8c84fdcc, // lw    a0, -0x234(a0)    trainings that are done, one bit each
    NOP,
    0x30830001, // andi  v1, a0, 1         loop:
    0x00042042, // srl   a0, a0, 1
    0x1460fffd, // bnez  v1, loop
    0x24420004, // addiu v0, v0, 4         (v0 is 0x80140000)
    0x8c428884, // lw    v0, -0x777c(v0)
    NOP,
    0x00400008, // jr    v0
    NOP,
  ],
  table: 0x80138888,
  /** Rooms 62, 5C, 5D, 5E, 60, 61, 5F. */
  jumps: [0x80136304, 0x80136338, 0x80136374, 0x801363c8, 0x80136404, 0x80136440, 0x8013648c],
  tableWas: [0x80136304, 0x8013648c, 0x8013648c, 0x8013648c, 0x80136338, 0x8013648c, 0x8013648c],
};

/** What follows a level, by its stage number. The original only knows stages 6 to 0x1D. */
const FOLLOWS = {
  at: 0x801367bc,
  was: [0x2443fffa, 0x2c620018, 0x10400040, 0x3c028014, 0x24429478, 0x00031880, 0x00621821, 0x8c620000, NOP, 0x00400008, NOP],
  now: [
    0x2c430022, // sltiu v1, v0, 0x22
    0x10600041, // beqz  v1, 0x801368c8
    0x3c038014, // lui   v1, 0x8014
    0x00431021, // addu  v0, v0, v1
    0x9042948c, // lbu   v0, -0x6b74(v0)   what comes after this stage, times 4
    NOP,
    0x00431021, // addu  v0, v0, v1
    0x8c429478, // lw    v0, -0x6b88(v0)
    NOP,
    0x00400008, // jr    v0
    NOP,
  ],
  table: 0x80139478, bytes: 24 * 4,
  nothing: 0x801368c8, races: [0x801367e8, 0x80136824], caught: 0x80136898, specterLand: 0x80136868,
};

/** A saved game is named after the furthest level. The original takes the highest stage number. */
const FURTHEST = {
  at: 0x801399e4,
  was: [0x24050001, 0x00001821, 0x3c02800e, 0x24461880, 0x00041100, 0x00441023, 0x00021080, 0x00441021, 0x00022140, 0x00641021, 0x00461021, 0x904201a8, NOP, 0x10400002, NOP, 0x00602821, 0x24630001, 0x28620019, 0x1440fff7, 0x00641021, 0x03e00008, 0x00a01021],
  now: [
    0x240207a0, // addiu v0, zero, 0x7a0   size of a saved game
    0x00820018, // mult  a0, v0
    0x3c058014, // lui   a1, 0x8014
    0x00002012, // mflo  a0
    0x3c02800e, // lui   v0, 0x800e
    0x00823021, // addu  a2, a0, v0
    0x90a39a24, // lbu   v1, -0x65dc(a1)   loop: the places from the last to the first
    0x24a50001, // addiu a1, a1, 1
    0x00c31021, // addu  v0, a2, v1
    0x90421a28, // lbu   v0, 0x1a28(v0)    state of the stage in the saved game
    0x2c640002, // sltiu a0, v1, 2         the first level ends the search
    0x00441025, // or    v0, v0, a0
    0x1040fff9, // beqz  v0, loop
    NOP,
    0x03e00008, // jr    ra
    0x00601021, // move  v0, v1
  ],
  /** Right behind it, up to where the old one ended. */
  places: 24,
};

/**
 * The album of monkeys has a page for each level but the races, by stage number, and shows them up to the highest
 * stage that is open. Now the pages are in the order of the places, and it goes by the number of the page.
 */
const PAGES = {
  stages: 0x80139200, worlds: 0x801391ec,
  /** What is replaced: address, original, new. */
  code: [
    [0x80136d88, [0x24030001], [0x24030000]], // last open page: from 0
    [0x80136d90, [0x24110001], [0x24110000]],
    [0x80136da8, [0xa2000000, 0x0c025960, 0x02202021, 0x28420002, 0x14400002, NOP, 0xa2130000, 0x0c025960, 0x02202021, 0x18400002, NOP, 0xa65191bc, 0x26310001, 0x2a220019], [
      0x9213fec0, // lbu   s3, -0x140(s0)  loop: stage of the page
      0x0c025960, // jal   0x80096580      its state
      0x02602021, // move  a0, s3
      0x02748021, // addu  s0, s3, s4
      0x28430002, // slti  v1, v0, 2
      0x38630001, // xori  v1, v1, 1
      0xa2030000, // sb    v1, 0(s0)       cleared or not, by stage as before
      0x18400004, // blez  v0, next
      NOP, NOP, NOP,
      0xa65191bc, // sh    s1, -0x6e44(s2) last open page
      0x26310001, // addiu s1, s1, 1       next:
      0x2a220013, // slti  v0, s1, 19
    ]],
    // Four places that compare the stage of a page with it.
    [0x80136e88, [0x00461021, 0x90420000], [NOP, NOP]],
    [0x80136eb8, [0x00431021, 0x90420000], [NOP, NOP]],
    [0x80137774, [0x00621821, 0x3c028014, 0x90630001], [NOP, 0x3c028014, 0x24630001]],
    [0x80137a9c, [0x00621821, 0x3c028014, 0x90630001], [NOP, 0x3c028014, 0x24630001]],
    [0x80138314, [0x00621821, 0x90620000], [0x00601021, NOP]],
  ] as [number, number[], number[]][],
};

/** Main program: does a level need a training first? The original compares the room with a list of six. */
const NEEDS_TRAINING = {
  at: 0x800977bc,
  was: [0x3c03800b, 0x8462389c, NOP, 0x04400013, 0x00002821, 0x24070001, 0x3c02800e, 0x8c46fdcc, 0x2463389c, 0x84620000, NOP, 0x14440006, 0x00a71004, 0x00c21024, 0x14400004],
  now: [
    0x3c02800b, // lui   v0, 0x800b
    0x000418c0, // sll   v1, a0, 3
    0x00621821, // addu  v1, v1, v0
    0x846381b4, // lh    v1, -0x7e4c(v1)   the stage of the room
    0x3c058009, // lui   a1, 0x8009
    0x00a32821, // addu  a1, a1, v1
    0x90a577f8, // lbu   a1, 0x77f8(a1)    the trainings it needs, one bit each
    0x3c03800e, // lui   v1, 0x800e
    0x8c63fdcc, // lw    v1, -0x234(v1)    those that are done
    0xa44438bc, // sh    a0, 0x38bc(v0)    where to go after the training,
    0xa45038ba, // sh    s0, 0x38ba(v0)    and how it was chosen
    0x00651824, // and   v1, v1, a1
    0x00651026, // xor   v0, v1, a1
    0x03e00008, // jr    ra
    0x0002102b, // sltu  v0, zero, v0
  ],
  /** Behind it, where the rest of the old one was. */
  table: 0x800977f8, stages: 0x28,
};
/** Main program: after a training on to the chosen level. The original has a branch with a fixed room for each training. */
const AFTER_TRAINING = {
  jumps: 0x800a67d0, was: [0x8009796c, 0x80097984, 0x800979a4, 0x800979bc, 0x80097a0c, 0x80097a2c, 0x8009794c], now: 0x800979bc,
  modeAt: 0x800979ec,
  modeWas: [0x24030003, 0x14430004, 0x2402000a, 0x24020012, 0x08025e93, 0xa6020120, 0x08025e93, 0xa6020120],
  /** 0, 1, 2, 3 (new world, level, another training, time attack) to the main program's states 8, 10, 16, 18. */
  mode: [
    0x00021842, // srl   v1, v0, 1
    0x00031880, // sll   v1, v1, 2
    0x00021040, // sll   v0, v0, 1
    0x00431021, // addu  v0, v0, v1
    0x24420008, // addiu v0, v0, 8
    0x08025e93, // j     0x80097a4c
    0xa6020120, // sh    v0, 0x120(s0)
    NOP,
  ],
};
/** Main program: first room of each stage. */
const FIRST_ROOMS = 0x800b3858;

const hexWords = (w: readonly number[]) => w.map((x) => [x, x >>> 8, x >>> 16, x >>> 24].map((b) => (b & 255).toString(16).padStart(2, '0')).join('')).join('');

/** The game's programs for an order of the levels: changed members, and changes to the main program. */
export function orderPrograms(order: readonly number[], exe: PsxExe, member: (index: number) => Uint8Array): { members: Map<number, Uint8Array>; patches: { addr: number; bytes: string }[] } {
  const wrong = orderProblem(order);
  if (wrong) throw new Error(wrong);
  if (isOriginalOrder(order)) return { members: new Map(), patches: [] };
  const members = new Map<number, Uint8Array>(), patches: { addr: number; bytes: string }[] = [];
  const change = (index: number, f: (p: Program) => void) => { const p = new Program(member(index)); f(p); members.set(index, p.bytes); };
  const before = (i: number, by: readonly number[]) => by[i - 1];
  /** Which level is now where the n-th was. */
  const shown = new Map(LEVEL_ORDER.map((stage, i) => [numberOf(stage), numberOf(order[i])])), moved = (n: number) => shown.get(n) ?? n;

  change(CHOICE, (p) => {
    const rooms = 0x80138b4c, levels = 0x80139914, opens = 0x801399a8;
    const worlds = Uint8Array.from({ length: WORLD_NAME.pages * 4 }, (_, i) => i >> 2);
    LEVEL_PLACES.forEach(([w, k], i) => {
      const nth = p.u8(levels + w * 9 + 1 + k * 2);
      p.put16(rooms + w * 348 + nth * 2, exe.u16(FIRST_ROOMS + LEVEL_ORDER[i] * 2), exe.u16(FIRST_ROOMS + order[i] * 2));
      worlds[w * 4 + k] = LEVEL_PLACES[LEVEL_ORDER.indexOf(order[i])][0];
      if (i) p.put(opens + w * 4 + k, before(i, LEVEL_ORDER), before(i, order));
    });
    // The races, and Specter's Land, open after the level before them.
    ([[2, 0, RACE_AFTER[0]], [5, 0, RACE_AFTER[1]], [8, 0, LEVEL_ORDER.length - 1]] as const).forEach(([w, k, after]) => p.put(opens + w * 4 + k, LEVEL_ORDER[after], order[after]));
    const added = [...WORLD_NAME.routine, ...new Uint32Array(worlds.buffer)];
    p.words(WORLD_NAME.code, added.map(() => 0), added);
    p.words(WORLD_NAME.at, [WORLD_NAME.was], [WORLD_NAME.now]);
  });
  members.set(CHOICE, moveTitles(CHOICE, members.get(CHOICE)!, moved));
  // The islands: 33 entries of 4 bytes, those of the levels from the tenth on.
  change(ISLANDS, (p) => {
    const entry = (n: number) => BASE + 4 + (9 + n) * 4;
    if (p.u8(BASE) !== 33) throw unknown();
    const was = Array.from({ length: 22 }, (_, n) => p.word(entry(n)));
    was.forEach((_, n) => p.words(entry(n), [was[n]], [was[moved(n)]]));
  });

  change(AFTER_LEVEL, (p) => {
    p.words(FOLLOWS.at, FOLLOWS.was, FOLLOWS.now);
    const targets = [FOLLOWS.nothing, ...FOLLOWS.races, FOLLOWS.caught, FOLLOWS.specterLand];
    const next = new Uint8Array(FOLLOWS.bytes - targets.length * 4);
    RACE_AFTER.forEach((place, i) => { next[order[place]] = 4 * (1 + i); });
    next[order[CAUGHT_AFTER]] = 4 * 3;
    for (let stage = 0x18; stage <= 0x1d; stage++) next[stage] = 4 * 4;
    const was = Array.from({ length: 24 }, (_, i) => ({ 6: FOLLOWS.races[0], 0xd: FOLLOWS.races[1], 0x11: FOLLOWS.caught })[i + 6] ?? (i + 6 >= 0x18 ? FOLLOWS.specterLand : FOLLOWS.nothing));
    const packed = new Uint32Array(next.slice().buffer);
    p.words(FOLLOWS.table, was, [...targets, ...packed]);
    for (const at of [0x80138f88, 0x80138fbc]) p.words(at, [0x24040011], [0x24040000 | order[CAUGHT_AFTER]]);
  });

  change(TRAINING, (p) => {
    p.words(TRAINING_PICK.at, TRAINING_PICK.was, TRAINING_PICK.now);
    p.words(TRAINING_PICK.table, TRAINING_PICK.tableWas, TRAINING_PICK.jumps);
  });
  change(STATUS, (p) => { for (const at of [0x80136cfc, 0x80136d28]) p.words(at, [0x24040011], [0x24040000 | order[CAUGHT_AFTER]]); });
  change(SAVES, (p) => {
    const back = [...order.slice(12).reverse(), 0xe, ...order.slice(6, 12).reverse(), 7, ...order.slice(0, 6).reverse()];
    const places = new Uint8Array(FURTHEST.places);
    places.set([0x18, ...back]);
    p.words(FURTHEST.at, FURTHEST.was, [...FURTHEST.now, ...new Uint32Array(places.buffer)]);
  });
  change(ALBUM, (p) => {
    const worlds = LEVEL_ORDER.map((_, i) => p.u8(PAGES.worlds + i));
    LEVEL_PLACES.forEach(([w, k], i) => {
      p.put(0x80139214 + w * 3 + k, LEVEL_ORDER[i], order[i]); // the page to open at
      p.put(PAGES.stages + i, LEVEL_ORDER[i], order[i]);
      p.put(PAGES.worlds + i, worlds[i], worlds[LEVEL_ORDER.indexOf(order[i])]);
    });
    for (const [at, was, now] of PAGES.code) p.words(at, was, now);
  });

  const patch = (addr: number, was: readonly number[], now: readonly number[]) => {
    if (was.some((w, i) => exe.u32(addr + i * 4) !== w)) throw unknown();
    patches.push({ addr, bytes: hexWords(now) });
  };
  patch(NEEDS_TRAINING.at, NEEDS_TRAINING.was, NEEDS_TRAINING.now);
  const needs = Uint8Array.from({ length: NEEDS_TRAINING.stages }, (_, stage) => (LEVEL_ORDER.includes(stage) ? (1 << trainingsFor(stage)) - 1 : 0));
  patches.push({ addr: NEEDS_TRAINING.table, bytes: hexWords([...new Uint32Array(needs.buffer)]) });
  patch(AFTER_TRAINING.jumps, AFTER_TRAINING.was, AFTER_TRAINING.was.map(() => AFTER_TRAINING.now));
  patch(AFTER_TRAINING.modeAt, AFTER_TRAINING.modeWas, AFTER_TRAINING.mode);
  return { members, patches };
}
