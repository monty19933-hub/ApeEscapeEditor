/** The ways of moving things: lines in the level, handles to drag, and a see-through picture that shows the movement. */
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html, Line } from '@react-three/drei';
import * as THREE from 'three';
import { type Motion, type Way, placeAt, wayOf } from '@aee/core/src/game/motion';
import type { AddSceneryEdit, AreaScene, SceneBatch, SceneMarker, Vec3 } from '@shared/api';
import { pieceKey, useEditor, useMarkers } from '../state/store';
import { barBatches } from './bars';
import { type MouseRole, picker } from './dragging';
import { batchMaterial, dropMaterial } from './pieces';
import { BOX_COLOR, GAME_TO_WORLD, WORLD_SCALE, batchGeometry, toWorld } from './space';

const COLOUR = '#c026ff';
const NOWHERE: Way = { legs: [], jump: false };
const markerWay = (m: SceneMarker): Way => m.own?.way ?? (m.motion ? wayOf(m.motion) : NOWHERE);
const plus = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

/** The places something goes to that can be dragged: `null` is the middle of a circle. */
export function stopsOf(motion: Motion | undefined): { stop: number | null; at: Vec3 }[] {
  if (motion?.how === 'path') return motion.stops.map((at, stop) => ({ stop, at }));
  return motion?.how === 'circle' ? [{ stop: null, at: motion.centre }] : [];
}

function WayLine({ m, at, selected }: { m: SceneMarker; at: Vec3; selected: boolean }) {
  const points = useMemo(() => {
    const way = markerWay(m);
    return way.legs.length ? [at, ...way.legs.map((l) => plus(at, l.to))].map((p) => toWorld(p)) : null;
  }, [m, at[0], at[1], at[2]]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!points) return null;
  return <Line points={points} color={COLOUR} lineWidth={selected ? 3.5 : 1.5} depthTest={!selected} transparent opacity={selected ? 1 : 0.55} toneMapped={false} renderOrder={selected ? 8 : 4} raycast={() => null} />;
}

/** The ways of everything in the room that moves. */
export function Ways() {
  const all = useEditor((s) => s.layers.moves), selection = useEditor((s) => s.selection);
  useEditor((s) => s.edits); // something may have been moved
  const markers = useMarkers(), { markerPos } = useEditor.getState();
  return <>{markers.filter((m) => (m.own || m.motion) && (all || m.id === selection)).map((m) => <WayLine key={m.id} m={m} at={markerPos(m)} selected={m.id === selection} />)}</>;
}

/** Handles of the selected thing's way: the ball goes across the level, the arrow above it up and down. */
export function StopHandles() {
  const selection = useEditor((s) => s.selection), placing = useEditor((s) => s.placing !== null);
  useEditor((s) => s.edits);
  const m = useMarkers().find((x) => x.id === selection), group = useRef<THREE.Group>(null);
  useFrame(({ camera }) => {
    for (const c of group.current?.children ?? []) c.scale.setScalar(Math.max(0.1, camera.position.distanceTo(c.position) * 0.012));
  });
  if (!m || placing || m.moves === 'locked') return null;
  const from = useEditor.getState().markerPos(m), stops = stopsOf(m.motion), circle = m.motion?.how === 'circle';
  return (
    <group ref={group}>
      {stops.map(({ stop, at }) => (
        <group key={stop ?? 'centre'} position={toWorld(plus(from, at))}>
          <mesh renderOrder={13} userData={{ stop: { stop, lift: false } } satisfies MouseRole}>
            <sphereGeometry args={[0.75, 16, 12]} />
            <meshBasicMaterial color={stop === null ? '#ffffff' : COLOUR} depthTest={false} transparent toneMapped={false} />
          </mesh>
          {!circle && (
            <mesh position={[0, 2.1, 0]} renderOrder={13} userData={{ stop: { stop, lift: true } } satisfies MouseRole}>
              <coneGeometry args={[0.6, 1.5, 12]} />
              <meshBasicMaterial color="#7ee081" depthTest={false} transparent toneMapped={false} />
            </mesh>
          )}
          {stops.length > 1 && <Html center position={[0, -1.6, 0]} className="marker-label"><span>{(stop ?? 0) + 1}</span></Html>}
        </group>
      ))}
    </group>
  );
}

