/**
 * Object (.ZED) type catalogue (docs/re/objects.md §2.3).
 * `confidence`: 'confirmed' = seen in-game, 'model' = the drawn model shows what it is, 'guess' = hypothesis.
 * `code`: where the type's per-frame code lives — 'global' (main EXE, any stage), 'stub' (EXE
 * function that only acts in the listed stages), 'overlay' (that stage's code overlay only),
 * 'resource' (model data used by other objects; never spawned on its own).
 */
export type ObjectCategory = 'enemy' | 'vehicle' | 'platform' | 'interactive' | 'prop' | 'hazard' | 'character' | 'effect' | 'part';

export interface ObjectType {
  id: number;
  name: string;
  category: ObjectCategory;
  confidence: 'confirmed' | 'model' | 'guess';
  code: 'global' | 'stub' | 'overlay' | 'resource';
  /** For 'stub' types: stage numbers whose overlay provides the behaviour. */
  stages: number[];
}

export const OBJECT_TYPES: ObjectType[] = [
  { id: 0x00, name: "Pterodactyl (flying dinosaur)", category: 'enemy', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x01, name: "Triceratops", category: 'enemy', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x02, name: "Round pink beast (hippo-like)", category: 'enemy', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x03, name: "Orange walker (basic ground enemy)", category: 'enemy', confidence: 'model', code: 'global', stages: [] },
  { id: 0x04, name: "Tyrannosaurus", category: 'enemy', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x05, name: "Robot enemy (purple horns)", category: 'enemy', confidence: 'model', code: 'global', stages: [] },
  { id: 0x06, name: "Drum machine (blue)", category: 'interactive', confidence: 'model', code: 'stub', stages: [0x16] },
  { id: 0x07, name: "Mammoth", category: 'enemy', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x09, name: "Polar bear", category: 'enemy', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x0a, name: "Grey shark", category: 'enemy', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x0b, name: "Swimming dinosaur (long neck)", category: 'platform', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x0c, name: "Drum machine (orange)", category: 'prop', confidence: 'model', code: 'global', stages: [] },
  { id: 0x0d, name: "Red bird/bat (flying enemy)", category: 'enemy', confidence: 'model', code: 'stub', stages: [0x6, 0x10, 0x11, 0x1b, 0x21] },
  { id: 0x0e, name: "Training-room hologram enemy (walker)", category: 'enemy', confidence: 'model', code: 'global', stages: [] },
  { id: 0x0f, name: "Yellow bug (drops from the ceiling)", category: 'enemy', confidence: 'model', code: 'stub', stages: [0x6, 0x8, 0x9, 0x11, 0x1b, 0x21] },
  { id: 0x10, name: "Green bird/bat (flying enemy)", category: 'enemy', confidence: 'model', code: 'stub', stages: [0x5, 0x9, 0xa, 0x14, 0x15, 0x1d] },
  { id: 0x11, name: "Big jungle flower", category: 'enemy', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x12, name: "Jellyfish", category: 'enemy', confidence: 'model', code: 'stub', stages: [0xc, 0x16] },
  { id: 0x13, name: "Blue bird/bat (flying enemy)", category: 'enemy', confidence: 'model', code: 'stub', stages: [0xb, 0xc, 0xd] },
  { id: 0x14, name: "Red creature with big fists", category: 'enemy', confidence: 'model', code: 'stub', stages: [0x5, 0xf, 0x15] },
  { id: 0x15, name: "Giant dinosaur head (Dexter)", category: 'interactive', confidence: 'guess', code: 'overlay', stages: [] },
  { id: 0x16, name: "Ninja (blue helmet)", category: 'enemy', confidence: 'guess', code: 'overlay', stages: [] },
  { id: 0x17, name: "Spinning-top robot", category: 'enemy', confidence: 'guess', code: 'stub', stages: [0xc, 0x16] },
  { id: 0x18, name: "Ghost", category: 'interactive', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x19, name: "Round platform", category: 'platform', confidence: 'model', code: 'stub', stages: [0x4, 0x8, 0xc, 0x10, 0x15, 0x1d] },
  { id: 0x1a, name: "Stone drum with a face", category: 'interactive', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x1b, name: "Monkey gunner (rides the mammoth)", category: 'enemy', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x1c, name: "Cratered ball", category: 'interactive', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x1d, name: "Crab", category: 'enemy', confidence: 'model', code: 'stub', stages: [0x8, 0x9, 0x21] },
  { id: 0x1e, name: "Armoured knight with axe", category: 'enemy', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x1f, name: "Stone head statue", category: 'interactive', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x20, name: "Eight-sided stone block", category: 'interactive', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x21, name: "Robot enemy (grey)", category: 'enemy', confidence: 'model', code: 'global', stages: [] },
  { id: 0x22, name: "Professor", category: 'character', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x24, name: "Totem figure", category: 'interactive', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x25, name: "Propeller pot plant (flying)", category: 'enemy', confidence: 'guess', code: 'overlay', stages: [] },
  { id: 0x26, name: "Spitting plant (snow levels)", category: 'enemy', confidence: 'model', code: 'stub', stages: [0xc, 0xd] },
  { id: 0x27, name: "Rainbow crystal ball", category: 'enemy', confidence: 'model', code: 'stub', stages: [0xa] },
  { id: 0x28, name: "Spitting plant (green, big eyes)", category: 'enemy', confidence: 'confirmed', code: 'stub', stages: [0x2, 0x3, 0x9, 0xa] },
  { id: 0x29, name: "Sea turtle", category: 'platform', confidence: 'guess', code: 'overlay', stages: [] },
  { id: 0x2c, name: "Spiked club arm (1)", category: 'hazard', confidence: 'guess', code: 'overlay', stages: [] },
  { id: 0x2d, name: "Bony fish (coelacanth)", category: 'enemy', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x2e, name: "Rolling boulder", category: 'hazard', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x2f, name: "Red ball (fireball / rolling hazard)", category: 'hazard', confidence: 'guess', code: 'stub', stages: [0x3, 0x7, 0xe, 0xf, 0x21] },
  { id: 0x30, name: "Monkey in a scripted scene (1)", category: 'character', confidence: 'model', code: 'stub', stages: [0x3, 0x9, 0xa, 0xf] },
  { id: 0x31, name: "Robot enemy (factory)", category: 'enemy', confidence: 'model', code: 'global', stages: [] },
  { id: 0x32, name: "Small fish (swarm)", category: 'effect', confidence: 'model', code: 'stub', stages: [0x4, 0x9, 0x11, 0x21] },
  { id: 0x34, name: "Crow", category: 'enemy', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x35, name: "Natalie (1)", category: 'character', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x36, name: "Cannon turret", category: 'hazard', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x37, name: "Hanging vine with weight (swing)", category: 'interactive', confidence: 'guess', code: 'overlay', stages: [] },
  { id: 0x38, name: "Snowman", category: 'enemy', confidence: 'model', code: 'stub', stages: [0xb, 0xc, 0xd] },
  { id: 0x39, name: "Clown", category: 'enemy', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x3a, name: "Big robot with fists", category: 'enemy', confidence: 'model', code: 'global', stages: [] },
  { id: 0x3b, name: "Monkey in a scripted scene (2)", category: 'character', confidence: 'model', code: 'stub', stages: [0x3, 0x9, 0xa, 0xf] },
  { id: 0x3c, name: "Knight with sword", category: 'interactive', confidence: 'model', code: 'stub', stages: [0x11] },
  { id: 0x3d, name: "Iron bell on a rope", category: 'interactive', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x3e, name: "Dragonfly", category: 'effect', confidence: 'model', code: 'stub', stages: [0x4, 0x14] },
  { id: 0x3f, name: "Big robot (blue)", category: 'enemy', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x40, name: "Ice block", category: 'interactive', confidence: 'guess', code: 'overlay', stages: [] },
  { id: 0x41, name: "Speckled yellow rock (breakable)", category: 'interactive', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x43, name: "Green crystal", category: 'interactive', confidence: 'guess', code: 'global', stages: [] },
  { id: 0x44, name: "Igloo", category: 'interactive', confidence: 'model', code: 'stub', stages: [0xb, 0xc] },
  { id: 0x45, name: "Drum / gong", category: 'interactive', confidence: 'guess', code: 'overlay', stages: [] },
  { id: 0x46, name: "Blue and white fish", category: 'enemy', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x47, name: "Purple bat", category: 'enemy', confidence: 'model', code: 'stub', stages: [0x11, 0x1b] },
  { id: 0x48, name: "Walking red mushroom", category: 'enemy', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x49, name: "Walking onion", category: 'enemy', confidence: 'model', code: 'global', stages: [] },
  { id: 0x4a, name: "Red mammoth head (boss)", category: 'enemy', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x4b, name: "Flying wasp robot", category: 'enemy', confidence: 'model', code: 'stub', stages: [0x5, 0x9, 0xa, 0x14, 0x15, 0x1d] },
  { id: 0x4c, name: "Tank", category: 'vehicle', confidence: 'model', code: 'stub', stages: [0x15, 0x16] },
  { id: 0x4d, name: "Training-room hologram bird", category: 'enemy', confidence: 'model', code: 'global', stages: [] },
  { id: 0x4e, name: "Haunted tree", category: 'interactive', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x4f, name: "Bomb", category: 'hazard', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x50, name: "Bouncing ball of leaves", category: 'interactive', confidence: 'model', code: 'stub', stages: [0x4] },
  { id: 0x51, name: "Big flying machine", category: 'enemy', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x52, name: "Giant catfish", category: 'enemy', confidence: 'model', code: 'stub', stages: [0x4, 0x21] },
  { id: 0x54, name: "Dark glass column", category: 'interactive', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x55, name: "Coffin", category: 'interactive', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x56, name: "Clown balancing on ball", category: 'enemy', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x57, name: "Wooden barrel", category: 'hazard', confidence: 'model', code: 'stub', stages: [0xa, 0x11] },
  { id: 0x58, name: "Blue shark", category: 'enemy', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x59, name: "Spiked ball on chain (1)", category: 'hazard', confidence: 'model', code: 'stub', stages: [0x7, 0xd, 0xe, 0x1d] },
  { id: 0x5b, name: "Spiked ball on chain (2)", category: 'hazard', confidence: 'model', code: 'stub', stages: [0x7, 0xd, 0xe, 0x1d] },
  { id: 0x5c, name: "Spiked ball on chain (3)", category: 'hazard', confidence: 'model', code: 'stub', stages: [0x7, 0xd, 0xe, 0x1d] },
  { id: 0x5d, name: "Spiked ball on chain (4)", category: 'hazard', confidence: 'model', code: 'stub', stages: [0x7, 0xd, 0xe, 0x1d] },
  { id: 0x5e, name: "Spiked ball on chain (5)", category: 'hazard', confidence: 'model', code: 'stub', stages: [0x7, 0xd, 0xe, 0x1d] },
  { id: 0x5f, name: "Clown balloon", category: 'interactive', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x60, name: "Vase", category: 'interactive', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x61, name: "Balloon (green) - model part", category: 'part', confidence: 'model', code: 'resource', stages: [] },
  { id: 0x62, name: "Natalie (2)", category: 'character', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x63, name: "Balloon (blue) - model part", category: 'part', confidence: 'model', code: 'resource', stages: [] },
  { id: 0x64, name: "Jake", category: 'character', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x65, name: "Specter on hover pod", category: 'character', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x67, name: "Pink horned creature (large)", category: 'enemy', confidence: 'model', code: 'stub', stages: [0x5, 0x14, 0x21] },
  { id: 0x68, name: "Pink horned creature (medium)", category: 'enemy', confidence: 'model', code: 'stub', stages: [0x5, 0x14, 0x21] },
  { id: 0x69, name: "Pink horned creature (small)", category: 'enemy', confidence: 'model', code: 'stub', stages: [0x5, 0x14, 0x21] },
  { id: 0x6a, name: "Mech (yellow)", category: 'vehicle', confidence: 'model', code: 'stub', stages: [0x14] },
  { id: 0x6b, name: "Mech (green)", category: 'vehicle', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x6c, name: "Mech (red)", category: 'vehicle', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x6d, name: "Shuriken - model part", category: 'part', confidence: 'model', code: 'resource', stages: [] },
  { id: 0x6e, name: "Signpost tree - model part", category: 'part', confidence: 'guess', code: 'resource', stages: [] },
  { id: 0x6f, name: "Floating ghost face", category: 'enemy', confidence: 'model', code: 'overlay', stages: [] },
  { id: 0x70, name: "Spiked club arm (2)", category: 'hazard', confidence: 'guess', code: 'overlay', stages: [] },
  { id: 0x71, name: "Mace arm", category: 'hazard', confidence: 'guess', code: 'overlay', stages: [] },
  { id: 0x83, name: "Shot of the spitting plant (0x26/0x28)", category: 'part', confidence: 'model', code: 'resource', stages: [] },
  { id: 0x84, name: "Octagonal ring (part of platform 0x19)", category: 'part', confidence: 'model', code: 'resource', stages: [] },
];

