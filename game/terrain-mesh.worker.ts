// The worker side of the terrain mesh offload.
//
// This file is what a Worker runs: it waits for TerrainRequest messages, meshes
// them, and posts the buffers back — transferred, not copied (the arrays are
// ~113 kB and copying them defeats the point of moving the work off-thread).
//
// It contains no game logic of its own: the meshing lives in terrain-mesh.ts so
// the synchronous path and this one cannot diverge.
//
// Loaded via `new Worker(url, { type: 'module' })`.

import { meshFromHeights, terrainTransferables, type TerrainRequest, type TerrainResponse } from './terrain-mesh.ts';
import { serveMeshJobs } from '../engine/worker/mesh-offload.ts';

interface WorkerScope {
  onmessage: ((event: MessageEvent<{ id: number; request: TerrainRequest }>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
}

const scope = self as unknown as WorkerScope;

// The framing (id, ok, error, transferables) belongs to the engine, so the two
// sides of the wire cannot drift apart.
serveMeshJobs<TerrainRequest, TerrainResponse>(
  scope,
  (request) => meshFromHeights(request),
  terrainTransferables,
);
