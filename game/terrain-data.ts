// The terrain as pure data: a heightmap generated from a seed, the painted mesh
// built from it, and the raycast/terraform operations on it. This is the single
// source of truth shared by the sim (which owns the heights) and the renderer
// (which draws the mesh), so the world the host simulates and the world the
// player sees can never drift apart.
//
// Pure: no THREE, no DOM, no clock, no Math.random. The same seed always yields
// the same heights, geometry and colours.

import type { GeometryData, RaycastHit, V3 } from '../contracts/world-provider.ts';

/** World extent along x and z: the terrain spans 0 .. WORLD_SIZE. */
export const WORLD_SIZE = 192;
/** Distance between two heightmap samples. */
export const CELL_SIZE = 1;
/** Number of cells (quads) per axis. */
export const TERRAIN_CELLS = WORLD_SIZE / CELL_SIZE;
/** Heightmap samples per axis: one more than the cell count (grid points). */
export const TERRAIN_SAMPLES = TERRAIN_CELLS + 1;
/** Water sits at this height; lower ground is flooded. */
export const WATER_LEVEL = 1.6;
/** Hard upper bound of the heightmap. */
export const MAX_HEIGHT = 8;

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
 * Height of the heightmap at a grid point. Broad value noise builds the rolling
 * hills, finer octaves add soft undulation and a slow sine avoids a "noisey"
 * look. Never uses Math.random.
 */
export function generateHeight(x: number, z: number, seed: number): number {
  const broad = valueNoise(x / 26, z / 26, seed);
  const mid = valueNoise(x / 11, z / 11, seed + 101);
  const detail = valueNoise(x / 4.5, z / 4.5, seed + 202);
  const phase = ((seed % 360) * Math.PI) / 180;
  const wave = Math.sin(x * 0.11 + z * 0.07 + phase) * 0.45;
  return clamp(broad * 4.4 + mid * 2.1 + detail * 0.7 + wave - 0.6, 0, MAX_HEIGHT);
}

