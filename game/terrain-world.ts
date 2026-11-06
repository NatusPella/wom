// The live terrain of one world (#118, ADR 0013): the base height is a pure
// function of (seed, coordinate) and everything a player changes lives in a
// sparse override map. That is the whole world state: seed + deltas.
//
// `heightAt`/`heightAtNode` return base + override, so the sim, the raycast and
// the renderer all read the same world without a global heightmap. Chunks of
// TERRAIN_CHUNK_CELLS x TERRAIN_CHUNK_CELLS cells are generated on demand and
// cached; a chunk outside the streaming radius can be released without losing
// anything, because it can always be regenerated from the seed.
//
// Pure and deterministic: no THREE, no DOM, no clock, no Math.random, no
// global state. The same seed and the same deltas give the same world on every
// machine, which is what makes Samen spelen work (the guest regenerates the
// chunks itself and only receives edits).

import type { RaycastHit, V3 } from '../contracts/world-provider.ts';
import {
  CELL_SIZE,
  MAX_HEIGHT,
  TERRAIN_CHUNK_CELLS,
  TERRAIN_SAMPLES,
  WATER_LEVEL,
  baseHeightAt,
  clamp,
  gradientNormal,
  legacyBaseHeightAt,
} from './terrain-data.ts';
import type { TerrainNode } from './terrain-delta.ts';

/** Grid points per chunk side: a chunk of N cells has N + 1 grid points. */
export const CHUNK_NODES = TERRAIN_CHUNK_CELLS + 1;

/** Marching parameters for raycasts against the surface. */
const MAX_RAY_DISTANCE = 80;
const RAY_STEP = 0.25;
const BISECT_STEPS = 14;

/** How many chunks stay resident by default: memory is bounded, not the world. */
export const DEFAULT_MAX_CACHED_CHUNKS = 256;
/**
 * How far (in chunks) `nearestWater` searches around a position. A practical
 * reach, not a world border: no water within 5 chunks (~240 m) reads as "none
 * nearby", which is what an animal should conclude.
 */
const MAX_WATER_CHUNK_RADIUS = 5;
/** Water is sampled every two cells, exactly like the old global lake list. */
const WATER_SAMPLE_STEP = 2;

/** One generated chunk: its quantised node heights plus cached water nodes. */
export interface TerrainChunk {
  readonly cx: number;
  readonly cz: number;
  /** (N + 1)^2 node heights, row-major local coordinates. */
  readonly heights: Float32Array;
}

interface CachedChunk extends TerrainChunk {
  /** Water sample nodes in this chunk, or null when not built yet. */
  water: ReadonlyArray<{ x: number; z: number }> | null;
}

/** Options for the procedural world; the defaults are what the game uses. */
/**
 * A saved world from before ADR 0014: inside this square the old 0..8 m
 * terrain rule applies, so unedited ground does not move when an old save is
 * opened in the endless world.
 */
export interface LegacyIsland {
  x0: number;
  z0: number;
  size: number;
}

export interface TerrainWorldOptions {
  /** Maximum resident chunks; older chunks are dropped first. */
  maxCachedChunks?: number;
  /** Old fixed-world region saved before ADR 0014, if any. */
  legacyIsland?: LegacyIsland | null;
}

/** Key for the sparse delta map; supports negative coordinates. */
function nodeKey(ix: number, iz: number): string {
  return `${ix},${iz}`;
}

function chunkKey(cx: number, cz: number): string {
  return `${cx},${cz}`;
}

export class TerrainWorld {
  /** Seed of the base world. Changes when a save is restored. */
  seed: number;
  readonly maxCachedChunks: number;
  /** Sparse overrides: only nodes that differ from the generated base. */
  private overrides = new Map<string, number>();
  private chunks = new Map<string, CachedChunk>();
  /** LEGACY render window (see `heights`); only materialised when asked for. */
  private window: Float32Array | null = null;
  private windowDirty = true;
  /**
   * Bumped on every terrain change. The streaming renderer can compare it to
   * know whether a chunk it cached is still current.
   */
  private revision = 0;
  /** Old fixed-world region (#164); null for worlds generated with the new relief. */
  legacyIsland: LegacyIsland | null = null;

  constructor(seed: number, options: TerrainWorldOptions = {}) {
    this.seed = seed >>> 0;
    this.maxCachedChunks = Math.max(1, Math.trunc(options.maxCachedChunks ?? DEFAULT_MAX_CACHED_CHUNKS));
    this.legacyIsland = options.legacyIsland ?? null;
  }

