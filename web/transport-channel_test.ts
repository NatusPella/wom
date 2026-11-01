// Tests for transport-channel.ts, the BroadcastChannel adapter used for local
// Samen spelen between browser tabs. Node ships the same BroadcastChannel API,
// so this exercises the real adapter (no mocks): a host listener and a guest
// link in one process, exactly like two tabs.
// Run: node web/transport-channel_test.ts
import type { Transport } from '../contracts/transport.ts';
import { hostRoom, joinRoom } from './transport-channel.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

/** Wait for the channel to flush (BroadcastChannel is asynchronous). */
function settle(ms = 30): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// A guest that announces itself becomes a host-side transport, and bytes flow
// in both directions over the room.
{
  const received: Uint8Array[] = [];
  const accepted: Transport[] = [];
  const listener = hostRoom('test-room-1', (transport) => {
    accepted.push(transport);
    transport.onmessage = (bytes) => received.push(bytes);
  });

  const guest = joinRoom('test-room-1', 1);
  const fromHost: Uint8Array[] = [];
  guest.transport.onmessage = (bytes) => fromHost.push(bytes);

  check(guest.transport.isOpen(), 'gastlink is open');
  guest.transport.send(new Uint8Array([1, 2, 3]));
  await settle();
  check(accepted.length === 1, 'de host accepteert de gast als transport');
  check(received.length === 1 && received[0][0] === 1, 'de host ontvangt de bytes van de gast');

  accepted[0].send(new Uint8Array([9, 8]));
  await settle();
  check(fromHost.length === 1 && fromHost[0][1] === 8, 'de gast ontvangt de bytes van de host');

  guest.dispose();
  listener.close();
  await settle();
}

// Rooms are isolated: a second room never sees the first room's traffic.
{
  const roomA: Uint8Array[] = [];
  const roomB: Uint8Array[] = [];
  const listenerA = hostRoom('room-a', (t) => { t.onmessage = (b) => roomA.push(b); });
  const listenerB = hostRoom('room-b', (t) => { t.onmessage = (b) => roomB.push(b); });

  const guestA = joinRoom('room-a', 1);
  guestA.transport.send(new Uint8Array([42]));
  await settle();

  check(roomA.length === 1, 'kamer A ontvangt zijn eigen bericht');
  check(roomB.length === 0, 'kamer B ziet niets van kamer A');

  guestA.dispose();
  listenerA.close();
  listenerB.close();
  await settle();
}

// Two guests in one room get their own link, and the host's replies are
// addressed to the right guest.
{
  const listeners = new Map<Transport, Uint8Array[]>();
  const listener = hostRoom('room-two', (t) => {
    const inbox: Uint8Array[] = [];
    listeners.set(t, inbox);
    t.onmessage = (bytes) => inbox.push(bytes);
  });

  const guest1 = joinRoom('room-two', 1);
  const guest2 = joinRoom('room-two', 2);
  const inbox1: Uint8Array[] = [];
  const inbox2: Uint8Array[] = [];
  guest1.transport.onmessage = (b) => inbox1.push(b);
  guest2.transport.onmessage = (b) => inbox2.push(b);

  guest1.transport.send(new Uint8Array([1]));
  guest2.transport.send(new Uint8Array([2]));
  await settle();
  check(listeners.size === 2, 'de host heeft twee aparte gastlinks');

  const links = [...listeners.keys()];
  for (const link of links) link.send(new Uint8Array([77]));
  await settle();
  // Each guest saw exactly one reply, and both got one: no cross-talk.
  check(inbox1.length === 1 && inbox2.length === 1, 'elke gast krijgt precies één antwoord');

  guest1.dispose();
  guest2.dispose();
  listener.close();
  await settle();
}

// Closing a link tells the peer, so the session can start its resume window.
{
  const states: string[] = [];
  let guestTransport: Transport | null = null;
  const listener = hostRoom('room-close', (t) => { guestTransport = t; });
  const guest = joinRoom('room-close', 1);
  guest.transport.send(new Uint8Array([5]));
  await settle();
  check(guestTransport !== null, 'de hostlink bestaat');
  (guestTransport as Transport | null)!.onstate = (s) => states.push(s);

  guest.transport.close();
  await settle();
  check(states.includes('closed'), 'de host hoort dat de gast de verbinding sluit');
  check(!guest.transport.isOpen(), 'de gastlink is dicht');
  check(guest.transport.send(new Uint8Array([1])) === false, 'zenden na sluiten geeft false');

  listener.close();
  await settle();
}

// BroadcastChannel ports keep the event loop alive; a test run ends here.
if (failures > 0) {
  console.error(`\n${failures} test(s) gefaald`);
  process.exit(1);
}
console.log('\nALLE TRANSPORT-KANAAL-TESTS OK');
process.exit(0);
