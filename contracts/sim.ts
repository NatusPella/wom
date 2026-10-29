// The Sim is the deterministic world logic: headless, no DOM, no THREE, no
// wall clock. It runs identically on a host, on a guest (for prediction) and
// on a dedicated server. Solo, Samen spelen and dedicated server differ only
// in WHO runs the sim, never in the sim itself.
//
// Everything that crosses the wire is bytes, so the kernel stays bytes-only:
// input in, snapshot out, and serialize() for late join / resync / save. The
// sim owns its own codec (encode/decode of input, snapshot and full state).

export interface Sim {
  /** Seed the world was built from; deserialize() restores it from bytes. */
  seed: number;
  /** Decode wire bytes and apply one player's input for a fixed slot (0..15). */
  applyInput(slot: number, input: Uint8Array): void;
  /** Advance one fixed step (dt constant, e.g. 1/30 s; no clock reads). */
  step(dt: number): void;
  /** Per-snapshot-interval delta, encoded (best-effort, e.g. 20 Hz). */
  snapshot(): Uint8Array;
  /** Full world state as bytes: the disk save AND the wire resync / join. */
  serialize(): Uint8Array;
  /** Rebuild the world (and its seed) from bytes produced by serialize(). */
  deserialize(bytes: Uint8Array): void;
}
