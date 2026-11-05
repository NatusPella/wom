// Terrain mesh building off the main thread.
//
// Why this exists: buildTerrainGeometry() walks 97x97 nodes and writes ~113 kB of
// arrays. On the current world that is a few milliseconds and nobody notices, but
// it runs inside the render callback — so every terrain edit steals frames from
// the player. The engine promised "geometry offload without blocking the main
// loop"; this module is that promise.
//
// The seam is deliberately narrow: heights in, buffers out. A worker cannot hold
// the Heightmap (it is a live object the sim mutates), so the caller sends a copy
// of the height samples and gets fresh arrays back. That also means the terrain
// the worker meshes can never drift from the one being simulated mid-request.
//
// `?noworker` is the escape hatch: the identical function runs synchronously, for
// environments without workers and for the tests.
//
// Pure: no DOM, no worker construction at import time.

import {
  CELL_SIZE,
  TERRAIN_CELLS,
  TERRAIN_SAMPLES,
  buildTerrainChunkGeometry,
  buildTerrainGeometry,
} from './terrain-data.ts';
import type { GeometryData } from '../contracts/world-provider.ts';
import {
  inlineOffloader,
  workerOffloader,
  type GeometryOffloader,
} from '../engine/worker/mesh-offload.ts';

export { LatestWins } from '../engine/worker/mesh-offload.ts';

/** What the caller sends. A plain object: structured-cloneable by design. */
export interface TerrainRequest {
  /** Row-major heights, index = iz * TERRAIN_SAMPLES + ix. */
  heights: Float32Array;
  seed: number;
  /** Alleen deze chunk meshen (#75); zonder veld wordt de hele wereld gemesht. */
  chunk?: { x: number; z: number; step: number };
}

/** What comes back. Arrays are transferred, not copied. */
export interface TerrainResponse {
  heights: Float32Array;
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
}

/**
 * Build the mesh from raw heights. This is the function that runs inside the
 * worker *and* on the main thread for `?noworker`, so both paths cannot drift.
 *
 * It works on a minimal stand-in for Heightmap rather than a real one, because
 * the mesh builder only needs `heightAtNode`.
 */
export function meshFromHeights(request: TerrainRequest): TerrainResponse {
  const heights = request.heights;
  if (heights.length !== TERRAIN_SAMPLES * TERRAIN_SAMPLES) {
    throw new RangeError(
      `meshFromHeights: verwacht ${TERRAIN_SAMPLES * TERRAIN_SAMPLES} hoogtes, kreeg ${heights.length}`,
    );
  }
  const map = {
    seed: request.seed,
    heights,
    // The builder samples one past the edge for smooth normals; clamp instead of
    // reading undefined (the real Heightmap clamps the same way).
    heightAtNode(ix: number, iz: number): number {
      const x = ix < 0 ? 0 : ix >= TERRAIN_SAMPLES ? TERRAIN_SAMPLES - 1 : ix;
      const z = iz < 0 ? 0 : iz >= TERRAIN_SAMPLES ? TERRAIN_SAMPLES - 1 : iz;
      return heights[z * TERRAIN_SAMPLES + x];
    },
  };
  const g = request.chunk
    ? buildTerrainChunkGeometry(map as never, request.chunk.x, request.chunk.z, request.chunk.step)
    : buildTerrainGeometry(map as never);
  return {
    heights,
    positions: g.positions,
    normals: g.normals,
    uvs: g.uvs,
    colors: g.colors ?? new Float32Array(0),
    indices: g.indices as Uint32Array,
  };
}

/** The buffers worth transferring. */
export function terrainTransferables(response: TerrainResponse): Transferable[] {
  return [
    response.heights.buffer,
    response.positions.buffer,
    response.normals.buffer,
    response.uvs.buffer,
    response.colors.buffer,
    response.indices.buffer,
  ] as Transferable[];
}

/** Turn a response back into the shape the renderer wants. */
export function toGeometry(response: TerrainResponse): GeometryData {
  return {
    positions: response.positions,
    normals: response.normals,
    uvs: response.uvs,
    indices: response.indices,
    colors: response.colors.length > 0 ? response.colors : undefined,
  };
}

/** Constants the caller would otherwise have to import from the game layer. */
export const TERRAIN_MESH_INFO = {
  samples: TERRAIN_SAMPLES,
  cells: TERRAIN_CELLS,
  cellSize: CELL_SIZE,
} as const;

/**
 * The terrain's own seam over the engine's generic offloader: the caller gets the
 * heights back with the geometry, so `world-game` can tell which height map a
 * mesh belongs to without knowing anything about worker framing.
 */
export interface TerrainMesher {
  build(request: TerrainRequest): Promise<{ geometry: GeometryData; heights: Float32Array }>;
  readonly offloaded: boolean;
  dispose(): void;
}

function wrap(inner: GeometryOffloader<TerrainRequest, TerrainResponse>): TerrainMesher {
  return {
    get offloaded() { return inner.offloaded; },
    async build(request: TerrainRequest) {
      const result = await inner.build(request);
      return { geometry: result.geometry, heights: result.data.heights };
    },
    dispose: () => inner.dispose(),
  };
}

/**
 * The synchronous mesher, used for `?noworker` and in tests.
 *
 * It still returns a promise so callers have one code path; the work itself
 * happens before the promise settles, which is exactly the behaviour we want to
 * be able to fall back to.
 */
export function inlineMesher(): TerrainMesher {
  return wrap(inlineOffloader(meshFromHeights, toGeometry));
}

/**
 * The real off-thread mesher. The framing lives in the engine; only the meshing
 * function is ours, which is what keeps the engine free of terrain knowledge.
 */
export function workerMesher(createWorker: () => Worker): TerrainMesher {
  return wrap(workerOffloader<TerrainRequest, TerrainResponse>({ createWorker, toGeometry }));
}

