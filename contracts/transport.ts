// The Transport contract is the only network dependency of the sync kernel.
// Everything above it (protocol, session) works against this interface, so
// the same kernel runs on an in-memory transport (tests / local Samen
// spelen), WebRTC (browser), Electron IPC, or a dedicated server.
//
// A transport is UNRELIABLE and UNORDERED: bytes may be dropped, duplicated
// or reordered. Reliability and ordering live in the protocol layer above.
// Each onmessage call delivers exactly one message (boundaries preserved).

export type TransportState = 'open' | 'closed';

export interface Transport {
  /** Link id as seen from the local side: host = 0, guests 1..15. Slot
      assignment is a session concern; this id only keys the link. */
  readonly id: number;
  /** Send one message; returns false when the connection is closed. */
  send(bytes: Uint8Array): boolean;
  close(): void;
  isOpen(): boolean;
  /** One incoming message (boundaries preserved). */
  onmessage: ((bytes: Uint8Array) => void) | null;
  /** open/closed transitions (a dropped guest may rebind the same token). */
  onstate: ((state: TransportState) => void) | null;
}

/** The host side: accepts new guests as their own transports. */
export interface TransportListener {
  onTransport(transport: Transport): void;
  close(): void;
}
