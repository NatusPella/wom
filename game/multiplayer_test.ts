// Samen spelen on the real survival sim: a host and a guest running TerrainSim
// over memtransport. Run: node game/multiplayer_test.ts
//
// This is the test that proves the seam end to end: the same Sim runs on the
// host, the guest receives the full world on join (serialize over the reliable
// channel) and then lives off 20 Hz snapshot deltas, while its input lands on
// the host. Everything is byte-for-byte deterministic (seeded link).
import { createLink } from '../net/memtransport.ts';
import { HostSession, GuestSession } from '../net/session.ts';
import { PROTO_VERSION } from '../net/protocol.ts';
import { STATE_VERSION } from './state.ts';
import { FIXED_DT, Input, STEP_HZ, TerrainSim, encodeInput } from './sim.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

// 0. De wire-versie moet minstens de stateversie zijn (ADR 0009). De kernel
//    vervoert alleen sim-bytes, dus een build die de state anders leest hoort bij
//    de handshake geweigerd te worden; anders speelt hij door in zijn eigen
//    wereld. Deze test is de grens: een state-bump zonder protocol-bump faalt.
check(PROTO_VERSION >= STATE_VERSION,
  `protocolversie dekt de stateversie (${PROTO_VERSION} >= ${STATE_VERSION})`);

interface Rig {
  link: ReturnType<typeof createLink>;
  host: HostSession;
  hostSim: TerrainSim;
  guest: GuestSession;
  guestSim: TerrainSim;
  step(n?: number): void;
}

function makeRig(seed = 777, loss = 0): Rig {
  const link = createLink({ latency: 0.02, jitter: 0.01, loss, seed: 4242 });
  const hostSim = new TerrainSim({ seed, animals: 10, bushes: 10 });
  const host = new HostSession(hostSim);
  host.accept(link.a);
  const guestSim = new TerrainSim({ seed: 1, animals: 0, bushes: 0 });
  const guest = new GuestSession(link.b, () => 0.5, 'testtoken1234'.slice(0, 12), guestSim);
  return {
    link, host, hostSim, guest, guestSim,
    step(n = 1) {
      for (let i = 0; i < n; i++) {
        host.tick(FIXED_DT);
        guest.tick(FIXED_DT);
        link.advance(FIXED_DT);
      }
    },
  };
}

// A guest that joins gets the full world: slot, terrain heights and animals.
{
  const rig = makeRig();
  rig.step(STEP_HZ * 2);
  check(rig.guest.assignedSlot === 1, `gast krijgt slot 1 (${rig.guest.assignedSlot})`);
  check(rig.guest.joined, 'gast heeft de volledige wereld ontvangen');
  check(rig.guest.ready, 'gast is klaar om te renderen');
  check(rig.guestSim.heightAt(30, 30) === rig.hostSim.heightAt(30, 30), 'gast ziet dezelfde hoogte als de host');
  // #72: een jacht kan net een dier hebben laten verdwijnen; de gast loopt één
  // snapshot achter. Laat hem bijtrekken voordat we tellen.
  for (let i = 0; i < STEP_HZ && rig.guestSim.animalStates.length !== rig.hostSim.animalStates.length; i++) rig.step(1);
  check(rig.guestSim.animalStates.length === rig.hostSim.animalStates.length, `gast ziet alle dieren (` + rig.guestSim.animalStates.length + ` vs ` + rig.hostSim.animalStates.length + `)`);
  check(rig.guestSim.bushStates.length === rig.hostSim.bushStates.length, 'gast ziet alle struiken');
}

// The guest's input lands on the host, and the host's movement comes back.
{
  const rig = makeRig();
  // One second of join + input ticks, so the guest's player exists.
  rig.step(STEP_HZ);
  const start = rig.hostSim.playerAt(1);
  check(start !== undefined, 'de gastspeler bestaat al bij join, zonder toets');
  const startX = start?.x;
  const startZ = start?.z;
  for (let i = 0; i < STEP_HZ; i++) {
    rig.guest.setInput(encodeInput({ buttons: Input.FORWARD, yaw: 0, pitch: 0 }));
    rig.step();
  }
  const moved = rig.hostSim.playerAt(1);
  check(moved !== undefined, 'de host kent de gastspeler');
  check(
    startX !== undefined && startZ !== undefined && (moved!.x !== startX || moved!.z !== startZ),
    'invoer van de gast beweegt de speler op de host',
  );
  check(rig.guestSim.playerAt(1)?.x === moved!.x, 'de gast ziet zijn eigen speler op dezelfde plek');
}

