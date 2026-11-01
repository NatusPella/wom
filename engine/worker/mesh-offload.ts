// Offloading geometry building to a worker, without knowing what geometry is.
//
// Why this lives in the engine: the promise is "the runtime can move geometry
// work off the main thread without blocking the loop". The runtime must not know
// what a terrain, a voxel or an OSM tile is, so this file only carries the parts
// that are the same for every world: request/reply framing, a worker handle, the
// transfer list, and latest-wins bookkeeping. The actual meshing function stays
// in the game (game/terrain-mesh.ts), which is the only reason this module can be
// shared with the second game on this runtime.
//
// `createWorker` is injected rather than constructed here: there is no `Worker`
// global in Node, so this file has to stay importable by the tests.
//
// Pure: no DOM, no worker construction at import time.

import type { GeometryData } from '../../contracts/world-provider.ts';

/** A request on the wire: the caller's payload plus a correlation id. */
export interface MeshJob<TRequest> {
  id: number;
  request: TRequest;
}

/** What the worker sends back. */
export interface MeshReply<TResponse> {
  id: number;
  ok: boolean;
  response?: TResponse;
  error?: string;
}

export interface OffloadResult<TResponse> {
  geometry: GeometryData;
  data: TResponse;
}

/**
 * A geometry builder that may be asynchronous and may run elsewhere.
 *
 * `build` resolves to the geometry plus the worker's own reply, so the caller can
 * tell what it is holding (e.g. which heights the mesh belongs to).
 */
export interface GeometryOffloader<TRequest, TResponse> {
  build(request: TRequest): Promise<OffloadResult<TResponse>>;
  /** True when the work happens off the main thread. */
  readonly offloaded: boolean;
  dispose(): void;
}

/**
 * Latest-wins bookkeeping: while a build is running the player may edit the world
 * several more times, and only the newest request is worth applying. Without
 * this, an older result could land after a newer one and the geometry — the
 * ground — would visibly jump back.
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

export interface OffloaderOptions<TRequest, TResponse> {
  createWorker: () => Worker;
  /** Turn a worker reply into the shape the renderer wants. */
  toGeometry: (response: TResponse) => GeometryData;
}

/**
 * The real off-thread offloader.
 *
 * Requests are served one at a time: a build takes a few milliseconds and
 * queueing five of them while a player holds a key would only add latency to the
 * one that matters.
 */
export function workerOffloader<TRequest, TResponse>(
  options: OffloaderOptions<TRequest, TResponse>,
): GeometryOffloader<TRequest, TResponse> {
  const worker = options.createWorker();
  let nextId = 1;
  let disposed = false;
  const pending = new Map<number, {
    resolve: (r: OffloadResult<TResponse>) => void;
    reject: (e: Error) => void;
  }>();

  worker.onmessage = (event: MessageEvent) => {
    const data = event.data as MeshReply<TResponse>;
    const entry = pending.get(data.id);
    if (!entry) return;
    pending.delete(data.id);
    if (data.ok && data.response !== undefined) {
      entry.resolve({ geometry: options.toGeometry(data.response), data: data.response });
    } else {
      entry.reject(new Error(data.error ?? 'onbekende worker-fout'));
    }
  };
  worker.onerror = (event) => {
    const error = new Error(`worker viel uit: ${(event as ErrorEvent).message ?? 'onbekend'}`);
    for (const entry of pending.values()) entry.reject(error);
    pending.clear();
  };

  return {
    offloaded: true,
    build(request: TRequest) {
      if (disposed) return Promise.reject(new Error('deze offloader is opgeruimd'));
      const id = nextId++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        worker.postMessage({ id, request } satisfies MeshJob<TRequest>);
      });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const entry of pending.values()) entry.reject(new Error('offloader opgeruimd'));
      pending.clear();
      worker.terminate();
    },
  };
}

/**
 * The synchronous offloader, used for `?noworker` and in tests.
 *
 * It still returns a promise so callers have one code path; the work itself
 * happens before the promise settles, which is exactly the behaviour we want to
 * be able to fall back to.
 */
export function inlineOffloader<TRequest, TResponse>(
  build: (request: TRequest) => TResponse,
  toGeometry: (response: TResponse) => GeometryData,
): GeometryOffloader<TRequest, TResponse> {
  return {
    offloaded: false,
    build(request: TRequest) {
      try {
        const response = build(request);
        return Promise.resolve({ geometry: toGeometry(response), data: response });
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
    },
    dispose() {},
  };
}

/**
 * The worker-side half: serve requests until the worker is closed.
 *
 * Both entry points (game/terrain-mesh.worker.ts for real, tests for a fake)
 * share this so the framing can never drift between the two sides.
 */
export function serveMeshJobs<TRequest, TResponse>(
  scope: {
    onmessage: ((event: MessageEvent<MeshJob<TRequest>>) => void) | null;
    postMessage(message: unknown, transfer?: Transferable[]): void;
  },
  mesh: (request: TRequest) => TResponse,
  transferables: (response: TResponse) => Transferable[],
): void {
  scope.onmessage = (event) => {
    const { id, request } = event.data;
    try {
      const response = mesh(request);
      scope.postMessage({ id, ok: true, response } satisfies MeshReply<TResponse>, transferables(response));
    } catch (error) {
      // A mesh failure must not kill the worker silently: the caller shows a
      // message and can fall back to the synchronous path.
      scope.postMessage({ id, ok: false, error: String(error) } satisfies MeshReply<TResponse>);
    }
  };
}
