/** How the level's space relates to the picture, and what the parts of the viewport share. */
import * as THREE from 'three';
import type { LayerKey } from '../state/store';
import type { MarkerKind, SceneBatch, SurfaceName, Vec3 } from '@shared/api';

/** Game units are fixed-point; render at 1/256 scale. Game Y points down and Z away from the viewer: turning both over keeps left and right as in the game. */
export const WORLD_SCALE = 1 / 256;
export const toWorld = (p: Vec3) => new THREE.Vector3(p[0] * WORLD_SCALE, -p[1] * WORLD_SCALE, -p[2] * WORLD_SCALE);
export const toGame = (p: THREE.Vector3): Vec3 => [p.x / WORLD_SCALE, -p.y / WORLD_SCALE, -p.z / WORLD_SCALE];
export const GAME_TO_WORLD: Vec3 = [WORLD_SCALE, -WORLD_SCALE, -WORLD_SCALE];

export function batchGeometry(b: SceneBatch): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(b.positions, 3));
  g.setAttribute('color', new THREE.BufferAttribute(b.colors, 3));
  if (b.uvs) g.setAttribute('uv', new THREE.BufferAttribute(b.uvs, 2));
  if (b.normals) g.setAttribute('normal', new THREE.BufferAttribute(b.normals, 3));
  return g;
}

export const MARKER_STYLE: Record<MarkerKind, { color: string; layer: LayerKey; icon: string }> = {
  start: { color: '#7ee081', layer: 'spawns', icon: '▶' },
  exit: { color: '#4cc9f0', layer: 'triggers', icon: '⇥' },
  item: { color: '#ffd23f', layer: 'collectibles', icon: '★' },
  object: { color: '#ff8c42', layer: 'objects', icon: '■' },
  monkey: { color: '#ff4d5e', layer: 'monkeys', icon: '🐒' },
  geometry: { color: '#c9b98f', layer: 'terrain', icon: '◆' },
  volume: { color: '#ff9640', layer: 'collision', icon: '▣' },
  bar: { color: '#7cc4ff', layer: 'terrain', icon: '━' },
  hint: { color: '#e8ecff', layer: 'objects', icon: '💬' },
};

export const BOX_COLOR: Record<SurfaceName, string> = { solid: '#ff9640', slippery: '#50dcff', damage: '#ff3b4e', pit: '#9b1020' };

/** When something was last dragged: the click that ends a drag must not also pick what is behind it. */
let draggedAt = -Infinity;
let gizmo: { axis: string | null } | null = null;
/** The arrows of the Move tool, while they are shown. */
export const setGizmo = (g: typeof gizmo) => { gizmo = g; };
/** The mouse is on the arrows, or dragging them. */
export const gizmoBusy = () => draggedAt === Infinity || !!gizmo?.axis;
export const gizmoStart = () => { draggedAt = Infinity; };
export const gizmoDone = () => { draggedAt = performance.now(); };
/** If the arrows vanish in the middle of a drag, clicks in the level must keep working. */
export const gizmoGone = () => { if (draggedAt === Infinity) gizmoDone(); };
export const justDragged = () => performance.now() - draggedAt <= 250;
