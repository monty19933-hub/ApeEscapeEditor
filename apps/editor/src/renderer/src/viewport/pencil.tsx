/** Drawing the hills, walls and water of new land with the mouse. */
import { useEffect, useMemo, useRef } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { OrbitControls as OrbitImpl } from 'three-stdlib';
import { type LandStroke, type LandTool, brushed, drawLand, landPlace } from '@aee/core/src/land/draw';
import { groundAt } from '@aee/core/src/land/furnish';
import { CELL, DIRS, Kind, type LandPlan, STEP, corners, packPlan, unpackPlan } from '@aee/core/src/land/plan';
import { raceCourse } from '@aee/core/src/land/race';
import { pitfalls } from '@aee/core/src/land/shape';
import { themeLook } from '@aee/core/src/land/themes';
import type { LandEdit as CoreLand } from '@aee/core/src/land/build';
import type { AreaScene } from '@shared/api';
import { landIn, useEditor } from '../state/store';
import { WORLD_SCALE, gizmoDone, toGame } from './space';

/** Widest pencil, in squares. */
export const WIDEST = 8;

/** Height one sees at a point (units, upwards), for finding the square under the mouse. */
function heightAt(p: LandPlan, gx: number, gz: number): number | undefined {
  const x = Math.floor((gx + p.w * 256) / CELL), z = Math.floor((gz + p.h * 256) / CELL), i = z * p.w + x;
  if (x < 0 || z < 0 || x >= p.w || z >= p.h) return undefined;
  switch (p.kind[i]) {
    case Kind.rim: case Kind.cave: return p.top[i] * STEP * 0.8;
    case Kind.empty: return 1024;
    case Kind.liquid: case Kind.fence: return p.liquid;
    case Kind.ramp: return p.top[i] * STEP - 128;
    default: return groundAt(p, gx, gz);
  }
}
/** Heights of what one sees of a square at its corners. */
function seen(p: LandPlan, x: number, z: number): number[] {
  const i = z * p.w + x, k = p.kind[i];
  if (x < 0 || z < 0 || x >= p.w || z >= p.h) return [0, 0, 0, 0];
  if (k === Kind.empty) return [300, 300, 300, 300];
  if (k === Kind.liquid || k === Kind.fence) return Array(4).fill(p.liquid);
  if (k === Kind.bridge) return Array(4).fill(p.top[i] * STEP);
  return k === Kind.rim || k === Kind.cave ? Array(4).fill(p.top[i] * STEP * 0.8) : corners(p, x, z);
}

const COLOUR = { up: '#9fe070', down: '#ffb45c', same: '#cfe38a', water: '#43a8ff', lava: '#ff7a2a', rock: '#9a8f78', pit: '#1a0f26', wood: '#d29a58', way: '#ecd08a' };
const colour = (before: LandPlan, after: LandPlan, i: number, tool: LandTool, lava: boolean): string => {
  const k = after.kind[i], x = i % after.w, z = Math.floor(i / after.w);
  if (k === Kind.liquid) return lava ? COLOUR.lava : COLOUR.water;
  if (k === Kind.empty) return COLOUR.pit;
  if (k === Kind.rim) return COLOUR.rock;
  if (k === Kind.bridge || k === Kind.ramp) return COLOUR.wood;
  if (tool === 'paint') return COLOUR.way;
  const d = seen(after, x, z).reduce((s, y) => s + y, 0) - seen(before, x, z).reduce((s, y) => s + y, 0);
  return d > 40 ? COLOUR.up : d < -40 ? COLOUR.down : COLOUR.same;
};
const EDGES = [[2, 3], [0, 2], [0, 1], [1, 3]] as const;

