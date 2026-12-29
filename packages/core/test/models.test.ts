/** Objects, enemies, monkeys, pickups and robots as the game draws them (docs/re/objects.md §1.1, §2.2, §2.5; level-format.md §6.2, §6.3, §7.3). */
import { describe, expect, it } from 'vitest';
import {
  ALWAYS_LOADED_MEMBER, BinImage, Hed, Level, SMALL_MODELS_MEMBER, MONKEY_PICTURES_MEMBER, MeshBatch, OBJECT_TYPES, PartPose, buildLevelMesh, buildObjectMesh, compactMesh, facingPoint, isJake, isSpawnedType,
  MONKEY_CLOTHES, MONKEY_GEAR, MONKEY_PATTERNS, MONKEY_WEAPONS, MonkeyClothes, MonkeyGear, ROBOT_MODEL_ROOMS, monkeyDress, monkeyProfile, parsePickupModels, parseRobotModel, pickupMesh, readRobotModels, robotMesh, robotModelId, usualGear, usualTemper, monkeyTemper, monkeyLevel, setTemper, TEMPER_RANGE, MONKEY_TRAITS,
  monkeyMesh, objectBytes, objectMesh, objectStand, parseMonkeyExtras, parseMonkeyModel, parseObjectModel, parseObjectMotions, parsePack, poseObject, posedPoints, readMember, restingFrame, spikeMesh, uploadedVram,
} from '../src/index.js';
import { SOURCE_BIN, allRooms, haveSource } from './fixture.js';

const rooms = haveSource ? allRooms() : [];
const img = haveSource ? new BinImage(SOURCE_BIN) : undefined, hed = img && Hed.read(img);
const member = (m: number) => readMember(img!, hed!, m);
const always = haveSource ? [ALWAYS_LOADED_MEMBER, MONKEY_PICTURES_MEMBER].flatMap((m) => parsePack(member(m))) : [];
const level = (id: number): Level => rooms.find((r) => r.area.id === id)!.level;
const vram = (id: number) => {
  const { area, level: L } = rooms.find((r) => r.area.id === id)!;
  return uploadedVram(L, [...always, ...(area.textureMember === undefined ? [] : parsePack(member(area.textureMember)))]);
};
/** Parts are where the running game had them; it calculates with whole numbers, so a few units off. */
const expectParts = (poses: PartPose[], measured: number[][]) => {
  for (const [part, ...at] of measured) at.forEach((x, k) => expect(Math.abs(poses[part - 1].t[k] - x), `part ${part}, axis ${k}`).toBeLessThanOrEqual(5));
};
const height = (batches: { positions: Float32Array }[]) => {
  const y = batches.flatMap((b) => Array.from(b.positions).filter((_, i) => i % 3 === 1));
  return { top: -Math.max(...y.map((v) => -v)), bottom: Math.max(...y), least: Math.min(...y) };
};

describe('small meshes', () => {
  const page = (fill: number) => ({ rgba: new Uint8Array(256 * 256 * 4).map((_, i) => (i % 4 === 3 ? 255 : (fill + Math.floor(i / 4) * 7) & 255)) });
  const batch = (key: string, x: number, y: number, fill: number, blend?: 0 | 1) => ({
    key, sky: false, blend, positions: new Float32Array(9).fill(fill), colors: new Float32Array(9).fill(1), owners: new Int32Array(1), page: page(fill),
    uvs: new Float32Array([[x, y], [x + 30, y], [x, y + 20]].flatMap(([u, v]) => [(u + 0.5) / 256, (v + 0.5) / 256])),
  }) as unknown as MeshBatch;

  it('share one picture and still show the same texels', () => {
    const from = [batch('a', 10, 200, 3), batch('b', 220, 5, 90), batch('c', 100, 100, 40)];
    const [out, ...more] = compactMesh(from);
    expect(more).toEqual([]);
    expect(out.picture!.height).toBeLessThan(80);
    const texel = (rgba: Uint8Array, h: number, u: number, v: number) => Array.from(rgba.subarray((Math.floor(v * h) * 256 + Math.floor(u * 256)) * 4).subarray(0, 4));
    for (const b of from) {
      const at = Array.from({ length: 3 }, (_, i) => i).find((i) => out.positions[i * 9] === b.positions[0])!;
      for (let i = 0; i < 6; i += 2) {
        expect(texel(out.picture!.rgba, out.picture!.height, out.uvs![at * 6 + i], out.uvs![at * 6 + i + 1])).toEqual(texel(b.page!.rgba, 256, b.uvs![i], b.uvs![i + 1]));
      }
    }
  });

  it('keep solid and half transparent triangles apart', () => {
    expect(compactMesh([batch('a', 0, 0, 1), batch('b', 0, 0, 2, 1)]).map((b) => b.blend)).toEqual([undefined, 1]);
  });
});

