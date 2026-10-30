// Real P2P: the signalling blobs, the handshake, and consent.
//
// The RTCPeerConnection is faked, but nothing else is: the same encode/decode,
// the same acceptOffer/makeGuestOffer, the same ChannelTransport. What the fake
// proves is the *order and the gating* — that a host produces no answer before it
// agrees, and that a guest cannot finish without an answer for its own room.
//
// Run: node net/webrtc_test.ts

import {
  ChannelTransport, MIN_ROOM_LENGTH, SIGNAL_VERSION, acceptOffer, decodeSignal,
  encodeSignal, hostFromOffer, makeGuestOffer, nextChannel, withTimeout, HandshakeTimeout,
  type DataChannel, type RtcPeer,
} from './webrtc.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

// ---- a fake pair that speaks the same protocol as the real thing -----------
// A tiny in-memory datachannel: send() on one end calls onmessage on the other.
function makeChannelPair() {
  const half = () => {
    const state = { open: false, peer: null as any, onmessage: null as any, onopen: null as any, onclose: null as any };
    const channel: DataChannel = {
      send(bytes) {
        if (!state.open) return false;
        // Copy: a real channel does not hand out the sender's buffer.
        state.peer?.deliver(new Uint8Array(bytes));
        return true;
      },
      close() {
        if (!state.open) return;
        state.open = false;
        state.onclose?.();
        state.peer?.drop();
      },
      isOpen: () => state.open,
      get onmessage() { return state.onmessage; },
      set onmessage(fn) { state.onmessage = fn; },
      get onopen() { return state.onopen; },
      set onopen(fn) { state.onopen = fn; },
      get onclose() { return state.onclose; },
      set onclose(fn) { state.onclose = fn; },
    };
    return {
      channel,
      state,
      deliver(bytes: Uint8Array) { state.onmessage?.(bytes); },
      drop() { if (state.open) { state.open = false; state.onclose?.(); } },
      open() { if (!state.open) { state.open = true; state.onopen?.(); } },
    };
  };
  const a = half();
  const b = half();
  a.state.peer = b;
  b.state.peer = a;
  return { a, b };
}

/**
 * Two peers sharing one channel pair, like a real connection: the answerer's
 * channel opens when the answer lands, and the offerer's side is the other half.
 */
function fakePair(log: string[]) {
  const pair = makeChannelPair();
  const hostPeer: RtcPeer = {
    onchannel: null,
    async offer() { log.push('host:offer'); return 'v=0 offer van host '.repeat(3); },
    async answer(remote) {
      log.push('host:answer');
      if (!remote.includes('offer')) throw new Error('geen aanbod ontvangen');
      // In the real thing the channel opens when the answer lands on the guest,
      // so the host side only gets it after that.
      queueMicrotask(() => {
        pair.a.open();
        hostPeer.onchannel?.(pair.a.channel);
      });
      return 'v=0 answer van host '.repeat(3);
    },
    async acceptAnswer(remote) {
      log.push('host:acceptAnswer');
      if (!remote.includes('answer')) throw new Error('geen antwoord ontvangen');
    },
    close() { log.push('host:close'); },
  };
  const guestPeer: RtcPeer = {
    onchannel: null,
    async offer() { log.push('gast:offer'); return 'v=0 offer van gast '.repeat(3); },
    async answer(remote) {
      log.push('gast:answer');
      if (!remote.includes('offer')) throw new Error('geen aanbod ontvangen');
      return 'v=0 answer van gast '.repeat(3);
    },
    async acceptAnswer(remote) {
      log.push('gast:acceptAnswer');
      if (!remote.includes('answer')) throw new Error('geen antwoord ontvangen');
      queueMicrotask(() => {
        pair.b.open();
        guestPeer.onchannel?.(pair.b.channel);
      });
    },
    close() { log.push('gast:close'); },
  };
  return { hostPeer, guestPeer };
}

/** One peer to exercise the single-sided paths (blob errors, consent). */
function lonelyPeer(name: string, log: string[]): RtcPeer {
  return {
    onchannel: null,
    async offer() { log.push(`${name}:offer`); return `v=0 offer van ${name} `.repeat(3); },
    async answer() { log.push(`${name}:answer`); return `v=0 answer van ${name} `.repeat(3); },
    async acceptAnswer() { log.push(`${name}:acceptAnswer`); },
    close() { log.push(`${name}:close`); },
  };
}

