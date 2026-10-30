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

import { CELL_SIZE, TERRAIN_CELLS, TERRAIN_SAMPLES, buildTerrainGeometry } from '../../game/terrain-data.ts';
import type { GeometryData } from '../../contracts/world-provider.ts';

/** What the caller sends. A plain object: structured-cloneable by design. */
export interface TerrainRequest {
  /** Row-major heights, index = iz * TERRAIN_SAMPLES + ix. */
  heights: Float32Array;
  seed: number;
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
  const g = buildTerrainGeometry(map as never);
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
 * A mesh builder that may be asynchronous. `build` resolves to geometry plus the
 * heights it was built from, so the caller can tell what it is holding.
 */
export interface TerrainMesher {
  /** Start a build. */
  build(request: TerrainRequest): Promise<{ geometry: GeometryData; heights: Float32Array }>;
  /** True when the work happens off the main thread. */
  readonly offloaded: boolean;
  dispose(): void;
}

/**
 * The synchronous mesher, used for `?noworker` and in tests.
 *
 * It still returns a promise so callers have one code path; the work itself
 * happens before the promise settles, which is exactly the behaviour we want to
 * be able to fall back to.
 */
export function inlineMesher(): TerrainMesher {
  return {
    offloaded: false,
    build(request: TerrainRequest) {
      const response = meshFromHeights(request);
      return Promise.resolve({ geometry: toGeometry(response), heights: response.heights });
    },
    dispose() {},
  };
}

/**
 * Latest-wins bookkeeping: while a build is running the player may edit the
 * terrain several more times (holding R), and only the newest height map is
 * worth applying. Without this, an older result could land after a newer one and
 * the ground would jump back.
 */
export class LatestWins {
  private generation = 0;

  /** Claim a generation for a new request. */
  next(): number {
    return ++this.generation;
  }

  /** Is this result still the newest one? */
  isCurrent(gen: number): boolean {
    return gen === this.generation;
  }
}

/**
 * The real off-thread mesher.
 *
 * `createWorker` is injected rather than constructed here so this file stays
 * importable in Node (there is no `Worker` global there) and so the browser check
 * can pass a stub. The caller in web/ does `new Worker(new URL(...))`.
 *
 * Requests are served one at a time: a build takes a few milliseconds and
 * queueing five of them while a player holds R would only add latency to the one
 * that matters.
 */
export function workerMesher(createWorker: () => Worker): TerrainMesher {
  const worker = createWorker();
  let nextId = 1;
  const pending = new Map<number, { resolve: (r: { geometry: GeometryData; heights: Float32Array }) => void; reject: (e: Error) => void }>();
  let disposed = false;

  worker.onmessage = (event: MessageEvent) => {
    const data = event.data as { id: number; ok: boolean; response?: TerrainResponse; error?: string };
    const entry = pending.get(data.id);
    if (!entry) return;
    pending.delete(data.id);
    if (data.ok && data.response) {
      entry.resolve({ geometry: toGeometry(data.response), heights: data.response.heights });
    } else {
      entry.reject(new Error(data.error ?? 'onbekende worker-fout'));
    }
  };
  worker.onerror = (event) => {
    const error = new Error(`terrein-worker viel uit: ${event.message ?? 'onbekend'}`);
    for (const entry of pending.values()) entry.reject(error);
    pending.clear();
  };

  return {
    offloaded: true,
    build(request: TerrainRequest) {
      if (disposed) return Promise.reject(new Error('deze mesher is opgeruimd'));
      const id = nextId++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        // The heights array is copied rather than transferred: the caller keeps
        // its own copy as the "what did I ask for" reference.
        const payload: TerrainRequest & { id: number } = { id, heights: request.heights.slice(), seed: request.seed };
        worker.postMessage(payload);
      });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const entry of pending.values()) entry.reject(new Error('mesher opgeruimd'));
      pending.clear();
      worker.terminate();
    },
  };
}