/**
 * What a copy of a type does. Every type in the game's rooms was tried in the game
 * (docs/re/objects.md §2.1a).
 */
export type CopyBehaviour =
  /** Appears where it was placed (and lives its life from there). */
  | 'ok'
  /** Works, but its own code takes it to a fixed place at once. */
  | 'elsewhere'
  /** One more than the room came with can crash the game: the build refuses. */
  | 'noExtra'
  /** Not in any of the game's rooms. */
  | 'untested';

/** Rocks: their lever machine has a fixed number of places for them, and a rock without one crashes. */
const COPY_NO_EXTRA = new Set([0x50]);
/** The pterodactyl flies to its own spot; a stone drum joins the pillar that is already there. */
const COPY_ELSEWHERE = new Set([0x00, 0x1a]);

export function copyBehaviour(id: number): CopyBehaviour {
  if (!OBJECT_TYPES.some((t) => t.id === id)) return 'untested';
  return COPY_NO_EXTRA.has(id) ? 'noExtra' : COPY_ELSEWHERE.has(id) ? 'elsewhere' : 'ok';
}

export const objectType = (id: number): ObjectType | undefined => OBJECT_TYPES.find((t) => t.id === id);

/**
 * A stub jumps to a fixed address in the program of its stage. Most stages have one program; in
 * these, some rooms load another one, with something else at that address (docs/re/import.md §5).
 */
