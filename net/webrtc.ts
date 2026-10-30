// Real peer-to-peer transport: WebRTC, with signalling you can carry yourself.
//
// Why it is shaped like this: "samen spelen" over the network needs a signalling
// server to swap SDP, and this project deliberately has no server. The way out is
// the older trick — the two players carry the two blobs by hand (copy/paste) or,
// when they are in the same browser, through the BroadcastChannel that already
// exists. That is genuinely peer-to-peer: once the blobs are exchanged, the
// datachannel is direct and nothing else is involved.
//
// Everything here is written against a small `RtcPeer` interface instead of the
// browser's RTCPeerConnection, so the handshake can be tested in Node with a fake
// pair. web/webrtc-rtc.ts is the thin adapter to the real thing.
//
// Not trickle ICE: we wait for gathering to finish so one blob is the whole
// story. Trickle would need a live signalling channel, which is the thing we do
// not have.

/** One end of an RTC connection, as much of it as the handshake needs. */
export interface RtcPeer {
  /** Create a local offer, resolving once ICE gathering finished. */
  offer(): Promise<string>;
  /** Consume a remote offer, produce the answer blob. */
  answer(remoteOffer: string): Promise<string>;
  /** Offerer side: consume the answer. */
  acceptAnswer(remoteAnswer: string): Promise<void>;
  /** The data channel, once negotiated. Exactly one per session. */
  onchannel: ((channel: DataChannel) => void) | null;
  close(): void;
}

/** The ordered, reliable pipe WebRTC gives us. */
export interface DataChannel {
  send(bytes: Uint8Array): boolean;
  close(): void;
  isOpen(): boolean;
  onmessage: ((bytes: Uint8Array) => void) | null;
  onopen: (() => void) | null;
  onclose: (() => void) | null;
}

import type { Transport, TransportState } from '../contracts/transport.ts';

/** A Transport on top of one data channel. */
export class ChannelTransport implements Transport {
  readonly id: number;
  onmessage: ((bytes: Uint8Array) => void) | null = null;
  onstate: ((state: TransportState) => void) | null = null;

  private channel: DataChannel;
  private open = true;

  constructor(channel: DataChannel, id: number) {
    this.id = id;
    this.channel = channel;
    this.open = channel.isOpen();
    channel.onmessage = (bytes) => this.onmessage?.(bytes);
    channel.onopen = () => {
      this.open = true;
      this.onstate?.('open');
    };
    channel.onclose = () => {
      if (!this.open) return;
      this.open = false;
      this.onstate?.('closed');
    };
  }

  isOpen(): boolean {
    // A datachannel can drop without our onclose ever firing (the peer's tab was
    // killed). Asking the channel is the only truth.
    return this.open && this.channel.isOpen();
  }

  send(bytes: Uint8Array): boolean {
    if (!this.isOpen()) return false;
    return this.channel.send(bytes);
  }

  close(): void {
    if (!this.open) return;
    this.open = false;
    this.channel.close();
  }
}

// ---- the blob that players carry ------------------------------------------

/** Bumped when the blob format changes, so an old paste fails loudly. */
export const SIGNAL_VERSION = 'wom1';

/** A room code must be short enough to read out loud and long enough to be one. */
export const MIN_ROOM_LENGTH = 4;

export interface Signal {
  kind: 'offer' | 'answer';
  /** Room code the blob belongs to. */
  room: string;
  /** The SDP itself (non-trickle, so this is complete). */
  sdp: string;
}

/**
 * Wrap an SDP in a text blob a player can paste.
 *
 * The room code travels inside the blob: it is what the receiving side shows in
 * the consent prompt ("iemand wil meedoen in kamer X"). It also means a blob from
 * another session is rejected instead of silently connecting two strangers.
 */
export function encodeSignal(signal: Signal): string {
  const payload = JSON.stringify({ v: SIGNAL_VERSION, k: signal.kind, r: signal.room, s: signal.sdp });
  return `${SIGNAL_VERSION}.${base64Encode(payload)}`;
}

/** Throws when the text is not one of our blobs; the message names the reason. */
export function decodeSignal(text: string): Signal {
  const trimmed = text.trim().replace(/\s+/g, '');
  const dot = trimmed.indexOf('.');
  if (dot < 0) throw new Error('dit is geen uitnodigingscode van dit spel');
  const version = trimmed.slice(0, dot);
  if (version !== SIGNAL_VERSION) {
    throw new Error(`deze code komt uit een andere versie van het spel (${version})`);
  }
  let parsed: { v?: string; k?: string; r?: string; s?: string };
  try {
    parsed = JSON.parse(base64Decode(trimmed.slice(dot + 1)));
  } catch {
    throw new Error('de code is beschadigd: ik kan hem niet lezen');
  }
  if (parsed.k !== 'offer' && parsed.k !== 'answer') throw new Error('de code zegt niet of het een aanbod of een antwoord is');
  if (typeof parsed.r !== 'string' || parsed.r.length < MIN_ROOM_LENGTH) throw new Error('de code bevat geen geldige kamercode');
  if (typeof parsed.s !== 'string' || parsed.s.length < 20) throw new Error('de code bevat geen verbindingsgegevens');
  return { kind: parsed.k, room: parsed.r, sdp: parsed.s };
}

