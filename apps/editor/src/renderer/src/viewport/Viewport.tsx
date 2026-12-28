import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { GizmoHelper, Grid, Html, Line, OrbitControls, TransformControls } from '@react-three/drei';
import * as THREE from 'three';
import type { OrbitControls as OrbitImpl } from 'three-stdlib';
import { isGameEdit } from '@aee/core/src/game/levelOrder';
import { LandBar, LandPencil, RaceTrack } from './pencil';
import { landIn, modelOf, HINT_NAME, effectiveMarkers, lookKey, nodePos, pieceKey, placingBar, placingBox, placingFrom, placingHint, placingObject, placingScenery, stageLabel, useEditor, useMarkers } from '../state/store';
import type { AddSceneryEdit, AddVolumeEdit, AreaScene, CollisionBatch, LookEdit, PositionEdit, SceneBatch, SceneMarker, TerrainEdit, Vec3 } from '@shared/api';
import { DELETE_KEY, isTyping } from '../keys';
import { batchMaterial, dropMaterial } from './pieces';
import { AxisGizmo } from './AxisGizmo';
import { ModelLabel, ObjectModel, facingOf, modelSphere, useObjectModel } from './models';
import { BoxHandles, DragTool, Ghost, clickThing, isRealClick, picker, type MouseRole } from './dragging';
import { BarHandles, Bars } from './bars';
import { ExitGate, StartMark } from './gateways';
import { MovementPreview, StopHandles, Ways } from './movement';
import { BOX_COLOR, GAME_TO_WORLD, MARKER_STYLE, WORLD_SCALE, gizmoDone, gizmoGone, gizmoStart, justDragged, setGizmo, toGame, toWorld } from './space';

/** WASD/QE fly movement layered on top of orbit controls (hold Shift to go faster). */
function FlyKeys() {
  const keys = useRef(new Set<string>());
  const { camera, controls } = useThree();
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (isTyping(e.target) || e.metaKey || e.ctrlKey) return;
      keys.current.add(e.code);
    };
    const up = (e: KeyboardEvent) => keys.current.delete(e.code);
    const blur = () => keys.current.clear();
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, []);
  useFrame((_, dt) => {
    const k = keys.current;
    if (!k.size) return;
    const speed = (k.has('ShiftLeft') || k.has('ShiftRight') ? 80 : 25) * dt;
    const fwd = new THREE.Vector3();
    camera.getWorldDirection(fwd);
    const right = new THREE.Vector3().crossVectors(fwd, camera.up).normalize();
    const move = new THREE.Vector3();
    if (k.has('KeyW')) move.add(fwd);
    if (k.has('KeyS')) move.sub(fwd);
    if (k.has('KeyD')) move.add(right);
    if (k.has('KeyA')) move.sub(right);
    if (k.has('KeyE')) move.y += 1;
    if (k.has('KeyQ')) move.y -= 1;
    if (!move.lengthSq()) return;
    move.normalize().multiplyScalar(speed);
    camera.position.add(move);
    const oc = controls as unknown as OrbitImpl | null;
    oc?.target.add(move);
    oc?.update();
  });
  return null;
}

/** Click on a surface: place what is being placed there, or else select. */
function clickSurface(e: ThreeEvent<MouseEvent>, select: () => void) {
  e.stopPropagation();
  if (!isRealClick(e)) return;
  // The same spot as the preview shows.
  const { clientX: x, clientY: y } = e.nativeEvent;
  if (!useEditor.getState().placeAt(picker?.surface(x, y) ?? toGame(e.point), e.shiftKey)) select();
}

/** Removed pieces have no offset: their triangles are not drawn. */
type Delta = Vec3 | 'removed';

/** Offsets (game units) of original scenery pieces that were moved or removed. */
function useInstanceDeltas(scene: AreaScene): Map<number, Delta> {
  // Compare by content, so that other edits do not rebuild the level's geometry.
  const signature = useEditor((s) => Object.values(s.edits)
    .filter((e) => (e.type === 'position' || e.type === 'remove') && e.area === scene.areaId && e.kind === 'instance')
    .map((e) => { const p = e as PositionEdit; return `${p.index}:${p.pos ? p.pos.join(',') : 'removed'}`; }).join(';'));
  return useMemo(() => {
    const at = new Map(scene.markers.filter((m) => m.target.kind === 'instance').map((m) => [m.target.index, m.pos]));
    const out = new Map<number, Delta>();
    for (const part of signature ? signature.split(';') : []) {
      const [index, pos] = [Number(part.split(':')[0]), part.split(':')[1]];
      const from = at.get(index);
      if (pos === 'removed') out.set(index, 'removed');
      else if (from && out.get(index) !== 'removed') {
        const p = pos.split(',').map(Number);
        out.set(index, [p[0] - from[0], p[1] - from[1], p[2] - from[2]]);
      }
    }
    return out;
  }, [signature, scene]);
}

