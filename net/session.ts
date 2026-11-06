// Host-authoritative "Samen spelen" session. The host runs the Sim; guests
// send input and receive snapshots. Pure logic: time advances via tick(dt),
// the transport is any Transport/TransportListener. No THREE/DOM/clock.
//
// A guest that joins (or reconnects) first receives the full world over the
// reliable channel — sim.serialize(), retransmitted until acked — and only then
// lives off the 20 Hz snapshot stream. That is what lets a late joiner see the
// same terrain and animals as the host instead of a fresh empty world.
// Rebind is driven from outside: a dropped guest reconnects with a NEW
// transport + GuestSession carrying the same token.

import type { Transport } from '../contracts/transport.ts';
import type { Sim } from '../contracts/sim.ts';
import {
  encode, decode, makeHello, readHello, makeWelcome, readWelcome, makeBye, readBye,
  PROTO_VERSION, ByeReason, MsgType, Reliable, seqNewer, type Frame,
} from './protocol.ts';

export const SNAP_HZ = 20;
export const INPUT_HZ = 30;
export const MAX_PLAYERS = 16;    // host + slots 1..15
export const HELLO_RETRY = 0.5;   // s between HELLO retries
export const LOST_AFTER = 5;      // s without a message -> guest lost
export const RESUME_WINDOW = 120; // s a slot stays reserved for a lost guest
export const STATE_RTO = 0.2;     // s between retransmits of the full world

/** An all-zero input payload (5 bytes: buttons + yaw + pitch): no buttons
    pressed, looking straight ahead. The game owns the format; the kernel only
    needs "empty", and the sim's decoder rejects a too-short frame. */
const NEUTRAL_INPUT = new Uint8Array(5);

export function makeToken(rand: () => number = Math.random): string {
  let s = '';
  for (let i = 0; i < 12; i++) s += Math.floor(rand() * 36).toString(36);
  return s;
}

interface GuestState {
  slot: number;
  token: string;
  transport: Transport;
  lastRecv: number;
  lastInputSeq: number;
  hasInput: boolean;
  lost: boolean;
  lostAt: number;
  /** Per-guest reliable channel: only the full-world resync travels on it. */
  reliable: Reliable;
}

// ---------------------------------------------------------------------------
// Host

export class HostSession {
  readonly sim: Sim;
  private now = 0;
  private nextSlot = 1;
  private freeSlots = new Set<number>();
  private snapSeq = 0;
  private snapAccum = 0;
  private guests = new Map<number, GuestState>(); // slot -> state
  /** Tokens the host removed on purpose. A kicked guest that reconnects with
      its old token would otherwise be re-admitted, which turns "kick" into a
      speed-dial for "reconnect". */
  private kicked = new Set<string>();

  constructor(sim: Sim) {
    this.sim = sim;
  }

  get guestCount(): number { return this.guests.size; }

  /** Slots currently occupied by a guest, in order (for the host's UI). */
  get guestSlots(): number[] { return [...this.guests.keys()].sort((a, b) => a - b); }

  /**
   * Remove a guest on purpose.
   *
   * The guest gets a BYE so it can say "you were removed" instead of retrying the
   * handshake forever, its token is remembered so a reconnect is refused, and the
   * slot is freed immediately: the host should not have to wait out the resume
   * window for a guest it just threw out.
   */
  kick(slot: number): boolean {
    const g = this.guests.get(slot);
    if (!g) return false;
    this.kicked.add(g.token);
    g.transport.send(makeBye(ByeReason.KICKED));
    g.transport.close();
    this.guests.delete(slot);
    this.freeSlots.add(slot);
    // Without this the kicked player's body stays in the world, standing still
    // and visible to everyone still playing.
    this.sim.removePlayer?.(slot);
    return true;
  }

  /** Wire a freshly-connected guest transport to the host. */
  accept(transport: Transport): void {
    transport.onmessage = (bytes) => {
      const f = decode(bytes);
      if (f) this.onFrame(transport, f);
    };
    transport.onstate = (s) => {
      if (s === 'closed') {
        const g = this.guestByTransport(transport);
        if (g) this.markLost(g);
      }
    };
  }

  tick(dt: number): void {
    this.now += dt;
    this.sim.step(dt);

    // Retransmit the full world to guests whose ack has not arrived yet.
    for (const g of this.guests.values()) {
      for (const frame of g.reliable.tick(this.now, STATE_RTO)) g.transport.send(frame);
    }

    this.snapAccum += dt;
    if (this.snapAccum >= 1 / SNAP_HZ) {
      this.snapAccum = 0;
      const snap = this.sim.snapshot();
      const seq = this.snapSeq++;
      for (const g of this.guests.values()) {
        g.transport.send(encode(MsgType.SNAP, seq, 0, snap));
      }
    }

    // dead-peer detection: a guest that went silent (no 'closed' event, e.g. a
    // half-open WebRTC connection) is marked lost here, not only via onstate.
    for (const g of this.guests.values()) {
      if (!g.lost && this.now - g.lastRecv > LOST_AFTER) this.markLost(g);
    }
    // prune lost guests whose resume window has expired, and reuse the slot
    for (const [slot, g] of this.guests) {
      if (g.lost && this.now - g.lostAt > RESUME_WINDOW) {
        this.guests.delete(slot);
        this.freeSlots.add(slot);
      }
    }
  }

