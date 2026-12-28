/** Placing and moving things with the mouse: from the library into the level, and across the level. */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import type { OrbitControls as OrbitImpl } from 'three-stdlib';
import { NEW_BAR, effectiveMarkers, modelOf, pieceKey, placedThing, placementAt, placingBar, placingBox, placingFrom, placingHint, placingObject, placingScenery, useEditor, useMarkers, type Placing } from '../state/store';
import type { AreaScene, SceneBatch, SceneMarker, Vec3 } from '@shared/api';
import { pieceBottom } from '../state/pieceBottom';
import { ObjectModel, facingOf, useObjectModel } from './models';
import { barBatches, isBar } from './bars';
import { stopsOf } from './movement';
import { batchMaterial, dropMaterial } from './pieces';
import { BOX_COLOR, GAME_TO_WORLD, MARKER_STYLE, WORLD_SCALE, batchGeometry, gizmoBusy, gizmoDone, justDragged, toGame, toWorld } from './space';
import { BAR_LENGTH, barSpan } from '@aee/core/src/game/bars';

/** What a mesh is for the mouse; kept in its `userData`. */
export interface MouseRole {
  /** Things can stand on it. */
  surface?: boolean;
  /** A collision box: things stand on it, but are seen through its sides. */
  box?: boolean;
  /** The thing it belongs to (marker id), by triangle. */
  thing?: (face: number | null | undefined) => string | null;
  /** The inside of an exit: whatever stands in it comes first. */
  through?: boolean;
  /** Handle of the selected box: axis and side. */
  handle?: { axis: 0 | 1 | 2; side: 1 | -1 };
  /** Handle at an end of the selected bar. */
  end?: 1 | -1;
  /** Handle of a place the selected thing goes to (null = the middle of its circle); `lift`: the arrow for up and down. */
  stop?: { stop: number | null; lift: boolean };
}
const role = (o: THREE.Object3D) => o.userData as MouseRole;

/** Of all that lies under the mouse, nearest first, what the user means. */
export function meant<T extends THREE.Intersection>(hits: T[]): T | undefined {
  const things = hits.filter((h) => role(h.object).thing), first = things[0];
  if (!first || !role(first.object).through) return first;
  const inside = things.find((h) => !role(h.object).through);
  return inside && !role(inside.object).surface ? inside : first;
}

/** A click meant for the level, as opposed to the end of a drag. */
export const isRealClick = (e: ThreeEvent<MouseEvent>) => e.delta <= 4 && !justDragged();

/** Click on something that stands in the level: select it, unless something is being placed behind it. */
export function clickThing(e: ThreeEvent<MouseEvent>, select: () => void): void {
  if (useEditor.getState().placing !== null) return;
  if (meant(e.intersections)?.object !== e.object) return;
  e.stopPropagation();
  if (isRealClick(e)) select();
}

export interface Picker {
  /** Whether a point on the screen is over the level. */
  inside(x: number, y: number): boolean;
  /** The spot of the level under a point on the screen. */
  surface(x: number, y: number, skip?: string): Vec3 | null;
  /** The thing under a point on the screen that could be dragged from there. */
  thing(x: number, y: number): string | null;
  /** Handle of a place the selected thing goes to, under the mouse. */
  stop(x: number, y: number): { stop: number | null; lift: boolean } | null;
  /** How far a thing would fall until it lies on something; null if there is nothing below. */
  drop(m: SceneMarker): number | null;
  /** How far a spot is above the ground; null if there is nothing below. */
  above(p: Vec3): number | null;
}
/** Set while a level is on screen. */
export let picker: Picker | null = null;

/** Things farther away than this are at the horizon, not where the user points. */
const FAR = 400;
/** Up to this far above the ground something follows it when dragged; higher up it keeps its height. */
const FOLLOWS_GROUND = 640;
/** The mouse has to move this many pixels before a press becomes a drag. */
const DRAG_START = 5;

