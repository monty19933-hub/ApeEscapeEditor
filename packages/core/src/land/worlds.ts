/** What a random level of each world has in it, besides its ground (themes.ts). */
import type { Shape } from './shape.js';

export interface World {
  /** For the user: "Green meadows". */
  name: string;
  /** Rooms whose sky fits and goes all the way round. */
  skies: number[];
  /** Straight walls, stairs and paving. */
  built: boolean;
  shapes: Shape[];
  /** Names of things in props.ts. */
  trees: string[];
  rocks: string[];
  plants: string[];
  /** Things people left about. */
  things: string[];
  /** Large things seen from afar. */
  marks: string[];
  /** Enemies, the most fitting first; which of them a room can have depends on the room. */
  foes: number[];
  /** First words of names. */
  words: string[];
}

const NATURE: Shape[] = ['valley', 'terraces', 'lake', 'canyon', 'islands', 'crater', 'mountain'];
const BUILT: Shape[] = ['courts', 'courts', 'courts', 'terraces', 'canyon', 'islands', 'mountain', 'lake'];
const DRY: Shape[] = ['valley', 'terraces', 'canyon', 'mountain', 'courts'];

export const WORLDS: Record<string, World> = {
  meadow: {
    name: 'Green meadows', skies: [1, 3, 5], built: false, shapes: [...NATURE, 'coast'],
    trees: ['palm-a', 'palm-b', 'grove-d', 'grove-a'], rocks: ['stone', 'stones', 'stump'], plants: ['fern', 'reed', 'fern-blue', 'fern-red-a'], things: ['log', 'stump'], marks: ['log', 'hand-stone'],
    foes: [0x03, 0x02, 0x28, 0x49, 0x10], words: ['Grassy', 'Sunny', 'Fossil', 'Breezy', 'Clover', 'Mossy'],
  },
  jungle: {
    name: 'Jungle', skies: [7, 8, 9, 6], built: false, shapes: [...NATURE],
    trees: ['palm-c', 'palm-d', 'grove-c', 'grove-e'], rocks: ['boulder-a', 'boulder-b', 'boulder-c'], plants: ['fern-b', 'leaves', 'reed', 'fern-blue'], things: ['deck-b', 'drum', 'sign', 'deck-a', 'campfire'], marks: ['tower', 'tent'],
    foes: [0x11, 0x28, 0x03, 0x49, 0x4b, 0x10, 0x1d], words: ['Steamy', 'Tangled', 'Wild', 'Creeper', 'Parrot', 'Humid'],
  },
  volcano: {
    name: 'Volcano', skies: [4], built: false, shapes: ['valley', 'lake', 'canyon', 'crater', 'mountain', 'islands', 'crater'],
    trees: [], rocks: ['rock-a', 'rock-b', 'boulder-c'], plants: ['fern-red-b', 'fern-red-a'], things: ['stump', 'bone-a'], marks: ['lava-a', 'lava-b', 'lava-c', 'lava-d', 'lava-e'],
    foes: [0x28, 0x03, 0x05, 0x02, 0x47], words: ['Burning', 'Smoky', 'Ember', 'Scorched', 'Magma', 'Cinder'],
  },
  skyruins: {
    name: 'Ruins in the sky', skies: [0xb, 0x2a, 0x1e], built: false, shapes: ['islands', 'islands', 'islands', 'terraces', 'mountain', 'courts', 'canyon'],
    trees: ['palm-c'], rocks: ['block', 'statue', 'hand-stone', 'fallen-head'], plants: ['fern', 'reed'], things: ['pillar', 'pillar'], marks: ['ruin', 'shrine-tower'],
    foes: [0x49, 0x10, 0x14, 0x03, 0x21], words: ['Lost', 'Forgotten', 'Floating', 'Broken', 'Silent', 'Cloudy'],
  },
  relics: {
    name: 'Old temples', skies: [0xf], built: true, shapes: [...BUILT],
    trees: [], rocks: ['crystal-a', 'crystal-b', 'crystal-d'], plants: ['fern-b', 'leaves'], things: ['stool', 'hand-stone-b', 'pedestal', 'wheel'], marks: ['column', 'crystal-c'],
    foes: [0x05, 0x0d, 0x0f, 0x03, 0x21], words: ['Cryptic', 'Hidden', 'Ancient', 'Crystal', 'Sunken', 'Golden'],
  },
  beach: {
    name: 'Beach', skies: [0x14, 0x15, 0x18], built: false, shapes: ['coast', 'coast', 'coast', 'lake', 'islands', 'terraces', 'valley'],
    trees: ['palm-e', 'palm-a', 'grove-f', 'grove-a'], rocks: ['reef-a', 'reef-b', 'boulder-c'], plants: ['fern', 'reed', 'shell'], things: ['sand-castle', 'chair', 'table', 'parasol', 'shell'], marks: ['anchor', 'sand-castle'],
    foes: [0x1d, 0x03, 0x28, 0x49, 0x10], words: ['Crabby', 'Sandy', 'Coconut', 'Surfing', 'Pelican', 'Salty'],
  },
  coral: {
    name: 'Coral cave', skies: [0x16, 0x48], built: false, shapes: ['lake', 'valley', 'crater', 'canyon', 'terraces', 'islands'],
    trees: ['anemone', 'coral-b'], rocks: ['reef-a', 'reef-b'], plants: ['coral-a', 'coral-c', 'tube-a', 'tube-b', 'weed-a', 'weed-b', 'coral-b'], things: ['anchor-b', 'shell'], marks: ['anchor'],
    foes: [0x1d, 0x10, 0x28, 0x03, 0x05], words: ['Coral', 'Bubbly', 'Pearl', 'Drippy', 'Glowing', 'Tidal'],
  },
  dinosaur: {
    name: 'Inside a monster', skies: [4, 0x48], built: false, shapes: ['valley', 'lake', 'crater', 'canyon', 'mountain'],
    trees: ['bone-b', 'bone-a'], rocks: ['bone-a', 'reef-a'], plants: ['weed-a', 'weed-b', 'tube-b'], things: ['bone-b', 'barrel-green'], marks: ['anchor'],
    foes: [0x28, 0x10, 0x03, 0x05, 0x49], words: ['Slimy', 'Bony', 'Gulping', 'Squishy', 'Rumbling', 'Gooey'],
  },
  snow: {
    name: 'Snow by day', skies: [0x1e, 0x1f], built: false, shapes: [...NATURE],
    trees: ['ice-tall', 'ice-a', 'ice-b'], rocks: ['snow-stump', 'ice-block', 'ice-gem'], plants: ['ice-mound'], things: ['ice-house', 'ape-snow'], marks: ['ape-snow', 'ice-house'],
    foes: [0x38, 0x26, 0x13, 0x03, 0x49], words: ['Snowy', 'Frosty', 'Slippery', 'Chilly', 'Powder', 'Icicle'],
  },
  dusk: {
    name: 'Snow at dusk', skies: [0x1d, 0x1f], built: false, shapes: [...NATURE],
    trees: ['ice-tall', 'ice-a'], rocks: ['snow-stump', 'ice-gem', 'rock-a'], plants: ['ice-mound'], things: ['ice-block', 'barrel-blue'], marks: ['ape-snow', 'ice-pillars'],
    foes: [0x26, 0x13, 0x38, 0x03, 0x21], words: ['Violet', 'Twilight', 'Frozen', 'Quiet', 'Shivering', 'Winter'],
  },
  icenight: {
    name: 'Ice at night', skies: [0x21, 0x22], built: false, shapes: [...NATURE],
    trees: ['ice-pillars', 'ice-a', 'ice-pillars-b'], rocks: ['dark-crystal', 'ice-block', 'ice-gem'], plants: ['ice-mound'], things: ['ice-tall', 'snow-stump'], marks: ['ice-pillars', 'ape-snow'],
    foes: [0x26, 0x13, 0x38, 0x05, 0x03], words: ['Midnight', 'Icy', 'Moonlit', 'Glacier', 'Starry', 'Polar'],
  },
  temple: {
    name: 'Far east', skies: [0x25, 0x28, 0x2a], built: true, shapes: [...BUILT, 'lake', 'terraces'],
    trees: ['tree', 'tree', 'grove-d'], rocks: ['rock-a', 'rock-b', 'grave'], plants: ['reed', 'fern'], things: ['lantern', 'drum-red', 'bucket', 'well', 'graves', 'gong'], marks: ['red-shrine', 'buddha', 'gatehouse'],
    foes: [0x16, 0x14, 0x03, 0x49, 0x10], words: ['Sushi', 'Bamboo', 'Lotus', 'Paper Lantern', 'Rising Sun', 'Cherry'],
  },
  castle: {
    name: 'Castle grounds', skies: [0x2d, 0x45], built: true, shapes: [...BUILT, 'terraces', 'lake'],
    trees: ['tree', 'oak-a', 'oak-b'], rocks: ['castle-rock-a', 'castle-rock-b'], plants: ['fern', 'reed'], things: ['bucket', 'castle-flag', 'chest', 'well'], marks: ['white-pillar', 'castle-flag', 'bell'],
    foes: [0x49, 0x03, 0x0d, 0x21, 0x47], words: ['Crumbling', 'Royal', "Knight's", 'Rusty', 'Haunted', 'Ivy'],
  },
  dungeon: {
    name: 'Dungeon', skies: [0x2d, 0x4e], built: true, shapes: ['courts', 'courts', 'courts', 'crater', 'canyon', 'mountain'],
    trees: [], rocks: ['rock-a', 'grave', 'castle-rock-b'], plants: [], things: ['bucket', 'chest', 'bell', 'barrel-long', 'gear-b'], marks: ['white-pillar', 'gear-a', 'roller'],
    foes: [0x21, 0x47, 0x0d, 0x05, 0x31], words: ['Gloomy', 'Creaky', 'Iron', 'Echoing', 'Shadow', 'Torchlit'],
  },
  park: {
    name: 'City park', skies: [0x35, 3], built: true, shapes: ['courts', 'terraces', 'lake', 'canyon', 'mountain', 'lake'],
    trees: ['tree', 'tree', 'planter'], rocks: ['stone', 'planter'], plants: ['reed', 'fern'], things: ['barrier-a', 'barrier-b', 'tyres-b', 'table'], marks: ['car', 'van', 'booth'],
    foes: [0x49, 0x05, 0x14, 0x4b, 0x31], words: ['City', 'Neon', 'Jogging', 'Skyline', 'Sunday', 'Roller'],
  },
  factory: {
    name: 'Factory', skies: [0x38, 0x35], built: true, shapes: ['courts', 'courts', 'courts', 'crater', 'canyon', 'mountain', 'islands'],
    trees: [], rocks: ['barrel-blue', 'barrel-red', 'barrel-green'], plants: [], things: ['crate', 'barrier-a', 'barrel-long', 'barrel-red', 'barrel-blue'], marks: ['pylon', 'crate', 'tank-white'],
    foes: [0x31, 0x4b, 0x05, 0x14, 0x21], words: ['Rusty', 'Humming', 'Greasy', 'Overtime', 'Steel', 'Clanking'],
  },
  studio: {
    name: 'TV studio', skies: [0x41, 0x3f, 0x44], built: true, shapes: ['courts', 'courts', 'terraces', 'mountain', 'canyon', 'islands'],
    trees: [], rocks: ['cube', 'cube'], plants: [], things: ['crate', 'tyres-a', 'trampoline-blue', 'barrier-b'], marks: ['pylon', 'dish', 'tank-white'],
    foes: [0x05, 0x21, 0x31, 0x03, 0x49], words: ['Channel', 'Static', 'Primetime', 'Cliffhanger', 'Live', 'Rerun'],
  },
  fair: {
    name: 'Fairground', skies: [0x45, 0x46], built: true, shapes: ['courts', 'terraces', 'lake', 'mountain', 'valley'],
    trees: ['tree', 'tree'], rocks: ['tyres-a', 'tyres-b'], plants: ['fern'], things: ['trampoline-blue', 'trampoline-red', 'barrier-b', 'tyres-a'], marks: ['booth', 'booth', 'trampoline-red'],
    foes: [0x49, 0x03, 0x05, 0x31, 0x21], words: ['Merry', 'Popcorn', 'Carnival', 'Dizzy', 'Lucky', 'Balloon'],
  },
  western: {
    name: 'Wild west', skies: [0x28, 0x1f], built: false, shapes: [...DRY, 'canyon', 'canyon'],
    trees: ['stump'], rocks: ['rock-a', 'rock-b'], plants: [], things: ['bucket', 'drum', 'campfire', 'chest', 'log'], marks: ['tower', 'tent'],
    foes: [0x03, 0x49, 0x21, 0x05, 0x47], words: ['Dusty', 'Outlaw', 'Rattlesnake', 'High Noon', 'Tumbleweed', 'Sheriff'],
  },
  robot: {
    name: 'Robot fortress', skies: [0x48, 0x57, 0x4e], built: true, shapes: ['courts', 'courts', 'crater', 'canyon', 'islands', 'mountain'],
    trees: [], rocks: ['tank-green', 'pot', 'tank-white'], plants: [], things: ['crate', 'pot', 'cube', 'barrel-green'], marks: ['pylon', 'tank-white', 'tank-green'],
    foes: [0x31, 0x05, 0x21, 0x4b, 0x0d], words: ['Robot', 'Gearbox', 'Turbo', 'Specter', 'Laser', 'Chrome'],
  },
};

