import type { AreaScene } from '@shared/api';

const cache = new WeakMap<AreaScene, Map<number, number>>();

/**
 * The game sorts surfaces instead of comparing every pixel: a flat piece lying on the ground
 * shows up torn. Measured in the game: 32 units above it still is, from 64 on it is whole.
 */
const FLAT = 48, FLAT_LIFT = 64;

/** How far below its position a scenery piece stands on the ground (game units, downwards positive). */
export function pieceBottom(scene: AreaScene, index: number): number {
  let known = cache.get(scene);
  if (!known) cache.set(scene, (known = new Map()));
  const have = known.get(index);
  if (have !== undefined) return have;
  let low = -Infinity, high = Infinity;
  for (const b of scene.batches) {
    b.owners.forEach((o, t) => {
      if (o !== index) return;
      for (let k = t * 9 + 1; k < t * 9 + 9; k += 3) {
        low = Math.max(low, b.positions[k]);
        high = Math.min(high, b.positions[k]);
      }
    });
  }
  const own = scene.markers.find((m) => m.kind === 'geometry' && !m.addId && m.target.index === index)?.pos[1];
  const out = Number.isFinite(low) && own !== undefined ? Math.max(0, Math.round(low - own)) + (low - high < FLAT ? FLAT_LIFT : 0) : 0;
  known.set(index, out);
  return out;
}