// ---- the blob ------------------------------------------------------------
{
  const blob = encodeSignal({ kind: 'offer', room: 'strand-7', sdp: 'v=0\r\nlange sdp'.repeat(5) });
  check(blob.startsWith(SIGNAL_VERSION + '.'), 'de code begint met de versie');
  check(!/[\r\n]/.test(blob), 'de code is een enkele regel, dus plakbaar');

  const back = decodeSignal(blob);
  check(back.kind === 'offer', 'het soort overleeft de reis');
  check(back.room === 'strand-7', 'de kamercode overleeft de reis');
  check(back.sdp.startsWith('v=0'), 'de sdp overleeft de reis');

  // Whitespace from wrapping in a chat window must not break it.
  const wrapped = blob.slice(0, 20) + '\n  ' + blob.slice(20);
  check(decodeSignal(wrapped).room === 'strand-7', 'regeleinden van plakken deren niet');

  // A room code with an accent must survive the base64 round trip.
  const accent = encodeSignal({ kind: 'answer', room: 'kust-één', sdp: 'v=0 x'.repeat(5) });
  check(decodeSignal(accent).room === 'kust-één', 'accenten overleven de code');
}

// ---- bad blobs fail with a reason, never silently ------------------------
{
  const cases: Array<[string, string]> = [
    ['leeg', ''],
    ['onzin', 'hallo ik ben een code'],
    ['verkeerde versie', 'wom0.eyJ2Ijoid29tMCJ9'],
    ['kapotte base64', 'wom1.!!!!'],
  ];
  for (const [label, text] of cases) {
    let message = '';
    try { decodeSignal(text); } catch (error) { message = (error as Error).message; }
    check(message.length > 0, `een ${label} code wordt geweigerd met uitleg`);
  }
  // Valid base64 but nonsense inside.
  let reason = '';
  try {
    decodeSignal('wom1.' + btoa(JSON.stringify({ v: 'wom1', k: 'iets', r: 'kamer', s: 'x'.repeat(30) })));
  } catch (error) { reason = (error as Error).message; }
  check(reason.includes('aanbod') || reason.includes('antwoord'), 'een onbekend soort krijgt een begrijpelijke melding');
}

// ---- the happy path, in the order a real connection happens --------------
{
  const log: string[] = [];
  const { hostPeer, guestPeer } = fakePair(log);

  const asked: string[] = [];
  const consent = async (room: string) => { asked.push(room); return true; };

  const hostDone = hostFromOffer(hostPeer, encodeSignal({
    kind: 'offer', room: 'duin-12', sdp: 'v=0 offer van gast '.repeat(3),
  }), consent, 1);

  // The host side waits for the channel; open it as the real answer would.
  const guest = await makeGuestOffer(guestPeer, 'duin-12');
  check(guest.offer.includes(SIGNAL_VERSION), 'de gast krijgt een plakbare code');

  const hosted = await hostDone;
  check(hosted !== null, 'de host maakt een antwoord');
  check(asked[0] === 'duin-12', `de host wordt om toestemming gevraagd voor de juiste kamer (${asked[0]})`);
  check(hosted!.answer.includes(SIGNAL_VERSION), 'het antwoord is ook een plakbare code');

  // The guest needs the answer before the channel can open; the host's
  // `connected` therefore cannot be awaited before that point.
  await guest.finish(hosted!.answer);
  const guestTransport = new ChannelTransport(await guest.connected, 1);
  const hostTransport = await hosted!.connected;

  let hostGot: Uint8Array | null = null;
  hostTransport.onmessage = (bytes) => { hostGot = bytes; };
  const payload = new Uint8Array([9, 8, 7]);
  check(guestTransport.send(payload), 'de gast kan verzenden');
  check(hostGot !== null && (hostGot as Uint8Array)[0] === 9, 'de host ontvangt de bytes over de datachannel');

  let guestGot: Uint8Array | null = null;
  guestTransport.onmessage = (bytes) => { guestGot = bytes; };
  hostTransport.send(new Uint8Array([1, 2, 3]));
  check(guestGot !== null, 'en andersom ook');

  // Closing one end closes the other: a session must notice a peer leaving.
  let hostSawClose = false;
  hostTransport.onstate = (state) => { if (state === 'closed') hostSawClose = true; };
  guestTransport.close();
  check(!guestTransport.isOpen(), 'de gast is dicht');
  check(!hostTransport.isOpen(), 'de datachannel van de host is ook dicht');
  check(hostSawClose, 'de host krijgt een closed-melding');
}