// A LATE joiner (the host has been running for a while on another seed) still
// gets the exact current world, not a fresh one.
{
  const link = createLink({ latency: 0.02, jitter: 0.01, seed: 99 });
  const hostSim = new TerrainSim({ seed: 2024, animals: 8, bushes: 6 });
  const host = new HostSession(hostSim);
  host.accept(link.a);

  // Run the host alone for a while and edit the terrain before anyone joins.
  for (let i = 0; i < STEP_HZ * 4; i++) hostSim.step(FIXED_DT);
  hostSim.terraform(48, 48, 4, 2);
  for (let i = 0; i < STEP_HZ * 2; i++) host.tick(FIXED_DT);

  const guestSim = new TerrainSim({ seed: 5, animals: 0, bushes: 0 });
  const guest = new GuestSession(link.b, () => 0.5, 'latejoin0001', guestSim);
  for (let i = 0; i < STEP_HZ * 2; i++) {
    host.tick(FIXED_DT);
    guest.tick(FIXED_DT);
    link.advance(FIXED_DT);
  }
  check(guest.joined, 'late joiner krijgt de wereld');
  check(guestSim.heightAt(48, 48) === hostSim.heightAt(48, 48), 'late joiner ziet de al gedane terrein-edit');
  check(guestSim.tick === hostSim.tick, 'late joiner staat op de host-tick');
}

// With packet loss the join still completes (the state goes over the reliable
// channel, retransmitted until acked).
{
  const rig = makeRig(31337, 0.25);
  rig.step(STEP_HZ * 6);
  check(rig.guest.joined, 'join lukt ook met 25% packet loss');
  check(rig.guestSim.heightAt(20, 20) === rig.hostSim.heightAt(20, 20), 'de wereld is compleet ondanks loss');
}

// A terrain edit after join travels as a delta, and the guest applies it.
{
  const rig = makeRig();
  rig.step(STEP_HZ);
  const before = rig.guestSim.heightAt(60, 60);
  rig.hostSim.terraform(60, 60, 4, 2);
  rig.step(STEP_HZ);
  check(before !== rig.guestSim.heightAt(60, 60), 'een terrein-edit na join komt aan bij de gast');
  check(rig.guestSim.heightAt(60, 60) === rig.hostSim.heightAt(60, 60), 'de gast ziet precies dezelfde hoogte');
}

// A rebind (guest drops and comes back with the same token) keeps its slot and
// gets the world again.
{
  const rig = makeRig();
  rig.step(STEP_HZ);
  const token = rig.guest.sessionToken;
  rig.hostSim.terraform(30, 60, 3, 1);
  rig.step(STEP_HZ);

  // Drop the link and let the host notice.
  rig.link.cut();
  rig.step(STEP_HZ * 7);
  check(rig.guest.status === 'lost', 'gast is lost na een drop');

  // A new transport + session with the same token rebinds the slot.
  const link2 = createLink({ latency: 0.02, jitter: 0.01, seed: 777 });
  const rebindSim = new TerrainSim({ seed: 1, animals: 0, bushes: 0 });
  const rebind = new GuestSession(link2.b, () => 0.5, token, rebindSim);
  rig.host.accept(link2.a);
  for (let i = 0; i < STEP_HZ * 3; i++) {
    rig.host.tick(FIXED_DT);
    rebind.tick(FIXED_DT);
    link2.advance(FIXED_DT);
  }
  check(rebind.assignedSlot === 1, `rebind krijgt hetzelfde slot (${rebind.assignedSlot})`);
  check(rebind.joined, 'rebind krijgt de wereld opnieuw');
  check(rebindSim.heightAt(30, 60) === rig.hostSim.heightAt(30, 60), 'rebind ziet de bewerkte grond');
  check(rig.host.guestCount === 1, 'geen dubbele gast na rebind');
}

// The animals stay identical between host and guest after a long run, which is
// the acid test for determinism over the wire.
{
  const rig = makeRig(555);
  rig.step(STEP_HZ * 10);
  let identical = rig.guestSim.animalStates.length === rig.hostSim.animalStates.length;
  if (identical) {
    for (let i = 0; i < rig.hostSim.animalStates.length; i++) {
      const h = rig.hostSim.animalStates[i];
      const g = rig.guestSim.animalStates[i];
      if (h.x !== g.x || h.z !== g.z || h.action !== g.action) identical = false;
    }
  }
  check(identical, 'dieren staan na 10 seconden nog identiek op host en gast');
}

if (failures > 0) {
  console.error(`\n${failures} test(s) gefaald`);
  process.exit(1);
}
console.log('\nALLE SAMEN-SPELEN-TESTS OK');


