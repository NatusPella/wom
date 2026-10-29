// TerrainWorld: a smooth, painted heightmap world (Tycoon style: rolling hills
// with vertex colours, not voxel cubes). It owns one terrain mesh, one flat
// water plane and the heightmap that both are derived from.
//
// Pure: no THREE, no DOM, no clock, no Math.random. The same seed always yields
// the same heights, geometry and colours, so the world is identical everywhere
// and terraforming stays deterministic.

import type {
  GeometryData,
  RaycastHit,
  Renderable,
  V3,
  WorldProvider,
} from '../contracts/world-provider.ts';

/** World extent along x and z: the terrain spans 0 .. WORLD_SIZE. */
export const WORLD_SIZE = 96;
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
const BEACH_BAND = 0.9;

// A small, warm Tycoon palette (linear-ish RGB, 0 .. 1).
const GRASS_LOW: readonly [number, number, number] = [0.27, 0.52, 0.24];
const GRASS_HIGH: readonly [number, number, number] = [0.45, 0.68, 0.30];
const SAND: readonly [number, number, number] = [0.87, 0.80, 0.58];
const SEABED: readonly [number, number, number] = [0.62, 0.55, 0.37];
const DIRT: readonly [number, number, number] = [0.45, 0.34, 0.21];
const ROCK: readonly [number, number, number] = [0.53, 0.53, 0.56];

/** Game-owned handle returned as a raycast target. */
export interface TerrainTarget {
  x: number;
  z: number;
}