/** What a stroke will look like: the changed squares as plain shapes. */
function preview(before: LandPlan, after: LandPlan, cells: readonly number[], tool: LandTool, lava: boolean): THREE.BufferGeometry {
  const pos: number[] = [], col: number[] = [], c = new THREE.Color(), at = (x: number, z: number, y: number, m: number) => [(x + (m & 1)) * 2 - after.w, y * WORLD_SCALE, -((z + (m >> 1)) * 2 - after.h)];
  const quad = (q: number[][], light: number) => { for (const k of [0, 1, 2, 1, 3, 2]) { pos.push(...q[k]); col.push(c.r * light, c.g * light, c.b * light); } };
  for (const i of cells) {
    const x = i % after.w, z = Math.floor(i / after.w), mine = seen(after, x, z);
    c.set(colour(before, after, i, tool, lava));
    quad(mine.map((y, m) => at(x, z, y, m)), (x + z) & 1 ? 1 : 0.93);
    DIRS.forEach(([dx, dz], dir) => {
      const other = seen(after, x + dx, z + dz), [a, b] = EDGES[dir], [s, t] = EDGES[(dir + 2) & 3];
      if (Math.abs(mine[a] - other[s]) < 8 && Math.abs(mine[b] - other[t]) < 8) return;
      quad([at(x, z, mine[a], a), at(x, z, mine[b], b), at(x, z, other[s], a), at(x, z, other[t], b)], dx ? 0.7 : 0.58);
    });
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}
/** Outlines of the squares under the pencil; red where nothing can be drawn. `edge`: a colour for all of them. */
function outline(p: LandPlan, cells: [number, number][], locked: Uint8Array | null, edge?: [number, number, number]): THREE.BufferGeometry {
  const pos: number[] = [], col: number[] = [], set = new Set(cells.map(([x, z]) => z * p.w + x));
  for (const [x, z] of cells) {
    const no = locked?.[z * p.w + x], ys = seen(p, x, z).map((y) => (p.kind[z * p.w + x] === Kind.empty ? 1024 : y) + 24), at = (m: number) => [(x + (m & 1)) * 2 - p.w, ys[m] * WORLD_SCALE, -((z + (m >> 1)) * 2 - p.h)];
    DIRS.forEach(([dx, dz], dir) => {
      const inner = set.has((z + dz) * p.w + x + dx), [a, b] = EDGES[dir];
      pos.push(...at(a), ...at(b));
      if (edge && inner) return void pos.splice(-6);
      const c = edge ?? (no ? [1, 0.3, 0.35] : inner ? [0.62, 0.54, 0.3] : [1, 0.86, 0.3]);
      col.push(...c, ...c);
    });
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

/** A race against Jake: his way as a line, and the finish as chequered ground. */
export function RaceTrack() {
  const land = useEditor((s) => landIn(s.edits, s.areaId)) as CoreLand | undefined;
  const parts = useMemo(() => {
    if (!land?.finish) return null;
    const plan = unpackPlan(land.plan), { pos: [fx, fy, fz], half } = land.finish, start = land.starts.find((q) => q.index === 0) ?? land.starts[0], course = raceCourse(plan, start, land.finish);
    const world = (x: number, y: number, z: number) => [x * WORLD_SCALE, -y * WORLD_SCALE, -z * WORLD_SCALE];
    const pos: number[] = [], col: number[] = [], side = 128;
    for (let x = -half[0]; x < half[0]; x += side) for (let z = -half[1]; z < half[1]; z += side) {
      const c = (Math.round((x + z) / side) & 1) ? 1 : 0.08, q = [[x, z], [x + side, z], [x, z + side], [x + side, z + side]].map(([u, v]) => world(fx + u, fy - 20, fz + v));
      for (const k of [0, 1, 2, 1, 3, 2]) { pos.push(...q[k]); col.push(c, c, c); }
    }
    const goal = new THREE.BufferGeometry();
    goal.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    goal.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    const finish = new THREE.Mesh(goal, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, transparent: true, opacity: 0.8, depthWrite: false }));
    // A dashed band along his way; the last point is only where he waits.
    const band: number[] = [], way = course?.points.slice(0, -1) ?? [], DASH = 420, WIDE = 56;
    for (let i = 1; i < way.length; i++) {
      const [a, b] = [way[i - 1], way[i]], far = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1, n = Math.max(1, Math.round(far / DASH)), [ux, uz] = [((b[0] - a[0]) / far) * WIDE, ((b[2] - a[2]) / far) * WIDE];
      for (let k = 0; k < n; k++) {
        const at = (t: number, m: number) => world(a[0] + (b[0] - a[0]) * t - uz * m, a[1] + (b[1] - a[1]) * t - 60, a[2] + (b[2] - a[2]) * t + ux * m), q = [at(k / n, -1), at((k + 0.62) / n, -1), at(k / n, 1), at((k + 0.62) / n, 1)];
        for (const v of [0, 1, 2, 1, 3, 2]) band.push(...q[v]);
      }
    }
    const line = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(band, 3)), new THREE.MeshBasicMaterial({ color: '#ffd23f', side: THREE.DoubleSide, depthTest: false, transparent: true, opacity: 0.75 }));
    line.renderOrder = 19;
    for (const m of [finish, line]) m.raycast = () => {};
    return { finish, line };
  }, [land]);
  useEffect(() => () => { if (parts) for (const m of Object.values(parts)) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } }, [parts]);
  return parts && <><primitive object={parts.finish} /><primitive object={parts.line} /></>;
}