describe('directions', () => {
  it('turn a model that looks along -Z to where it faces', () => {
    for (const [facing, to] of [[0, [0, 0, 1]], [90, [1, 0, 0]], [180, [0, 0, -1]], [270, [-1, 0, 0]]] as const) {
      facingPoint([0, 0, -1], facing).forEach((x, k) => expect(x).toBeCloseTo(to[k], 9));
    }
  });

  it('come from the room where they are known', () => {
    expect(objectStand(0x4e).facing).toBe(45);
    expect(objectStand(0x5b).up).toBe(215);
    expect(objectStand(0x00, { area: 0x07, index: 0 }).facing).toBe(0);
  });
});

describe.skipIf(!haveSource)('objects', () => {
  it('are posed like in the running game', () => {
    const o = objectBytes(level(0x07), 0x4e)!, motions = parseObjectMotions(o.anim);
    expectParts(poseObject(parseObjectModel(o.model), motions, 258), [[2, 0, -705, 1], [5, -197, -153, 1], [10, 790, 335, -603]]);
  });

  it('all have a model that can be drawn, in every room', () => {
    let models = 0;
    for (const { level: L, area } of rooms) {
      const types = [...new Set(L.objects.map((o) => o.type))].filter(isSpawnedType);
      if (!types.length) continue;
      const v = vram(area.id);
      for (const type of types) {
        const mesh = objectMesh(L, type, v), name = `room ${area.id}, type ${type}`;
        expect(mesh.length, name).toBeGreaterThan(0);
        expect(mesh.length, name).toBeLessThanOrEqual(4);
        for (const b of mesh) {
          expect(b.positions.every((x) => Number.isFinite(x) && Math.abs(x) < 20000), name).toBe(true);
          if (b.picture) expect(b.picture.height, name).toBeLessThanOrEqual(512);
        }
        models++;
      }
    }
    expect(models).toBeGreaterThan(150);
  });

  it('keep every triangle when their pictures are packed', () => {
    const L = level(0x1d), v = vram(0x1d), o = objectBytes(L, L.objects.find((x) => isSpawnedType(x.type))!.type)!;
    const loose = buildObjectMesh(parseObjectModel(o.model), parseObjectMotions(o.anim), 0, v);
    const count = (of: { positions: Float32Array }[]) => of.reduce((n, b) => n + b.positions.length, 0);
    expect(count(compactMesh(loose))).toBe(count(loose));
  });

  it('have a name each', () => {
    const named = OBJECT_TYPES.filter((t) => isSpawnedType(t.id));
    expect(new Set(named.map((t) => t.name)).size).toBe(named.length);
  });
});

