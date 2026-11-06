// The terrain as pure data: heights generated from a seed, the painted mesh
// built from them, and the raycast/terraform rules on top.
//
// #118 / ADR 0013: the world is theoretically endless. `heightAt` is a pure
// function of (seed, coordinate) — fractal value noise, no heightmap array and
// no world edge. What a player changes (ground up/down, blocks) lives in a
// sparse delta map (`game/terrain-world.ts`), so the save carries seed + deltas
// instead of the whole map. Chunks of TERRAIN_CHUNK_CELLS x TERRAIN_CHUNK_CELLS
// cells are generated on demand and cached; see `TerrainWorld.chunkAt`.
//
// Pure: no THREE, no DOM, no clock, no Math.random. The same seed always yields
// the same heights, geometry and colours. This file has no global terrain state:
// it is the *rules*, not the world.

import type { GeometryData, RaycastHit, V3 } from '../contracts/world-provider.ts';
import {
  LEGACY_WORLD_CELLS, RELIEF_MAX_M, RELIEF_WAVELENGTHS_M, SEA_LEVEL_M, TERRAIN_LEVEL_M,
} from './scale.ts';

/** Distance between two heightmap samples (one cell). */
export const CELL_SIZE = TERRAIN_LEVEL_M;
/**
 * Size of one terrain chunk in cells (#75). Chunks are the streaming unit:
 * generated on demand, cached, and released outside the streaming radius.
 */
export const TERRAIN_CHUNK_CELLS = 48;
/** Water sits at this height; lower ground is flooded. */
export const WATER_LEVEL = SEA_LEVEL_M;
/** Hard upper bound of the terrain height. */
export const MAX_HEIGHT = RELIEF_MAX_M;
/**
 * Default radius (in chunks) the renderer should keep resident around the
 * player. A practical bound, not a world border: #118 asks for streaming, not
 * for a fixed map.
 */
export const TERRAIN_STREAM_RADIUS_CHUNKS = 4;

// ---- legacy fixed render window ------------------------------------------
//
// The current renderer (`game/world-game.ts`, Lead's integration) still builds
// ONE 192 x 192 mesh and one 192 x 192 water plate. These constants exist only
// so that unmodified renderer code keeps compiling while #118 lands; the sim
// does NOT use them any more. Remove them together with the fixed-window mesh
// builders when the renderer streams chunks (see the integration notes of #118).
/** LEGACY: old world window used by the fixed-mesh renderer, in cells. */
export const WORLD_SIZE = LEGACY_WORLD_CELLS;
/** LEGACY: fixed-window cell count. */
export const TERRAIN_CELLS = WORLD_SIZE / CELL_SIZE;
/** LEGACY: fixed-window grid points (one more than the cell count). */
export const TERRAIN_SAMPLES = TERRAIN_CELLS + 1;

/** Marching parameters for raycasts against the heightmap. */
const MAX_RAY_DISTANCE = 80;
const RAY_STEP = 0.25;
const BISECT_STEPS = 14;

/** Width of the beach band above the waterline. */
const BEACH_BAND = 1.2;

// A small, warm Tycoon palette (linear-ish RGB, 0 .. 1).
const GRASS_LOW: readonly [number, number, number] = [0.24, 0.47, 0.22];
const GRASS_HIGH: readonly [number, number, number] = [0.42, 0.62, 0.29];
const SAND: readonly [number, number, number] = [0.88, 0.81, 0.60];
const SEABED: readonly [number, number, number] = [0.58, 0.52, 0.36];
const DIRT: readonly [number, number, number] = [0.44, 0.33, 0.20];
const ROCK: readonly [number, number, number] = [0.50, 0.50, 0.53];

/** How far the sun-bleached patches shift the brightness of large lawns. */
const PATCH_AMOUNT = 0.08;
/** How many samples one patch spans: bigger than a cell, smaller than a field. */
const PATCH_CELLS = 6;

/** Game-owned handle returned as a raycast target. */
export interface TerrainTarget {
  x: number;
  z: number;
}

/**
 * The minimum a mesh builder needs from a terrain: its seed (for the painted
 * patch/grain) and one quantised height per grid node. `TerrainWorld` and the
 * worker's height-array stand-in both satisfy it.
 */