/** Original scenery, boxes and exits fill the view: those have to be selected before they can be dragged. */
const needsSelecting = (m: SceneMarker) => m.kind === 'geometry' || m.kind === 'volume' || m.kind === 'exit' || (m.kind === 'bar' && !m.addId);

interface Grab {
  marker?: SceneMarker;
  handle?: { axis: 0 | 1 | 2; side: 1 | -1; id: string; pos: Vec3; size: Vec3; offset: number };
  end?: { id: string; side: 1 | -1; pos: Vec3; length: number; turn: number; offset: number };
  stop?: { stop: number | null; lift: boolean };
  from: { x: number; y: number };
  started: boolean;
  /** Along the ground, level at one height, or straight up and down. */
  way: 'ground' | 'level' | 'lift' | null;
  /** Mouse position relative to the spot that is being moved, in pixels. */
  offset: { x: number; y: number };
  /** Height of the thing's position above the spot it follows (game units, Y down). */
  gap: number;
  /** For `lift`: how far up its line the press was from it. */
  lift: number;
}

/** Drag anything in the level with the left mouse button; drags that start elsewhere turn the camera. */
export function DragTool({ scene: level }: { scene: AreaScene }) {
  const { camera, gl, scene, controls } = useThree();
  useEffect(() => {
    const canvas = gl.domElement;
    const ray = new THREE.Raycaster();
    const aim = (x: number, y: number) => {
      const r = canvas.getBoundingClientRect();
      camera.updateMatrixWorld();
      ray.setFromCamera(new THREE.Vector2(((x - r.x) / r.width) * 2 - 1, 1 - ((y - r.y) / r.height) * 2), camera as THREE.PerspectiveCamera);
      ray.far = Infinity;
      return ray;
    };
    const meshes = (want: (u: MouseRole) => unknown) => {
      const out: THREE.Object3D[] = [];
      scene.traverseVisible((o) => { if (want(role(o))) out.push(o); });
      return out;
    };
    const toScreen = (p: Vec3) => {
      camera.updateMatrixWorld();
      const v = toWorld(p).project(camera), r = canvas.getBoundingClientRect();
      return { x: r.x + ((v.x + 1) / 2) * r.width, y: r.y + ((1 - v.y) / 2) * r.height };
    };
    const standable = (h: THREE.Intersection, skip?: string) => {
      const u = role(h.object);
      if (u.box && (h.face?.normal.y ?? 1) < 0.5) return false;
      return !skip || u.thing?.(h.faceIndex) !== skip;
    };
    const surfaces = () => meshes((u) => u.surface);
    const onPlane = (height: number): Vec3 | null => {
      const at = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), height * WORLD_SCALE), new THREE.Vector3());
      return at && at.distanceTo(ray.ray.origin) < FAR ? toGame(at) : null;
    };
    const surface = (x: number, y: number, skip?: string): Vec3 | null => {
      aim(x, y);
      const hit = ray.intersectObjects(surfaces(), false).find((h) => standable(h, skip));
      return hit ? toGame(hit.point) : onPlane(level.floorY);
    };
    /** The ground under (or just above) a spot. */
    const below = (p: Vec3, up: number, skip?: string): number | null => {
      ray.set(toWorld([p[0], p[1] - up, p[2]]), new THREE.Vector3(0, -1, 0));
      ray.far = Infinity;
      const hit = ray.intersectObjects(surfaces(), false).find((h) => standable(h, skip));
      return hit ? toGame(hit.point)[1] : null;
    };
    const inside = (x: number, y: number) => {
      const r = canvas.getBoundingClientRect();
      if (x < r.left || x >= r.right || y < r.top || y >= r.bottom) return false;
      const top = document.elementFromPoint(x, y);
      return !!top && !!canvas.closest('.viewport')?.contains(top);
    };

    const st = useEditor.getState;
    const markerOf = (id: string | null) => (id ? effectiveMarkers(st()).find((m) => m.id === id) : undefined);
    const thingAt = (x: number, y: number) => {
      aim(x, y);
      const hit = meant(ray.intersectObjects(meshes((u) => u.thing), false));
      return hit ? role(hit.object).thing!(hit.faceIndex) : null;
    };
    const handleAt = (x: number, y: number) => {
      aim(x, y);
      const hit = ray.intersectObjects(meshes((u) => u.handle), false)[0];
      return hit ? role(hit.object).handle! : null;
    };
    const endAt = (x: number, y: number) => {
      aim(x, y);
      const hit = ray.intersectObjects(meshes((u) => u.end), false)[0];
      return hit ? role(hit.object).end! : null;
    };
    const stopAt = (x: number, y: number) => {
      aim(x, y);
      const hit = ray.intersectObjects(meshes((u) => u.stop), false)[0];
      return hit ? role(hit.object).stop! : null;
    };
    /** Where the selected thing goes at the moment. */
    const stopPlace = (stop: number | null): { m: SceneMarker; at: Vec3 } | null => {
      const m = markerOf(st().selection), to = m && stopsOf(m.motion).find((s) => s.stop === stop)?.at;
      return m && to ? { m, at: st().markerPos(m).map((c, k) => c + to[k]) as Vec3 } : null;
    };
    const draggable = (id: string | null) => {
      const m = markerOf(id);
      return m && !m.sky && (!needsSelecting(m) || st().selection === m.id) ? m : undefined;
    };

    const drop = (m: SceneMarker) => {
      const [x, y, z] = st().markerPos(m), foot = y + footOf(m), ground = below([x, foot, z], 0, m.id);
      return ground === null ? null : Math.max(0, ground - foot);
    };
    const above = (p: Vec3) => { const ground = below(p, 0); return ground === null ? null : ground - p[1]; };
    const mine: Picker = { inside, surface, stop: stopAt, drop, above, thing: (x, y) => (inside(x, y) ? draggable(thingAt(x, y))?.id ?? null : null) };
    picker = mine;

    let grab: Grab | null = null;
    let last: PointerEvent | null = null;
    let frame = 0;
    const setOrbit = (on: boolean) => { const oc = controls as unknown as OrbitImpl | null; if (oc) oc.enabled = on; };

    /** Where along a line in the level the mouse is, in game units: along an axis, or some other way. */
    const along = (x: number, y: number, origin: Vec3, axis: 0 | 1 | 2 | Vec3) => {
      aim(x, y);
      const o = toWorld(origin), d = typeof axis === 'number' ? new THREE.Vector3().setComponent(axis, axis === 0 ? 1 : -1) : toWorld(axis).normalize();
      const w = o.clone().sub(ray.ray.origin), b = d.dot(ray.ray.direction), den = 1 - b * b;
      if (den < 1e-4) return 0;
      return ((b * ray.ray.direction.dot(w) - d.dot(w)) / den) / WORLD_SCALE;
    };

    const down = (e: PointerEvent) => {
      if (e.button !== 0 || grab || !canvas.contains(e.target as Node) || st().placing !== null || st().tool === 'land' || gizmoBusy()) return;
      const h = handleAt(e.clientX, e.clientY);
      const fresh: Grab = { from: { x: e.clientX, y: e.clientY }, started: false, way: null, offset: { x: 0, y: 0 }, gap: 0, lift: 0 };
      const s = stopAt(e.clientX, e.clientY);
      const end = endAt(e.clientX, e.clientY);
      if (s) grab = { ...fresh, stop: s };
      else if (end) {
        const m = markerOf(st().selection);
        if (!isBar(m) || !m.addId) return;
        grab = { ...fresh, end: { id: m.addId, side: end, pos: m.pos, length: m.bar.length, turn: m.bar.turn, offset: along(e.clientX, e.clientY, m.pos, barSpan(m.bar)) } };
      }
      else if (h) {
        const m = markerOf(st().selection);
        if (!m?.size || !m.addId) return;
        grab = { ...fresh, handle: { ...h, id: m.addId, pos: m.pos, size: m.size, offset: along(e.clientX, e.clientY, m.pos, h.axis) } };
      } else {
        const m = draggable(thingAt(e.clientX, e.clientY));
        if (!m) return;
        grab = { ...fresh, marker: m };
      }
      setOrbit(false); // before the camera sees the press
    };

    /** Start following the mouse in a certain way from where the thing is now. */
    const anchor = (g: Grab, way: Grab['way'], x: number, y: number) => {
      const m = markerOf(g.marker!.id)!, pos = st().markerPos(m);
      const foot = pos[1] + footOf(m);
      const ground = way === 'lift' ? null : below([pos[0], foot, pos[2]], 64, m.id);
      // Boxes keep their height: they are there to be pushed into scenery, not to climb onto it.
      g.way = way === 'lift' ? 'lift' : m.kind !== 'volume' && ground !== null && ground - foot < FOLLOWS_GROUND ? 'ground' : 'level';
      const spot: Vec3 = g.way === 'ground' ? [pos[0], ground!, pos[2]] : pos;
      g.gap = pos[1] - spot[1];
      const s = toScreen(spot);
      g.offset = { x: x - s.x, y: y - s.y };
      g.lift = -along(x, y, pos, 1);
    };

    const follow = (e: PointerEvent) => {
      const g = grab!;
      if (!g.started) {
        if (Math.hypot(e.clientX - g.from.x, e.clientY - g.from.y) < DRAG_START) return;
        g.started = true;
        canvas.style.cursor = 'grabbing';
        if (g.marker && st().selection !== g.marker.id) st().select(g.marker.id);
      }
      const { snap, gridSize } = st();
      const step = snap ? gridSize / 4 : 1;
      const q = (v: number) => Math.round(v / step) * step;
      if (g.handle) return stretch(g.handle, e, q);
      if (g.end) return lengthen(g.end, e, q);
      if (g.stop) return pull(g, g.stop, e, q);
      const way = e.shiftKey ? 'lift' : 'ground';
      if (!g.way || (g.way === 'lift') !== (way === 'lift')) anchor(g, way, g.way ? e.clientX : g.from.x, g.way ? e.clientY : g.from.y);
      const m = markerOf(g.marker!.id);
      if (!m) return;
      const pos = st().markerPos(m);
      let to: Vec3 | null = null;
      if (g.way === 'lift') to = [pos[0], q(pos[1] + along(e.clientX, e.clientY, pos, 1) + g.lift), pos[2]];
      else {
        const x = e.clientX - g.offset.x, y = e.clientY - g.offset.y;
        if (g.way === 'ground') to = surface(x, y, m.id);
        else { aim(x, y); to = onPlane(pos[1]); }
        if (!to) return;
        const at: Vec3 = [q(to[0]), to[1], q(to[2])];
        if (g.way === 'ground') {
          // The grid may have moved it up or down a slope.
          const h = below(at, 256, m.id);
          if (h !== null && Math.abs(h - at[1]) <= 256) at[1] = h;
          at[1] += g.gap;
        }
        to = at;
      }
      to = to.map((v) => Math.max(-32000, Math.min(32000, Math.round(v)))) as Vec3;
      if (to.some((v, i) => v !== pos[i])) st().dragMarker(m, to);
    };

    /** Drag a place the thing goes to: level at its height, or straight up and down. */
    const pull = (g: Grab, { stop, lift }: NonNullable<Grab['stop']>, e: PointerEvent, q: (v: number) => number) => {
      const now = stopPlace(stop), way = lift || e.shiftKey ? 'lift' : 'level';
      if (!now) return;
      if (g.way !== way) {
        const x = g.way ? e.clientX : g.from.x, y = g.way ? e.clientY : g.from.y, s = toScreen(now.at);
        g.way = way;
        g.offset = { x: x - s.x, y: y - s.y };
        g.lift = -along(x, y, now.at, 1);
      }
      let to: Vec3 | null;
      if (way === 'lift') to = [now.at[0], q(now.at[1] + along(e.clientX, e.clientY, now.at, 1) + g.lift), now.at[2]];
      else {
        aim(e.clientX - g.offset.x, e.clientY - g.offset.y);
        // The middle of a standing circle stays in the circle's plane.
        const own = now.m.motion, across = own?.how === 'circle' && own.plane !== 'flat' ? (own.plane === 'x' ? 2 : 0) : 1;
        const hit = across === 1 ? onPlane(now.at[1]) : ray.ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(new THREE.Vector3().setComponent(across, 1), toWorld(now.at)), new THREE.Vector3());
        const spot = hit instanceof THREE.Vector3 ? (hit.distanceTo(ray.ray.origin) < FAR ? toGame(hit) : null) : hit;
        to = spot && (spot.map((c, k) => (k === across ? now.at[k] : q(c))) as Vec3);
      }
      if (to) st().dragStop(now.m, stop, to.map((v) => Math.max(-32000, Math.min(32000, Math.round(v)))) as Vec3);
    };

    const stretch = (h: NonNullable<Grab['handle']>, e: PointerEvent, q: (v: number) => number) => {
      const moved = along(e.clientX, e.clientY, h.pos, h.axis) - h.offset;
      const pos = [...h.pos] as Vec3, size = [...h.size] as Vec3;
      if (h.axis === 1) size[1] = Math.max(32, Math.min(16384, h.pos[1] - q(h.pos[1] - h.size[1] + moved)));
      else {
        const k = h.axis, far = h.pos[k] - h.side * h.size[k];
        const half = Math.max(16, Math.min(16384, Math.round((h.side * (q(h.pos[k] + h.side * h.size[k] + moved) - far)) / 2)));
        size[k] = half;
        pos[k] = far + h.side * half;
      }
      st().dragBox(h.id, pos, size);
    };

    /** Drag an end of a bar; the other one stays where it is. */
    const lengthen = (b: NonNullable<Grab['end']>, e: PointerEvent, q: (v: number) => number) => {
      const moved = along(e.clientX, e.clientY, b.pos, barSpan(b)) - b.offset;
      const length = Math.max(BAR_LENGTH[0], Math.min(BAR_LENGTH[1], q(b.length + b.side * moved)));
      const was = barSpan(b), now = barSpan({ length, turn: b.turn });
      st().dragBar(b.id, b.pos.map((c, k) => c + (b.side * (now[k] - was[k])) / 2) as Vec3, length);
    };

    const run = () => {
      frame = 0;
      const e = last;
      last = null;
      if (!e) return;
      if (grab) follow(e);
      else if (canvas.contains(e.target as Node) && !e.buttons && st().placing === null && st().tool !== 'land') {
        canvas.style.cursor = !gizmoBusy() && (stopAt(e.clientX, e.clientY) || endAt(e.clientX, e.clientY) || handleAt(e.clientX, e.clientY) || draggable(thingAt(e.clientX, e.clientY))) ? 'grab' : '';
      }
    };
    const move = (e: PointerEvent) => { last = e; frame ||= requestAnimationFrame(run); };
    const finish = (keep: boolean) => {
      const g = grab;
      grab = null;
      if (!g) return;
      if (g.started) {
        st().endDrag(keep);
        gizmoDone(); // the click that follows is not meant for what is under the mouse now
        canvas.style.cursor = '';
      }
      setOrbit(true);
    };
    const up = (e: PointerEvent) => {
      if (e.button !== 0) return;
      if (grab) follow(e);
      finish(true);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !grab?.started) return;
      e.stopPropagation();
      finish(false);
    };
    const lost = () => finish(false);
    // Before anything else hears of the press, so that the camera can be told to stay.
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', lost);
    window.addEventListener('keydown', key, true);
    window.addEventListener('blur', lost);
    return () => {
      finish(false);
      if (picker === mine) picker = null;
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', lost);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('blur', lost);
    };
  }, [camera, gl, scene, controls, level]);
  return null;
}