  // ---- base + deltas -------------------------------------------------------

  /** Changes on every terrain edit; stable otherwise. */
  get terrainRevision(): number {
    return this.revision;
  }

  /** How many nodes differ from the generated base (the size of the delta). */
  get deltaCount(): number {
    return this.overrides.size;
  }

  /** Quantised height of one grid node: base + delta. Pure per (seed, deltas). */
  heightAtNode(ix: number, iz: number): number {
    const override = this.overrides.get(nodeKey(ix, iz));
    return override !== undefined ? override : this.baseAt(ix, iz);
  }

  /** The unedited ground under a node: new relief, or the legacy island's rule. */
  baseAt(ix: number, iz: number): number {
    const island = this.legacyIsland;
    if (island && ix >= island.x0 && iz >= island.z0
      && ix < island.x0 + island.size && iz < island.z0 + island.size) {
      return legacyBaseHeightAt(ix, iz, this.seed);
    }
    return baseHeightAt(ix, iz, this.seed);
  }

  /** Bilinearly interpolated height in metres, defined for every coordinate. */
  heightAt(x: number, z: number): number {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return 0;
    const gx = x / CELL_SIZE;
    const gz = z / CELL_SIZE;
    const ix = Math.floor(gx);
    const iz = Math.floor(gz);
    const fx = gx - ix;
    const fz = gz - iz;
    const h00 = this.heightAtNode(ix, iz);
    const h10 = this.heightAtNode(ix + 1, iz);
    const h01 = this.heightAtNode(ix, iz + 1);
    const h11 = this.heightAtNode(ix + 1, iz + 1);

    const top = h00 + (h10 - h00) * fx;
    const bottom = h01 + (h11 - h01) * fx;
    return top + (bottom - top) * fz;
  }

  /** Up-facing surface normal from the height gradient. */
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
   * Apply one absolute node height (host snapshot or restored save). A height
   * equal to the base removes the override, so the delta stays sparse.
   * Returns true when anything changed.
   */
  setNodeHeight(ix: number, iz: number, height: number): boolean {
    if (!Number.isFinite(height)) return false;
    const value = clamp(Math.round(height), 0, MAX_HEIGHT);
    const current = this.heightAtNode(ix, iz);
    if (value === current) return false;
    const base = this.baseAt(ix, iz);
    if (value === base) this.overrides.delete(nodeKey(ix, iz));
    else this.overrides.set(nodeKey(ix, iz), value);
    this.invalidateNode(ix, iz);
    return true;
  }

  /** Apply a batch of absolute node heights, e.g. a guest snapshot delta. */
  applyDeltas(nodes: ReadonlyArray<TerrainNode>): void {
    for (const node of nodes) this.setNodeHeight(node.ix, node.iz, node.height);
  }

  /**
   * Sparse circular falloff (cosine) applied to every node inside the radius,
   * exactly like the old heightmap terraform. Returns the nodes that changed,
   * sorted by (iz, ix), so the caller can send them as a deterministic delta.
   */
  terraform(cx: number, cz: number, radius: number, delta: number): TerrainNode[] {
    if (!Number.isFinite(cx) || !Number.isFinite(cz)) return [];
    if (!Number.isFinite(radius) || radius <= 0) return [];
    if (!Number.isFinite(delta) || delta === 0) return [];

    const minIx = Math.floor((cx - radius) / CELL_SIZE);
    const maxIx = Math.ceil((cx + radius) / CELL_SIZE);
    const minIz = Math.floor((cz - radius) / CELL_SIZE);
    const maxIz = Math.ceil((cz + radius) / CELL_SIZE);

    const changed: TerrainNode[] = [];
    for (let iz = minIz; iz <= maxIz; iz++) {
      for (let ix = minIx; ix <= maxIx; ix++) {
        const x = ix * CELL_SIZE;
        const z = iz * CELL_SIZE;
        const d = Math.hypot(x - cx, z - cz);
        if (d > radius) continue;
        const falloff = 0.5 * (1 + Math.cos((Math.PI * d) / radius));
        const before = this.heightAtNode(ix, iz);
        const after = clamp(Math.round(before + delta * falloff), 0, MAX_HEIGHT);
        if (after === before) continue;
        if (this.setNodeHeight(ix, iz, after)) changed.push({ ix, iz, height: after });
      }
    }
    changed.sort((a, b) => (a.iz - b.iz) || (a.ix - b.ix));
    return changed;
  }

