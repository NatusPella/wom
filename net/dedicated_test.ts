// Dedicated server (#77): end-to-end. Run: node net/dedicated_test.ts
//
// Start een echte HTTP+WebSocket-server, verbindt een gast via dezelfde
// WebSocket-client die de browser gebruikt, speelt een paar honderd stappen en
// herstart de server uit hetzelfde savebestand. Zo bewijst deze test de keten
// "speler joint, wereld komt over de draad, wereld overleeft een herstart" —
// zonder browser en zonder echte server in de cloud.

import { existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startDedicatedServer } from './dedicated-server.ts';
import { connectWebSocket } from './ws-client.ts';
import { GuestSession } from './session.ts';
import { TerrainSim, encodeInput, Input, FIXED_DT } from '../game/sim.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const savePath = join(tmpdir(), `wom-dedicated-${process.pid}-${Date.now()}.bin`);

// ---- starten en joinen -----------------------------------------------------
const server = await startDedicatedServer({ port: 0, savePath, seed: 4242, saveEveryMs: 0 });
console.log(`ok: server luistert op poort ${server.port}`);
const transport = await connectWebSocket(server.url, 1);
const guestSim = new TerrainSim({ seed: 1, animals: 0, bushes: 0 });
const guest = new GuestSession(transport, () => 0.5, 'dedicated-test-1', guestSim);
for (let i = 0; i < 400 && !guest.joined; i++) {
  guest.tick(FIXED_DT);
  await sleep(5);
}
check(guest.joined, 'de gast krijgt de wereld van de dedicated server');
check(guest.assignedSlot >= 1, `en een eigen slot (${guest.assignedSlot})`);
check(guestSim.playerAt(guest.assignedSlot) !== undefined, 'en een lichaam in zijn eigen sim');
check(guestSim.heightAt(30, 30) === server.sim.heightAt(30, 30), 'met dezelfde hoogte als de host');

// ---- input komt aan en de wereld verandert --------------------------------
const slot = guest.assignedSlot;
const before = server.sim.playerAt(slot)!;
const startX = before.x;
const startZ = before.z;
for (let i = 0; i < 120; i++) {
  guest.setInput(encodeInput({ buttons: Input.FORWARD, yaw: 0, pitch: 0 }));
  guest.tick(FIXED_DT);
  await sleep(5);
}
const after = server.sim.playerAt(slot)!;
check(after.x !== startX || after.z !== startZ,
  `input beweegt de gast op de server (${startX},${startZ} -> ${after.x},${after.z})`);

// ---- de wereld overleeft een herstart -------------------------------------
const tickBefore = server.sim.tick;
const playersBefore = server.sim.playerList().length;
const breadcrumb = server.sim.playerAt(slot)!;
breadcrumb.wood = 7; // iets eigens, om te bewijzen dat de staat meegaat
await server.close();
check(!existsSync(`${savePath}.tmp`), 'de save is netjes weggeschreven (geen tmp-bestand meer)');
check(existsSync(savePath), 'er staat een savebestand na het stoppen');

const restarted = await startDedicatedServer({ port: 0, savePath, seed: 4242, saveEveryMs: 0 });
check(restarted.sim.tick >= tickBefore, `de herstarte wereld staat op de bewaarde tick (${restarted.sim.tick} >= ${tickBefore})`);
check(restarted.sim.playerList().length >= playersBefore, 'met dezelfde spelers erin');
const kept = restarted.sim.playerAt(slot);
check(kept !== undefined && kept.wood === 7, 'en de staat van de speler (hout) is bewaard');

const transport2 = await connectWebSocket(restarted.url, 2);
const guest2 = new GuestSession(transport2, () => 0.5, 'dedicated-test-2', new TerrainSim({ seed: 1, animals: 0, bushes: 0 }));
for (let i = 0; i < 400 && !guest2.joined; i++) {
  guest2.tick(FIXED_DT);
  await sleep(5);
}
check(guest2.joined, 'een nieuwe gast joint de herstarte wereld');
await restarted.close();
rmSync(savePath, { force: true });

if (failures > 0) {
  console.error(`\n${failures} test(s) gefaald`);
  process.exit(1);
}
console.log('\nALLE DEDICATED-TESTS OK');