/** How far a thing reaches below its position. */
function footOf(m: SceneMarker): number {
  if (m.kind !== 'geometry') return 0;
  const { scene, library } = useEditor.getState();
  if (!m.addId) return scene ? pieceBottom(scene, m.target.index) : 0;
  const room = m.from === undefined ? scene : library?.areaId === m.from ? library : null;
  return room && m.template !== undefined ? pieceBottom(room, m.template) : 0;
}

/** Handles on the sides and the top of the selected box: drag one to make the box larger or smaller. */
export function BoxHandles() {
  const m = useMarkers().find((x) => x.id === useEditor.getState().selection);
  useEditor((s) => s.selection);
  const placing = useEditor((s) => s.placing !== null);
  const group = useRef<THREE.Group>(null);
  useFrame(({ camera }) => {
    // The same size on screen from near and far.
    for (const c of group.current?.children ?? []) c.scale.setScalar(Math.max(0.1, camera.position.distanceTo(c.position) * 0.012));
  });
  if (!m?.addId || m.kind !== 'volume' || !m.size || placing) return null;
  const [hx, h, hz] = m.size, [x, y, z] = m.pos;
  const at: { axis: 0 | 1 | 2; side: 1 | -1; p: Vec3 }[] = [
    { axis: 1, side: -1, p: [x, y - h, z] },
    { axis: 0, side: 1, p: [x + hx, y - h / 2, z] }, { axis: 0, side: -1, p: [x - hx, y - h / 2, z] },
    { axis: 2, side: 1, p: [x, y - h / 2, z + hz] }, { axis: 2, side: -1, p: [x, y - h / 2, z - hz] },
  ];
  return (
    <group ref={group}>
      {at.map((a) => (
        <mesh key={`${a.axis}${a.side}`} position={toWorld(a.p)} renderOrder={12} userData={{ handle: { axis: a.axis, side: a.side } } satisfies MouseRole}>
          <boxGeometry args={[1, 1, 1]} />
          <meshBasicMaterial color="#ffd23f" depthTest={false} transparent />
        </mesh>
      ))}
    </group>
  );
}

