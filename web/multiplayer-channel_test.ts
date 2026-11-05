// End-to-end Samen spelen over the real BroadcastChannel adapter: a host room
// and a guest link, the real HostSession/GuestSession and the real TerrainSim.
// This is what two browser tabs do, minus the rendering.
// Run: node web/multiplayer-channel_test.ts
import { HostSession, GuestSession } from '../net/session.ts';
import { FIXED_DT, Input, STEP_HZ, TerrainSim, encodeInput } from '../game/sim.ts';
import { hostRoom, joinRoom } from './transport-channel.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}
function settle(ms = 15): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const ROOM = `e2e-${Date.now() % 100000}`;
const hostSim = new TerrainSim({ seed: 4711, animals: 6, bushes: 6 });
const host = new HostSession(hostSim);
const listener = hostRoom(ROOM, (transport) => host.accept(transport));

const guestSim = new TerrainSim({ seed: 1, animals: 0, bushes: 0 });
const link = joinRoom(ROOM, 1);
const guest = new GuestSession(link.transport, () => 0.5, 'e2etoken0001', guestSim);

/** Drive both sides in real time, letting the channel deliver between ticks. */
async function run(ticks: number): Promise<void> {
  for (let i = 0; i < ticks; i++) {
    host.tick(FIXED_DT);
    guest.tick(FIXED_DT);
    await settle(2);
  }
}

await run(STEP_HZ * 3);

check(guest.assignedSlot === 1, `gast krijgt een slot (${guest.assignedSlot})`);
check(guest.joined, 'gast heeft de wereld via BroadcastChannel ontvangen');
check(guestSim.heightAt(37, 41) === hostSim.heightAt(37, 41), 'gast ziet hetzelfde terrein als de host');
// #72: een jacht kan een dier laten verdwijnen; de gast loopt één snapshot achter.
// Laat hem bijtrekken en vergelijk met de host in plaats van een vast aantal.
for (let i = 0; i < STEP_HZ && guestSim.animalStates.length !== hostSim.animalStates.length; i++) await run(1);
check(guestSim.animalStates.length === hostSim.animalStates.length, `gast ziet alle dieren (` + guestSim.animalStates.length + ` vs ` + hostSim.animalStates.length + `)`);

// Input over the channel moves the guest's player on the host.
const begin = hostSim.playerAt(1);
const startX = begin?.x;
const startZ = begin?.z;
for (let i = 0; i < STEP_HZ; i++) {
  guest.setInput(encodeInput({ buttons: Input.FORWARD, yaw: 800, pitch: 0 }));
  await run(1);
}
const moved = hostSim.playerAt(1);
check(startX !== undefined && moved !== undefined, 'de gastspeler bestaat op de host');
check(
  startX !== undefined && startZ !== undefined && moved !== undefined
    && (moved.x !== startX || moved.z !== startZ),
  'invoer over BroadcastChannel beweegt de speler op de host',
);

// A terrain edit reaches the guest as a snapshot delta.
const beforeEdit = guestSim.heightAt(70, 30);
hostSim.terraform(70, 30, 4, 2);
await run(STEP_HZ);
check(beforeEdit !== guestSim.heightAt(70, 30), 'een terrein-edit komt via BroadcastChannel aan');

link.dispose();
listener.close();
await settle(20);

if (failures > 0) {
  console.error(`\n${failures} test(s) gefaald`);
  process.exit(1);
}
console.log('\nALLE E2E-KANAAL-TESTS OK');
process.exit(0);