describe.skipIf(!haveSource)('monkeys', () => {
  const extras = haveSource ? parseMonkeyExtras(member(SMALL_MODELS_MEMBER)) : [];

  it('are posed like in the running game', () => {
    for (const [room, stored, measured] of [
      [0x02, 1, [[6, -1, -124, -28], [9, 13, -42, -26], [17, -51, -79, -68]]],
      [0x1d, 52, [[6, 1, -127, -45], [9, 29, -103, -34], [17, -57, -124, -41]]],
      [0x13, 33, [[6, 29, -172, -16], [9, -56, -157, -46], [18, -4, -147, -12]]],
    ] as const) {
      const { model, motions } = parseMonkeyModel(level(room))!;
      expectParts(poseObject(model, motions, stored), measured as unknown as number[][]);
    }
  });

  it('exist in every room that has any, standing on their point', () => {
    let monkeys = 0;
    for (const { level: L, area } of rooms) {
      if (!L.monkeys.spawns.length) continue;
      const v = vram(area.id);
      L.monkeys.spawns.forEach((_, i) => {
        const mesh = monkeyMesh(L, i, extras, v), { least, bottom } = height(mesh);
        expect(mesh.length, `room ${area.id}, monkey ${i}`).toBeGreaterThan(0);
        expect(Math.abs(bottom), `room ${area.id}, monkey ${i}`).toBeLessThan(45);
        expect(bottom - least).toBeGreaterThan(140);
        monkeys++;
      });
    }
    expect(monkeys).toBe(217);
  });

  it('stand in the waiting motion; Jake, who has none, in his first', () => {
    expect(restingFrame(parseMonkeyModel(level(0x02))!.motions)).toBe(11);
    expect(restingFrame(parseMonkeyModel(level(0x13))!.motions)).toBe(0);
    expect(rooms.filter((r) => isJake(r.level)).map((r) => r.area.id)).toEqual([0x13, 0x24]);
  });

  it('wear the colour, face and gear of their profile', () => {
    expect(extras.map((x) => x.on)).toEqual([6, 6, 6, 6, 6, 17, 17, 3, 2]);
    const L = level(0x02), v = vram(0x02), triangles = (m: { positions: Float32Array }[]) => m.reduce((n, b) => n + b.positions.length / 9, 0);
    const { model, motions } = parseMonkeyModel(L)!;
    const body = triangles(buildObjectMesh(model, motions, 0, v));
    // The same monkey with other profiles: 64 = one colour group further, +0x1E = carries a gun.
    const as = (change: (profile: DataView) => void) => {
      const bytes = L.bytes.slice();
      change(new DataView(bytes.buffer, bytes.byteOffset + L.sections[8].offset + 0x2a));
      return monkeyMesh({ ...L, bytes }, 0, extras, v);
    };
    const plain = as(() => {}), red = as((p) => p.setUint16(0, 0, true)), armed = as((p) => p.setUint16(0x1e, 1, true));
    const faceOf = (n: number) => triangles(buildObjectMesh({ ...extras[n], parts: [{ first: 0, count: extras[n].verts.length, at: [0, 0, 0], parent: 0 }] }, { clips: [], channels: [], frames: new Uint32Array() }, 0, v));
    expect(triangles(plain)).toBe(body + faceOf(0));
    expect(triangles(red)).toBe(body + faceOf(1));
    expect(triangles(armed)).toBe(body + faceOf(0) + faceOf(5));
    const colours = (m: typeof plain) => Buffer.from(m.find((b) => b.picture)!.picture!.rgba).toString('base64');
    expect(colours(red)).not.toBe(colours(plain));
  });

  it('do not trip over rooms without monkeys', () => {
    for (const { level: L } of rooms.filter((r) => !r.level.monkeys.spawns.length)) expect(() => parseMonkeyModel(L)).not.toThrow();
  });

  it('leave their points alone', () => {
    const { model, motions } = parseMonkeyModel(level(0x02))!, before = JSON.stringify(model.verts);
    posedPoints(model, poseObject(model, motions, 5));
    expect(JSON.stringify(model.verts)).toBe(before);
  });
});

