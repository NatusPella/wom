// Tests for protocol.ts. Run with: node net/protocol_test.ts
import { createLink } from './memtransport.ts';
import {
  Reliable, seqNewer, seqDiff, encode, decode, MsgType,
  makeHello, readHello, makeWelcome, readWelcome, PROTO_VERSION,
  makeBye, readBye, ByeReason,
} from './protocol.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

// 1. seq arithmetic
check(seqNewer(1, 0), '1 is nieuwer dan 0');
check(!seqNewer(0, 1), '0 is niet nieuwer dan 1');
check(seqNewer(0, 65535), 'wraparound: 0 is nieuwer dan 65535');
check(!seqNewer(65535, 0), '65535 is niet nieuwer dan 0');
check(seqDiff(1, 0) === 1, 'seqDiff(1,0) = 1');
check(seqDiff(0, 65535) === 1, 'seqDiff wraparound: (0 - 65535) = 1');
check(seqDiff(65535, 0) === -1, 'seqDiff(65535,0) = -1');

// 2. framing round-trip
{
  const f = encode(MsgType.RELIABLE, 7, 3, new Uint8Array([9, 8]));
  const d = decode(f);
  check(d !== null && d.type === MsgType.RELIABLE && d.seq === 7 && d.ack === 3, 'frame encode/decode round-trip');
  check(d !== null && d.payload[0] === 9 && d.payload[1] === 8, 'payload intact na round-trip');
  check(decode(new Uint8Array([99])) === null, 'ongeldig frame (te kort) -> null');
  check(decode(new Uint8Array([99, 0, 0, 0, 0])) === null, 'ongeldig type -> null');
}

// 3. reliable delivery: in-order, exactly-once, ondanks loss/latency
{
  const link = createLink({ loss: 0.3, latency: 0.01, seed: 5 });
  const a = new Reliable();
  const b = new Reliable();
  const delivered: number[] = [];

  link.a.onmessage = (bytes) => {
    const f = decode(bytes);
    if (!f) return;
    if (f.type === MsgType.ACK) a.onAck(f.ack);
    else if (f.type === MsgType.RELIABLE) link.a.send(a.receive(f.seq, f.ack, f.payload, () => {}));
  };
  link.b.onmessage = (bytes) => {
    const f = decode(bytes);
    if (!f) return;
    if (f.type === MsgType.ACK) b.onAck(f.ack);
    else if (f.type === MsgType.RELIABLE) link.b.send(b.receive(f.seq, f.ack, f.payload, (body) => delivered.push(body[0])));
  };

  const N = 100;
  const rto = 0.05;
  let now = 0;
  for (let i = 0; i < N; i++) link.a.send(a.queue(new Uint8Array([i]), now));

  for (let s = 0; s < 4000; s++) {
    now += 0.01;
    for (const f of a.tick(now, rto)) link.a.send(f);
    for (const f of b.tick(now, rto)) link.b.send(f);
    link.advance(0.01);
    if (delivered.length === N && a.pendingCount === 0) break;
  }

  check(delivered.length === N, `alle ${N} RELIABLE-berichten afgeleverd (${delivered.length})`);
  check(delivered.every((v, i) => v === i), 'in volgorde en precies één keer');
  check(a.pendingCount === 0, 'alle verzendingen zijn ge-ackt');
}

// 4. handshake: HELLO -> WELCOME
{
  const link = createLink();
  let welcomed = false;

  link.a.onmessage = (bytes) => {
    const f = decode(bytes);
    if (f && f.type === MsgType.WELCOME) {
      const w = readWelcome(f);
      if (w?.slot === 3 && w?.seed === 42) welcomed = true;
    }
  };
  link.b.onmessage = (bytes) => {
    const f = decode(bytes);
    if (f && f.type === MsgType.HELLO) {
      const hi = readHello(f);
      if (hi && hi.version === PROTO_VERSION) {
        link.b.send(makeWelcome({ version: PROTO_VERSION, slot: 3, seed: 42 }));
      }
    }
  };

  link.a.send(makeHello({ version: PROTO_VERSION }));
  link.advance(1);

  check(welcomed, 'handshake: HELLO beantwoord met WELCOME');
}

// 4b. HELLO met een gewenst slot (#101)
{
  const metSlot = decode(makeHello({ version: PROTO_VERSION, token: 'terug', slot: 3 }));
  check(metSlot !== null && readHello(metSlot)?.slot === 3, 'een gewenst slot reist mee in de HELLO');
  const zonder = decode(makeHello({ version: PROTO_VERSION, token: 'nieuw' }));
  check(zonder !== null && readHello(zonder)?.slot === undefined, 'zonder voorkeur blijft het veld weg');
  const raar = decode(makeHello({ version: PROTO_VERSION, token: 'x', slot: 99 }));
  check(raar !== null && readHello(raar)?.slot === undefined, 'een onmogelijk slot wordt niet overgenomen');
}

// 5. BYE met een reden: één byte, en oud gedrag blijft heel
{
  const kicked = decode(makeBye(ByeReason.KICKED));
  check(kicked !== null && readBye(kicked) === ByeReason.KICKED, 'een kick leest als kick');
  const version = decode(makeBye(ByeReason.VERSION));
  check(version !== null && readBye(version) === ByeReason.VERSION, 'een versieweigering leest als versie');
  const full = decode(makeBye(ByeReason.FULL));
  check(full !== null && readBye(full) === ByeReason.FULL, 'een volle kamer leest als vol');

  // Wat een oudere host stuurde: een BYE zonder payload. Dat is een kick.
  const bare = decode(encode(MsgType.BYE, 0, 0));
  check(bare !== null && readBye(bare) === ByeReason.KICKED, 'een BYE zonder payload betekent kicked');

  // Een onbekende reden valt terug op kicked, niet op "geen antwoord".
  const weird = decode(encode(MsgType.BYE, 0, 0, new Uint8Array([99])));
  check(weird !== null && readBye(weird) === ByeReason.KICKED, 'een onbekende reden telt als kicked');

  const other = decode(encode(MsgType.PING, 0, 0));
  check(other !== null && readBye(other) === null, 'readBye op een ander frame geeft null');
}

console.log(failures === 0 ? 'ALLE TESTS OK' : `${failures} TEST(S) GEFAALD`);
process.exit(failures === 0 ? 0 : 1);