function clamp01(value: number): number {
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Hermite fade, so noise and falloffs have no visible seams. */
function smoothstep(t: number): number {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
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
function generateHeight(x: number, z: number, seed: number): number {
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
function gradientNormal(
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
 * Paint one ground vertex in the Tycoon palette: green grass that lightens with
 * altitude, sand near (and under) the waterline, dirt on steep slopes and grey
 * rock on the high peaks. `height` and `normal` come from the same sample.
 */
function paintVertex(
  out: Float32Array,
  offset: number,
  ix: number,
  iz: number,
  height: number,
  ny: number,
  seed: number,
): void {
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
  const slope = 1 - smoothstep(clamp01((ny - 0.6) / 0.28));
  r = lerp(r, DIRT[0], slope * 0.85);
  g = lerp(g, DIRT[1], slope * 0.85);
  b = lerp(b, DIRT[2], slope * 0.85);

  // The highest tops are bare rock.
  const rock = smoothstep(clamp01((height - 5.4) / 1.9));
  r = lerp(r, ROCK[0], rock);
  g = lerp(g, ROCK[1], rock);
  b = lerp(b, ROCK[2], rock);

  // A tiny deterministic grain keeps large flat areas from looking flat-shaded.
  const grain = (hash2(ix, iz, seed + 991) - 0.5) * 0.05;

  out[offset] = clamp01(r + grain);
  out[offset + 1] = clamp01(g + grain);
  out[offset + 2] = clamp01(b + grain);
}

export class TerrainWorld implements WorldProvider {
  readonly seed: number;

  /** Row-major heightmap samples, index = iz * TERRAIN_SAMPLES + ix. */
  private heights: Float32Array;
  private terrainGeometry: GeometryData;
  private waterGeometry: GeometryData;
  private items: Renderable[];
  private disposed: boolean;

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
    this.terrainGeometry = this.buildTerrainGeometry();
    this.waterGeometry = buildWaterGeometry();
    this.items = [
      { id: 0, lod: 0, geometry: this.terrainGeometry, materialKey: 'terrain' },
      { id: 1, lod: 0, geometry: this.waterGeometry, materialKey: 'water' },
    ];
    this.disposed = false;
  }

  /** Build the world. The constructor already did, so this only re-asserts it. */
  async load(): Promise<void> {
    if (this.disposed) return;
    this.rebuildTerrain();
  }

  /** No chunk streaming: the whole heightmap is always resident. */
  update(_dt: number, _camera: V3): void {
    // Intentionally empty in this single-tile world.
  }

  renderables(): ReadonlyArray<Renderable> {
    return this.items;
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

  /**
   * March along the ray in RAY_STEP increments until it dips below the surface,
   * then bisect the last interval for a precise hit point.
   */
  raycast(origin: V3, direction: V3, maxDistance: number = MAX_RAY_DISTANCE): RaycastHit | null {
    if (this.disposed) return null;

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

  /** Raise the ground inside a circle; the mesh is rebuilt after the edit. */
  raise(cx: number, cz: number, radius: number, amount: number): void {
    this.terraform(cx, cz, radius, amount);
  }

  /** Lower the ground inside a circle; the mesh is rebuilt after the edit. */
  lower(cx: number, cz: number, radius: number, amount: number): void {
    this.terraform(cx, cz, radius, -amount);
  }

  /** Drop the heightmap and geometry; later edits and raycasts become no-ops. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.heights = new Float32Array(0);
    const empty: GeometryData = {
      positions: new Float32Array(0),
      normals: new Float32Array(0),
      uvs: new Float32Array(0),
      indices: new Uint32Array(0),
    };
    this.terrainGeometry = empty;
    this.waterGeometry = empty;
    this.items = [];
  }

  private hitAt(x: number, y: number, z: number): RaycastHit {
    return {
      point: { x, y, z },
      normal: this.normalAt(x, z, CELL_SIZE * 0.75),
      target: { x, z } satisfies TerrainTarget,
    };
  }

  /**
   * Smooth circular falloff (cosine), applied to every heightmap sample inside
   * the radius, then a fresh terrain GeometryData so the backend sees the edit.
   */
  private terraform(cx: number, cz: number, radius: number, delta: number): void {
    if (this.disposed) return;
    if (!Number.isFinite(cx) || !Number.isFinite(cz)) return;
    if (!Number.isFinite(radius) || radius <= 0) return;
    if (!Number.isFinite(delta) || delta === 0) return;

    const minIx = Math.max(0, Math.floor((cx - radius) / CELL_SIZE));
    const maxIx = Math.min(TERRAIN_CELLS, Math.ceil((cx + radius) / CELL_SIZE));
    const minIz = Math.max(0, Math.floor((cz - radius) / CELL_SIZE));
    const maxIz = Math.min(TERRAIN_CELLS, Math.ceil((cz + radius) / CELL_SIZE));

    for (let iz = minIz; iz <= maxIz; iz++) {
      for (let ix = minIx; ix <= maxIx; ix++) {
        const x = ix * CELL_SIZE;
        const z = iz * CELL_SIZE;
        const d = Math.hypot(x - cx, z - cz);
        if (d > radius) continue;
        const falloff = 0.5 * (1 + Math.cos((Math.PI * d) / radius));
        const index = iz * TERRAIN_SAMPLES + ix;
        this.heights[index] = clamp(
          Math.round(this.heights[index] + delta * falloff),
          0,
          MAX_HEIGHT,
        );
      }
    }

    this.rebuildTerrain();
  }

  /** Raw heightmap sample, clamped at the borders. */
  private sampleAt(ix: number, iz: number): number {
    return this.heights[gridIndex(iz) * TERRAIN_SAMPLES + gridIndex(ix)];
  }

  /** Rebuild the terrain mesh into a fresh GeometryData object. */
  private rebuildTerrain(): void {
    if (this.disposed) return;
    this.terrainGeometry = this.buildTerrainGeometry();
    this.items = [
      { id: 0, lod: 0, geometry: this.terrainGeometry, materialKey: 'terrain' },
      { id: 1, lod: 0, geometry: this.waterGeometry, materialKey: 'water' },
    ];
  }

  private buildTerrainGeometry(): GeometryData {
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
        const height = this.sampleAt(ix, iz);

        // Smooth normals from the sampled neighbours (one-sided at the border).
        const normal = gradientNormal(
          this.sampleAt(ix - 1, iz),
          this.sampleAt(ix + 1, iz),
          this.sampleAt(ix, iz - 1),
          this.sampleAt(ix, iz + 1),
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

        paintVertex(colors, p, ix, iz, height, normal.y, this.seed);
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
}

/** One flat quad at WATER_LEVEL covering the whole world. */
function buildWaterGeometry(): GeometryData {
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