describe.skipIf(!haveSource)('dressing monkeys', () => {
  const words = (p: Uint8Array, from = 0, n = 47) => { const v = new DataView(p.buffer, p.byteOffset); return Array.from({ length: n }, (_, i) => v.getUint16(from + i * 2, true)); };
  /** All 217 monkeys but the runners in the stadium. */
  const real = rooms.filter((r) => !isJake(r.level)).flatMap(({ area, level: L }) => L.monkeys.spawns.map((_, i) => ({ area: area.id, L, i })));

  it('uses the settings of a real monkey for every colour', () => {
    MONKEY_CLOTHES.forEach((c, group) => {
      const { room, slot, settings } = MONKEY_PATTERNS[c];
      expect(settings, c).toEqual(words(monkeyProfile(level(room), slot)));
      expect(settings[0], c).toBe(group * 64);
      expect(monkeyDress(level(room), slot), c).toEqual({ clothes: c, gear: usualGear(c), temper: usualTemper(c) });
    });
    expect(MONKEY_CLOTHES.filter((c) => usualGear(c).length).map((c) => [c, ...usualGear(c)])).toEqual([['red', 'gun', 'missiles'], ['green', 'missiles'], ['black', 'gun']]);
  });

  it('finds each monkey\'s profile at its own number', () => {
    for (const { area, L, i } of real) expect(L.monkeys.profiles[i]?.slot, `room ${area}, monkey ${i}`).toBe(i);
  });

  it('uses weapon settings that monkeys of the game have', () => {
    for (const g of MONKEY_GEAR) {
      const { attack, settings } = MONKEY_WEAPONS[g];
      expect(real.some(({ L, i }) => String(words(monkeyProfile(L, i), 0x1e + attack * 8, 4)) === String(settings)), g).toBe(true);
    }
  });

  it('changes the look of the model only through the profile', () => {
    const L = level(0x02), v = vram(0x02), extras = parseMonkeyExtras(member(SMALL_MODELS_MEMBER));
    const triangles = (dress?: { clothes?: MonkeyClothes; gear?: MonkeyGear[] }) => monkeyMesh(L, 0, extras, v, dress).reduce((n, b) => n + b.positions.length / 9, 0);
    expect(triangles({ clothes: monkeyDress(L, 0)!.clothes })).toBe(triangles());
    expect(triangles({ gear: ['raygun'] })).toBeGreaterThan(triangles());
    expect(triangles({ clothes: 'black', gear: [] })).toBeLessThan(triangles({ clothes: 'black' }));
  });

  it('keeps the settings of weapons that go with the clothes, and names it cannot make', () => {
    const L = level(0x02);
    expect(words(monkeyProfile(L, 0, { clothes: 'red', gear: ['gun'] }), 0x1e, 8)).toEqual([...MONKEY_PATTERNS.red.settings.slice(15, 19), 0, 0, 0, 0]);
    expect(monkeyDress(L, 0, { clothes: 'white', gear: ['gun', 'raygun'] })).toEqual({ clothes: 'white', gear: ['gun', 'raygun'], temper: usualTemper('white') });
    expect(() => monkeyProfile(L, 0, { clothes: 'pink' as MonkeyClothes })).toThrow(/pink/);
    expect(() => monkeyProfile(L, 0, { gear: ['banana' as MonkeyGear] })).toThrow(/banana/);
    expect(monkeyDress(level(0x13), 0)).toBeUndefined();
    expect(() => monkeyProfile(level(0x13), 0, { clothes: 'red' })).toThrow(/one look/);
    expect(() => monkeyProfile(level(0x13), 0, { temper: { speed: 5 } })).toThrow(/one look/);
  });

  it('writes a temper that grows with every step and shows it on the radar\'s card', () => {
    const L = level(0x02), own = monkeyProfile(L, 0), at = (t: object) => words(monkeyProfile(L, 0, { clothes: 'yellow', gear: ['gun', 'missiles', 'raygun'], temper: t }));
    const usual = usualTemper('yellow');
    for (const trait of MONKEY_TRAITS) {
      const { min, max } = TEMPER_RANGE[trait], steps = Array.from({ length: max - min + 1 }, (_, i) => min + i).filter((n) => n !== usual[trait]).map((n) => at({ [trait]: n }));
      const mine = { speed: [1, 2], alert: [7, 8, 9, 10, 11, 12, 13], attack: [16, 20, 24, 36, 44] }[trait];
      for (const w of mine) for (let i = 1; i < steps.length; i++) expect(steps[i][w], `${trait}, word ${w}, step ${i}`).toBeGreaterThanOrEqual(steps[i - 1][w]);
      expect(mine.every((w) => steps.at(-1)![w] > steps[0][w]), trait).toBe(true);
      // Nothing but these words and the card changes.
      const plain = at({});
      for (const s of steps) s.forEach((x, w) => { if (!mine.includes(w) && w !== 14) expect(x, `${trait}, word ${w}`).toBe(plain[w]); });
    }
    const p = monkeyProfile(L, 0, { temper: { speed: 5, attack: 0, alert: 4 } });
    expect(monkeyTemper(p)).toEqual({ speed: 5, attack: 0, alert: 4 });
    expect(words(p, 0x1c, 1)[0]).toBe(monkeyLevel({ speed: 5, attack: 0, alert: 4 }) * 1000 + 504);
    // The step a monkey has anyway keeps its own numbers, to the byte.
    expect(monkeyProfile(L, 0, { temper: monkeyTemper(own) })).toEqual(own);
    expect(() => setTemper(own.slice(), { speed: 0 })).toThrow(/speed/);
    expect(() => setTemper(own.slice(), { alert: 6 })).toThrow(/alert/);
  });

  it('lets every monkey wake up, whatever its alertness: a sleeping one cannot be caught', () => {
    // The game compares three times this distance (+0x1A) with how far away Spike is; the original has no waiting monkey with 0.
    for (const { L, i } of real) for (const alert of [0, 1, 5]) {
      const p = monkeyProfile(L, i, { temper: { alert } });
      if (monkeyTemper(monkeyProfile(L, i)).alert !== alert) expect(words(p, 0x1a, 1)[0] * 3, `monkey ${i}, alertness ${alert}`).toBeGreaterThanOrEqual(300);
    }
  });

  it('gives a monkey that attacks at all its bare hands, and takes every chance from a harmless one', () => {
    const L = level(0x02), attacks = (attack: number) => { const w = words(monkeyProfile(L, 0, { clothes: 'green', gear: [], temper: { attack } })); return [0, 1, 2, 3, 4, 5, 6, 7].filter((a) => w[15 + a * 4] && w[16 + a * 4]); };
    expect(attacks(5)).toEqual([2, 7]);
    expect(attacks(0)).toEqual([]);
    const armed = words(monkeyProfile(L, 0, { clothes: 'red', temper: { attack: 0 } }));
    expect(armed[15], 'still carries its gun').toBeGreaterThan(0);
    expect(armed[16], 'but never fires it').toBe(0);
  });

  it('keeps the levels on the radar near those of the game', () => {
    const off = real.filter(({ L }) => L.monkeys.profiles.length).map(({ L, i }) => { const p = monkeyProfile(L, i); return Math.abs(monkeyLevel(monkeyTemper(p)) - Math.floor(words(p, 0x1c, 1)[0] / 1000)); });
    expect(off.filter((d) => d <= 1).length / off.length).toBeGreaterThan(0.75);
  });
});

