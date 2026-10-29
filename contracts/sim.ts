// The Sim is the deterministic world logic: headless, no DOM, no THREE, no
// wall clock. It runs identically on a host, on a guest (for prediction) and
// on a dedicated server. Solo, Samen spelen and dedicated server differ only
// in WHO runs the sim, never in the sim itself.

export interface Sim<Input = unknown, Snapshot = unknown, FullState = unknown> {
  /** Seed from which the world is deterministically built. */
  readonly seed: number;
  /** Apply one player's input for a fixed slot (0..15). */
  applyInput(slot: number, input: Input): void;
  /** Advance one fixed step (dt is constant, e.g. 1/30 s). */
  step(dt: number): void;
  /** Per-tick state sent to guests (compact / delta). */
  snapshot(): Snapshot;
  /** Full state: late join, resync and save. */
  fullState(): FullState;
  /** Serialize to bytes for persistence. */
  serialize(): Uint8Array;
  /** Rebuild from bytes (loading a save). */
  deserialize(bytes: Uint8Array): void;
}