  private onFrame(transport: Transport, f: Frame): void {
    switch (f.type) {
      case MsgType.HELLO: this.onHello(transport, f); break;
      case MsgType.INPUT: this.onInput(transport, f); break;
      case MsgType.ACK: {
        const g = this.guestByTransport(transport);
        if (g) g.reliable.onAck(f.ack);
        break;
      }
      case MsgType.BYE: this.onBye(transport); break;
      default: break;
    }
  }

  private onHello(transport: Transport, f: Frame): void {
    const hi = readHello(f);
    if (!hi) return;
    if (hi.version !== PROTO_VERSION) {
      // Another build's state bytes would decode to nothing here, so letting it
      // in means a guest that looks joined while it plays on in its own world.
      // Say why and close: silently dropping the HELLO leaves it retrying for as
      // long as the tab is open, which looks like a slow connection.
      transport.send(makeBye(ByeReason.VERSION));
      transport.close();
      return;
    }
    if (!hi.token) return;
    if (this.kicked.has(hi.token)) {
      // Tell it why, then let go: silently dropping the HELLO leaves the guest
      // retrying for as long as the tab is open.
      transport.send(makeBye(ByeReason.KICKED));
      transport.close();
      return;
    }
    const existing = this.guestByToken(hi.token);
    if (existing) {
      // Rebind only a lost guest; a still-active token just gets a (idempotent)
      // WELCOME, so a lost WELCOME is re-answered without hijacking the slot.
      const rebinding = existing.transport !== transport;
      if (existing.lost || rebinding) {
        existing.transport = transport;
        existing.lost = false;
        existing.lostAt = 0;
        existing.lastRecv = this.now;
        existing.hasInput = false;
        // The guest may have missed everything since it dropped, and a fresh
        // GuestSession carries an empty world: send the full state again.
        existing.reliable = new Reliable();
        this.sendState(existing);
      }
      existing.transport.send(makeWelcome({ version: PROTO_VERSION, slot: existing.slot, seed: this.sim.seed }));
      return;
    }
    // Na een hostwissel (#101) vraagt een gast zijn oude slot: de nieuwe host
    // heeft dat lichaam al in de wereldstaat, dus hij hoeft geen nieuwe speler
    // te maken en de gast houdt zijn voortgang. Alleen als het slot vrij is.
    const wanted = hi.slot !== undefined && hi.slot >= 1 && this.sim.playerAt?.(hi.slot) && !this.guests.has(hi.slot)
      ? hi.slot : null;
    if (wanted !== null) {
      this.freeSlots.delete(wanted);
      // Nieuwe gasten mogen dit lichaam niet nog eens krijgen (#101).
      this.nextSlot = Math.max(this.nextSlot, wanted + 1);
    }
    const slot = wanted ?? this.allocSlot();
    if (slot === null) {
      // Not an error on the wire, but a dead end for the player: say so instead
      // of closing a socket that will never produce anything.
      transport.send(makeBye(ByeReason.FULL));
      transport.close();
      return;
    }
    const g: GuestState = {
      slot, token: hi.token, transport, lastRecv: this.now,
      lastInputSeq: 0, hasInput: false, lost: false, lostAt: 0,
      reliable: new Reliable(),
    };
    this.guests.set(slot, g);
    // Spawn the guest's body before the state goes out: otherwise the guest has
    // no player to look from until it sends its first input, and the host has to
    // guess when that is.
    this.sim.ensurePlayer?.(slot);
    transport.send(makeWelcome({ version: PROTO_VERSION, slot, seed: this.sim.seed }));
    this.sendState(g);
  }

  /** Queue the full world on the guest's reliable channel and send it now. */
  private sendState(g: GuestState): void {
    g.transport.send(g.reliable.queue(this.sim.serialize(), this.now));
  }

  private onInput(transport: Transport, f: Frame): void {
    const g = this.guestByTransport(transport);
    if (!g || g.lost) return;
    g.lastRecv = this.now;
    // dedup + ordering: apply only newer input (best-effort transport may
    // reorder or duplicate; gaps are simply "no input" for that tick).
    if (!g.hasInput || seqNewer(f.seq, g.lastInputSeq)) {
      g.hasInput = true;
      g.lastInputSeq = f.seq;
      this.sim.applyInput(g.slot, f.payload);
    }
  }

  private onBye(transport: Transport): void {
    const g = this.guestByTransport(transport);
    if (g) {
      this.guests.delete(g.slot);
      this.freeSlots.add(g.slot);
    }
  }

  private markLost(g: GuestState): void {
    if (!g.lost) { g.lost = true; g.lostAt = this.now; }
  }

  private allocSlot(): number | null {
    if (this.freeSlots.size) {
      const slot = Math.min(...this.freeSlots);
      this.freeSlots.delete(slot);
      return slot;
    }
    if (this.nextSlot > MAX_PLAYERS - 1) return null;
    return this.nextSlot++;
  }