describe.skipIf(!haveSource)('pickups', () => {
  const models = haveSource ? parsePickupModels(member(SMALL_MODELS_MEMBER)) : [];

  it('have a model each, around their place', () => {
    const v = vram(0x02), sizes = [1, 2, 3, 4, 5].map((t) => Math.round(Math.max(...pickupMesh(t, models, v).flatMap((b) => Array.from(b.positions).map(Math.abs)))));
    expect(sizes.every((s) => s > 30 && s < 200), String(sizes)).toBe(true);
    expect(pickupMesh(9, models, v)).toEqual([]);
  });

  it('that shine mirror the picture the game uses', () => {
    for (const [id, type] of [[0x02, 3], [0x02, 4], [0x1d, 5]] as const) {
      const [b, ...more] = pickupMesh(type, models, vram(id));
      expect(more).toEqual([]);
      for (let i = 0; i < b.normals!.length; i += 3) expect(Math.hypot(...b.normals!.subarray(i, i + 3))).toBeCloseTo(1, 1);
      // The outline of the ball and beyond shows the middle of the picture.
      const { rgba, width } = b.picture!, at = (x: number, y: number) => Array.from(rgba.subarray((y * width + x) * 4, (y * width + x) * 4 + 4));
      expect(at(0, 0)).toEqual(at(width - 1, 0));
      // It is made of level bands, from what looks down to what looks up.
      expect(new Set(Array.from({ length: width }, (_, y) => String(at(width / 2, y)))).size).toBeGreaterThan(8);
    }
    expect(pickupMesh(1, models, vram(0x02)).every((b) => !b.normals)).toBe(true);
  });
});

