/**
 * Friendly names for stage codes (area table `info` word).
 *
 * Evidence: per-stage monkey totals decoded from level data (research/level.py)
 * match the published per-level monkey counts exactly, in game order, for every
 * named stage below (e.g. 4/6/7 for Fossil Field/Primordial Ooze/Molten Lava,
 * 20 for Crumbling Castle, 5+4+15 = 24 for Specter Land), and the game's own list of names
 * (docs/re/level-titles.md). Names marked `confirmed: false` tell apart the six parts of Specter Land,
 * which the game all calls "Monkey Madness".
 */
export interface StageName {
  name: string;
  era: string;
  confirmed: boolean;
}

export const STAGE_NAMES: Record<number, StageName> = {
  0x10001: { name: 'Fossil Field', era: 'The Lost Land', confirmed: true },
  0x10002: { name: 'Primordial Ooze', era: 'The Lost Land', confirmed: true },
  0x10003: { name: 'Molten Lava', era: 'The Lost Land', confirmed: true },
  0x20004: { name: 'Thick Jungle', era: 'Mysterious Age', confirmed: true },
  0x20005: { name: 'Dark Ruins', era: 'Mysterious Age', confirmed: true },
  0x20006: { name: 'Cryptic Relics', era: 'Mysterious Age', confirmed: true },
  0x30007: { name: 'Stadium Attack', era: 'Dimension X', confirmed: true },
  0x40008: { name: 'Crabby Beach', era: 'Oceana', confirmed: true },
  0x40009: { name: 'Coral Cave', era: 'Oceana', confirmed: true },
  0x4000a: { name: "Dexter's Island", era: 'Oceana', confirmed: true },
  0x5000b: { name: 'Snowy Mammoth', era: 'New Freezeland', confirmed: true },
  0x5000c: { name: 'Frosty Retreat', era: 'New Freezeland', confirmed: true },
  0x5000d: { name: 'Hot Springs', era: 'New Freezeland', confirmed: true },
  0x3000e: { name: 'Gladiator Attack', era: 'Dimension X', confirmed: true },
  0x7000f: { name: 'Sushi Temple', era: 'Medieval Mayhem', confirmed: true },
  0x70010: { name: 'Wabi Sabi Wall', era: 'Medieval Mayhem', confirmed: true },
  0x70011: { name: 'Crumbling Castle', era: 'Medieval Mayhem', confirmed: true },
  0xa0014: { name: 'City Park', era: 'Futurama', confirmed: true },
  0xa0015: { name: "Specter's Factory", era: 'Futurama', confirmed: true },
  0xa0016: { name: 'TV Tower', era: 'Futurama', confirmed: true },
  // Specter Land is one level split over six stage codes; the part names describe what the
  // emulator survey shows (docs/re/emulator-testing.md), they are not the game's own titles.
  0xb0018: { name: 'Specter Land Gate', era: 'Specter Land', confirmed: false },
  0xb0019: { name: 'Specter Land Hall', era: 'Specter Land', confirmed: false },
  0xb001a: { name: 'Circus Stage', era: 'Specter Land', confirmed: false },
  0xb001b: { name: 'Monkey Madness: Coaster', era: 'Specter Land', confirmed: false },
  0xb001c: { name: 'Monkey Madness: Western Town', era: 'Specter Land', confirmed: false },
  0xb001d: { name: 'Monkey Madness: Castle', era: 'Specter Land', confirmed: false },
  0xc001e: { name: 'Peak Point Matrix', era: 'Dimension X', confirmed: true },
  0xd001f: { name: 'Time Station', era: 'Hub', confirmed: true },
  0xf0020: { name: 'Training Rooms', era: 'Time Station', confirmed: true },
  0xe0021: { name: 'Title Screen Demos', era: 'Shown when the title screen is left alone', confirmed: true },
};

/** Friendly name of a room: "Molten Lava, Room 2" (rooms are numbered within their stage). */
export function roomName(areas: readonly { id: number; info: number; levelMember?: number }[], areaId: number): string {
  const a = areas.find((x) => x.id === areaId);
  if (!a) return `Room ${areaId}`;
  const rooms = areas.filter((x) => x.info === a.info && x.levelMember !== undefined);
  const name = STAGE_NAMES[a.info]?.name ?? `Stage ${a.info & 0xffff}`;
  return rooms.length > 1 ? `${name}, Room ${rooms.findIndex((x) => x.id === areaId) + 1}` : name;
}