/** Squares one falls or swims into and does not get out of again. */
function trapsIn(land: ReturnType<typeof landIn>): [number, number][] {
  if (!land) return [];
  const plan = unpackPlan(land.plan);
  return [...new Map(pitfalls(plan, landPlace(land as CoreLand, plan).start).map(({ cell }) => [cell.join(), cell])).values()];
}

export function LandPencil({ scene }: { scene: AreaScene }) {
  const { camera, gl, controls } = useThree();
  const land = useEditor((s) => landIn(s.edits, s.areaId)), on = useEditor((s) => s.tool === 'land');
  const tool = useEditor((s) => s.landTool), size = useEditor((s) => s.landSize);
  const plan = useMemo(() => (land ? unpackPlan(land.plan) : null), [land?.plan]); // eslint-disable-line react-hooks/exhaustive-deps
  const place = useMemo(() => (land && plan ? landPlace(land as CoreLand, plan) : null), [land, plan]);
  /** The stroke being drawn, the last one until its real look is there, and the pencil itself. */
  const parts = useMemo(() => {
    const solid = () => {
      const m = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, transparent: true, opacity: 0.92 }));
      m.renderOrder = 20;
      // Seen through everything, but right in itself.
      m.onBeforeRender = (r) => r.clearDepth();
      return m;
    };
    const pen = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true }));
    pen.renderOrder = 21;
    const traps = new THREE.LineSegments(new THREE.BufferGeometry(), pen.material.clone());
    traps.renderOrder = 19;
    const all = { waiting: solid(), live: solid(), pen, traps };
    for (const m of Object.values(all)) { m.raycast = () => {}; m.visible = false; m.frustumCulled = false; }
    return all;
  }, []);
  const show = (m: THREE.Mesh | THREE.LineSegments, g: THREE.BufferGeometry | null) => { m.geometry.dispose(); m.geometry = g ?? new THREE.BufferGeometry(); m.visible = !!g; };
  const sent = useRef<string | null>(null);
  useEffect(() => { show(parts.waiting, null); sent.current = null; }, [scene]); // eslint-disable-line react-hooks/exhaustive-deps
  // For the interface tests: what is on screen, and strokes at exact places.
  const shown = useRef<string | undefined>(undefined);
  useEffect(() => { shown.current = landIn(useEditor.getState().edits, scene.areaId)?.plan; }, [scene]);
  useEffect(() => {
    (window as unknown as Record<string, unknown>).__land = {
      shown: () => shown.current,
      cell: (x: number, z: number) => plan && [(x + plan.w * 256) / CELL, (z + plan.h * 256) / CELL],
      kinds: () => { const n = { ground: 0, liquid: 0, empty: 0, block: 0, rim: 0, ramp: 0, bridge: 0, fence: 0, cave: 0 }; plan?.kind.forEach((k) => { n[Object.keys(n)[k] as keyof typeof n]++; }); return n; },
      stroke: (s: LandStroke) => { const r = plan && place && drawLand(plan, s, place); if (r?.changed.length) useEditor.getState().drawLand(plan!, r.plan); return r?.refused ?? null; },
    };
  }, [plan, place]);
  useEffect(() => { if (sent.current !== null && sent.current !== land?.plan) { show(parts.waiting, null); sent.current = null; } }, [land]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => Object.values(parts).forEach((m) => { m.geometry.dispose(); (m.material as THREE.Material).dispose(); }), [parts]);
  useEffect(() => { if (on && !land) useEditor.getState().setTool('select'); }, [on, land]);
  useEffect(() => {
    const cells = on ? trapsIn(land) : [];
    show(parts.traps, cells.length && plan ? outline(plan, cells, null, [1, 0.45, 0.15]) : null);
  }, [on, land, plan, parts]);

  useEffect(() => {
    if (!on || !plan || !place || !land) return;
    const canvas = gl.domElement, ray = new THREE.Raycaster(), lava = !!themeLook(land.theme).liquid?.harm;
    const over = (e: MouseEvent) => canvas.contains(e.target as Node);
    /** Where the mouse is on the land, in squares. */
    const spot = (e: MouseEvent): [number, number] | null => {
      const r = canvas.getBoundingClientRect();
      camera.updateMatrixWorld();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - r.x) / r.width) * 2 - 1, 1 - ((e.clientY - r.y) / r.height) * 2), camera as THREE.PerspectiveCamera);
      const o = toGame(ray.ray.origin), d = ray.ray.direction, step = 40;
      for (let t = 0; t < CELL * 160; t += step) {
        const x = o[0] + d.x * t, y = -o[1] + d.y * t, z = o[2] - d.z * t, h = heightAt(plan, x, z);
        if (h !== undefined && y <= h) return [(x + plan.w * 256) / CELL, (z + plan.h * 256) / CELL];
        if (y < -2000 && d.y < 0) break;
      }
      return null;
    };
    let path: [number, number][] | null = null, last: PointerEvent | null = null, frame = 0;
    const result = () => drawLand(plan, { tool, size, path: path! }, place);
    const run = () => {
      frame = 0;
      if (!last) return;
      const at = over(last) || path ? spot(last) : null;
      canvas.style.cursor = at ? 'crosshair' : '';
      if (path && at && Math.hypot(at[0] - path[path.length - 1][0], at[1] - path[path.length - 1][1]) > 0.12) path.push(at);
      show(parts.pen, at ? outline(plan, tool === 'bridge' && path ? brushed(plan, { path: [path[0], at], size: Math.min(3, size) }) : brushed(plan, { path: [at], size }), place.locked) : null);
      if (path) { const r = result(); show(parts.live, r.changed.length ? preview(plan, r.plan, r.changed, tool, lava) : null); }
    };
    const move = (e: PointerEvent) => { last = e; frame ||= requestAnimationFrame(run); };
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || e.altKey || !over(e)) return;
      const at = spot(e);
      if (!at) return; // beside the land the mouse turns the view
      e.stopPropagation();
      path = [at];
      move(e);
    };
    const end = (keep: boolean) => {
      if (!path) return;
      const r = result();
      path = null;
      show(parts.live, null);
      gizmoDone(); // the click that follows is not meant for what is under the mouse
      if (!keep) return;
      if (r.refused) return useEditor.getState().notify(r.refused, false);
      if (!r.changed.length) return;
      show(parts.waiting, preview(plan, r.plan, r.changed, tool, lava));
      sent.current = packPlan(r.plan);
      useEditor.getState().drawLand(plan, r.plan);
    };
    const up = (e: PointerEvent) => { if (e.button === 0 && path) { last = e; run(); end(true); } };
    const click = (e: MouseEvent) => { if (over(e)) e.stopPropagation(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && path) { e.stopPropagation(); end(false); } };
    const lost = () => end(false), oc = controls as unknown as OrbitImpl | null;
    if (oc) oc.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', lost);
    window.addEventListener('click', click, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('blur', lost);
    return () => {
      path = null;
      if (frame) cancelAnimationFrame(frame);
      show(parts.live, null);
      show(parts.pen, null);
      canvas.style.cursor = '';
      if (oc) oc.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', lost);
      window.removeEventListener('click', click, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('blur', lost);
    };
  }, [on, plan, place, land, tool, size, camera, gl, controls, parts]);
  return <><primitive object={parts.waiting} /><primitive object={parts.live} /><primitive object={parts.traps} /><primitive object={parts.pen} /></>;
}