const batchOwners = new WeakMap<SceneBatch, Set<number>>();
const ownersOf = (b: SceneBatch) => {
  let o = batchOwners.get(b);
  if (!o) batchOwners.set(b, (o = new Set(b.owners)));
  return o;
};

function applyDeltas(batch: SceneBatch, deltas: Map<number, Delta>): Float32Array {
  const p = batch.positions.slice();
  for (let t = 0; t < batch.owners.length; t++) {
    const d = deltas.get(batch.owners[t]);
    if (!d) continue;
    for (let o = t * 9; o < t * 9 + 9; o += 3) {
      if (d === 'removed') { p[o] = p[o + 1] = p[o + 2] = 0; continue; }
      p[o] += d[0]; p[o + 1] += d[1]; p[o + 2] += d[2];
    }
  }
  return p;
}

const NO_DELTAS = new Map<number, Delta>();

function Batch({ batch, deltas = NO_DELTAS, pickId }: { batch: SceneBatch; deltas?: Map<number, Delta>; pickId?: string }) {
  const select = useEditor((s) => s.select);
  // Only this batch's own pieces matter; keep the geometry when others change.
  const touched = useMemo(() => [...deltas].filter(([i]) => ownersOf(batch).has(i)), [batch, deltas]);
  const signature = JSON.stringify(touched);
  const geom = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(touched.length ? applyDeltas(batch, new Map(touched)) : batch.positions, 3));
    g.setAttribute('color', new THREE.BufferAttribute(batch.colors, 3));
    if (batch.uvs) g.setAttribute('uv', new THREE.BufferAttribute(batch.uvs, 2));
    return g;
  }, [batch, signature]); // eslint-disable-line react-hooks/exhaustive-deps
  const mat = useMemo(() => batchMaterial(batch), [batch.texture]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => geom.dispose(), [geom]);
  useEffect(() => () => dropMaterial(mat), [mat]);
  return (
    <mesh
      geometry={geom}
      material={mat}
      scale={GAME_TO_WORLD}
      renderOrder={batch.sky ? -1 : 0}
      userData={batch.sky ? {} : { surface: true, thing: (f) => pickId ?? (f == null || batch.owners[f] < 0 ? null : `instance-${batch.owners[f]}`) } satisfies MouseRole}
      onClick={batch.sky ? undefined : (e) => {
        if (e.faceIndex == null) return;
        const owner = batch.owners[e.faceIndex];
        clickSurface(e, () => select(pickId ?? (owner >= 0 ? `instance-${owner}` : null)));
      }}
    />
  );
}

/** Collision boxes added in this project, drawn as translucent boxes (always while selected). */
function AddedBoxes({ scene }: { scene: AreaScene }) {
  const edits = useEditor((s) => s.edits);
  const show = useEditor((s) => s.layers.boxes || s.layers.collision);
  const selection = useEditor((s) => s.selection);
  const select = useEditor((s) => s.select);
  const boxes = useMemo(() => Object.values(edits).filter((e): e is AddVolumeEdit => e.type === 'add' && e.kind === 'volume' && e.area === scene.areaId), [edits, scene]);
  return (
    <>
      {boxes.map((b) => {
        const sel = selection === `volume-new-${b.id}`;
        if (!show && !sel) return null;
        const [hx, h, hz] = b.size;
        const size: Vec3 = [hx * 2 * WORLD_SCALE, h * WORLD_SCALE, hz * 2 * WORLD_SCALE];
        // Game y is the bottom (Y down): the box spans y−h … y.
        const centre = toWorld([b.pos[0], b.pos[1] - h / 2, b.pos[2]]);
        return (
          <mesh key={b.id} position={centre} renderOrder={3} userData={{ surface: true, box: true, thing: () => `volume-new-${b.id}` } satisfies MouseRole} onClick={(e) => {
            clickSurface(e, () => select(`volume-new-${b.id}`));
          }}>
            <boxGeometry args={size} />
            <meshBasicMaterial color={BOX_COLOR[b.surface]} transparent opacity={sel ? 0.55 : 0.4} depthWrite={false} />
            <lineSegments raycast={() => null}>
              <edgesGeometry args={[BOXES.get(size)]} />
              <lineBasicMaterial color={sel ? '#ffffff' : BOX_COLOR[b.surface]} />
            </lineSegments>
          </mesh>
        );
      })}
    </>
  );
}