describe.skipIf(!haveSource)('Spike', () => {
  it('stands on his place', () => {
    const b = spikeMesh(member(SMALL_MODELS_MEMBER), vram(0x02));
    const of = (k: number) => b.flatMap((x) => Array.from(x.positions).filter((_, i) => i % 3 === k));
    const [xs, ys, zs] = [0, 1, 2].map(of), range = (v: number[]) => [Math.min(...v), Math.max(...v)].map(Math.round);
    expect(range(ys)).toEqual([-268, -1]);
    for (const v of [xs, zs]) expect(range(v).every((c) => Math.abs(c) < 90)).toBe(true);
    expect(b.every((x) => x.blend === undefined)).toBe(true);
  });
});

describe.skipIf(!haveSource)('see-through scenery', () => {
  it('mixes as the polygons say, and what is solid in their pictures stays solid', () => {
    const seen = new Map<number, number>();
    for (const id of [0x01, 0x02, 0x18, 0x23]) {
      const L = level(id), mesh = buildLevelMesh(L, vram(id), { sky: true });
      for (const b of mesh) {
        if (b.blend !== undefined) seen.set(b.blend, (seen.get(b.blend) ?? 0) + b.owners.length);
        if (!b.key.endsWith(':solid')) continue;
        // The rest of a glass batch: no texel is in both.
        const glass = mesh.find((g) => `${g.key}:solid` === b.key)!;
        for (let i = 3; i < glass.page!.rgba.length; i += 4) expect(glass.page!.rgba[i] && b.page!.rgba[i]).toBe(0);
        expect(b.owners.length).toBeLessThanOrEqual(glass.owners.length);
      }
      const drawn = L.instances.reduce((n, i) => n + (L.models[i.model]?.polys.reduce((k, p) => k + (p.v.length === 4 ? 2 : 1), 0) ?? 0), 0);
      const own = mesh.filter((b) => !b.key.startsWith('terrain') && !b.key.endsWith(':solid')).reduce((n, b) => n + b.owners.length, 0);
      expect(own).toBe(drawn);
    }
    expect([...seen.keys()].sort()).toEqual([0, 1, 2, 3]);
  });
});

describe.skipIf(!haveSource)('hint robots', () => {
  const models = haveSource ? readRobotModels(ROBOT_MODEL_ROOMS.map(level)) : new Map<number, Uint8Array>();

  it('are posed like in the running game', () => {
    for (const [kind, frame, measured] of [
      [0, 24, [[1, 0, -149, -1], [2, 0, -142, -73]]],
      [1, 2, [[1, 0, -146, -1], [2, -1, -142, -73]]],
      [2, 3, [[1, 0, -68, 0]]],
      [2, 10, [[1, 0, -54, 0]]],
    ] as const) {
      const { model, motions } = parseRobotModel(models.get(robotModelId(kind))!);
      expectParts(poseObject(model, motions, frame), measured as unknown as number[][]);
    }
  });

  it('have a model each; the secret one differs from the hint robot in its colours', () => {
    const [hint, secret, cookie] = [0, 1, 2].map((k) => robotMesh(k, models, vram(0x01)));
    for (const m of [hint, secret, cookie]) expect(m.length).toBeGreaterThan(0);
    expect(secret.map((b) => b.positions)).toEqual(hint.map((b) => b.positions));
    expect(Buffer.from(secret[0].picture!.rgba).equals(Buffer.from(hint[0].picture!.rgba))).toBe(false);
    expect(cookie[0].positions.length).not.toBe(hint[0].positions.length);
  });
});