  /** Every override as a deterministic list, for serialize(): seed + deltas. */
  deltaNodes(): TerrainNode[] {
    const nodes: TerrainNode[] = [];
    for (const [key, height] of this.overrides) {
      const comma = key.indexOf(',');
      const ix = Number(key.slice(0, comma));
      const iz = Number(key.slice(comma + 1));
      nodes.push({ ix, iz, height });
    }
    nodes.sort((a, b) => (a.iz - b.iz) || (a.ix - b.ix));
    return nodes;
  }

  /** Rebuild the world from a save: a seed and its sparse deltas. */
  reset(seed: number, nodes: ReadonlyArray<TerrainNode> = [], legacyIsland: LegacyIsland | null = null): void {
    this.seed = seed >>> 0;
    this.legacyIsland = legacyIsland;
    this.overrides.clear();
    for (const node of nodes) {
      const value = clamp(Math.round(node.height), 0, MAX_HEIGHT);
      if (value !== this.baseAt(node.ix, node.iz)) {
        this.overrides.set(nodeKey(node.ix, node.iz), value);
      }
    }
    this.chunks.clear();
    this.windowDirty = true;
    this.revision++;
  }

  // ---- chunks --------------------------------------------------------------

  /** Number of chunks currently cached. Bounded by `maxCachedChunks`. */
  get chunkCount(): number {
    return this.chunks.size;
  }

  /**
   * One generated chunk of the world (#118). The chunk is cached; a chunk that
   * was released is simply generated again from the seed, which is why memory
   * is bounded by the streaming radius and not by the world.
   */
  chunkAt(cx: number, cz: number): TerrainChunk {
    return this.cachedChunkAt(cx, cz);
  }

  private cachedChunkAt(cx: number, cz: number): CachedChunk {
    const key = chunkKey(cx, cz);
    const cached = this.chunks.get(key);
    if (cached) return cached;

    const heights = new Float32Array(CHUNK_NODES * CHUNK_NODES);
    const originX = cx * TERRAIN_CHUNK_CELLS;
    const originZ = cz * TERRAIN_CHUNK_CELLS;
    for (let j = 0; j < CHUNK_NODES; j++) {
      for (let i = 0; i < CHUNK_NODES; i++) {
        heights[j * CHUNK_NODES + i] = this.heightAtNode(originX + i, originZ + j);
      }
    }
    const chunk: CachedChunk = { cx, cz, heights, water: null };
    this.chunks.set(key, chunk);
    this.evictChunks();
    return chunk;
  }

  /** Drop one cached chunk; it regenerates on the next `chunkAt`. */
  releaseChunk(cx: number, cz: number): void {
    this.chunks.delete(chunkKey(cx, cz));
  }

  /**
   * Keep only the chunks within `radiusChunks` (Chebyshev) of the centre and
   * drop the rest. The streaming loop calls this as the player moves, so a
   * cross-country walk cannot grow memory forever.
   */
  pruneChunks(centerCx: number, centerCz: number, radiusChunks: number): number {
    const radius = Math.max(0, Math.trunc(radiusChunks));
    let dropped = 0;
    for (const [key, chunk] of this.chunks) {
      if (Math.abs(chunk.cx - centerCx) <= radius && Math.abs(chunk.cz - centerCz) <= radius) continue;
      this.chunks.delete(key);
      dropped++;
    }
    return dropped;
  }

  /** Local node height of a chunk (index 0..N on both axes). */
  chunkNode(chunk: TerrainChunk, localIx: number, localIz: number): number {
    const i = clamp(Math.trunc(localIx), 0, TERRAIN_CHUNK_CELLS);
    const j = clamp(Math.trunc(localIz), 0, TERRAIN_CHUNK_CELLS);
    return chunk.heights[j * CHUNK_NODES + i];
  }

  // ---- water ---------------------------------------------------------------

