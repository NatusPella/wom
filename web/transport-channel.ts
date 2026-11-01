// A Transport that talks between browser tabs via BroadcastChannel. This is the
// local Samen spelen adapter: same kernel, same protocol, no server and no
// external service. Every message is scoped by the room code and a per-link id,
// so two rooms (or two links in one room) never see each other's bytes.
//
// Messages between guests are addressed to a peer id; the host side receives
// any new peer id as a new connection (TransportListener semantics), and a
// guest talks only to the host (peer id 0).

import type { Transport, TransportListener, TransportState } from '../contracts/transport.ts';

/** Envelope around one transport message on the shared channel. */
interface Envelope {
  /** Room code: the shared secret-ish name of the session. */
  room: string;
  /** Sender link id: 0 for the host, 1.. for guests. */
  from: number;
  /** Receiver link id. */
  to: number;
  /** Message bytes. */
  data: Uint8Array;
  /** Set on close so the peer can fire onstate('closed'). */
  bye?: boolean;
}

const HOST_ID = 0;

export class BroadcastChannelTransport implements Transport {
  readonly id: number;
  onmessage: ((bytes: Uint8Array) => void) | null = null;
  onstate: ((state: TransportState) => void) | null = null;

  private channel: BroadcastChannel;
  private room: string;
  private peer: number;
  private open = true;

  constructor(channel: BroadcastChannel, room: string, id: number, peer: number) {
    this.channel = channel;
    this.room = room;
    this.id = id;
    this.peer = peer;
  }

  isOpen(): boolean {
    return this.open;
  }

  send(bytes: Uint8Array): boolean {
    if (!this.open) return false;
    this.post({ room: this.room, from: this.id, to: this.peer, data: bytes });
    return true;
  }

  close(): void {
    if (!this.open) return;
    this.open = false;
    // Tell the peer explicitly: BroadcastChannel has no per-link close event,
    // and the session relies on onstate('closed') to start its resume window.
    this.post({ room: this.room, from: this.id, to: this.peer, data: new Uint8Array(0), bye: true });
    this.onstate?.('closed');
  }

  /** Deliver an envelope that was addressed to this link. */
  deliver(envelope: Envelope): void {
    if (!this.open) return;
    if (envelope.bye) {
      this.open = false;
      this.onstate?.('closed');
      return;
    }
    this.onmessage?.(envelope.data);
  }

  private post(envelope: Envelope): void {
    this.channel.postMessage(envelope);
  }
}

/**
 * The host side of a room: every new guest link id that shows up becomes its
 * own Transport, exactly like a socket accept loop would.
 */
export class BroadcastChannelListener implements TransportListener {
  /** Set by the caller; every new guest link is offered here. */
  onTransport: (transport: Transport) => void;

  private channel: BroadcastChannel;
  private room: string;
  private links = new Map<number, BroadcastChannelTransport>();
  private nextGuestId = 1;
  private closed = false;

  constructor(channel: BroadcastChannel, room: string, handler: (transport: Transport) => void) {
    this.channel = channel;
    this.room = room;
    this.onTransport = handler;
    channel.addEventListener('message', (event: MessageEvent<Envelope>) => this.onEnvelope(event.data));
  }

  private onEnvelope(envelope: Envelope): void {
    if (this.closed) return;
    if (!envelope || envelope.room !== this.room) return;
    if (envelope.to !== HOST_ID) return;

    let link = this.links.get(envelope.from);
    if (!link) {
      // A guest that announces itself before the host knows it: only a data
      // frame creates a link, so a stray bye never spawns one.
      if (envelope.bye) return;
      if (envelope.from === HOST_ID) return;
      link = new BroadcastChannelTransport(this.channel, this.room, HOST_ID, envelope.from);
      // The transport id stays the host id (0); the peer id identifies the link.
      this.links.set(envelope.from, link);
      this.onTransport(link);
    }
    link.deliver(envelope);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    // Closing the links would fire onstate('closed') on the host session; a
    // deliberate shutdown just drops the channel.
    for (const link of this.links.values()) link.close();
    this.links.clear();
    this.channel.close();
  }

  /** Allocate a fresh guest id (used by the guest bootstrap). */
  allocGuestId(): number {
    return this.nextGuestId++;
  }
}

export interface GuestLink {
  transport: Transport;
  dispose(): void;
}

/** Join a room as a guest: one link to the host, addressed by a fresh id. */
export function joinRoom(room: string, guestId: number): GuestLink {
  const channel = new BroadcastChannel(`wom:${room}`);
  const transport = new BroadcastChannelTransport(channel, room, guestId, HOST_ID);
  channel.addEventListener('message', (event: MessageEvent<Envelope>) => {
    const envelope = event.data;
    if (!envelope || envelope.room !== room) return;
    if (envelope.to !== guestId) return;
    transport.deliver(envelope);
  });
  return {
    transport,
    dispose() {
      transport.close();
      channel.close();
    },
  };
}

/** Open the host side of a room. */
export function hostRoom(room: string, onTransport: (transport: Transport) => void): TransportListener {
  const channel = new BroadcastChannel(`wom:${room}`);
  return new BroadcastChannelListener(channel, room, onTransport);
}
