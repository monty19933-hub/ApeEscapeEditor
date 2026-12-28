import { useEffect, useState } from 'react';
import * as THREE from 'three';
import type { AreaScene, SceneBatch } from '@shared/api';
import { batchGeometry } from './space';

/** The four ways the PS1 mixes a half-transparent polygon with what is behind it. */
const GLASS: Record<NonNullable<SceneBatch['blend']>, THREE.MeshBasicMaterialParameters> = {
  0: { opacity: 0.5 },
  1: { blending: THREE.AdditiveBlending },
  2: { blending: THREE.CustomBlending, blendEquation: THREE.ReverseSubtractEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendEquationAlpha: THREE.AddEquation, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor },
  3: { blending: THREE.AdditiveBlending, opacity: 0.25 },
};

/** Unlit, like the PS1: texel × vertex colour (colours are pre-scaled by 1/128). */
export function batchMaterial(batch: Pick<SceneBatch, 'texture' | 'textureSize' | 'blend' | 'normals'>): THREE.MeshBasicMaterial | THREE.MeshMatcapMaterial {
  const glass: THREE.MeshBasicMaterialParameters = batch.blend === undefined ? {} : { transparent: true, depthWrite: false, ...GLASS[batch.blend] };
  if (!batch.texture) return new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, ...glass });
  const [width, height] = batch.textureSize ?? [256, 256];
  const tex = new THREE.DataTexture(batch.texture, width, height, THREE.RGBAFormat);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  if (batch.normals) return new THREE.MeshMatcapMaterial({ matcap: tex, side: THREE.DoubleSide });
  return new THREE.MeshBasicMaterial({ map: tex, vertexColors: true, side: THREE.DoubleSide, alphaTest: 0.5 * (glass.opacity ?? 1), ...glass });
}

/** Frees a material of batchMaterial and its picture. */
export function dropMaterial(m: THREE.Material | THREE.Material[]): void {
  for (const x of [m].flat()) {
    if (x instanceof THREE.MeshBasicMaterial) x.map?.dispose();
    if (x instanceof THREE.MeshMatcapMaterial) x.matcap?.dispose();
    x.dispose();
  }
}

export interface PieceThumb {
  /** PNG data URL. */
  url: string;
  /** Width, height and depth in game units. */
  size: [number, number, number];
}

const W = 144, H = 96;

/** Mixes colours as in the level view. */
function pictureRenderer(): THREE.WebGLRenderer {
  const gl = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
  gl.outputColorSpace = THREE.LinearSRGBColorSpace;
  return gl;
}
/** Pictures of the scenery pieces of a room, drawn once per room. */
const cache = new WeakMap<AreaScene, Map<number, PieceThumb>>();

/** Triangles of one piece, taken out of the room's meshes. */
function pieceMeshes(scene: AreaScene, index: number): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  for (const b of scene.batches) {
    if (b.sky) continue;
    const tris: number[] = [];
    b.owners.forEach((o, t) => { if (o === index) tris.push(t); });
    if (!tris.length) continue;
    const pick = (from: Float32Array, per: number) => {
      const p = new Float32Array(tris.length * per);
      tris.forEach((t, i) => p.set(from.subarray(t * per, t * per + per), i * per));
      return p;
    };
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pick(b.positions, 9), 3));
    g.setAttribute('color', new THREE.BufferAttribute(pick(b.colors, 9), 3));
    if (b.uvs) g.setAttribute('uv', new THREE.BufferAttribute(pick(b.uvs, 6), 2));
    out.push(new THREE.Mesh(g, batchMaterial(b)));
  }
  return out;
}

/** Draws one picture after another; what `meshes` gives is thrown away afterwards. */
function drawThumbs<T>(things: T[], meshesOf: (thing: T) => THREE.Mesh[]): Map<T, PieceThumb> {
  const out = new Map<T, PieceThumb>();
  const gl = pictureRenderer();
  gl.setSize(W, H, false);
  gl.setClearColor(0, 0);
  const camera = new THREE.OrthographicCamera();
  try {
    for (const thing of things) {
      const meshes = meshesOf(thing);
      if (!meshes.length) continue;
      const room = new THREE.Scene();
      const group = new THREE.Group();
      group.add(...meshes);
      const box = new THREE.Box3().setFromObject(group);
      const size = box.getSize(new THREE.Vector3());
      group.scale.set(1, -1, -1); // as in the viewport
      room.add(group);
      const middle = box.getCenter(new THREE.Vector3()).multiply(new THREE.Vector3(1, -1, -1));
      const far = size.length() || 1;
      // Flat pieces (signs, plants) from the front, everything else from above at an angle.
      const flat = Math.min(size.x, size.z) < 0.05 * far;
      const dir = flat ? new THREE.Vector3(size.x < size.z ? 1 : 0, 0, size.x < size.z ? 0 : 1) : new THREE.Vector3(1, 0.8, 1.6).normalize();
      camera.position.copy(middle).addScaledVector(dir, far * 2);
      camera.up.set(0, 1, 0);
      camera.lookAt(middle);
      camera.updateMatrixWorld();
      // As large as the picture allows: the outline as the camera sees it, not the box around it.
      const seen = new THREE.Box3();
      const p = new THREE.Vector3();
      for (const m of meshes) {
        const at = m.geometry.getAttribute('position');
        for (let i = 0; i < at.count; i++) seen.expandByPoint(p.fromBufferAttribute(at, i).multiply(new THREE.Vector3(1, -1, -1)).applyMatrix4(camera.matrixWorldInverse));
      }
      const mid = seen.getCenter(new THREE.Vector3()), view = seen.getSize(new THREE.Vector3());
      const half = Math.max(view.x / W, view.y / H) / 2 * 1.04;
      Object.assign(camera, { left: mid.x - W * half, right: mid.x + W * half, top: mid.y + H * half, bottom: mid.y - H * half, near: 0.1, far: far * 4 });
      camera.updateProjectionMatrix();
      gl.render(room, camera);
      out.set(thing, { url: gl.domElement.toDataURL(), size: [size.x, size.y, size.z] });
      for (const m of meshes) {
        m.geometry.dispose();
        dropMaterial(m.material);
      }
    }
  } finally {
    gl.dispose();
    gl.forceContextLoss();
  }
  return out;
}