const STUB_PROGRAM: Record<number, number> = { 0x15: 0x19b, 0x16: 0x19d, 0x1d: 0x1a4 };
/** The demo rooms (stage 0x21) each have a program of their own. */
const DEMO_PROGRAM: Record<number, number> = { 0x0d: 0x190, 0x0f: 0x190, 0x1d: 0x191, 0x2f: 0x18d, 0x32: 0x18e, 0x52: 0x18e };

/** Whether the program (archive member) a room loads has the code for a stub type. */
export function stubRunsIn(type: ObjectType, stage: number, program: number | undefined): boolean {
  if (type.code !== 'stub' || !type.stages.includes(stage)) return false;
  if (stage === 0x21) return program !== undefined && DEMO_PROGRAM[type.id] === program;
  return !(stage in STUB_PROGRAM) || STUB_PROGRAM[stage] === program;
}

/** Resource types are model data for other objects; the spawn loop skips them (`0x80050580`). */
export function isResourceType(id: number): boolean {
  return id === 0x61 || id === 0x63 || id === 0x6d || id === 0x6e || id === 0x84 || (id >= 0x72 && id <= 0xb5);
}

/** Types the generic loader spawns (`< 0xB7` and not a resource type). */
export function isSpawnedType(id: number): boolean {
  return id < 0xb7 && !isResourceType(id);
}