export interface TerrainHeightSource {
  readonly seed: number;
  heightAtNode(ix: number, iz: number): number;
}

export function clamp01(value: number): number {
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

export function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Hermite fade, so noise and falloffs have no visible seams. */
export function smoothstep(t: number): number {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}

/** Deterministic 32-bit hash of two integer coordinates and a seed, in [0, 1). */
export function hash2(x: number, z: number, seed: number): number {
  let h = Math.imul(x | 0, 0x27d4eb2d);
  h ^= Math.imul(z | 0, 0x165667b1);
  h ^= Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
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
 * Continuous terrain height of the base world at (x, z), in metres (#164, ADR
 * 0014). The wavelengths are now tens of metres, so a hill is a landscape
 * feature instead of a bump: broad hills (120 m), valleys and ridges (40 m),
 * then ridges and small undulation. The exponent keeps quiet lowlands and a
 * real coastline, and the ridge term makes a few peaks stand out.
 *
 * A pure function of (seed, x, z): there is no array behind it, so it works for
 * any coordinate, negative included. Never uses Math.random.
 */
export function generateHeight(x: number, z: number, seed: number): number {
  const [broadWave, midWave, detailWave, fineWave] = RELIEF_WAVELENGTHS_M;
  const broad = valueNoise(x / broadWave!, z / broadWave!, seed);
  const mid = valueNoise(x / midWave!, z / midWave!, seed + 101);
  const detail = valueNoise(x / detailWave!, z / detailWave!, seed + 202);
  const fine = valueNoise(x / fineWave!, z / fineWave!, seed + 303);
  const phase = ((seed % 360) * Math.PI) / 180;
  const wave = Math.sin(x * 0.028 + z * 0.018 + phase);
  // Broad shapes carry the relief; the mid octave both carves valleys and, on
  // its highest ridges, lifts a few peaks towards the maximum.
  const ridge = Math.max(0, mid - 0.6) * 9;
  const height = MAX_HEIGHT * 0.96 * Math.pow(broad, 2.2) + ridge
    + detail * 3 + fine * 1.2 + wave * 1.2 - 7.0;
  return clamp(height, 0, MAX_HEIGHT);
}

/**
 * The terrain rule of the old fixed world (192 x 192 m, heights 0..8), kept for
 * saves from before ADR 0014. Their unedited ground must not move, so the save
 * carries a legacy island where this rule applies instead of the new relief.
 */
export function legacyGenerateHeight(x: number, z: number, seed: number): number {
  const broad = valueNoise(x / 26, z / 26, seed);
  const mid = valueNoise(x / 11, z / 11, seed + 101);
  const detail = valueNoise(x / 4.5, z / 4.5, seed + 202);
  const phase = ((seed % 360) * Math.PI) / 180;
  const wave = Math.sin(x * 0.11 + z * 0.07 + phase) * 0.45;
  return clamp(broad * 4.4 + mid * 2.1 + detail * 0.7 + wave - 0.6, 0, 8);
}

/** Height of one legacy-island grid node (whole metres, 0..8). */
export function legacyBaseHeightAt(ix: number, iz: number, seed: number): number {
  return clamp(Math.round(legacyGenerateHeight(ix * CELL_SIZE, iz * CELL_SIZE, seed)), 0, 8);
}

/**
 * Height of one grid node of the base world: the quantised (whole-level) value
 * the sim builds on. `heightAt` samples this, so the RCT flat-plane look of the
 * old heightmap survives unchanged, now for every coordinate instead of only
 * the 192 x 192 window.
 */
export function baseHeightAt(ix: number, iz: number, seed: number): number {
  return clamp(Math.round(generateHeight(ix * CELL_SIZE, iz * CELL_SIZE, seed)), 0, MAX_HEIGHT);
}

/** Up-facing normal of the heightmap surface from its gradient. */
export function gradientNormal(
  hxMinus: number,
  hxPlus: number,
  hzMinus: number,
  hzPlus: number,
  span: number,
): V3 {
  const gx = (hxPlus - hxMinus) / (2 * span);
  const gz = (hzPlus - hzMinus) / (2 * span);
  const length = Math.hypot(gx, 1, gz);
  return { x: -gx / length, y: 1 / length, z: -gz / length };
}

/**
 * The colour of one ground vertex in the Tycoon palette: green grass that
 * lightens with altitude, sand near (and under) the waterline, dirt on steep
 * slopes and grey rock on the high peaks (#37).
 *
 * Exported and pure because it is the look, not the sim: a test can pin the
 * bands without building a mesh, and the renderer and the worker mesh share it.
 * `ix`/`iz` only feed the deterministic patch and grain, so the same seed always
 * paints the same island.
 */
export function groundColour(
  ix: number,
  iz: number,
  height: number,
  ny: number,
  seed: number,
): [number, number, number] {
  const altitude = clamp01(height / MAX_HEIGHT);

  // Base grass, slightly lighter on higher ground.
  let r = lerp(GRASS_LOW[0], GRASS_HIGH[0], altitude);
  let g = lerp(GRASS_LOW[1], GRASS_HIGH[1], altitude);
  let b = lerp(GRASS_LOW[2], GRASS_HIGH[2], altitude);

  // Beach: full sand at the waterline, fading out BEACH_BAND above it. Ground
  // below the waterline turns into a darker, wet seabed.
  const beach = 1 - smoothstep(clamp01((height - WATER_LEVEL) / BEACH_BAND));
  const wet = clamp01((WATER_LEVEL - height) / 1.2);
  const sandR = lerp(SAND[0], SEABED[0], wet);
  const sandG = lerp(SAND[1], SEABED[1], wet);
  const sandB = lerp(SAND[2], SEABED[2], wet);
  r = lerp(r, sandR, beach);
  g = lerp(g, sandG, beach);
  b = lerp(b, sandB, beach);

  // Steep slopes lose their grass and show dirt.
  const slope = 1 - smoothstep(clamp01((ny - 0.62) / 0.3));
  r = lerp(r, DIRT[0], slope * 0.85);
  g = lerp(g, DIRT[1], slope * 0.85);
  b = lerp(b, DIRT[2], slope * 0.85);

  // The highest tops are bare rock (#164): a fraction of the relief, so the
  // tree line sits at the same kind of altitude on every new world.
  const treeLine = MAX_HEIGHT * 0.62;
  const rock = smoothstep(clamp01((height - treeLine) / (MAX_HEIGHT * 0.14)));
  r = lerp(r, ROCK[0], rock);
  g = lerp(g, ROCK[1], rock);
  b = lerp(b, ROCK[2], rock);

  // Two scales of variation keep the large flats from reading as one colour: a
  // sun-bleached patch every few cells, plus a fine deterministic grain.
  const patch = (hash2(Math.floor(ix / PATCH_CELLS), Math.floor(iz / PATCH_CELLS), seed + 331) - 0.5) * PATCH_AMOUNT;
  const grain = (hash2(ix, iz, seed + 991) - 0.5) * 0.03;

  return [clamp01(r + patch + grain), clamp01(g + patch + grain), clamp01(b + patch + grain)];
}

/** Paint one ground vertex from `groundColour`, in place. */
function paintVertex(
  out: Float32Array,
  offset: number,
  ix: number,
  iz: number,
  height: number,
  ny: number,
  seed: number,
): void {
  const [r, g, b] = groundColour(ix, iz, height, ny, seed);
  out[offset] = r;
  out[offset + 1] = g;
  out[offset + 2] = b;
}

/**
 * Grid index clamped to the legacy window, so the fixed mesh and its worker
 * copy sample the same border nodes. The streaming builder does NOT clamp: it
 * must see the real neighbouring node across a chunk border.
 */
function windowNode(source: TerrainHeightSource, ix: number, iz: number): number {
  return source.heightAtNode(
    clamp(ix, 0, TERRAIN_CELLS),
    clamp(iz, 0, TERRAIN_CELLS),
  );
}

/**
 * LEGACY (#118): build the fixed 192 x 192 window mesh the current renderer
 * draws. The world-game streaming integration replaces this with
 * `buildWorldChunkGeometry` + `TerrainWorld.chunkAt`.
 */
export function buildTerrainGeometry(map: TerrainHeightSource): GeometryData {
  const vertexCount = TERRAIN_SAMPLES * TERRAIN_SAMPLES;
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const colors = new Float32Array(vertexCount * 3);
  const indices = new Uint32Array(TERRAIN_CELLS * TERRAIN_CELLS * 6);

  let p = 0;
  let u = 0;
  for (let iz = 0; iz < TERRAIN_SAMPLES; iz++) {
    for (let ix = 0; ix < TERRAIN_SAMPLES; ix++) {
      const x = ix * CELL_SIZE;
      const z = iz * CELL_SIZE;
      const height = windowNode(map, ix, iz);

      // Smooth normals from the sampled neighbours (one-sided at the border).
      const normal = gradientNormal(
        windowNode(map, ix - 1, iz),
        windowNode(map, ix + 1, iz),
        windowNode(map, ix, iz - 1),
        windowNode(map, ix, iz + 1),
        CELL_SIZE,
      );

      positions[p] = x;
      positions[p + 1] = height;
      positions[p + 2] = z;
      normals[p] = normal.x;
      normals[p + 1] = normal.y;
      normals[p + 2] = normal.z;

      uvs[u] = ix / TERRAIN_CELLS;
      uvs[u + 1] = iz / TERRAIN_CELLS;
      u += 2;

      paintVertex(colors, p, ix, iz, height, normal.y, map.seed);
      p += 3;
    }
  }

  // Two triangles per cell, counter-clockwise seen from above (+Y up).
  let i = 0;
  for (let iz = 0; iz < TERRAIN_CELLS; iz++) {
    for (let ix = 0; ix < TERRAIN_CELLS; ix++) {
      const a = iz * TERRAIN_SAMPLES + ix;
      const b = a + 1;
      const c = a + TERRAIN_SAMPLES;
      const d = c + 1;
      indices[i++] = a;
      indices[i++] = c;
      indices[i++] = b;
      indices[i++] = b;
      indices[i++] = c;
      indices[i++] = d;
    }
  }

  return { positions, normals, uvs, indices, colors };
}

/**
 * LEGACY (#118): one chunk of the fixed 192 window, clamped to that window.
 * `step` 1 is full detail, 2 skips every second row/column (LOD).
 *
 * The streaming renderer should call `buildWorldChunkGeometry` instead: it has
 * no window clamp, so it also works for negative and far-away chunks.
 */
export function buildTerrainChunkGeometry(
  map: TerrainHeightSource,
  chunkX: number,
  chunkZ: number,
  step = 1,
): GeometryData {
  const detail = Math.max(1, Math.trunc(step));
  const nodes = Math.floor(TERRAIN_CHUNK_CELLS / detail) + 1;
  const cells = nodes - 1;
  const vertexCount = nodes * nodes;
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const colors = new Float32Array(vertexCount * 3);
  const indices = new Uint32Array(cells * cells * 6);

  let p = 0;
  let u = 0;
  for (let j = 0; j < nodes; j++) {
    for (let i = 0; i < nodes; i++) {
      const ix = Math.min(chunkX * TERRAIN_CHUNK_CELLS + i * detail, TERRAIN_SAMPLES - 1);
      const iz = Math.min(chunkZ * TERRAIN_CHUNK_CELLS + j * detail, TERRAIN_SAMPLES - 1);
      const height = windowNode(map, ix, iz);
      const normal = gradientNormal(
        windowNode(map, ix - detail, iz),
        windowNode(map, ix + detail, iz),
        windowNode(map, ix, iz - detail),
        windowNode(map, ix, iz + detail),
        CELL_SIZE * detail,
      );
      positions[p] = ix * CELL_SIZE;
      positions[p + 1] = height;
      positions[p + 2] = iz * CELL_SIZE;
      normals[p] = normal.x;
      normals[p + 1] = normal.y;
      normals[p + 2] = normal.z;
      uvs[u] = ix / TERRAIN_CELLS;
      uvs[u + 1] = iz / TERRAIN_CELLS;
      u += 2;
      paintVertex(colors, p, ix, iz, height, normal.y, map.seed);
      p += 3;
    }
  }

  let index = 0;
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      const a = j * nodes + i;
      const b = a + 1;
      const c = a + nodes;
      const d = c + 1;
      indices[index++] = a;
      indices[index++] = c;
      indices[index++] = b;
      indices[index++] = b;
      indices[index++] = c;
      indices[index++] = d;
    }
  }

  return { positions, normals, uvs, indices, colors };
}

