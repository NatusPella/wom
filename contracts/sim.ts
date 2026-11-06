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
  /** Optional (guest side): apply a delta produced by snapshot(). A sim whose
      deltas are self-contained (full state) can omit it; a game with a static
      terrain sends deltas and implements this to consume them. See ADR 0002. */
  applySnapshot?(bytes: Uint8Array): void;
  /** Full world state as bytes: the disk save AND the wire resync / join. */
  serialize(): Uint8Array;
  /** Rebuild the world (and its seed) from bytes produced by serialize(). */
  deserialize(bytes: Uint8Array): void;
  /** Optional: make sure a player exists for this slot. The net kernel calls it
      when a participant joins, so a joining client has a body to look from
      before it has sent any input. A sim without players can omit it. */
  ensurePlayer?(slot: number): void;
  /** Optional: drop a player's body. The net kernel calls it when the host
      removes someone: a body nobody drives would keep standing in the world and
      keep showing up for the other guests. A sim without players can omit it. */
  removePlayer?(slot: number): void;
  /** Optional: the body of one slot, used by the host after a host switch
      (#101) to reuse the body that is already in the world instead of making a
      new player. A sim without players can omit it. */
  playerAt?(slot: number): unknown;
  /** Optional: all slots that have a body. A guest uses it to elect one new
      host after a host switch (#101); the election must be deterministic, so
      the list is sorted by the caller, not by the map. */
  playerSlots?(): readonly number[];
}