/**
 * Resource types a spawned type may fetch: those present in every room of the game that has the
 * type. Without one of them the object would read past the room's list, so all are brought along.
 */
const PARTS: Record<number, number[]> = {
  0x12: [0x83, 0x84, 0xa7], 0x19: [0x84], 0x26: [0x83], 0x28: [0x83], 0x3c: [0x79, 0x7a, 0x7b, 0x7c, 0x7d, 0x7e, 0x7f],
  0x4c: [0x85, 0x86, 0x87, 0x8d, 0xb4], 0x50: [0x78], 0x52: [0x8a], 0x57: [0xa1, 0xa2], 0x5b: [0x83],
  0x5d: [0x96, 0x97, 0x98, 0x99, 0x9a, 0x9b, 0x9c, 0xa0], 0x5e: [0x83], 0x6a: [0x8f, 0x90, 0x91, 0x92, 0x93, 0x94, 0x95],
  0x00: [0x83], 0x02: [0x78], 0x07: [0x80, 0x81, 0xa1, 0xa2], 0x09: [0x9d, 0x9e], 0x0b: [0x83], 0x15: [0x83], 0x16: [0x6d, 0x6e],
  0x17: [0xa8, 0xa9], 0x18: [0xb0, 0xb1, 0xb2, 0xb3, 0xb5], 0x1b: [0x80, 0x81, 0xa1, 0xa2], 0x1e: [0x89, 0x8b, 0x8c],
  0x22: [0x61, 0x63, 0xa5, 0xaa, 0xad], 0x24: [0x89, 0x8b, 0x8c], 0x29: [0x83], 0x2c: [0xa6], 0x2d: [0x78], 0x2e: [0x84], 0x34: [0x84],
  0x36: [0x83, 0x9f], 0x39: [0x61, 0x63, 0xa5, 0xaa, 0xad], 0x3f: [0x72, 0x73, 0x74, 0x75, 0x76, 0x77, 0x8e, 0xa0], 0x40: [0x83], 0x41: [0x83],
  0x48: [0x85, 0x86, 0x87, 0x8d, 0xb4], 0x4a: [0x6d, 0x6e], 0x4e: [0x78], 0x51: [0x89, 0x8b, 0x8c], 0x54: [0x6d, 0x6e],
  0x56: [0x61, 0x63, 0xa5, 0xaa, 0xad], 0x5f: [0x61, 0x63, 0xa5, 0xaa, 0xad], 0x60: [0xb0, 0xb1, 0xb2, 0xb3, 0xb5],
  0x62: [0xb0, 0xb1, 0xb2, 0xb3, 0xb5], 0x64: [0x89, 0x8b, 0x8c], 0x65: [0x89, 0x8b, 0x8c],
  0x6b: [0x96, 0x97, 0x98, 0x99, 0x9a, 0x9b, 0x9c, 0xa0], 0x70: [0x82, 0xa3, 0xa4], 0x71: [0x82, 0xa3, 0xa4],
};
export const partsOf = (type: number): number[] => PARTS[type] ?? [];
