/**
 * Turn a parsed Level (+ VRAM) into renderable triangle batches.
 * Positions stay in game units (Y down); the viewer applies scale/flip.
 */
import { Level, Poly, isSkyType, turnedPoint, Vec3 } from './level.js';
import { Vram } from './texturePack.js';
import { TERRAIN_TPAGE, forEachTerrainTri } from './terrain.js';

export interface MeshBatch {
  /** 'tpage:clut' for textured batches, 'flat' for colour-only, 'terrain[:clut]' for the ground. */
  key: string;
  positions: Float32Array;
  colors: Float32Array;
  uvs?: Float32Array;
  /** Instance index per triangle (-1 = terrain). */
  owners: Int32Array;
  page?: { tpage: number; clut: number; rgba: Uint8Array; semiTransparent: boolean };
  sky: boolean;
  /** Half transparent (objects only). With a picture, the alpha in it says where. */
  semi?: boolean;
}

class Builder {
  pos: number[] = [];
  col: number[] = [];
  uv: number[] = [];
  owners: number[] = [];
  tri(p: Vec3[], c: [number, number, number][], owner: number, uv?: [number, number][]) {
    for (let k = 0; k < 3; k++) {
      this.pos.push(p[k][0], p[k][1], p[k][2]);
      this.col.push(c[k][0], c[k][1], c[k][2]);
      if (uv) this.uv.push((uv[k][0] + 0.5) / 256, (uv[k][1] + 0.5) / 256);
    }
    this.owners.push(owner);
  }
}

export interface LevelMeshOptions {
  sky?: boolean;
  /** Only these instances (and no terrain), positioned at the origin: a preview of one piece. */
  only?: number;
  /** Only the ground (a preview of a flattened room). */
  terrainOnly?: boolean;
}

/** Collects triangles by the picture they use. */
class Meshes {
  private readonly builders = new Map<string, { b: Builder; tpage?: number; clut?: number; sky: boolean; semi: boolean }>();
  /** `glass`: show half-transparent polygons as such. */
  constructor(private readonly vram?: Vram, private readonly glass = false) {}

  get(name: string, sky: boolean, tpage?: number, clut?: number, semi = false): Builder {
    const key = semi ? `${name}:semi` : name;
    let e = this.builders.get(key);
    if (!e) this.builders.set(key, (e = { b: new Builder(), tpage, clut, sky, semi }));
    return e.b;
  }

  polys(polys: Poly[], points: Vec3[], colors: [number, number, number][], owner: number, sky: boolean): void {
    for (const p of polys) {
      if (p.v.some((i) => i >= points.length)) continue;
      const textured = !!(p.code & 4) && this.vram && p.tpage !== undefined;
      // Textured PS1 polys modulate texels by colour/128; untextured use colour/255.
      const scale = textured ? 1 / 128 : 1 / 255;
      // Without the shading bit (0x10) the whole polygon has its first colour; the other fields are unused.
      const cols = p.c.map((own) => {
        const c = colors[p.code & 0x10 ? own : p.c[0]] ?? [128, 128, 128];
        return [c[0] * scale, c[1] * scale, c[2] * scale] as [number, number, number];
      });
      const b = textured
        ? this.get(`${sky ? 'sky:' : ''}${p.tpage}:${p.clut}`, sky, p.tpage, p.clut, this.glass && p.semi)
        : this.get(sky ? 'sky:flat' : 'flat', sky, undefined, undefined, this.glass && p.semi);
      for (const t of p.v.length === 4 ? [[0, 1, 2], [1, 3, 2]] : [[0, 1, 2]]) {
        b.tri(t.map((k) => points[p.v[k]]), t.map((k) => cols[k]), owner, textured ? t.map((k) => p.uv![k]) : undefined);
      }
    }
  }

  done(): MeshBatch[] {
    const out: MeshBatch[] = [];
    for (const [key, e] of this.builders) {
      if (!e.b.owners.length) continue;
      const batch: MeshBatch = {
        key,
        positions: new Float32Array(e.b.pos),
        colors: new Float32Array(e.b.col),
        owners: new Int32Array(e.b.owners),
        sky: e.sky,
        ...(e.semi ? { semi: true } : {}),
      };
      if (e.tpage !== undefined && this.vram) {
        batch.uvs = new Float32Array(e.b.uv);
        batch.page = { tpage: e.tpage, clut: e.clut!, rgba: this.vram.decodePage(e.tpage, e.clut!, e.semi), semiTransparent: e.semi };
      }
      out.push(batch);
    }
    return out;
  }
}

/** Polygons with their points in place as triangles. */
export function meshOf(polys: Poly[], points: Vec3[], colors: [number, number, number][], vram?: Vram): MeshBatch[] {
  const m = new Meshes(vram, true);
  m.polys(polys, points, colors, 0, false);
  return m.done();
}

export function buildLevelMesh(level: Level, vram?: Vram, opts: LevelMeshOptions = {}): MeshBatch[] {
  const meshes = new Meshes(vram);
  for (const ins of opts.terrainOnly ? [] : level.instances) {
    if (opts.only !== undefined && ins.index !== opts.only) continue;
    const m = level.models[ins.model];
    if (!m) continue;
    const sky = isSkyType(m.renderType);
    if (sky && !opts.sky) continue;
    const at = opts.only === undefined ? ins.pos : [0, 0, 0];
    const points = m.verts.map((v) => {
      const r = turnedPoint(v, m.renderType, ins.param);
      return [r[0] + at[0], r[1] + at[1], r[2] + at[2]] as Vec3;
    });
    meshes.polys(m.polys, points, m.colors, ins.index, sky);
  }

  const t = level.terrain;
  if (t && t.drawn && opts.only === undefined) {
    forEachTerrainTri(t, (tri) => {
      const textured = !!vram && tri.clut !== undefined;
      const scale = textured ? 1 / 128 : 1 / 255;
      const cols = tri.c.map((ci) => {
        const c = t.colors[ci] ?? [128, 128, 128];
        return [c[0] * scale, c[1] * scale, c[2] * scale] as [number, number, number];
      });
      const b = textured ? meshes.get(`terrain:${tri.clut}`, false, TERRAIN_TPAGE, tri.clut) : meshes.get('terrain', false);
      b.tri(tri.v, cols, -1, textured ? tri.uv : undefined);
    });
  }

  return meshes.done();
}