const TOOLS: { key: LandTool; icon: string; name: string; how: string }[] = [
  { key: 'raise', icon: '⬆️', name: 'Raise', how: 'Drag to lift the land one step. Begin on it again for the next step.' },
  { key: 'lower', icon: '⬇️', name: 'Lower', how: 'Drag to lower the land one step. Below the lowest step is water, if the style has any.' },
  { key: 'level', icon: '⏹️', name: 'Level', how: 'Everything you drag over gets as high as the place where you begin.' },
  { key: 'hill', icon: '⛰️', name: 'Hill', how: 'Soft hills without walls. Draw over them again to make them higher.' },
  { key: 'dip', icon: '🥣', name: 'Dip', how: 'Soft hollows without walls.' },
  { key: 'smooth', icon: '〰️', name: 'Smooth', how: 'Turns walls into slopes and evens out hills.' },
  { key: 'slope', icon: '📐', name: 'Slope', how: 'Click at the foot of a wall: a slope leads up to its top.' },
  { key: 'bridge', icon: '🌉', name: 'Bridge', how: 'Drag from one side to the other, over water, a pit or lower land.' },
  { key: 'water', icon: '💧', name: 'Water', how: 'Drag to flood the land. The other tools turn it into land again.' },
  { key: 'pit', icon: '🕳️', name: 'Pit', how: 'Nothing is there: whoever goes in falls and loses a life.' },
  { key: 'rock', icon: '🪨', name: 'Rock', how: 'High rock that nobody gets over.' },
  { key: 'paint', icon: '🖌️', name: 'Path', how: 'Paints ways with the other ground. Begin on a way to take it off.' },
];

