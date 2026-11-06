// Reliability, ordering and the handshake on top of the unreliable Transport.
// The Transport may drop, duplicate or reorder bytes; this layer adds sequence
// numbers, acks and retransmission so that RELIABLE messages arrive exactly
// once and in order. Pure: no THREE, no DOM, no wall clock (time comes in via
// tick/now). The message payload is opaque bytes — the sim owns its own codec.
//
// Scope note: Reliable retransmits until acked and does NOT detect a dead peer
// or a stuck handshake. Disconnect timeouts, handshake retry and slot
// assignment are the session layer's job (wi-session).

// ---------------------------------------------------------------------------
// Wire version
//
// The only payloads this kernel carries are the sim's own bytes (full state on
// RELIABLE, deltas on SNAP). Any change to that format therefore changes what
// this protocol means, and a peer that decodes it differently must never be let
// in: the handshake succeeds, the full state is rejected, and both sides play on
// in different worlds. That is why the wire version has to be at least the
// game's STATE_VERSION, and why game/multiplayer_test.ts asserts it. When net
// itself changes incompatibly (a new mandatory message), bump PROTO_VERSION
// further; a state bump alone is enough to make older builds incompatible.
export const PROTO_VERSION = 15;
const MAGIC = 0x57; // 'W'

export const MsgType = {
  HELLO: 1,
  WELCOME: 2,
  RELIABLE: 3,
  ACK: 4,
  PING: 5,
  PONG: 6,
  INPUT: 7,
  SNAP: 8,
  BYE: 9,
} as const;
export type MsgType = (typeof MsgType)[keyof typeof MsgType];

const HEADER_BYTES = 6; // magic(1) + type(1) + seq(2) + ack(2)
export const SEQ_MASK = 0xffff;

/** a is newer than b, with 16-bit wraparound. */
export function seqNewer(a: number, b: number): boolean {
  const d = (a - b) & SEQ_MASK;
  return d !== 0 && d < 0x8000;
}

/** signed (a - b) with 16-bit wraparound, in [-32768, 32767]. */
export function seqDiff(a: number, b: number): number {
  let d = (a - b) & SEQ_MASK;
  if (d >= 0x8000) d -= 0x10000;
  return d;
}

export interface Frame {
  type: MsgType;
  seq: number;
  ack: number;
  payload: Uint8Array;
}

export function encode(
  type: MsgType,
  seq: number,
  ack: number,
  payload: Uint8Array = new Uint8Array(0),
): Uint8Array {
  const b = new Uint8Array(HEADER_BYTES + payload.length);
  const v = new DataView(b.buffer);
  v.setUint8(0, MAGIC);
  v.setUint8(1, type);
  v.setUint16(2, seq & SEQ_MASK);
  v.setUint16(4, ack & SEQ_MASK);
  b.set(payload, HEADER_BYTES);
  return b;
}

export function decode(bytes: Uint8Array): Frame | null {
  // Duck-typed (not `instanceof`): a Uint8Array from another realm (WebWorker,
  // Electron IPC) still decodes correctly.
  if (!bytes || typeof bytes.length !== 'number' || bytes.length < HEADER_BYTES) return null;
  if (!bytes.buffer) return null;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (v.getUint8(0) !== MAGIC) return null;
  const type = v.getUint8(1);
  if (type < MsgType.HELLO || type > MsgType.BYE) return null;
  return { type: type as MsgType, seq: v.getUint16(2), ack: v.getUint16(4), payload: bytes.slice(HEADER_BYTES) };
}

/** Reliable layer: in-order, exactly-once delivery over an unreliable link.
    Retransmits until acked; the session layer owns dead-peer detection. */
export class Reliable {
  private sendSeq = 0;
  private recvSeq = 0;
  private pending = new Map<number, { body: Uint8Array; lastSent: number }>();
  private buffer = new Map<number, Uint8Array>();

  /** Queue a reliable body at time `now`; returns the frame to emit now. */
  queue(body: Uint8Array, now: number): Uint8Array {
    const seq = this.sendSeq;
    this.sendSeq = (this.sendSeq + 1) & SEQ_MASK;
    this.pending.set(seq, { body, lastSent: now });
    return encode(MsgType.RELIABLE, seq, this.recvSeq, body);
  }