/**
 * Base64 without Buffer (this runs in the browser) and without btoa on raw
 * UTF-8 (SDP is ASCII in practice, but the room code may not be).
 */
function base64Encode(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function base64Decode(text: string): string {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/');
  const withPadding = padded + '='.repeat((4 - (padded.length % 4)) % 4);
  const binary = atob(withPadding);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

// ---- the handshake --------------------------------------------------------

/**
 * The host's half: read the guest's offer, and only after the host agrees
 * produce an answer.
 *
 * Consent is a parameter, not a callback buried in the UI, because that is the
 * whole point: no answer exists for a guest the host did not accept, so a
 * stranger cannot complete a connection on their own.
 */
export async function acceptOffer(
  peer: RtcPeer,
  offerBlob: string,
  consent: (room: string) => Promise<boolean> | boolean,
): Promise<{ room: string; answer: string } | null> {
  const offer = decodeSignal(offerBlob);
  if (offer.kind !== 'offer') throw new Error('dit is een antwoord, geen uitnodiging — vraag de host om een nieuwe code');
  const room = offer.room;
  if (!(await consent(room))) return null;
  const sdp = await peer.answer(offer.sdp);
  return { room, answer: encodeSignal({ kind: 'answer', room, sdp }) };
}

/**
 * The guest's half: make the offer, then finish the connection with the host's
 * answer. The answer must belong to the same room as the offer, or the two
 * players are talking past each other.
 */
export async function joinWithAnswer(
  peer: RtcPeer,
  room: string,
  answerBlob: string,
): Promise<void> {
  const answer = decodeSignal(answerBlob);
  if (answer.kind !== 'answer') throw new Error('dit is een uitnodiging, geen antwoord');
  if (answer.room !== room) {
    throw new Error(`dit antwoord hoort bij kamer "${answer.room}", niet bij "${room}"`);
  }
  await peer.acceptAnswer(answer.sdp);
}

export interface RtcHostLink {
  /** The blob the player must hand back to the guest. */
  answer: string;
  room: string;
  /**
   * Resolves once the datachannel opens, which cannot happen before the guest
   * receives `answer`. Kept separate from the answer itself: an API that only
   * returned once both had happened could never return at all.
   */
  connected: Promise<ChannelTransport>;
}

/**
 * Host side, from a pasted offer to an answer plus a pending connection.
 *
 * Returns null when the host did not consent: then no answer exists at all, which
 * is what makes the prompt a real gate rather than a dialog to click through.
 */
export async function hostFromOffer(
  peer: RtcPeer,
  offerBlob: string,
  consent: (room: string) => Promise<boolean> | boolean,
  id: number,
): Promise<RtcHostLink | null> {
  const channelPromise = nextChannel(peer);
  const accepted = await acceptOffer(peer, offerBlob, consent);
  if (!accepted) {
    peer.close();
    return null;
  }
  return {
    answer: accepted.answer,
    room: accepted.room,
    connected: channelPromise.then((channel) => new ChannelTransport(channel, id)),
  };
}

/**
 * Guest side: from a room code to an offer blob.
 *
 * Split from `finish` because the blob has to travel to the host before anything
 * else can happen — that is the whole awkwardness of hand-carried signalling, and
 * pretending it away would hide it from the UI.
 */
export async function makeGuestOffer(peer: RtcPeer, room: string): Promise<{
  offer: string;
  connected: Promise<DataChannel>;
  finish(answerBlob: string): Promise<void>;
}> {
  const code = room.trim();
  if (code.length < MIN_ROOM_LENGTH) {
    throw new Error(`een kamercode heeft minstens ${MIN_ROOM_LENGTH} tekens`);
  }
  // Listen before offering: the channel may open on the same tick the answer
  // arrives, and a listener attached afterwards would miss it.
  const connected = nextChannel(peer);
  const sdp = await peer.offer();
  return {
    offer: encodeSignal({ kind: 'offer', room: code, sdp }),
    connected,
    finish: (answerBlob: string) => joinWithAnswer(peer, code, answerBlob),
  };
}

/** Wait for the peer to hand us its data channel. */
export function nextChannel(peer: RtcPeer): Promise<DataChannel> {
  return new Promise((resolve) => {
    const previous = peer.onchannel;
    peer.onchannel = (channel) => {
      previous?.(channel);
      resolve(channel);
    };
  });
}

// ---- how long a handshake is allowed to take ------------------------------

/**
 * An offer nobody answers would otherwise sit in memory forever. Bounded because
 * a stale peer holds a connection and a "verbinden" spinner that never stops.
 */
/** How long a handshake may take before we stop waiting and tell the player. */
export const HANDSHAKE_TIMEOUT_MS = 120_000;

export class HandshakeTimeout extends Error {
  constructor(ms: number) {
    super(`de andere speler gaf geen antwoord binnen ${Math.round(ms / 1000)} seconden`);
    this.name = 'HandshakeTimeout';
  }
}

export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new HandshakeTimeout(ms)), ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); },
    );
  });
}