const NONE = new Map<number, PieceThumb>();

/** Pictures for the given pieces; empty until they are drawn. */
export function usePieceThumbs(scene: AreaScene | null, indices: number[]): Map<number, PieceThumb> {
  const [, redraw] = useState(0);
  const have = scene ? cache.get(scene) : undefined;
  useEffect(() => {
    if (!scene || have || !indices.length) return;
    const t = setTimeout(() => {
      try { cache.set(scene, drawThumbs(indices, (i) => pieceMeshes(scene, i))); } catch { cache.set(scene, NONE); }
      redraw((n) => n + 1);
    }, 30);
    return () => clearTimeout(t);
  }, [scene, have, indices]);
  return have ?? NONE;
}

const models = new WeakMap<SceneBatch[], string>();
const waiting = new Map<SceneBatch[], Set<() => void>>();
let timer = 0;

/** Pictures of objects are drawn together: a browser window has few places for a renderer. */
function drawModels() {
  timer = 0;
  const todo = [...waiting];
  waiting.clear();
  try {
    const done = drawThumbs(todo.map(([m]) => m), (m) => m.map((b) => new THREE.Mesh(batchGeometry(b), batchMaterial(b))));
    todo.forEach(([m]) => models.set(m, done.get(m)?.url ?? ''));
  } catch { todo.forEach(([m]) => models.set(m, '')); }
  todo.forEach(([, tell]) => tell.forEach((f) => f()));
}

/** A picture of an object or enemy; undefined until it is drawn. */
export function useModelThumb(model: SceneBatch[]): string | undefined {
  const [, redraw] = useState(0);
  useEffect(() => {
    if (!model.length || models.has(model)) return;
    const tell = () => redraw((n) => n + 1);
    waiting.set(model, (waiting.get(model) ?? new Set()).add(tell));
    timer ||= window.setTimeout(drawModels, 60);
    return () => { waiting.get(model)?.delete(tell); };
  }, [model]);
  return models.get(model) || undefined;
}

const skies = new Map<number, string>();

/** Looks at a sky from its middle, slightly upwards. */
function drawSky(batches: SceneBatch[]): string {
  const gl = pictureRenderer();
  const made: THREE.Mesh[] = [];
  try {
    gl.setSize(W * 2, H * 2, false);
    gl.setClearColor(0, 0);
    const group = new THREE.Group();
    batches.forEach((b, i) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(b.positions, 3));
      g.setAttribute('color', new THREE.BufferAttribute(b.colors, 3));
      if (b.uvs) g.setAttribute('uv', new THREE.BufferAttribute(b.uvs, 2));
      const m = new THREE.Mesh(g, batchMaterial(b));
      m.renderOrder = i;
      made.push(m);
      group.add(m);
    });
    group.scale.set(1, -1, -1);
    const room = new THREE.Scene();
    room.add(group);
    const box = new THREE.Box3().setFromObject(group), size = box.getSize(new THREE.Vector3()), middle = box.getCenter(new THREE.Vector3());
    const camera = new THREE.PerspectiveCamera(60, W / H, size.length() / 10000, size.length() * 2);
    camera.position.set(middle.x, box.min.y + size.y * 0.25, middle.z);
    camera.lookAt(middle.x, box.min.y + size.y * 0.42, middle.z - size.z / 2);
    gl.render(room, camera);
    return gl.domElement.toDataURL();
  } finally {
    for (const m of made) { m.geometry.dispose(); dropMaterial(m.material); }
    gl.dispose();
    gl.forceContextLoss();
  }
}

/** A picture of a room's sky; null until it is drawn. */
export function useSkyThumb(areaId: number | null): string | null {
  const [, redraw] = useState(0);
  useEffect(() => {
    if (areaId === null || skies.has(areaId)) return;
    let live = true;
    window.aee.skyPreview(areaId).then((b) => {
      try { skies.set(areaId, drawSky(b)); } catch { return; }
      if (live) redraw((n) => n + 1);
    }, () => {});
    return () => { live = false; };
  }, [areaId]);
  return areaId === null ? null : skies.get(areaId) ?? null;
}