  /**
   * The nearest flooded sample node around (x, z), or null when there is no
   * water within the search radius. Deterministic: chunk cache state never
   * changes the result, only how fast it is found.
   *
   * This replaces the old global "all flooded nodes of the fixed map" list. The
   * same two-cell sampling keeps it consistent with how the old list was built.
   */
  nearestWater(x: number, z: number): { x: number; z: number } | null {
    const chunkX = Math.floor(x / TERRAIN_CHUNK_CELLS);
    const chunkZ = Math.floor(z / TERRAIN_CHUNK_CELLS);
    let best: { x: number; z: number } | null = null;
    let bestD2 = Infinity;

    for (let r = 0; r <= MAX_WATER_CHUNK_RADIUS; r++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const cx = chunkX + dx;
          const cz = chunkZ + dz;
          // Conservative bounding-box distance: a chunk that cannot beat the
          // current best does not even have to be generated.
          const minX = cx * TERRAIN_CHUNK_CELLS;
          const maxX = minX + TERRAIN_CHUNK_CELLS;
          const minZ = cz * TERRAIN_CHUNK_CELLS;
          const maxZ = minZ + TERRAIN_CHUNK_CELLS;
          const bdx = x < minX ? minX - x : (x > maxX ? x - maxX : 0);
          const bdz = z < minZ ? minZ - z : (z > maxZ ? z - maxZ : 0);
          if (bdx * bdx + bdz * bdz > bestD2) continue;

          for (const node of this.waterNodesInChunk(this.cachedChunkAt(cx, cz))) {
            const d2 = (node.x - x) * (node.x - x) + (node.z - z) * (node.z - z);
            if (d2 < bestD2 || (d2 === bestD2 && best !== null && (node.x < best.x || (node.x === best.x && node.z < best.z)))) {
              bestD2 = d2;
              best = node;
            }
          }
        }
      }
      // A chunk in ring r + 1 starts at least r * N cells away from the query
      // chunk's far edge, so nothing further can beat a closer hit.
      if (best !== null && Math.sqrt(bestD2) < r * TERRAIN_CHUNK_CELLS) break;
    }
    return best;
  }

  private waterNodesInChunk(chunk: CachedChunk): ReadonlyArray<{ x: number; z: number }> {
    if (chunk.water !== null) return chunk.water;
    const nodes: Array<{ x: number; z: number }> = [];
    const originX = chunk.cx * TERRAIN_CHUNK_CELLS;
    const originZ = chunk.cz * TERRAIN_CHUNK_CELLS;
    for (let j = 0; j <= TERRAIN_CHUNK_CELLS; j += WATER_SAMPLE_STEP) {
      for (let i = 0; i <= TERRAIN_CHUNK_CELLS; i += WATER_SAMPLE_STEP) {
        if (chunk.heights[j * CHUNK_NODES + i] < WATER_LEVEL) {
          nodes.push({ x: originX + i, z: originZ + j });
        }
      }
    }
    chunk.water = nodes;
    return nodes;
  }

  // ---- raycast -------------------------------------------------------------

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
      target: { x, z },
    };
  }

  // ---- legacy render window (#118 integration) -----------------------------

  /**
   * LEGACY bridge for the fixed-mesh renderer: the 193 x 193 node heights of
   * the old 192 x 192 window, including deltas. `game/world-game.ts` reads this
   * array every frame; the sim no longer does. It is regenerated in place when
   * the terrain changed, so the renderer keeps seeing the same array identity
   * between edits.
   *
   * Remove together with the fixed-window mesh builders once the renderer
   * streams chunks (see the #118 integration notes).
   */
  get heights(): Float32Array {
    if (this.window === null) this.window = new Float32Array(TERRAIN_SAMPLES * TERRAIN_SAMPLES);
    if (this.windowDirty) {
      const window = this.window;
      for (let iz = 0; iz < TERRAIN_SAMPLES; iz++) {
        for (let ix = 0; ix < TERRAIN_SAMPLES; ix++) {
          window[iz * TERRAIN_SAMPLES + ix] = this.heightAtNode(ix, iz);
        }
      }
      this.windowDirty = false;
    }
    return this.window;
  }

  // ---- internals -----------------------------------------------------------

  private invalidateNode(ix: number, iz: number): void {
    // A node on a chunk boundary belongs to two chunks; drop both, so a
    // renderer never holds a chunk that missed the edit.
    const cxs = new Set<number>([Math.floor(ix / TERRAIN_CHUNK_CELLS)]);
    if (ix % TERRAIN_CHUNK_CELLS === 0) cxs.add(ix / TERRAIN_CHUNK_CELLS - 1);
    const czs = new Set<number>([Math.floor(iz / TERRAIN_CHUNK_CELLS)]);
    if (iz % TERRAIN_CHUNK_CELLS === 0) czs.add(iz / TERRAIN_CHUNK_CELLS - 1);
    for (const cx of cxs) {
      for (const cz of czs) this.chunks.delete(chunkKey(cx, cz));
    }
    this.windowDirty = true;
    this.revision++;
  }

  private evictChunks(): void {
    if (this.chunks.size <= this.maxCachedChunks) return;
    // Map keeps insertion order, so the first key is the oldest chunk.
    for (const key of this.chunks.keys()) {
      if (this.chunks.size <= this.maxCachedChunks) break;
      this.chunks.delete(key);
    }
  }
}