/** Grid index clamped to the heightmap, so edges repeat their border sample. */
function gridIndex(i: number): number {
  if (i < 0) return 0;
  if (i > TERRAIN_CELLS) return TERRAIN_CELLS;
  return i;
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

  // The highest tops are bare rock.
  const rock = smoothstep(clamp01((height - 5.6) / 1.6));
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
 * The heightmap of one world: quantised heights (RCT-style flat planes and
 * slopes), sampling, terraforming and raycasting. The sim owns the heightmap
 * and passes it to the renderer, so an edit is simulated and drawn identically.
 */
export class Heightmap {
  readonly seed: number;
  /** Row-major heightmap samples, index = iz * TERRAIN_SAMPLES + ix. */
  heights: Float32Array;

  constructor(seed: number = 1337) {
    this.seed = seed;
    this.heights = new Float32Array(TERRAIN_SAMPLES * TERRAIN_SAMPLES);
    for (let iz = 0; iz < TERRAIN_SAMPLES; iz++) {
      for (let ix = 0; ix < TERRAIN_SAMPLES; ix++) {
        this.heights[iz * TERRAIN_SAMPLES + ix] = Math.round(generateHeight(
          ix * CELL_SIZE,
          iz * CELL_SIZE,
          seed,
        ));
      }
    }
  }

  /** Bilinearly interpolated height, clamped to the world edges. */
  heightAt(x: number, z: number): number {
    const gx = clamp(x, 0, WORLD_SIZE) / CELL_SIZE;
    const gz = clamp(z, 0, WORLD_SIZE) / CELL_SIZE;

    let ix = Math.floor(gx);
    let iz = Math.floor(gz);
    if (ix > TERRAIN_CELLS - 1) ix = TERRAIN_CELLS - 1;
    if (iz > TERRAIN_CELLS - 1) iz = TERRAIN_CELLS - 1;
    if (ix < 0) ix = 0;
    if (iz < 0) iz = 0;

    const fx = gx - ix;
    const fz = gz - iz;
    const h00 = this.heights[iz * TERRAIN_SAMPLES + ix];
    const h10 = this.heights[iz * TERRAIN_SAMPLES + ix + 1];
    const h01 = this.heights[(iz + 1) * TERRAIN_SAMPLES + ix];
    const h11 = this.heights[(iz + 1) * TERRAIN_SAMPLES + ix + 1];

    const top = h00 + (h10 - h00) * fx;
    const bottom = h01 + (h11 - h01) * fx;
    return top + (bottom - top) * fz;
  }

  /** Quantised (grid-point) height, used by the sim for deterministic physics. */
  heightAtNode(ix: number, iz: number): number {
    return this.heights[gridIndex(iz) * TERRAIN_SAMPLES + gridIndex(ix)];
  }

  /** Up-facing surface normal from the heightmap gradient. */
  normalAt(x: number, z: number, span: number = CELL_SIZE): V3 {
    return gradientNormal(
      this.heightAt(x - span, z),
      this.heightAt(x + span, z),
      this.heightAt(x, z - span),
      this.heightAt(x, z + span),
      2 * span,
    );
  }

  /** True when the ground at (x, z) is under water. */
  isUnderWater(x: number, z: number): boolean {
    return this.heightAt(x, z) < WATER_LEVEL;
  }

  /**
   * March along the ray in RAY_STEP increments until it dips below the surface,
   * then bisect the last interval for a precise hit point.
   */
  raycast(origin: V3, direction: V3, maxDistance: number = MAX_RAY_DISTANCE): RaycastHit | null {
    const length = Math.hypot(direction.x, direction.y, direction.z);
    if (!Number.isFinite(length) || length === 0) return null;
    const dx = direction.x / length;
    const dy = direction.y / length;
    const dz = direction.z / length;

    // Already inside (or exactly on) the ground.
    if (origin.y <= this.heightAt(origin.x, origin.z)) {
      return this.hitAt(origin.x, origin.y, origin.z);
    }

    let previous = 0;
    for (let t = RAY_STEP; t <= maxDistance; t += RAY_STEP) {
      const px = origin.x + dx * t;
      const py = origin.y + dy * t;
      const pz = origin.z + dz * t;
      if (py <= this.heightAt(px, pz)) {
        let lo = previous;
        let hi = t;
        for (let i = 0; i < BISECT_STEPS; i++) {
          const mid = (lo + hi) * 0.5;
          const my = origin.y + dy * mid;
          if (my <= this.heightAt(origin.x + dx * mid, origin.z + dz * mid)) hi = mid;
          else lo = mid;
        }
        return this.hitAt(origin.x + dx * hi, origin.y + dy * hi, origin.z + dz * hi);
      }
      previous = t;
    }

    return null;
  }

  private hitAt(x: number, y: number, z: number): RaycastHit {
    return {
      point: { x, y, z },
      normal: this.normalAt(x, z, CELL_SIZE * 0.75),
      target: { x, z } satisfies TerrainTarget,
    };
  }

  /**
   * Smooth circular falloff (cosine) applied to every heightmap sample inside
   * the radius. Returns true when any sample actually changed, so the caller
   * knows whether the mesh and the snapshot need rebuilding.
   */
  terraform(cx: number, cz: number, radius: number, delta: number): boolean {
    if (!Number.isFinite(cx) || !Number.isFinite(cz)) return false;
    if (!Number.isFinite(radius) || radius <= 0) return false;
    if (!Number.isFinite(delta) || delta === 0) return false;

    const minIx = Math.max(0, Math.floor((cx - radius) / CELL_SIZE));
    const maxIx = Math.min(TERRAIN_CELLS, Math.ceil((cx + radius) / CELL_SIZE));
    const minIz = Math.max(0, Math.floor((cz - radius) / CELL_SIZE));
    const maxIz = Math.min(TERRAIN_CELLS, Math.ceil((cz + radius) / CELL_SIZE));

    let changed = false;
    for (let iz = minIz; iz <= maxIz; iz++) {
      for (let ix = minIx; ix <= maxIx; ix++) {
        const x = ix * CELL_SIZE;
        const z = iz * CELL_SIZE;
        const d = Math.hypot(x - cx, z - cz);
        if (d > radius) continue;
        const falloff = 0.5 * (1 + Math.cos((Math.PI * d) / radius));
        const index = iz * TERRAIN_SAMPLES + ix;
        const before = this.heights[index];
        const after = clamp(Math.round(before + delta * falloff), 0, MAX_HEIGHT);
        if (after !== before) {
          this.heights[index] = after;
          changed = true;
        }
      }
    }
    return changed;
  }
}

/** Build the terrain mesh (painted vertex colours, smooth normals). */
export function buildTerrainGeometry(map: Heightmap): GeometryData {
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
      const height = map.heightAtNode(ix, iz);

      // Smooth normals from the sampled neighbours (one-sided at the border).
      const normal = gradientNormal(
        map.heightAtNode(ix - 1, iz),
        map.heightAtNode(ix + 1, iz),
        map.heightAtNode(ix, iz - 1),
        map.heightAtNode(ix, iz + 1),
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
 * Grootte van een terrein-chunk in cellen (#75). De wereld is 192 cellen breed,
 * dus 4×4 chunks van 48. Chunks maken culling en LOD mogelijk: verre chunks
 * worden grover gemesht en wat buiten beeld valt wordt niet getekend.
 */
export const TERRAIN_CHUNK_CELLS = 48;

/**
 * Bouw de mesh van één chunk, op een gekozen detailniveau (#75).
 *
 * `step` 1 is volledig detail, 2 slaat elke tweede rij/kolom over (LOD). De
 * posities en kleuren komen uit dezelfde `heightAtNode` en `paintVertex` als de
 * volledige mesh, dus een chunk ziet er hetzelfde uit, alleen grover.
 */
export function buildTerrainChunkGeometry(
  map: Heightmap,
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

/** One flat quad at WATER_LEVEL covering the whole world. */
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