// ---- consent is a gate, not a formality ---------------------------------
// Without consent there is no answer at all, which is what makes the prompt
// meaningful: a stranger cannot complete a connection on their own.
{
  const log: string[] = [];
  const hostPeer = lonelyPeer('host', log);
  const offered = encodeSignal({ kind: 'offer', room: 'geheim', sdp: 'v=0 x '.repeat(6) });
  const refused = await hostFromOffer(hostPeer, offered, () => false, 1);
  check(refused === null, 'zonder toestemming komt er geen antwoord');
  check(log.includes('host:close'), 'en de verbinding wordt opgeruimd in plaats van opengehouden');
  check(!log.includes('host:answer'), 'de host heeft de verbinding niet eens opgebouwd');
}

// ---- a paste in the wrong direction is caught ----------------------------
{
  const log: string[] = [];
  const hostPeer = lonelyPeer('host', log);
  const answerBlob = encodeSignal({ kind: 'answer', room: 'kamer-a', sdp: 'v=0 y '.repeat(6) });
  let message = '';
  try {
    await acceptOffer(hostPeer, answerBlob, () => true);
  } catch (error) { message = (error as Error).message; }
  check(message.includes('antwoord'), 'een antwoord waar een aanbod hoort wordt geweigerd');
}

// ---- an answer for another room is refused -------------------------------
// Two players pasting the wrong code into each other would otherwise connect and
// then feel broken: the room codes differ, the sessions do not match.
{
  const log: string[] = [];
  const guestPeer = lonelyPeer('gast', log);
  const guest = await makeGuestOffer(guestPeer, 'kamer-een');
  const foreign = encodeSignal({ kind: 'answer', room: 'kamer-twee', sdp: 'v=0 z '.repeat(6) });

  let message = '';
  try { await guest.finish(foreign); } catch (error) { message = (error as Error).message; }
  check(message.includes('kamer-twee'), 'een antwoord uit een andere kamer wordt geweigerd, met de naam erbij');
}

// ---- a too-short room code is refused ------------------------------------
{
  const log: string[] = [];
  const guestPeer = lonelyPeer('gast', log);
  let message = '';
  try { await makeGuestOffer(guestPeer, 'ab'); } catch (error) { message = (error as Error).message; }
  check(message.includes(String(MIN_ROOM_LENGTH)), 'een te korte kamercode wordt geweigerd');
}

// ---- nextChannel does not eat an existing listener -----------------------
{
  const log: string[] = [];
  const peer = lonelyPeer('p', log);
  let earlier = 0;
  peer.onchannel = () => { earlier++; };
  const pending = nextChannel(peer);
  const pair = makeChannelPair();
  pair.a.open();
  peer.onchannel?.(pair.a.channel);
  const got = await pending;
  check(got !== undefined, 'nextChannel levert het kanaal');
  check(earlier === 1, 'en de luisteraar die er al was blijft werken');
}

// ---- a handshake that never completes is bounded ------------------------
{
  let timedOut = false;
  try {
    await withTimeout(new Promise<never>(() => {}), 30);
  } catch (error) {
    timedOut = error instanceof HandshakeTimeout;
  }
  check(timedOut, 'een handshake zonder antwoord stopt met een time-out');

  const value = await withTimeout(Promise.resolve(42), 1000);
  check(value === 42, 'en een snelle handshake wordt niet onnodig afgebroken');
}

if (failures > 0) {
  console.error(`\n${failures} test(s) gefaald`);
  process.exit(1);
}
console.log('\nALLE WEBRTC-TESTS OK');
