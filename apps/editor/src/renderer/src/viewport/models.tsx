/** Objects, enemies, monkeys, pickups and hint robots in the level view, as the game draws them. */
import { useEffect, useMemo, useRef } from 'react';
import { Html } from '@react-three/drei';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { modelOf, pieceKey, useEditor } from '../state/store';
import type { ModelId, SceneBatch, SceneMarker, Vec3 } from '@shared/api';
import type { MouseRole } from './dragging';
import { batchMaterial, dropMaterial } from './pieces';
import { GAME_TO_WORLD, WORLD_SCALE, batchGeometry, toGame, toWorld } from './space';

const NO_MODEL: SceneBatch[] = [];

/** A model of a room; empty while it loads, and for things without one. */
export function useObjectModel(id: ModelId | undefined, from: number | undefined): SceneBatch[] {
  const key = useEditor((s) => (id === undefined || s.areaId === null ? null : pieceKey(from ?? s.areaId, id)));
  const loadModel = useEditor((s) => s.loadModel);
  const model = useEditor((s) => (key === null ? undefined : s.models[key]));
  useEffect(() => { if (key !== null && id !== undefined && !model) loadModel(id, from); }, [key, id, from, model, loadModel]);
  return model ?? NO_MODEL;
}

const boxes = new WeakMap<SceneBatch[], THREE.Box3>();
/** How much room a model takes up around its place (game units, before it is turned). */
export function modelBox(model: SceneBatch[]): THREE.Box3 {
  let box = boxes.get(model);
  if (!box) {
    boxes.set(model, (box = new THREE.Box3()));
    const p = new THREE.Vector3();
    for (const b of model) for (let i = 0; i < b.positions.length; i += 3) box.expandByPoint(p.fromArray(b.positions, i));
  }
  return box;
}

/** Which way something looks, in degrees (0 = +Z, 90 = +X). Pickups turn all the time. */
export type Facing = number | 'turning';
export const facingOf = (m: Pick<SceneMarker, 'hint' | 'itemType' | 'facing'>): Facing => (m.hint ? m.hint.angle * 360 / 4096 : m.itemType !== undefined ? 'turning' : m.facing ?? 0);
/** Pickups turn by a 64th of a circle in each of the game's 30 frames a second (0x800845E0), beginning anywhere. */
const TURN = (2 * Math.PI * 30) / 64;
const calm = window.matchMedia('(prefers-reduced-motion: reduce)');

/** Where the middle of a thing's model is, and how far it reaches; null if it has none. */
export function modelSphere(m: SceneMarker): { center: Vec3; radius: number } | null {
  const st = useEditor.getState();
  const id = modelOf(m), model = id === undefined || st.areaId === null ? undefined : st.models[pieceKey(m.from ?? st.areaId, id)];
  if (!model?.length) return null;
  const s = modelBox(model).getBoundingSphere(new THREE.Sphere()), [x, y, z] = st.markerPos(m);
  return { center: [x, y - (m.up ?? 0) + s.center.y, z], radius: s.radius };
}

interface ModelProps {
  model: SceneBatch[];
  /** Place in the record, height above it, and direction (see SceneMarker). */
  at: Vec3;
  up?: number;
  facing?: Facing;
  /** Something that is about to be placed: see-through and out of the mouse's way. */
  ghost?: boolean;
  /** Something that is there only sometimes: see-through, but can be used like the rest. */
  faded?: boolean;
  /** Something else stands in the same place, and the mouse is for that. */
  aside?: boolean;
  selected?: boolean;
  role?: MouseRole;
  onClick?: (e: ThreeEvent<MouseEvent>) => void;
}

export function ObjectModel({ model, at, up = 0, facing = 0, ghost, faded, aside, selected, role, onClick }: ModelProps) {
  const parts = useMemo(() => model.map((b) => {
    const material = batchMaterial(b);
    const share = ghost ? 0.7 : faded ? 0.4 : 1;
    // The holes in a picture are what lies below alphaTest after the opacity is applied.
    if (share < 1) Object.assign(material, { transparent: true, opacity: material.opacity * share, alphaTest: material.alphaTest * share });
    return { key: b.key, geometry: batchGeometry(b), material };
  }), [model, ghost, faded]);
  useEffect(() => () => parts.forEach(({ geometry, material }) => { geometry.dispose(); dropMaterial(material); }), [parts]);
  const middle = useMemo(() => modelBox(model).getCenter(new THREE.Vector3()), [model]);
  const turned = useRef<THREE.Group>(null);
  const first = useRef(Math.random() * 2 * Math.PI);
  useFrame(({ camera, clock }) => {
    if (facing !== 'turning' || !turned.current) return;
    const [x, , z] = toGame(camera.position);
    // For those who want nothing to move they show the viewer their front.
    turned.current.rotation.y = calm.matches ? Math.atan2(x - at[0], z - at[2]) + Math.PI : first.current - (clock.elapsedTime * TURN) % (2 * Math.PI);
  });
  return (
    <group position={toWorld([at[0], at[1] - up, at[2]])} scale={GAME_TO_WORLD}>
      {/* Models look along -Z; the game turns that to where they face. */}
      <group ref={turned} rotation={facing === 'turning' ? undefined : [0, (facing + 180) * Math.PI / 180, 0]}>
        {parts.map((p) => (
          <mesh key={p.key} geometry={p.geometry} material={p.material} userData={aside ? {} : role ?? {}} raycast={ghost || aside ? () => null : THREE.Mesh.prototype.raycast} onClick={onClick} />
        ))}
        {selected && parts.map((p) => (
          <mesh key={`${p.key}:selected`} geometry={p.geometry} raycast={() => null} renderOrder={5}>
            <meshBasicMaterial color="#ffd23f" wireframe depthTest={false} transparent opacity={0.4} />
          </mesh>
        ))}
        {/* Small and thin things are as easy to hit as a marker. */}
        {!ghost && !aside && (
          <mesh position={middle} userData={role ?? {}} onClick={onClick}>
            <sphereGeometry args={[0.5 / WORLD_SCALE, 8, 6]} />
            <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
          </mesh>
        )}
      </group>
    </group>
  );
}

/** Name above a selected thing. */
export function ModelLabel({ model, at, up = 0, text }: { model: SceneBatch[]; at: Vec3; up?: number; text: string }) {
  const top = modelBox(model).min.y;
  return <Html position={toWorld([at[0], at[1] - up + top - 90, at[2]])} center className="marker-label"><span>{text}</span></Html>;
}
