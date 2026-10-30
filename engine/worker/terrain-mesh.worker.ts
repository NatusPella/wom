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

import { meshFromHeights, terrainTransferables, type TerrainRequest } from './terrain-mesh.ts';

interface WorkerScope {
  onmessage: ((event: MessageEvent<TerrainRequest & { id: number }>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
}

const scope = self as unknown as WorkerScope;

scope.onmessage = (event) => {
  const { id, heights, seed } = event.data;
  try {
    const response = meshFromHeights({ heights, seed });
    scope.postMessage({ id, ok: true, response }, terrainTransferables(response));
  } catch (error) {
    // A mesh failure must not kill the worker silently: the caller shows a
    // message and can fall back to the synchronous path.
    scope.postMessage({ id, ok: false, error: String(error) });
  }
};