function GhostPiece({ batches, at }: { batches: SceneBatch[]; at: Vec3 }) {
  const [meshes, setMeshes] = useState<THREE.Mesh[]>([]);
  useEffect(() => {
    const made = batches.map((b) => {
      const g = batchGeometry(b);
      const mat = batchMaterial(b);
      Object.assign(mat, { transparent: true, opacity: 0.7 });
      const m = new THREE.Mesh(g, mat);
      m.raycast = () => {};
      return m;
    });
    setMeshes(made);
    return () => made.forEach((m) => { m.geometry.dispose(); dropMaterial(m.material); });
  }, [batches]);
  return <group position={toWorld(at)} scale={GAME_TO_WORLD}>{meshes.map((m) => <primitive key={m.uuid} object={m} />)}</group>;
}

const NO_BATCHES: SceneBatch[] = [];

/** What is being placed, where it would go. */
export function Ghost() {
  const placing = useEditor((s) => s.placing);
  const [point, setPoint] = useState<Vec3 | null>(null);
  const piece = placingScenery(placing);
  const batches = useEditor((s) => (piece === null || s.areaId === null ? NO_BATCHES : s.pieces[pieceKey(placingFrom(s.placing) ?? s.areaId, piece)] ?? NO_BATCHES));
  const object = placingObject(placing);
  const type = useEditor((s) => (object === null ? undefined : s.game?.objectTypes.find((t) => t.id === object)));
  const scene = useEditor((s) => s.scene);
  const thing = placedThing(placing, scene, type);
  const model = useObjectModel(modelOf(thing), placingFrom(placing));
  useEditor((s) => s.edits);
  const active = placing !== null;
  useEffect(() => {
    if (!active) return;
    let frame = 0, last: PointerEvent | null = null;
    const move = (e: PointerEvent) => {
      last = e;
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        setPoint(last && picker?.inside(last.clientX, last.clientY) ? picker.surface(last.clientX, last.clientY) : null);
      });
    };
    window.addEventListener('pointermove', move);
    return () => { window.removeEventListener('pointermove', move); if (frame) cancelAnimationFrame(frame); setPoint(null); };
  }, [active]);
  if (placing === null || !point) return null;
  const at = placementAt(useEditor.getState(), placing, point);
  if (piece !== null) return <GhostPiece batches={batches} at={at} />;
  const bar = placingBar(placing);
  if (bar !== null) return <GhostPiece batches={barBatches({ ...NEW_BAR, look: bar })} at={at} />;
  if (model.length) return <ObjectModel model={model} at={at} up={type?.up} facing={facingOf(thing)} ghost />;
  const box = placingBox(placing);
  if (box !== null) {
    return (
      <mesh position={toWorld([at[0], at[1] - 128, at[2]])} raycast={() => null} renderOrder={6}>
        <boxGeometry args={[512 * WORLD_SCALE, 256 * WORLD_SCALE, 512 * WORLD_SCALE]} />
        <meshBasicMaterial color={BOX_COLOR[box]} transparent opacity={0.5} depthWrite={false} />
      </mesh>
    );
  }
  const kind = placing === 'monkey' ? 'monkey' : placingHint(placing) !== null ? 'hint' : object !== null ? 'object' : 'item';
  return (
    <group position={toWorld(at)}>
      <mesh position={[0, 0.9, 0]} raycast={() => null} renderOrder={6}>
        <octahedronGeometry args={[0.6]} />
        <meshBasicMaterial color={MARKER_STYLE[kind].color} transparent opacity={0.75} />
      </mesh>
      <mesh position={[0, 0.45, 0]} raycast={() => null}>
        <cylinderGeometry args={[0.04, 0.04, 0.9]} />
        <meshBasicMaterial color={MARKER_STYLE[kind].color} />
      </mesh>
    </group>
  );
}

