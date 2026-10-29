// The Transport contract is the only network dependency of the sync kernel.
// Everything above it (protocol, session) works against this interface, so
// the same kernel runs on an in-memory transport (tests / local Samen
// spelen), WebRTC (browser), Electron IPC, or a dedicated server.

export type TransportState = 'open' | 'closed';

export interface Transport {
  /** Unique per connection: host = 0, guests 1..15 (star topology, max 16). */
  readonly id: number;
  /** Send bytes; returns false when the connection is closed. */
  send(bytes: Uint8Array): boolean;
  close(): void;
  isOpen(): boolean;
  /** Incoming bytes from the peer. */
  onmessage: ((bytes: Uint8Array) => void) | null;
  /** open/closed transitions (a dropped guest may rebind the same token). */
  onstate: ((state: TransportState) => void) | null;
}

/** The host side: accepts new guests as their own transports. */
export interface TransportListener {
  onTransport(transport: Transport): void;
  close(): void;
}