/** Second words of names. */
export const PLACES: Record<Shape, string[]> = {
  track: ['Raceway', 'Circuit', 'Run', 'Dash', 'Track'],
  valley: ['Valley', 'Pass', 'Hollow', 'Glen', 'Trail'],
  terraces: ['Hills', 'Slopes', 'Steps', 'Heights', 'Fields'],
  lake: ['Lake', 'Pond', 'Shallows', 'Waters', 'Isle'],
  canyon: ['Canyon', 'Gulch', 'Mesas', 'Maze', 'Gorge'],
  islands: ['Islands', 'Skies', 'Stepping Stones', 'Drift', 'Perch'],
  courts: ['Courts', 'Halls', 'Yard', 'Walls', 'Quarters'],
  crater: ['Crater', 'Ring', 'Bowl', 'Basin', 'Moat'],
  coast: ['Beach', 'Bay', 'Shore', 'Cove', 'Coast'],
  mountain: ['Mountain', 'Peak', 'Summit', 'Spiral', 'Lookout'],
  plain: ['Field', 'Green', 'Plain', 'Ground', 'Corner'],
};

/** The world each room of the game itself looks like. */
const OWN: [first: number, last: number, world: string][] = [
  [0x01, 0x03, 'meadow'], [0x04, 0x05, 'volcano'], [0x06, 0x0a, 'jungle'], [0x0b, 0x0e, 'skyruins'], [0x0f, 0x13, 'relics'], [0x14, 0x15, 'beach'], [0x16, 0x17, 'coral'], [0x18, 0x18, 'beach'],
  [0x19, 0x1c, 'dinosaur'], [0x1d, 0x1e, 'snow'], [0x1f, 0x1f, 'dusk'], [0x20, 0x24, 'icenight'], [0x25, 0x2c, 'temple'], [0x2d, 0x2d, 'castle'], [0x2e, 0x34, 'dungeon'], [0x35, 0x37, 'park'],
  [0x38, 0x3e, 'factory'], [0x3f, 0x44, 'studio'], [0x45, 0x4c, 'fair'], [0x4d, 0x4d, 'western'], [0x4e, 0x57, 'robot'],
];
export const ownWorld = (area: number): string => OWN.find(([a, b]) => area >= a && area <= b)?.[2] ?? 'meadow';