let cardDragEnded = -Infinity;
/** The click that ends a drag from the library is not a click on the card. */
export const cardClicked = () => performance.now() - cardDragEnded > 100;

/** Press on a card of the library: when the mouse moves, the card's thing comes along and is placed where it is dropped. */
export function dragCard(e: ReactPointerEvent<HTMLElement>, p: Placing): void {
  if (e.button !== 0) return;
  const card = e.currentTarget, x0 = e.clientX, y0 = e.clientY;
  let chip: HTMLElement | null = null;
  const move = (ev: PointerEvent) => {
    if (!chip) {
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < DRAG_START) return;
      useEditor.getState().setPlacing(p);
      chip = card.cloneNode(true) as HTMLElement;
      chip.classList.add('drag-chip');
      document.body.append(chip);
      document.body.classList.add('dragging-card');
    }
    chip.style.transform = `translate(${ev.clientX - 48}px, ${ev.clientY - 44}px)`;
    chip.style.opacity = picker?.inside(ev.clientX, ev.clientY) ? '0' : '0.9';
  };
  const done = (ev: Event) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', done);
    window.removeEventListener('pointercancel', done);
    window.removeEventListener('blur', done);
    if (!chip) return;
    chip.remove();
    document.body.classList.remove('dragging-card');
    cardDragEnded = performance.now();
    const { clientX: x, clientY: y } = ev as PointerEvent;
    const st = useEditor.getState();
    const at = ev.type === 'pointerup' && picker?.inside(x, y) ? picker.surface(x, y) : null;
    if (at) st.placeAt(at, false);
    st.setPlacing(null);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', done);
  window.addEventListener('pointercancel', done);
  window.addEventListener('blur', done);
}