/**
 * The streaming chunk mesh (#118): the same painted grid as
 * `buildTerrainChunkGeometry`, but with no window clamp, so a chunk at negative
 * or far-away coordinates meshes exactly like one on the starting island.
 *
 * Positions are world coordinates, so the renderer needs no extra offset; the
 * uv is local to the chunk.
 */
export function buildWorldChunkGeometry(
  map: TerrainHeightSource,
  chunkX: number,
  chunkZ: number,
  step = 1,
): GeometryData {
  const detail = Math.max(1, Math.trunc(step));
  const nodes = Math.floor(TERRAIN_CHUNK_CELLS / detail) + 1;
  const cells = nodes - 1;
  const vertexCount = nodes * nodes;
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const colors = new Float32Array(vertexCount * 3);
  const indices = new Uint32Array(cells * cells * 6);

  let p = 0;
  let u = 0;
  for (let j = 0; j < nodes; j++) {
    for (let i = 0; i < nodes; i++) {
      const ix = chunkX * TERRAIN_CHUNK_CELLS + i * detail;
      const iz = chunkZ * TERRAIN_CHUNK_CELLS + j * detail;
      const height = map.heightAtNode(ix, iz);
      const normal = gradientNormal(
        map.heightAtNode(ix - detail, iz),
        map.heightAtNode(ix + detail, iz),
        map.heightAtNode(ix, iz - detail),
        map.heightAtNode(ix, iz + detail),
        CELL_SIZE * detail,
      );
      positions[p] = ix * CELL_SIZE;
      positions[p + 1] = height;
      positions[p + 2] = iz * CELL_SIZE;
      normals[p] = normal.x;
      normals[p + 1] = normal.y;
      normals[p + 2] = normal.z;
      uvs[u] = (i * detail) / TERRAIN_CHUNK_CELLS;
      uvs[u + 1] = (j * detail) / TERRAIN_CHUNK_CELLS;
      u += 2;
      paintVertex(colors, p, ix, iz, height, normal.y, map.seed);
      p += 3;
    }
  }

  let index = 0;
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      const a = j * nodes + i;
      const b = a + 1;
      const c = a + nodes;
      const d = c + 1;
      indices[index++] = a;
      indices[index++] = c;
      indices[index++] = b;
      indices[index++] = b;
      indices[index++] = c;
      indices[index++] = d;
    }
  }

  return { positions, normals, uvs, indices, colors };
}