  private guestByTransport(transport: Transport): GuestState | undefined {
    for (const g of this.guests.values()) if (g.transport === transport) return g;
    return undefined;
  }

  private guestByToken(token: string): GuestState | undefined {
    for (const g of this.guests.values()) if (g.token === token) return g;
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// Guest

export class GuestSession {
  private transport: Transport;
  private now = 0;
  private inputSeq = 0;
  private inputAccum = 0;
  private helloAccum = 0;
  private slot = -1;
  private lastRecv = 0;
  private token: string;
  /** Gewenst slot na een hostwissel (#101); -1 betekent: laat de host kiezen. */
  private preferredSlot: number;
  /** Neutral input (buttons 0, yaw 0, pitch 0) until the game sets some: the
      host learns about the slot from the first input frame, so the guest must
      send one even before a key is pressed. */
  private input: Uint8Array = NEUTRAL_INPUT;
  private lastSnap: Uint8Array | null = null;
  /** Optional sink for raw snapshot payloads, so a rendering guest can blend
      them instead of jumping to each newest one. */
  onSnapshot: ((bytes: Uint8Array) => void) | null = null;
  private sim: Sim | null;
  private reliable = new Reliable();
  private stateLoaded = false;
  /** Set when the host said no. Terminal: unlike 'lost' this does not recover,
      because retrying would just be refused again. */
  private ended: 'kicked' | 'incompatible' | 'full' | null = null;

  constructor(transport: Transport, rand: () => number = Math.random, token?: string, sim?: Sim, preferredSlot = -1) {
    this.transport = transport;
    this.preferredSlot = preferredSlot;
    this.token = token ?? makeToken(rand);
    this.sim = sim ?? null;
    transport.onmessage = (bytes) => {
      const f = decode(bytes);
      if (f) this.onFrame(f);
    };
  }

  get status(): 'connecting' | 'active' | 'lost' | 'kicked' | 'incompatible' | 'full' {
    if (this.ended) return this.ended;
    if (this.slot < 0) return 'connecting';
    if (this.now - this.lastRecv > LOST_AFTER) return 'lost';
    return 'active';
  }
  get assignedSlot(): number { return this.slot; }
  /** True once the full world from the host has been applied to `sim`. */
  get joined(): boolean { return this.stateLoaded; }
  /** True when a slot is assigned and the world is loaded: safe to render. */
  get ready(): boolean { return this.ended === null && this.slot >= 0 && this.stateLoaded; }
  get sessionToken(): string { return this.token; }
  get snapshot(): Uint8Array | null { return this.lastSnap; }

  setInput(input: Uint8Array): void { this.input = input; }

  tick(dt: number): void {
    this.now += dt;
    // A guest that the host refused sends nothing, including HELLO: the decision
    // is final, so retrying would be noise for both sides.
    if (this.ended) return;
    if (this.slot < 0) {
      this.helloAccum += dt;
      if (this.helloAccum >= HELLO_RETRY) {
        this.helloAccum = 0;
        this.transport.send(makeHello({
          version: PROTO_VERSION,
          token: this.token,
          slot: this.preferredSlot >= 0 ? this.preferredSlot : undefined,
        }));
      }
      return;
    }
    this.inputAccum += dt;
    if (this.inputAccum >= 1 / INPUT_HZ) {
      this.inputAccum = 0;
      const seq = this.inputSeq++;
      this.transport.send(encode(MsgType.INPUT, seq, 0, this.input));
    }
  }

  private onFrame(f: Frame): void {
    this.lastRecv = this.now;
    switch (f.type) {
      case MsgType.WELCOME: {
        const w = readWelcome(f);
        if (w && w.version === PROTO_VERSION) { this.slot = w.slot; }
        break;
      }
      case MsgType.RELIABLE: {
        // The only reliable traffic on this channel is the full world.
        const ack = this.reliable.receive(f.seq, f.ack, f.payload, (body) => {
          // Safe to call joined here because the handshake already refused a peer
          // whose wire version differs, and PROTO_VERSION >= the sim's state
          // version is enforced by game/multiplayer_test.ts (ADR 0009). Corrupt
          // bytes are the one case this cannot see; `Sim.deserialize` has no way
          // to say "I could not read that".
          this.sim?.deserialize(body);
          this.stateLoaded = true;
        });
        this.transport.send(ack);
        break;
      }
      case MsgType.BYE: {
        // Only the host sends BYE. It is a human decision or a refusal, never a
        // drop: there is nothing to wait for, so this is terminal.
        const reason = readBye(f);
        this.ended = reason === ByeReason.VERSION ? 'incompatible'
          : reason === ByeReason.FULL ? 'full'
            : 'kicked';
        this.slot = -1;
        break;
      }
      case MsgType.SNAP: {
        this.lastSnap = f.payload;
        this.sim?.applySnapshot?.(f.payload);
        this.onSnapshot?.(f.payload);
        break;
      }
      default: break;
    }
  }
}


