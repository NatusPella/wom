// The thin adapter from RTCPeerConnection to the RtcPeer interface the handshake
// in net/webrtc.ts is written against.
//
// Everything that can be reasoned about without a browser lives in net/webrtc.ts;
// this file is deliberately dumb, because it is the part that cannot be tested in
// Node. Keep it that way: any decision that belongs in a test does not go here.

import type { DataChannel, RtcPeer } from '../net/webrtc.ts';

/** STUN only: a public address is enough to meet, and it needs no account. */
export const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

/** A data channel for game traffic: ordered and reliable, because the protocol
    above assumes it may reorder but never loses what it was promised. */
const CHANNEL_LABEL = 'wom';

function wrapChannel(channel: RTCDataChannel): DataChannel {
  const wrapped: DataChannel = {
    isOpen: () => channel.readyState === 'open',
    send(bytes: Uint8Array): boolean {
      if (channel.readyState !== 'open') return false;
      // Copy into a fresh buffer: sending a view of a larger buffer would put
      // the whole buffer on the wire.
      channel.send(bytes.slice());
      return true;
    },
    close() { channel.close(); },
    onmessage: null,
    onopen: null,
    onclose: null,
  };
  channel.binaryType = 'arraybuffer';
  channel.onmessage = (event) => {
    if (event.data instanceof ArrayBuffer) wrapped.onmessage?.(new Uint8Array(event.data));
  };
  channel.onopen = () => wrapped.onopen?.();
  channel.onclose = () => wrapped.onclose?.();
  return wrapped;
}

/** Wait until ICE gathering finished, so one blob is the whole offer/answer. */
function gathered(pc: RTCPeerConnection, timeoutMs = 3000): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      pc.removeEventListener('icegatheringstatechange', onChange);
      clearTimeout(timer);
      resolve();
    };
    const onChange = () => { if (pc.iceGatheringState === 'complete') done(); };
    // Not every network finishes gathering (some NATs sit silent); a half offer
    // still connects on the same LAN, so do not hang forever waiting.
    const timer = setTimeout(done, timeoutMs);
    pc.addEventListener('icegatheringstatechange', onChange);
  });
}

/**
 * Build an RtcPeer.
 *
 * `initiator` decides who creates the data channel: the offerer does, and the
 * answerer picks it up through `ondatachannel`. Getting this backwards produces a
 * connection with no channel, which looks exactly like a broken network.
 */
export function createRtcPeer(initiator: boolean): RtcPeer {
  const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
  const channel = initiator ? wrapChannel(pc.createDataChannel(CHANNEL_LABEL, { ordered: true })) : null;

  const peer: RtcPeer = {
    onchannel: null,
    async offer() {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await gathered(pc);
      return pc.localDescription?.sdp ?? '';
    },
    async answer(remoteOffer: string) {
      await pc.setRemoteDescription({ type: 'offer', sdp: remoteOffer });
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await gathered(pc);
      return pc.localDescription?.sdp ?? '';
    },
    async acceptAnswer(remoteAnswer: string) {
      await pc.setRemoteDescription({ type: 'answer', sdp: remoteAnswer });
    },
    close() {
      for (const sender of pc.getSenders()) sender.track?.stop();
      pc.close();
    },
  };

  pc.ondatachannel = (event) => {
    // The initiator already handed its channel to onchannel below; this fires on
    // the answering side.
    if (!initiator) peer.onchannel?.(wrapChannel(event.channel));
  };

  if (channel) {
    channel.onopen = () => peer.onchannel?.(channel);
  }

  return peer;
}

/** Are the browser APIs here at all? A phone on an old iOS may say no. */
export function webrtcSupported(): boolean {
  return typeof RTCPeerConnection === 'function';
}

/** Friendly label for why a connection failed. */
export function describeRtcError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  if (/ICE|network|candidate/i.test(raw)) {
    return 'de verbinding kwam niet tot stand: een van beide kanten zit achter een netwerk dat geen directe verbinding toestaat';
  }
  if (/SDP|offer|answer/i.test(raw)) {
    return 'de uitnodigingscode paste niet bij deze verbinding; vraag een nieuwe code';
  }
  return raw;
}