/** Box shapes for outlines, shared between boxes of the same size. */
const BOXES = {
  cache: new Map<string, THREE.BoxGeometry>(),
  get(size: Vec3) {
    const k = size.join();
    let g = this.cache.get(k);
    if (!g) this.cache.set(k, (g = new THREE.BoxGeometry(...size)));
    return g;
  },
};

/** Rotate game-space positions by quarter turns (same rule as instances) and translate. */
function placeBatch(b: SceneBatch, turn: number, pos: Vec3): SceneBatch {
  const p = new Float32Array(b.positions.length);
  for (let i = 0; i < p.length; i += 3) {
    const x = b.positions[i], y = b.positions[i + 1], z = b.positions[i + 2];
    const r = [[x, y, z], [z, y, -x], [-x, y, -z], [-z, y, x]][turn & 3];
    p[i] = r[0] + pos[0]; p[i + 1] = r[1] + pos[1]; p[i + 2] = r[2] + pos[2];
  }
  return { ...b, positions: p };
}

/** Yellow wireframe over what is selected. Positions in game units. */
function Wireframe({ positions }: { positions: Float32Array }) {
  const geom = useMemo(() => new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(positions, 3)), [positions]);
  useEffect(() => () => geom.dispose(), [geom]);
  return (
    <mesh geometry={geom} scale={GAME_TO_WORLD} renderOrder={5}>
      <meshBasicMaterial color="#ffd23f" wireframe depthTest={false} transparent opacity={0.9} />
    </mesh>
  );
}

function SceneryCopy({ batch, edit, selected }: { batch: SceneBatch; edit: AddSceneryEdit; selected: boolean }) {
  const placed = useMemo(() => placeBatch(batch, edit.turn ?? 0, edit.pos), [batch, edit]);
  return (
    <>
      <Batch batch={placed} pickId={`scenery-new-${edit.id}`} />
      {selected && <Wireframe positions={placed.positions} />}
    </>
  );
}

/** Scenery copies added in this project, drawn from the template piece's mesh. */
function AddedScenery({ scene }: { scene: AreaScene }) {
  const edits = useEditor((s) => s.edits);
  const pieces = useEditor((s) => s.pieces);
  const loadPiece = useEditor((s) => s.loadPiece);
  const loadAssets = useEditor((s) => s.loadAssets);
  const selection = useEditor((s) => s.selection);
  const adds = useMemo(() => Object.values(edits).filter((e): e is AddSceneryEdit => e.type === 'add' && e.kind === 'scenery' && e.area === scene.areaId), [edits, scene]);
  useEffect(() => {
    adds.forEach((a) => {
      loadPiece(a.template, a.from);
      if (a.from !== undefined) loadAssets(a.from);
    });
  }, [adds, loadPiece, loadAssets]);
  return (
    <>
      {adds.map((a) => (pieces[pieceKey(a.from ?? a.area, a.template)] ?? []).map((b) => (
        <SceneryCopy key={`${a.id}:${b.key}`} batch={b} edit={a} selected={selection === `scenery-new-${a.id}`} />
      )))}
    </>
  );
}

/** Yellow wireframe over the selected original scenery piece. */
function SelectionOutline({ scene, deltas }: { scene: AreaScene; deltas: Map<number, Delta> }) {
  const owner = useEditor((s) => { const m = /^instance-(\d+)$/.exec(s.selection ?? ''); return m ? Number(m[1]) : null; });
  const positions = useMemo(() => {
    if (owner === null || deltas.get(owner) === 'removed') return null;
    const d = (deltas.get(owner) ?? [0, 0, 0]) as Vec3;
    const pts: number[] = [];
    for (const b of scene.batches) {
      if (!ownersOf(b).has(owner)) continue;
      for (let t = 0; t < b.owners.length; t++) {
        if (b.owners[t] !== owner) continue;
        for (let o = t * 9; o < t * 9 + 9; o++) pts.push(b.positions[o] + d[o % 3]);
      }
    }
    return pts.length ? new Float32Array(pts) : null;
  }, [owner, scene, deltas]);
  return positions && <Wireframe positions={positions} />;
}

