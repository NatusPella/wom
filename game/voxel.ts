// Pure voxel primitives: grid storage, deterministic terrain generation and
// mesh generation with visible-face culling.
//
// No THREE, no DOM, no clock and no Math.random: the same seed and inputs
// always produce the same grid and the same geometry. A block at (bx, by, bz)
// fills [bx, bx+1] x [by, by+1] x [bz, bz+1]; +Y is up.

import type { GeometryData } from '../contracts/world-provider.ts';

/** Default world size in blocks along x, y and z. */
export const WORLD_SX = 24;
export const WORLD_SY = 12;
export const WORLD_SZ = 24;

/** Dense 3D block grid. 1 = solid, 0 = air. */
export interface VoxelGrid {
  /** Size in blocks along x. */
  readonly sx: number;
  /** Size in blocks along y. */
  readonly sy: number;
  /** Size in blocks along z. */
  readonly sz: number;
  /** Block data, index = (bz * sy + by) * sx + bx. */
  readonly data: Uint8Array;
}

/** One quad of a solid block, with CCW corner order seen from outside. */
interface BlockFace {
  readonly normal: readonly [number, number, number];
  readonly corners: ReadonlyArray<readonly [number, number, number]>;
  /** Neighbour offset along the face normal. */
  readonly offset: readonly [number, number, number];
}

// Corners per face are bottom-left, top-left, top-right, bottom-right, so the
// uvs (0,0), (0,1), (1,1), (1,0) line up with a unit quad.
const FACES: ReadonlyArray<BlockFace> = [
  {
    normal: [1, 0, 0],
    offset: [1, 0, 0],
    corners: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]],
  },
  {
    normal: [-1, 0, 0],
    offset: [-1, 0, 0],
    corners: [[0, 0, 1], [0, 1, 1], [0, 1, 0], [0, 0, 0]],
  },
  {
    normal: [0, 1, 0],
    offset: [0, 1, 0],
    corners: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]],
  },
  {
    normal: [0, -1, 0],
    offset: [0, -1, 0],
    corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]],
  },
  {
    normal: [0, 0, 1],
    offset: [0, 0, 1],
    corners: [[1, 0, 1], [1, 1, 1], [0, 1, 1], [0, 0, 1]],
  },
  {
    normal: [0, 0, -1],
    offset: [0, 0, -1],
    corners: [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]],
  },
];

const QUAD_UVS: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [0, 1],
  [1, 1],
  [1, 0],
];

/** Create an empty (all-air) grid. */
export function createGrid(sx: number, sy: number, sz: number): VoxelGrid {
  if (sx <= 0 || sy <= 0 || sz <= 0) {
    throw new RangeError('grid size must be positive');
  }
  return { sx, sy, sz, data: new Uint8Array(sx * sy * sz) };
}

/** True when the coordinates address a block inside the grid. */
export function inBounds(grid: VoxelGrid, bx: number, by: number, bz: number): boolean {
  return (
    Number.isInteger(bx) && Number.isInteger(by) && Number.isInteger(bz) &&
    bx >= 0 && bx < grid.sx &&
    by >= 0 && by < grid.sy &&
    bz >= 0 && bz < grid.sz
  );
}

/**
 * True when the block at these coordinates is solid. Coordinates outside the
 * grid count as air: the world has open sides, so boundary faces stay visible.
 */
export function isSolid(grid: VoxelGrid, bx: number, by: number, bz: number): boolean {
  if (!inBounds(grid, bx, by, bz)) return false;
  return grid.data[(bz * grid.sy + by) * grid.sx + bx] !== 0;
}

/** Write a block; out-of-bounds writes are ignored. Returns true when changed. */
export function setBlock(grid: VoxelGrid, bx: number, by: number, bz: number, solid: boolean): boolean {
  if (!inBounds(grid, bx, by, bz)) return false;
  const index = (bz * grid.sy + by) * grid.sx + bx;
  const value = solid ? 1 : 0;
  if (grid.data[index] === value) return false;
  grid.data[index] = value;
  return true;
}

