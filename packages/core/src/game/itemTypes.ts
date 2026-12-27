/**
 * Pickup (`.ITM`) types. Identified in-game by placing one of each type in front
 * of the player start (project ItemLineup, docs/proofs/README.md). Extra record
 * bytes are zero for every pickup on the retail disc.
 */
export interface ItemType {
  id: number;
  key: string;
  name: string;
  description: string;
  /** How confident the identification is. */
  confirmed: boolean;
}

export const ITEM_TYPES: ItemType[] = [
  { id: 3, key: 'chip', name: 'Energy Chip', description: 'Small yellow triangle. Collect 100 for an extra life.', confirmed: true },
  { id: 5, key: 'big-chip', name: 'Big Energy Chip', description: 'Large yellow triangle, worth several chips.', confirmed: true },
  { id: 1, key: 'cookie', name: 'Cookie', description: 'Restores health.', confirmed: true },
  { id: 2, key: 'jacket', name: 'Extra Life', description: "Spike's jacket. Gives an extra life.", confirmed: true },
  { id: 4, key: 'coin', name: 'Specter Coin', description: 'Gold coin used to unlock bonus games.', confirmed: true },
];

export const itemType = (id: number): ItemType | undefined => ITEM_TYPES.find((t) => t.id === id);
