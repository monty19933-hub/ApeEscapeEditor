import { Terrain, Vec3 } from './level.js';

/** Terrain textures all live on one 4-bit page; each 64x64 tile has its own palette. */
export const TERRAIN_TPAGE = 0x18;

/** In a cell word: no ground here, but for the triangles that bits 12–14 name. */
export const HOLE = 0x800;
/** Which of a cell's triangles (north, east, west, south) a cell with the hole bit keeps, for bits 12–14 (0x80043400). */
const KEPT: readonly (readonly number[])[] = [[], [0, 2], [0, 1], [1, 3], [2, 3], [], [], []];
/** Whether one can stand on a cell at (u, w), both −1…1 from its middle. Whether it is drawn does not matter to the game. */
export function hasGround(word: number, u: number, w: number): boolean {
  return !(word & HOLE) || KEPT[(word >>> 12) & 7].includes((u < w ? 2 : 0) | (-u < w ? 1 : 0));
}

/** Tile UVs of a cell's two quads for each of the 8 orientations (EXE table 0x800AEFE0). */
const T = 63, M = 31;
const QUAD_UV: [number, number][][][] = [
  [
    [[0, T], [0, 0], [M, M], [T, 0]], [[T, T], [0, T], [M, M], [0, 0]],
    [[T, 0], [T, T], [M, M], [0, T]], [[0, 0], [T, 0], [M, M], [T, T]],
    [[T, T], [T, 0], [M, M], [0, 0]], [[0, T], [T, T], [M, M], [T, 0]],
    [[0, 0], [0, T], [M, M], [T, T]], [[T, 0], [0, 0], [M, M], [0, T]],
  ],
  [
    [[0, T], [M, M], [T, T], [T, 0]], [[T, T], [M, M], [T, 0], [0, 0]],
    [[T, 0], [M, M], [0, 0], [0, T]], [[0, 0], [M, M], [0, T], [T, T]],
    [[T, T], [M, M], [0, T], [0, 0]], [[0, T], [M, M], [0, 0], [T, 0]],
    [[0, 0], [M, M], [T, 0], [T, T]], [[T, 0], [M, M], [T, T], [0, T]],
  ],
];

/** Corner of the picture (bit 0: right, bit 1: bottom) that the cell's corners (0,0), (1,0), (0,1), (1,1) get, for one of the 8 orientations. */
export function tileCorners(turn: number): [number, number, number, number] {
  const at = ([u, v]: [number, number]) => (u ? 1 : 0) | (v ? 2 : 0), [a, b] = [QUAD_UV[0][turn], QUAD_UV[1][turn]];
  return [at(a[0]), at(b[2]), at(a[1]), at(a[3])];
}

export interface TerrainTri {
  cell: number;
  v: [Vec3, Vec3, Vec3];
  /** Colour index of each corner. */
  c: [number, number, number];
  /** Texture of the cell; absent for plain coloured ground. */
  clut?: number;
  uv?: [number, number][];
}

/**
 * Ground triangles as the game draws them up close (0x80043A8C, `0x8004415C…`): each
 * drawn cell (word bit 0) is two quads, (c00, c01, centre, c11) and (c00, centre, c10, c11),
 * with a colour per quad corner. Bit 1 = textured, bits 3–6 = tile, bits 7–9 = orientation.
 */
export function forEachTerrainTri(t: Terrain, cb: (tri: TerrainTri) => void): void {
  const nc = (t.w + 1) * (t.h + 1);
  const H = t.heights;
  for (let j = 0; j < t.h; j++) {
    for (let i = 0; i < t.w; i++) {
      const cell = j * t.w + i;
      const word = t.cells[cell];
      if (!(word & 1)) continue;
      const corner = (di: number, dj: number): Vec3 => [t.origin[0] + (i + di) * 512, H[(j + dj) * (t.w + 1) + i + di], t.origin[1] + (j + dj) * 512];
      const c00 = corner(0, 0), c10 = corner(1, 0), c01 = corner(0, 1), c11 = corner(1, 1);
      const mid: Vec3 = [t.origin[0] + i * 512 + 256, H[nc + cell], t.origin[1] + j * 512 + 256];
      const tile = (word >>> 3) & 15, turn = (word >>> 7) & 7;
      const textured = (word & 2) !== 0;
      [[c00, c01, mid, c11], [c00, mid, c10, c11]].forEach((q, k) => {
        const uv = textured ? QUAD_UV[k][turn].map(([u, w]) => [u + (tile & 3) * 64, w + (tile >> 2) * 64] as [number, number]) : undefined;
        for (const [a, b, c] of [[0, 1, 2], [1, 3, 2]]) {
          const col = (n: number) => t.cellColors[cell * 8 + k * 4 + n];
          cb({
            cell, v: [q[a], q[b], q[c]], c: [col(a), col(b), col(c)],
            ...(uv ? { clut: ((tile + 0xf0) << 6) | 0x37, uv: [uv[a], uv[b], uv[c]] } : {}),
          });
        }
      });
    }
  }
}