/** Deterministic 32-bit hash of two integer coordinates and a seed, in [0, 1). */
function hash2(x: number, z: number, seed: number): number {
  let h = Math.imul(x | 0, 0x27d4eb2d);
  h ^= Math.imul(z | 0, 0x165667b1);
  h ^= Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

/** Bilinear value noise in [0, 1), deterministic for a given seed. */
function valueNoise(x: number, z: number, seed: number): number {
  const x0 = Math.floor(x);
  const z0 = Math.floor(z);
  const fx = smoothstep(x - x0);
  const fz = smoothstep(z - z0);
  const a = hash2(x0, z0, seed);
  const b = hash2(x0 + 1, z0, seed);
  const c = hash2(x0, z0 + 1, seed);
  const d = hash2(x0 + 1, z0 + 1, seed);
  const top = a + (b - a) * fx;
  const bottom = c + (d - c) * fx;
  return top + (bottom - top) * fz;
}

/**
 * Height of the terrain column at block column (bx, bz): the number of solid
 * blocks, so blocks 0 .. height-1 are solid and the top surface is at y = height.
 * Built from seeded value noise plus a slow sine, never from Math.random.
 */
export function terrainHeightAt(bx: number, bz: number, seed: number): number {
  const broad = valueNoise(bx / 14, bz / 14, seed);
  const detail = valueNoise(bx / 5, bz / 5, seed + 101);
  const wave = Math.sin((bx + bz) * 0.18 + (seed % 360) * (Math.PI / 180)) * 0.4;
  const height = 0.9 + broad * 2.2 + detail * 0.8 + wave;
  return Math.max(1, Math.floor(height));
}

/** Build a terrain grid with a solid heightmap column per (x, z). */
export function generateTerrain(
  seed: number,
  sx: number = WORLD_SX,
  sy: number = WORLD_SY,
  sz: number = WORLD_SZ,
): VoxelGrid {
  const grid = createGrid(sx, sy, sz);
  for (let bz = 0; bz < sz; bz++) {
    for (let bx = 0; bx < sx; bx++) {
      const height = Math.min(sy, terrainHeightAt(bx, bz, seed));
      for (let by = 0; by < height; by++) {
        grid.data[(bz * sy + by) * sx + bx] = 1;
      }
    }
  }
  return grid;
}

/** Number of quads that touch air (the mesh face count). */
export function countVisibleFaces(grid: VoxelGrid): number {
  let faces = 0;
  for (let bz = 0; bz < grid.sz; bz++) {
    for (let by = 0; by < grid.sy; by++) {
      for (let bx = 0; bx < grid.sx; bx++) {
        if (!isSolid(grid, bx, by, bz)) continue;
        for (const face of FACES) {
          if (!isSolid(grid, bx + face.offset[0], by + face.offset[1], bz + face.offset[2])) {
            faces++;
          }
        }
      }
    }
  }
  return faces;
}

/**
 * Build interleaved geometry for every solid face that borders air. The result
 * is always a fresh object, so the render backend can detect the change by
 * reference after a rebuild.
 */
export function buildGeometry(grid: VoxelGrid): GeometryData {
  const faceCount = countVisibleFaces(grid);
  const vertexCount = faceCount * 4;
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const colors = new Float32Array(vertexCount * 3);
  const indices = new Uint32Array(faceCount * 6);

  let vertex = 0;
  let index = 0;
  for (let bz = 0; bz < grid.sz; bz++) {
    for (let by = 0; by < grid.sy; by++) {
      for (let bx = 0; bx < grid.sx; bx++) {
        if (!isSolid(grid, bx, by, bz)) continue;
        for (const face of FACES) {
          if (isSolid(grid, bx + face.offset[0], by + face.offset[1], bz + face.offset[2])) {
            continue;
          }

          // Tycoon palette: grass on top, dirt on the cliffs, plus a subtle
          // per-column tint so the terraces do not read as flat Minecraft cubes.
          const tint = (((bx * 7 + bz * 13) % 5) - 2) * 0.012;
          let r: number;
          let g: number;
          let b: number;
          if (face.normal[1] > 0) {
            r = 0.34 + tint; g = 0.62 + tint; b = 0.26 + tint;
          } else if (face.normal[1] < 0) {
            r = 0.18; g = 0.16; b = 0.13;
          } else {
            r = 0.44 + tint; g = 0.35 + tint; b = 0.23 + tint;
          }

          const base = vertex;
          for (let corner = 0; corner < 4; corner++) {
            const [ox, oy, oz] = face.corners[corner];
            positions[vertex * 3] = bx + ox;
            positions[vertex * 3 + 1] = by + oy;
            positions[vertex * 3 + 2] = bz + oz;
            normals[vertex * 3] = face.normal[0];
            normals[vertex * 3 + 1] = face.normal[1];
            normals[vertex * 3 + 2] = face.normal[2];
            uvs[vertex * 2] = QUAD_UVS[corner][0];
            uvs[vertex * 2 + 1] = QUAD_UVS[corner][1];
            colors[vertex * 3] = r;
            colors[vertex * 3 + 1] = g;
            colors[vertex * 3 + 2] = b;
            vertex++;
          }

          indices[index++] = base;
          indices[index++] = base + 1;
          indices[index++] = base + 2;
          indices[index++] = base;
          indices[index++] = base + 2;
          indices[index++] = base + 3;
        }
      }
    }
  }

  return { positions, normals, uvs, indices, colors };
}

/** Water sits just above the lowest terrain level so low columns become lakes. */
export const WATER_LEVEL = 1.05;

/** A flat quad at `level` covering the whole grid, used as the water surface. */
export function buildWaterGeometry(sx: number, sz: number, level: number): GeometryData {
  return {
    positions: new Float32Array([0, level, 0, sx, level, 0, sx, level, sz, 0, level, sz]),
    normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
    uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
  };
}