/** What to draw with, above the level. */
export function LandBar() {
  const on = useEditor((s) => s.tool === 'land'), land = useEditor((s) => landIn(s.edits, s.areaId)), theme = land?.theme;
  const trap = useMemo(() => (on ? trapsIn(land).length > 0 : false), [on, land]);
  const tool = useEditor((s) => s.landTool), size = useEditor((s) => s.landSize), set = useEditor((s) => s.setPencil), leave = useEditor((s) => s.setTool);
  if (!on || !theme) return null;
  const { liquid } = themeLook(theme), lava = liquid?.harm;
  const tools = TOOLS.map((t) => (t.key === 'water' && lava ? { ...t, icon: '🌋', name: 'Lava', how: 'Drag to flood the land with something hot. The other tools turn it into land again.' } : t));
  return (
    <div className="land-bar" role="toolbar" aria-label="Drawing land">
      <div className="land-tools">
        {tools.map((t) => (
          <button key={t.key} className={`land-tool ${tool === t.key ? 'on' : ''}`} aria-pressed={tool === t.key} disabled={t.key === 'water' && !liquid} title={t.key === 'water' && !liquid ? 'This style has no water' : t.how} onClick={() => set({ tool: t.key })}>
            <span>{t.icon}</span>{t.name}
          </button>
        ))}
      </div>
      <div className="land-how">
        <label>Width <input type="range" min={1} max={WIDEST} value={size} aria-label="Width of the pencil" onChange={(e) => set({ size: Number(e.target.value) })} /> {size}</label>
        <span>{tools.find((t) => t.key === tool)!.how}</span>
        <button className="small-btn" onClick={() => leave('select')}>Done</button>
      </div>
      {trap && <div className="land-trap" role="status">⚠️ Whoever falls in where the orange lines are does not get out again. A low bank, a slope or steps one high would help.</div>}
    </div>
  );
}