/** Ground that was flattened or looks like that of another room, exactly as the build makes it. */
function OtherGround({ areaId, height }: { areaId: number; height?: number }) {
  const [batches, setBatches] = useState<SceneBatch[]>([]);
  const look = useEditor((s) => JSON.stringify((s.edits[lookKey(areaId)] as LookEdit | undefined)?.ground ?? null));
  useEffect(() => {
    let live = true;
    window.aee.groundPreview(areaId, height, JSON.parse(look) ?? undefined).then((b) => { if (live) setBatches(b); }, () => {});
    return () => { live = false; };
  }, [areaId, height, look]);
  return <>{batches.map((b) => <Batch key={b.key} batch={b} />)}</>;
}

/** A sky chosen from another level. */
function OtherSky({ from }: { from: number }) {
  const [batches, setBatches] = useState<SceneBatch[]>([]);
  useEffect(() => {
    let live = true;
    window.aee.skyPreview(from).then((b) => { if (live) setBatches(b); }, () => {});
    return () => { live = false; };
  }, [from]);
  return <>{batches.map((b) => <Batch key={b.key} batch={b} />)}</>;
}

/**
 * While placing something: an unseen floor at the player start's height, used where there is
 * no level under the mouse (cleared indoor rooms have nothing else to click).
 */
function PlacementFloor({ scene }: { scene: AreaScene }) {
  const placing = useEditor((s) => s.placing !== null);
  if (!placing) return null;
  return (
    <mesh
      visible={false} position={[0, -scene.floorY * WORLD_SCALE, 0]} rotation={[-Math.PI / 2, 0, 0]}
      onClick={(e) => { if (!e.intersections.some((i) => i.object.userData.surface)) clickSurface(e, () => {}); }}
    >
      <planeGeometry args={[256, 256]} />
      <meshBasicMaterial side={THREE.DoubleSide} />
    </mesh>
  );
}

/** Monkey path points: shown with View → Paths, and while placing a monkey. */
function NavNodes({ scene }: { scene: AreaScene }) {
  const show = useEditor((s) => s.layers.paths || s.placing === 'monkey');
  const edits = useEditor((s) => s.edits);
  const geom = useMemo(() => {
    const p = new Float32Array(scene.navNodes.length * 3);
    scene.navNodes.forEach((_, i) => {
      const n = nodePos(edits, scene.areaId, scene.navNodes, i)!;
      p.set([n[0] * WORLD_SCALE, -n[1] * WORLD_SCALE + 0.1, -n[2] * WORLD_SCALE], i * 3);
    });
    return new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(p, 3));
  }, [scene, edits]);
  useEffect(() => () => geom.dispose(), [geom]);
  if (!show || !scene.navNodes.length) return null;
  return (
    <points geometry={geom} renderOrder={4}>
      <pointsMaterial color="#ff8fa0" size={7} sizeAttenuation={false} depthTest={false} transparent opacity={0.85} />
    </points>
  );
}

/** The route of the selected object, where the game will have it: it moves with the object. */
function SelectedRoute() {
  const markers = useMarkers();
  const selection = useEditor((s) => s.selection);
  const marker = markers.find((m) => m.id === selection && m.route);
  const pos = useEditor((s) => (marker ? s.markerPos(marker) : null));
  const points = useMemo(() => {
    if (!marker?.route || !pos) return null;
    return marker.route.map((q) => {
      const [x, y, z] = q.map((c, k) => c + pos[k] - marker.pos[k]);
      return new THREE.Vector3(x * WORLD_SCALE, -y * WORLD_SCALE + 0.1, -z * WORLD_SCALE);
    });
  }, [marker, pos]);
  const dots = useMemo(() => points && new THREE.BufferGeometry().setFromPoints(points), [points]);
  useEffect(() => () => dots?.dispose(), [dots]);
  if (!points || !dots) return null;
  const look = { color: '#c026ff', depthTest: false, transparent: true, toneMapped: false };
  return (
    <>
      {points.length > 1 && <Line points={points} lineWidth={3} renderOrder={5} raycast={() => null} {...look} />}
      <points geometry={dots} renderOrder={5} raycast={() => null}>
        <pointsMaterial size={9} sizeAttenuation={false} {...look} />
      </points>
    </>
  );
}