/**
 * LEGACY (#118): one flat water plate at WATER_LEVEL covering the fixed 192
 * window. The streaming renderer builds a plate per visible chunk instead
 * (`buildWaterChunkGeometry`) and follows the player.
 */
export function buildWaterGeometry(): GeometryData {
  const s = WORLD_SIZE;
  const positions = new Float32Array([
    0, WATER_LEVEL, 0,
    0, WATER_LEVEL, s,
    s, WATER_LEVEL, 0,
    s, WATER_LEVEL, s,
  ]);
  const normals = new Float32Array([
    0, 1, 0,
    0, 1, 0,
    0, 1, 0,
    0, 1, 0,
  ]);
  const uvs = new Float32Array([
    0, 0,
    0, 1,
    1, 0,
    1, 1,
  ]);
  const indices = new Uint32Array([0, 1, 2, 2, 1, 3]);
  return { positions, normals, uvs, indices };
}

/** One flat water plate at WATER_LEVEL covering a single chunk (#118). */
export function buildWaterChunkGeometry(chunkX: number, chunkZ: number): GeometryData {
  const x0 = chunkX * TERRAIN_CHUNK_CELLS;
  const z0 = chunkZ * TERRAIN_CHUNK_CELLS;
  const x1 = x0 + TERRAIN_CHUNK_CELLS;
  const z1 = z0 + TERRAIN_CHUNK_CELLS;
  const y = WATER_LEVEL;
  const positions = new Float32Array([
    x0, y, z0,
    x0, y, z1,
    x1, y, z0,
    x1, y, z1,
  ]);
  const normals = new Float32Array([
    0, 1, 0,
    0, 1, 0,
    0, 1, 0,
    0, 1, 0,
  ]);
  const uvs = new Float32Array([
    0, 0,
    0, 1,
    1, 0,
    1, 1,
  ]);
  const indices = new Uint32Array([0, 1, 2, 2, 1, 3]);
  return { positions, normals, uvs, indices };
}



