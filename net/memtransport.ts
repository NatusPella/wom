// Deterministic in-memory Transport for tests and local Samen spelen. Two ends
// connected by a simulated timeline with latency, jitter and loss, driven by a
// seeded PRNG so every run is reproducible. This is the reference
// implementation of the Transport contract (see ../contracts/transport.ts).
//
// Reliability is NOT added here: the protocol layer above does that, so loss
// is genuinely exercised (like the real network).

import type { Transport, TransportState } from '../contracts/transport.ts';

/** Deterministic PRNG (xorshift32): same seed -> same sequence. */
export function makeRng(seed = 1): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

export interface LinkConfig {
  /** base one-way delay in seconds */
  latency?: number;
  /** random extra delay in seconds (uniform 0..jitter) */
  jitter?: number;
  /** probability 0..1 that a message is dropped */
  loss?: number;
  /** seed for the deterministic RNG */
  seed?: number;
}

interface QueueItem {
  at: number;
  to: 'a' | 'b';
  bytes: Uint8Array;
}

export interface LinkStats {
  sent: number;
  dropped: number;
  queued: number;
}

/** A link between two peers (a and b); each side is a Transport. */
export function createLink(cfg: LinkConfig = {}, idA = 0, idB = 0) {
  const latency = cfg.latency ?? 0;
  const jitter = cfg.jitter ?? 0;
  const loss = cfg.loss ?? 0;
  const rng = makeRng(cfg.seed ?? 1);

  let now = 0;
  let open = true;
  let sent = 0;
  let dropped = 0;
  const queue: QueueItem[] = [];
  const ends = new Set<Transport>();

  function setOpen(v: boolean) {
    if (open === v) return;
    open = v;
    const state: TransportState = open ? 'open' : 'closed';
    for (const e of ends) e.onstate?.(state);
  }

  function makeEnd(id: number, peer: 'a' | 'b'): Transport {
    const end: Transport = {
      id,
      onmessage: null,
      onstate: null,
      isOpen: () => open,
      send(bytes) {
        if (!open) return false;
        sent++;
        if (rng() < loss) { dropped++; return true; }
        queue.push({ at: now + latency + rng() * jitter, to: peer, bytes: bytes.slice() });
        return true;
      },
      close() { setOpen(false); },
    };
    ends.add(end);
    return end;
  }

  const a = makeEnd(idA, 'b');
  const b = makeEnd(idB, 'a');

  function advance(dt: number) {
    now += dt;
    queue.sort((x, y) => x.at - y.at);
    while (queue.length && queue[0].at <= now) {
      const m = queue.shift()!;
      const end = m.to === 'a' ? a : b;
      if (open && end.onmessage) end.onmessage(m.bytes);
    }
  }

  function stats(): LinkStats {
    return { sent, dropped, queued: queue.length };
  }

  return {
    a,
    b,
    advance,
    stats,
    /** simulate a disconnect (drops the queue) */
    cut() { setOpen(false); queue.length = 0; },
    /** reconnect after cut */
    restore() { setOpen(true); },
  };
}