/** The legend outside the canvas follows the batches the overlay is drawing. */
const legendListeners = new Set<(b: CollisionBatch[]) => void>();
/** Which way the selected hint robot looks (0 = +Z, a quarter turn = +X). */
function RobotDirection() {
  const markers = useMarkers();
  const id = useEditor((s) => s.selection);
  const m = markers.find((x) => x.id === id);
  if (!m?.hint) return null;
  const [x, y, z] = useEditor.getState().markerPos(m);
  const a = (m.hint.angle / 4096) * 2 * Math.PI;
  const at = (forward: number, side: number) => toWorld([x + Math.sin(a) * forward + Math.cos(a) * side, y - 300, z + Math.cos(a) * forward - Math.sin(a) * side]);
  return <Line points={[at(0, 0), at(700, 0), at(540, 110), at(700, 0), at(540, -110)]} color="#ffd23f" lineWidth={4} depthTest={false} renderOrder={20} />;
}

function useLegend(scene: AreaScene | null): CollisionBatch[] {
  const [b, setB] = useState<CollisionBatch[]>(scene?.collision ?? []);
  useEffect(() => { setB(scene?.collision ?? []); }, [scene]);
  useEffect(() => { legendListeners.add(setB); return () => { legendListeners.delete(setB); }; }, []);
  return b;
}