  /** Retransmit unacked bodies older than rto. Returns frames to emit. */
  tick(now: number, rto: number): Uint8Array[] {
    const out: Uint8Array[] = [];
    for (const [seq, p] of this.pending) {
      if (now - p.lastSent >= rto) {
        p.lastSent = now;
        out.push(encode(MsgType.RELIABLE, seq, this.recvSeq, p.body));
      }
    }
    return out;
  }

  /** Process a received RELIABLE frame. `ack` is the sender's piggybacked ack
      (what the sender has received from us). Calls deliver() for each newly-
      delivered in-order body. Returns an ACK frame to send back. */
  receive(seq: number, ack: number, body: Uint8Array, deliver: (b: Uint8Array) => void): Uint8Array {
    this.onAck(ack); // first credit the sender's piggybacked ack
    if (seq === this.recvSeq || seqNewer(seq, this.recvSeq)) {
      if (!this.buffer.has(seq)) this.buffer.set(seq, body);
      while (this.buffer.has(this.recvSeq)) {
        deliver(this.buffer.get(this.recvSeq)!);
        this.buffer.delete(this.recvSeq);
        this.recvSeq = (this.recvSeq + 1) & SEQ_MASK;
      }
    }
    return encode(MsgType.ACK, 0, this.recvSeq);
  }

  /** Process an ack: drop pending bodies with seq strictly older than ack. */
  onAck(ack: number) {
    for (const seq of [...this.pending.keys()]) {
      if (seqNewer(ack, seq)) this.pending.delete(seq);
    }
  }

  get pendingCount(): number { return this.pending.size; }
  get nextRecvSeq(): number { return this.recvSeq; }
}

// ---- handshake (JSON payloads: small, sent once; retry = session's job) ----

export interface HelloInfo {
  version: number;
  token?: string;
  /** Gewenste slot na een hostwissel (#101): de nieuwe host hergebruikt dan het
      lichaam dat al in de wereldstaat staat in plaats van een nieuwe speler. */
  slot?: number;
}
export interface WelcomeInfo { version: number; slot: number; seed: number; }

/**
 * Why the host said no.
 *
 * A bare BYE means "removed"; the other reasons exist because a guest that is
 * refused for a version mismatch would otherwise retry the handshake forever and
 * look like a connection that is merely slow. The payload is one byte, so an
 * older peer that ignores it still ends up in the same terminal "removed" state
 * instead of hanging.
 */
export const ByeReason = {
  KICKED: 0,
  VERSION: 1,
  FULL: 2,
} as const;
export type ByeReason = (typeof ByeReason)[keyof typeof ByeReason];

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function makeHello(info: HelloInfo): Uint8Array {
  return encode(MsgType.HELLO, 0, 0, encoder.encode(JSON.stringify(info)));
}
export function readHello(f: Frame): HelloInfo | null {
  if (f.type !== MsgType.HELLO) return null;
  try {
    const o = JSON.parse(decoder.decode(f.payload)) as Partial<HelloInfo>;
    if (typeof o.version !== 'number') return null;
    const slot = typeof o.slot === 'number' && Number.isInteger(o.slot) && o.slot >= 0 && o.slot <= 15 ? o.slot : undefined;
    return { version: o.version, token: typeof o.token === 'string' ? o.token : undefined, slot };
  } catch { return null; }
}
export function makeWelcome(info: WelcomeInfo): Uint8Array {
  return encode(MsgType.WELCOME, 0, 0, encoder.encode(JSON.stringify(info)));
}
export function readWelcome(f: Frame): WelcomeInfo | null {
  if (f.type !== MsgType.WELCOME) return null;
  try {
    const o = JSON.parse(decoder.decode(f.payload)) as Partial<WelcomeInfo>;
    if (typeof o.version !== 'number' || typeof o.slot !== 'number' || typeof o.seed !== 'number') return null;
    if (o.slot < 0 || o.slot > 15) return null;
    return { version: o.version, slot: o.slot, seed: o.seed };
  } catch { return null; }
}

/** A BYE with a reason. No payload means KICKED, which is what old hosts sent. */
export function makeBye(reason: ByeReason): Uint8Array {
  return encode(MsgType.BYE, 0, 0, new Uint8Array([reason]));
}

/** Read a BYE's reason, or null when the frame is not a BYE. */
export function readBye(f: Frame): ByeReason | null {
  if (f.type !== MsgType.BYE) return null;
  const raw = f.payload.length > 0 ? f.payload[0] : ByeReason.KICKED;
  return raw === ByeReason.VERSION || raw === ByeReason.FULL ? raw : ByeReason.KICKED;
}










