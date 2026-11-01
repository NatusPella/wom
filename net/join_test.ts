// Regression tests for three defects that only showed up when the game was
// actually played in a browser. Each one was invisible to the suite:
//
//  1. The menu could never be reached: the page started solo on load and hid
//     the menu, so "Samen spelen" was only usable by editing the URL.
//  2. A joining guest had no body until it sent input, so a host held a slot
//     with no player in it and the guest had nothing to look from.
//  3. A host that lost focus froze the whole room: the sim ran inside
//     requestAnimationFrame, which browsers pause in a background tab.
//
// (1) and (3) are browser behaviour and are covered by scripts/browser-check.mjs;
// this file pins the parts that live in the sim and the net kernel.
//
// Run: node net/join_test.ts
import { FIXED_DT, Input, TerrainSim, encodeInput } from '../game/sim.ts';
import { GuestSession, HostSession } from './session.ts';
import { createLink } from './memtransport.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

const IDLE = encodeInput({ buttons: 0, yaw: 0, pitch: 0 });
const FORWARD = encodeInput({ buttons: Input.FORWARD, yaw: 0, pitch: 0 });

type Link = ReturnType<typeof createLink>;

function pump(link: Link, host: HostSession, guest: GuestSession, steps: number, guestInput = IDLE): void {
  for (let i = 0; i < steps; i++) {
    guest.setInput(guestInput);
    host.tick(FIXED_DT);
    guest.tick(FIXED_DT);
    link.advance(FIXED_DT);
  }
}

// A guest gets a body in the host's world the moment it joins, without having
// sent a single byte of input yet.
{
  const hostSim = new TerrainSim({ seed: 21, animals: 0, bushes: 0 });
  hostSim.ensurePlayer(0);
  const host = new HostSession(hostSim);
  const guestSim = new TerrainSim({ seed: 21, animals: 0, bushes: 0 });
  const link = createLink({ seed: 5 });
  host.accept(link.a);
  const guest = new GuestSession(link.b, () => 0, 'join-test', guestSim);

  pump(link, host, guest, 20);
  check(guest.joined, 'de gast heeft de wereld ontvangen');
  check(guestSim.playerAt(guest.assignedSlot) !== undefined,
    `de gast heeft meteen een lichaam in zijn eigen sim (slot ${guest.assignedSlot})`);
  check(hostSim.playerAt(guest.assignedSlot) !== undefined,
    'en de host heeft datzelfde lichaam in zijn sim');
  const before = hostSim.playerAt(guest.assignedSlot)!;
  check(Math.abs(before.x - guestSim.playerAt(guest.assignedSlot)!.x) < 1,
    'beide kanten beginnen op dezelfde plek');
}

// Input from a guest that has never sent anything before still lands.
{
  const hostSim = new TerrainSim({ seed: 22, animals: 0, bushes: 0 });
  hostSim.ensurePlayer(0);
  const host = new HostSession(hostSim);
  const guestSim = new TerrainSim({ seed: 22, animals: 0, bushes: 0 });
  const link = createLink({ seed: 6 });
  host.accept(link.a);
  const guest = new GuestSession(link.b, () => 0, 'join-input', guestSim);
  pump(link, host, guest, 20);

  const slot = guest.assignedSlot;
  const start = hostSim.playerAt(slot)!;
  const x0 = start.x;
  const z0 = start.z;
  pump(link, host, guest, 30, FORWARD);
  const moved = Math.hypot(start.x - x0, start.z - z0) / 100;
  check(moved > 0.2, `de invoer van een nieuwe gast landt op de host (${moved.toFixed(2)} m)`);
}

// A guest that joins later (after the host has been running a while) still gets
// the current world, not the initial one.
{
  const hostSim = new TerrainSim({ seed: 23, animals: 0, bushes: 0 });
  hostSim.ensurePlayer(0);
  const host = new HostSession(hostSim);
  for (let i = 0; i < 200; i++) {
    hostSim.applyInput(0, IDLE);
    hostSim.step(FIXED_DT);
  }
  const hostTick = hostSim.tick;

  const guestSim = new TerrainSim({ seed: 23, animals: 0, bushes: 0 });
  const link = createLink({ seed: 7 });
  host.accept(link.a);
  const guest = new GuestSession(link.b, () => 0, 'late-joiner', guestSim);
  pump(link, host, guest, 20);

  check(guest.joined, 'de late gast is aangesloten');
  check(guestSim.tick >= hostTick, `de late gast begint bij de wereld van nu (${guestSim.tick} >= ${hostTick})`);
}

// A guest that reconnects with the same token keeps its slot, so it does not
// appear as a second body.
{
  const hostSim = new TerrainSim({ seed: 24, animals: 0, bushes: 0 });
  hostSim.ensurePlayer(0);
  const host = new HostSession(hostSim);
  const token = 'sticky-token';
  const link1 = createLink({ seed: 8 });
  host.accept(link1.a);
  const g1 = new GuestSession(link1.b, () => 0, token, new TerrainSim({ seed: 24, animals: 0, bushes: 0 }));
  pump(link1, host, g1, 40);
  const slot = g1.assignedSlot;
  check(slot >= 0, `de eerste sessie kreeg slot ${slot}`);

  const link2 = createLink({ seed: 9 });
  host.accept(link2.a);
  const g2 = new GuestSession(link2.b, () => 0, token, new TerrainSim({ seed: 24, animals: 0, bushes: 0 }));
  pump(link2, host, g2, 40);
  check(g2.assignedSlot === slot, `na herverbinden krijgt de gast hetzelfde slot (${g2.assignedSlot})`);
  const guests = hostSim.playerList().filter((p) => p.slot !== 0);
  check(guests.length === 1, `er is één gastlichaam, geen spook (${guests.length})`);
}

if (failures > 0) {
  console.error(`\n${failures} test(s) gefaald`);
  process.exit(1);
}
console.log('\nALLE JOIN-TESTS OK');