/** Collision overlay: one translucent flat-coloured mesh per surface kind. */
function CollisionOverlay({ scene }: { scene: AreaScene }) {
  const show = useEditor((s) => s.layers.collision);
  const edits = useEditor((s) => s.edits);
  // Recompute with the project's edits applied (the main process runs the real build step).
  const [batches, setBatchesLocal] = useState<CollisionBatch[]>(scene.collision);
  const setBatches = (b: CollisionBatch[]) => { setBatchesLocal(b); legendListeners.forEach((f) => f(b)); };
  useEffect(() => {
    if (!show) return;
    // Added boxes are drawn (and picked) separately by AddedBoxes.
    const mine = Object.values(edits).filter((e) => !isGameEdit(e) && e.area === scene.areaId && !(e.type === 'add' && e.kind === 'volume'));
    if (!mine.length) { setBatches(scene.collision); return; }
    let live = true;
    const t = setTimeout(() => {
      window.aee.previewCollision(scene.areaId, mine).then((b) => { if (live) setBatches(b); }).catch(() => {});
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [show, edits, scene]);
  const meshes = useMemo(() => batches.map((b) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(b.positions, 3));
    const isZone = b.kind.startsWith('zone');
    const m = new THREE.MeshBasicMaterial({
      color: new THREE.Color(b.color[0] / 255, b.color[1] / 255, b.color[2] / 255),
      transparent: true, opacity: isZone ? 0.25 : 0.55, side: THREE.DoubleSide, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    return { key: b.kind, g, m };
  }), [batches]);
  useEffect(() => () => meshes.forEach(({ g, m }) => { g.dispose(); m.dispose(); }), [meshes]);
  if (!show) return null;
  return (
    <>
      {meshes.map(({ key, g, m }) => (
        <mesh key={key} geometry={g} material={m} scale={GAME_TO_WORLD} renderOrder={2} />
      ))}
    </>
  );
}

function Level({ scene }: { scene: AreaScene }) {
  const layers = useEditor((s) => s.layers);
  const deltas = useInstanceDeltas(scene);
  const flat = useEditor((s) => (s.edits[`terrain:${scene.areaId}`] as TerrainEdit | undefined)?.flatten);
  const { sky, ground } = useEditor((s) => s.edits[lookKey(scene.areaId)] as LookEdit | undefined) ?? {};
  const ownGround = flat === undefined && !ground;
  if (!layers.terrain) return null;
  return (
    <>
      {scene.batches.filter((b) => (b.sky ? layers.sky && sky === undefined : ownGround || !b.key.startsWith('terrain')))
        .map((b) => <Batch key={b.key} batch={b} deltas={deltas} />)}
      {sky !== undefined && layers.sky && <OtherSky from={sky} />}
      {!ownGround && <OtherGround areaId={scene.areaId} height={flat} />}
      <AddedScenery scene={scene} />
      <SelectionOutline scene={scene} deltas={deltas} />
    </>
  );
}

/** Records of model parts put nothing into the level themselves. */
const usePartOnly = (m: SceneMarker) => useEditor((s) => m.objectType !== undefined && !s.game?.objectTypes.find((t) => t.id === m.objectType)?.spawned);

/** Whether something else stands where Spike arrives, as the monkeys do beside many of his places. */
const isShared = (m: SceneMarker, all: SceneMarker[]) => {
  const { markerPos } = useEditor.getState(), at = markerPos(m);
  return all.some((o) => (o.kind === 'monkey' || o.kind === 'object' || o.kind === 'item' || o.kind === 'hint') && markerPos(o).every((c, k) => Math.abs(c - at[k]) < (k === 1 ? 400 : 250)));
};

function Marker({ m, selected, shared, onSelect }: { m: SceneMarker; selected: boolean; shared?: boolean; onSelect(): void }) {
  const style = MARKER_STYLE[m.kind];
  useEditor((s) => s.edits); // its position may have changed
  const pos = useEditor.getState().markerPos(m), p = toWorld(pos);
  const part = usePartOnly(m), model = useObjectModel(part ? undefined : modelOf(m), m.from);
  const advanced = useEditor((s) => s.advanced);
  const click = (e: ThreeEvent<MouseEvent>) => clickThing(e, onSelect);
  // Nothing stands there in the game.
  if (part && !advanced && !selected) return null;
  const role: MouseRole = { thing: () => m.id };
  if (m.kind === 'exit') return <ExitGate m={m} at={pos} selected={selected} role={role} onClick={click} />;
  if (model.length) {
    return (
      <>
        {m.kind === 'start' && <StartMark at={pos} facing={m.facing ?? 0} selected={selected} role={role} onClick={click} />}
        <ObjectModel model={model} at={pos} up={m.up} facing={facingOf(m)} faded={shared || (m.alternative && !selected)} aside={shared} selected={selected && !shared} role={role} onClick={click} />
        {selected && <ModelLabel model={model} at={pos} up={m.up} text={`${style.icon} ${m.label}`} />}
      </>
    );
  }
  return (
    <group position={p}>
      <mesh
        position={[0, 0.9, 0]} userData={{ thing: () => m.id } satisfies MouseRole}
        onClick={click}
      >
        <octahedronGeometry args={[selected ? 0.75 : 0.55]} />
        <meshBasicMaterial color={selected ? '#ffffff' : style.color} />
      </mesh>
      <mesh position={[0, 0.45, 0]}>
        <cylinderGeometry args={[0.04, 0.04, 0.9]} />
        <meshBasicMaterial color={style.color} />
      </mesh>
      {selected && (
        <Html position={[0, 2.1, 0]} center className="marker-label">
          <span>{style.icon} {m.label}</span>
        </Html>
      )}
    </group>
  );
}

function Markers() {
  const layers = useEditor((s) => s.layers);
  const selection = useEditor((s) => s.selection);
  const select = useEditor((s) => s.select);
  const markers = useMarkers();
  useEditor((s) => s.edits); // what stands together may have changed
  return (
    <>
      {markers.filter((m) => m.kind !== 'geometry' && m.kind !== 'bar' && layers[MARKER_STYLE[m.kind].layer]).map((m) => (
        <Marker key={m.id} m={m} selected={selection === m.id} shared={m.kind === 'start' && isShared(m, markers)} onSelect={() => select(m.id)} />
      ))}
    </>
  );
}

/** Move gizmo for the selected marker. Commits one undoable edit per drag. */
function MoveGizmo() {
  const tool = useEditor((s) => s.tool);
  const selection = useEditor((s) => s.selection);
  const snap = useEditor((s) => s.snap);
  const gridSize = useEditor((s) => s.gridSize);
  useEditor((s) => s.edits);
  const [obj, setObj] = useState<THREE.Group | null>(null);
  // Not setGizmo(null) here: this also runs right after the arrows appear, when they were just registered.
  useEffect(() => () => gizmoGone(), [obj]);
  const m = useMarkers().find((x) => x.id === selection);
  if (!m || tool !== 'move') return null;
  const pos = useEditor.getState().markerPos(m);
  const commit = () => {
    gizmoDone();
    const o = obj;
    if (!o) return;
    const q = (v: number) => (snap ? Math.round(v / gridSize) * gridSize : Math.round(v));
    // Only the dragged axes go on the grid; the others keep their exact place.
    const to = toGame(o.position).map((v, i) => (Math.abs(v - pos[i]) < 0.5 ? pos[i] : q(v))) as Vec3;
    if (to.some((v, i) => v !== pos[i])) useEditor.getState().moveMarker(m, to);
    o.position.copy(toWorld(useEditor.getState().markerPos(m)));
  };
  return (
    <>
      <group key={m.id} ref={setObj} position={toWorld(pos)} />
      {obj && <TransformControls
        ref={(t) => setGizmo(t as unknown as { axis: string | null } | null)}
        object={obj} mode="translate" size={0.9} translationSnap={snap ? gridSize * WORLD_SCALE : null}
        onMouseDown={gizmoStart} onMouseUp={commit}
      />}
    </>
  );
}

/** Frame the level when it loads, and the selection on Focus (F). */
function CameraRig({ scene }: { scene: AreaScene | null }) {
  const { camera, controls, gl, scene: world } = useThree();
  // For scripted runs (UI tests, the tutorial recorder): where a spot in the level is on screen, and moving the view.
  useEffect(() => {
    (window as unknown as Record<string, unknown>).__viewport = {
      project(p: Vec3) {
        camera.updateMatrixWorld();
        const v = toWorld(p).project(camera), r = gl.domElement.getBoundingClientRect();
        return { x: r.x + (v.x + 1) / 2 * r.width, y: r.y + (1 - v.y) / 2 * r.height };
      },
      look(from: Vec3, at: Vec3) {
        const oc = controls as unknown as OrbitImpl | null;
        camera.position.copy(toWorld(from));
        oc?.target.copy(toWorld(at));
        oc?.update();
      },
      thing: (x: number, y: number) => picker?.thing(x, y) ?? null,
      stopAt: (x: number, y: number) => picker?.stop(x, y) ?? null,
      /** How far the model of a marker is turned at the moment, in degrees. */
      turn(id: string) {
        let found: THREE.Object3D | null = null;
        world.traverse((o) => { const { thing, surface } = o.userData as Partial<MouseRole>; if (!surface && (o as THREE.Mesh).isMesh && thing?.(null as never) === id) found ??= o.parent; });
        return found && THREE.MathUtils.radToDeg((found as THREE.Object3D).rotation.y);
      },
      view: () => ({ from: toGame(camera.position), at: toGame((controls as unknown as OrbitImpl).target) }),
    };
  }, [camera, controls, gl, world]);
  const focusTick = useEditor((s) => s.focusTick);
  const selection = useEditor((s) => s.selection);
  const frame = (center: THREE.Vector3, radius: number, least = 6) => {
    const oc = controls as unknown as OrbitImpl | null;
    const dir = new THREE.Vector3(1, 0.8, 1).normalize();
    camera.position.copy(center).addScaledVector(dir, Math.max(radius * 1.6, least));
    oc?.target.copy(center);
    oc?.update();
  };
  const framed = useRef('');
  useEffect(() => {
    // Once per room: a refreshed scene (e.g. after replacing a texture) must not move the camera.
    const land = scene && landIn(useEditor.getState().edits, scene.areaId), room = `${scene?.areaId} ${land ? `${land.theme} ${land.seed}` : ''}`;
    if (!scene || framed.current === room || !Number.isFinite(scene.bounds.min[0])) return;
    framed.current = room;
    const a = toWorld(scene.bounds.min), b = toWorld(scene.bounds.max);
    frame(a.clone().add(b).multiplyScalar(0.5), a.distanceTo(b) / 2);
  }, [scene]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!scene || !focusTick) return;
    const st = useEditor.getState();
    const m = effectiveMarkers(st).find((x) => x.id === selection);
    const model = m && modelSphere(m);
    if (model) frame(toWorld(model.center), model.radius * WORLD_SCALE * 2, 3);
    else if (m) frame(toWorld(st.markerPos(m)), 7);
  }, [focusTick]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

export function Viewport() {
  const scene = useEditor((s) => s.scene);
  const areaId = useEditor((s) => s.areaId);
  const gridSize = useEditor((s) => s.gridSize);
  const select = useEditor((s) => s.select);
  const placing = useEditor((s) => s.placing), drawing = useEditor((s) => s.tool === 'land');
  const showCollision = useEditor((s) => s.layers.collision);
  const legend = useLegend(scene);
  // Cleared indoor rooms have an unseen floor: show the grid on it.
  const gridHeight = useEditor((s) => -((s.edits[`terrain:${s.areaId}`] as TerrainEdit | undefined)?.floor ?? 0) * WORLD_SCALE);
  const placingName = useEditor((s) => {
    const bx = placingBox(s.placing);
    if (bx !== null) return `${bx} box`;
    if (placingBar(s.placing) !== null) return 'bar to hang from';
    const sc = placingScenery(s.placing);
    const from = placingFrom(s.placing);
    if (sc !== null) return from === undefined ? `copy of scenery piece ${sc + 1}` : `piece from ${stageLabel(s.game, from)}`;
    const robot = placingHint(s.placing);
    if (robot !== null) return HINT_NAME[robot].toLowerCase();
    const o = placingObject(s.placing);
    if (o !== null) return s.game?.objectTypes.find((t) => t.id === o)?.name ?? 'object';
    return s.placing === 'monkey' ? 'Monkey' : s.game?.itemTypes.find((t) => t.id === s.placing)?.name;
  });
  return (
    <div className={`viewport ${placing !== null ? 'placing' : ''}`}>
      <LandBar />
      {/* Colours as the PS1 mixes them: picture × shading, straight to the screen (no tone curve, no linear light). */}
      <Canvas flat linear legacy camera={{ position: [24, 18, 24], fov: 55, near: 0.05, far: 8000 }} dpr={[1, 2]} onPointerMissed={() => { if (!justDragged()) select(null); }}>
        <color attach="background" args={['#0f1324']} />
        <Grid
          infiniteGrid
          position={[0, gridHeight, 0]}
          cellSize={gridSize * WORLD_SCALE}
          sectionSize={gridSize * WORLD_SCALE * 8}
          cellColor="#2a3266"
          sectionColor="#4651a0"
          fadeDistance={400}
          fadeStrength={1.2}
        />
        {scene && <Level scene={scene} />}
        {scene && <CollisionOverlay scene={scene} />}
        {scene && <AddedBoxes scene={scene} />}
        {scene && <Bars />}
        {scene && <PlacementFloor scene={scene} />}
        {scene && <NavNodes scene={scene} />}
        <SelectedRoute />
        {scene && <Ways />}
        {scene && <MovementPreview scene={scene} />}
        <RobotDirection />
        {scene && <Markers />}
        {scene && <MoveGizmo />}
        {scene && <DragTool scene={scene} />}
        {scene && <BoxHandles />}
        {scene && <BarHandles />}
        {scene && <StopHandles />}
        {scene && <Ghost />}
        {scene && <LandPencil scene={scene} />}
        {scene && <RaceTrack />}
        <OrbitControls makeDefault enableDamping dampingFactor={0.12} />
        <FlyKeys />
        <CameraRig scene={scene} />
        <GizmoHelper alignment="bottom-right" margin={[72, 72]}>
          <AxisGizmo />
        </GizmoHelper>
      </Canvas>
      {areaId === null && (
        <div className="viewport-hint">
          <div className="hint-title">Pick a level to start</div>
          <div className="hint-body">Choose a stage and room from the level browser on the left.</div>
        </div>
      )}
      {areaId !== null && !scene && <div className="viewport-hint"><div className="hint-body">Loading level…</div></div>}
      {scene && showCollision && (
        <div className="legend">
          {legend.map((b) => (
            <span key={b.kind} className="legend-item">
              <i style={{ background: `rgb(${b.color.join(',')})` }} /> {b.label}
            </span>
          ))}
        </div>
      )}
      {placing !== null && (
        <div className="placing-banner">
          <span className="when-clicking">Click in the level to place a</span><span className="when-dragging">Drop it in the level:</span> <b>{placingName}</b>{placing === 'monkey' ? ' (it snaps to the nearest monkey path point)' : ''}<span className="when-clicking"> · hold <kbd>Shift</kbd> to place several · <kbd>Esc</kbd> to cancel</span>
        </div>
      )}
      <div className="viewport-help">
        <span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> fly</span>
        <span><kbd>Q</kbd><kbd>E</kbd> down/up</span>
        <span><kbd>Shift</kbd> fast</span>
        <span><kbd>F</kbd> focus</span>
        <span><kbd>{DELETE_KEY}</kbd> delete</span>
        {drawing ? <span>Drag on the land to draw · Right-drag or <kbd>⌥</kbd>-drag to turn · Wheel zoom</span> : <>
          <span title="Hold Shift while dragging to raise or lower it">Drag things to move, elsewhere to turn</span>
          <span>Right-drag pan · Wheel zoom</span>
        </>}
      </div>
    </div>
  );
}
