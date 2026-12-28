/** Bars to hang from: how they look in the level, and their handles. */
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { type BarLook, barShape, barSpan } from '@aee/core/src/game/bars';
import type { BarInfo, SceneBatch, SceneMarker, Vec3 } from '@shared/api';
import { useEditor, useMarkers } from '../state/store';
import { type MouseRole, clickThing } from './dragging';
import { batchMaterial, dropMaterial } from './pieces';
import { GAME_TO_WORLD, MARKER_STYLE, batchGeometry, toWorld } from './space';

const cache = new Map<string, SceneBatch[]>();

/** The pole, counted from the middle of the bar. A bar that is invisible in the game gets one to point at. */
export function barBatches({ length, turn, look }: Pick<BarInfo, 'length' | 'turn' | 'look'>): SceneBatch[] {
  const key = [length, turn & 7, look].join();
  let made = cache.get(key);
  if (made) return made;
  const { points, faces } = barShape({ length, turn, look: look === 'hidden' ? 'steel' : look }), positions: number[] = [], colors: number[] = [];
  for (const { v, c } of faces) for (const k of [0, 1, 2, 1, 3, 2]) { positions.push(...points[v[k]]); colors.push(...c[k].map((x) => x / 255)); }
  made = [{ key: `bar:${key}`, positions: new Float32Array(positions), colors: new Float32Array(colors), owners: new Int32Array(positions.length / 9), sky: false } as SceneBatch];
  // Dragging a handle passes through many lengths.
  if (cache.size > 200) cache.clear();
  cache.set(key, made);
  return made;
}

/** The two ends, in the level. */
export function barEndsOf(m: SceneMarker & { bar: BarInfo }, pos: Vec3): [Vec3, Vec3] {
  const span = barSpan(m.bar), a = (m.bar.fromEnd ? pos : pos.map((c, k) => c - span[k] / 2)) as Vec3;
  return [a, a.map((c, k) => c + span[k]) as Vec3];
}
const middle = (m: SceneMarker & { bar: BarInfo }, pos: Vec3): Vec3 => { const [a, b] = barEndsOf(m, pos); return a.map((c, k) => (c + b[k]) / 2) as Vec3; };
export const isBar = (m: SceneMarker | undefined): m is SceneMarker & { bar: BarInfo } => !!m?.bar;

function Pole({ m, pos, selected }: { m: SceneMarker & { bar: BarInfo }; pos: Vec3; selected: boolean }) {
  const select = useEditor((s) => s.select);
  const [batch] = barBatches(m.bar), unseen = m.bar.look === 'hidden';
  const geometry = useMemo(() => batchGeometry(batch), [batch]);
  const material = useMemo(() => (unseen ? new THREE.MeshBasicMaterial({ color: MARKER_STYLE.bar.color, transparent: true, opacity: 0.45, depthWrite: false }) : batchMaterial(batch)), [batch, unseen]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => dropMaterial(material), [material]);
  return (
    <group position={toWorld(middle(m, pos))} scale={GAME_TO_WORLD}>
      <mesh geometry={geometry} material={material} renderOrder={unseen ? 3 : 0} userData={{ thing: () => m.id } satisfies MouseRole} onClick={(e) => clickThing(e, () => select(m.id))} />
      {selected && (
        <mesh geometry={geometry} renderOrder={5} raycast={() => null}>
          <meshBasicMaterial color="#ffd23f" wireframe depthTest={false} transparent opacity={0.9} />
        </mesh>
      )}
    </group>
  );
}

/** All bars of the room. Those of the game lie on its own pipes and beams, so they are only shown with the collision. */
export function Bars() {
  const layers = useEditor((s) => s.layers), selection = useEditor((s) => s.selection);
  useEditor((s) => s.edits);
  const { markerPos } = useEditor.getState();
  return (
    <>
      {useMarkers().filter(isBar).map((m) => {
        const selected = m.id === selection;
        if (!selected && !(m.bar.look !== 'hidden' ? layers.terrain : m.addId ? layers.boxes || layers.collision : layers.collision)) return null;
        return <Pole key={m.id} m={m} pos={markerPos(m)} selected={selected} />;
      })}
    </>
  );
}

/** Handles at both ends of the selected bar: drag one to make it longer or shorter. */
export function BarHandles() {
  const selection = useEditor((s) => s.selection), placing = useEditor((s) => s.placing !== null);
  const m = useMarkers().find((x) => x.id === selection), group = useRef<THREE.Group>(null);
  useFrame(({ camera }) => {
    for (const c of group.current?.children ?? []) c.scale.setScalar(Math.max(0.1, camera.position.distanceTo(c.position) * 0.012));
  });
  if (!m?.addId || !isBar(m) || placing) return null;
  return (
    <group ref={group}>
      {barEndsOf(m, m.pos).map((p, k) => (
        <mesh key={k} position={toWorld(p)} renderOrder={12} userData={{ end: k ? 1 : -1 } satisfies MouseRole}>
          <boxGeometry args={[1, 1, 1]} />
          <meshBasicMaterial color="#ffd23f" depthTest={false} transparent />
        </mesh>
      ))}
    </group>
  );
}

/** A bar of this look as it comes from the library, for pictures of it. */
export const barSample = (look: BarLook): SceneBatch[] => barBatches({ length: 768, turn: 0, look });