/** Seconds a falling thing is shown lying before it begins again, and how far it is shown to fall where nothing is below. */
const LIES = 1, FALL_SHOWN = 2500;
/** Where the picture of a moving thing is after some seconds. */
function shownAt(m: SceneMarker, way: Way, t: number, drop: number): Vec3 | null {
  const { motion } = m;
  if (motion?.how !== 'fall') return way.legs.length ? placeAt(way, t) : null;
  // The game adds 8 units of speed in each of its 30 passes a second.
  const fall = Math.sqrt(drop / 4) / 30, round = motion.delay + fall + LIES, s = t % round;
  if (s < motion.delay) return [0, Math.floor(s * 30) % 2 ? 24 : 0, 0];
  return s < motion.delay + fall ? [0, 4 * ((s - motion.delay) * 30) ** 2, 0] : [0, drop, 0];
}

const NONE: SceneBatch[] = [];

/** A see-through picture of the selected thing that goes its way, as fast as in the game. */
export function MovementPreview({ scene }: { scene: AreaScene }) {
  const selection = useEditor((s) => s.selection), edits = useEditor((s) => s.edits), loadPiece = useEditor((s) => s.loadPiece);
  const m = useMarkers().find((x) => x.id === selection), moves = !!m && (!!m.own || !!m.motion) && m.kind !== 'object';
  const piece = moves && m.kind === 'geometry' ? m.template ?? m.target.index : null, from = m?.from;
  const pieces = useEditor((s) => (piece === null ? NONE : s.pieces[pieceKey(from ?? scene.areaId, piece)] ?? NONE)), batches = moves && m.bar ? barBatches(m.bar) : pieces;
  useEffect(() => { if (piece !== null) loadPiece(piece, from); }, [piece, from, loadPiece]);
  const turn = m?.addId ? (edits[`add:${scene.areaId}:scenery:${m.addId}`] as AddSceneryEdit | undefined)?.turn ?? 0 : 0;
  const way = useMemo(() => (moves ? markerWay(m) : NOWHERE), [m, moves]);
  const group = useRef<THREE.Group>(null), began = useRef(0);
  useEffect(() => { began.current = performance.now(); }, [selection]);
  const drop = useRef(FALL_SHOWN), falls = m?.motion?.how === 'fall';
  useEffect(() => { if (m && falls) drop.current = picker?.drop(m) ?? FALL_SHOWN; }, [m, falls, edits, batches]);
  const meshes = useMemo(() => batches.map((b) => {
    const mat = batchMaterial(b);
    Object.assign(mat, { transparent: true, opacity: 0.55, depthWrite: false });
    const mesh = new THREE.Mesh(batchGeometry(b), mat);
    mesh.raycast = () => {};
    mesh.renderOrder = 6;
    return mesh;
  }), [batches]);
  useEffect(() => () => meshes.forEach((x) => { x.geometry.dispose(); dropMaterial(x.material); }), [meshes]);
  useFrame(() => {
    if (!group.current || !m) return;
    const off = shownAt(m, way, (performance.now() - began.current) / 1000, drop.current);
    group.current.visible = !!off;
    if (off) group.current.position.copy(toWorld(plus(useEditor.getState().markerPos(m), off)));
  });
  if (!moves) return null;
  const size = m.kind === 'volume' ? m.size : undefined;
  return (
    <group ref={group}>
      {size && (
        <mesh position={[0, (size[1] / 2) * WORLD_SCALE, 0]} raycast={() => null} renderOrder={6}>
          <boxGeometry args={[size[0] * 2 * WORLD_SCALE, size[1] * WORLD_SCALE, size[2] * 2 * WORLD_SCALE]} />
          <meshBasicMaterial color={BOX_COLOR[m.surface ?? 'solid']} transparent opacity={0.45} depthWrite={false} />
        </mesh>
      )}
      <group scale={GAME_TO_WORLD}><group rotation={[0, (turn * Math.PI) / 2, 0]}>{meshes.map((x) => <primitive key={x.uuid} object={x} />)}</group></group>
    </group>
  );
}
