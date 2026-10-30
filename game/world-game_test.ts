// Tests for world-game.ts (the WorldProvider on the survival sim).
// Run: node game/world-game_test.ts
import { GameWorld } from './world-game.ts';
import { FIXED_DT, Input, STEP_HZ, TerrainSim, encodeInput } from './sim.ts';
import { WORLD_SIZE } from './terrain-data.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

// The provider fulfils the contract: terrain + water at least, and the mesh
// follows the sim's heightmap.
{
  const sim = new TerrainSim({ seed: 1234, animals: 0, bushes: 0 });
  const world = new GameWorld(sim);
  await world.load();
  const items = world.renderables();
  check(items.length >= 2, 'terrein en water zijn er');
  const terrain = items.find((item) => item.materialKey === 'terrain');
  check(terrain !== undefined, 'er is een terrein-renderable');
  check(terrain!.geometry.colors !== undefined, 'het terrein heeft vertex-colors (geschilderd gras)');
  check(items.some((item) => item.materialKey === 'water'), 'er is een water-renderable');
}

// The terrain mesh is rebuilt only when the ground really changes: the object
// identity is stable across frames, and changes after a terraform.
{
  const sim = new TerrainSim({ seed: 77, animals: 0, bushes: 0 });
  const world = new GameWorld(sim);
  await world.load();
  const first = world.renderables().find((i) => i.materialKey === 'terrain')!.geometry;
  world.update(FIXED_DT, { x: 48, y: 10, z: 48 });
  world.update(FIXED_DT, { x: 48, y: 10, z: 48 });
  const still = world.renderables().find((i) => i.materialKey === 'terrain')!.geometry;
  check(first === still, 'zonder terreinwijziging blijft dezelfde geometrie (geen her-mesh)');

  sim.terraform(48, 48, 3, 1);
  world.update(FIXED_DT, { x: 48, y: 10, z: 48 });
  const after = world.renderables().find((i) => i.materialKey === 'terrain')!.geometry;
  check(after !== still, 'na een terreinwijziging bouwt het terrein opnieuw');
}

// Animals, bushes and remote players all become renderables; the local player
// does not (the camera is in its head).
{
  const sim = new TerrainSim({ seed: 55, animals: 4, bushes: 3 });
  const world = new GameWorld(sim, { localSlot: 0 });
  await world.load();

  const animals = world.renderables().filter((i) => i.materialKey.startsWith('animal-'));
  check(animals.length === 4, `elk dier heeft een renderable (${animals.length})`);
  const bushes = world.renderables().filter((i) => i.materialKey.startsWith('bush'));
  check(bushes.length === 3, `elke struik heeft een renderable (${bushes.length})`);

  // Two players: slot 0 is us (hidden), slot 1 is another player (drawn).
  sim.applyInput(0, encodeInput({ buttons: Input.FORWARD, yaw: 0, pitch: 0 }));
  sim.applyInput(1, encodeInput({ buttons: Input.BACK, yaw: 0, pitch: 0 }));
  sim.step(FIXED_DT);
  world.update(FIXED_DT, { x: 0, y: 0, z: 0 });
  const players = world.renderables().filter((i) => i.materialKey.startsWith('player'));
  check(players.length === 1, `alleen de andere speler wordt getekend (${players.length})`);
  const local = world.renderables().find((i) => i.id === 1000);
  check(local === undefined, 'de lokale speler (slot 0) is niet zichtbaar');
}

// A moving animal gets a fresh transform without re-meshing its geometry.
{
  const sim = new TerrainSim({ seed: 909, animals: 1, bushes: 2 });
  const world = new GameWorld(sim);
  await world.load();
  const before = world.renderables().find((i) => i.materialKey.startsWith('animal-'))!;
  const beforeGeometry = before.geometry;
  const beforeX = before.matrix?.[12];
  for (let i = 0; i < STEP_HZ * 3; i++) sim.step(FIXED_DT);
  world.update(FIXED_DT, { x: 0, y: 0, z: 0 });
  const after = world.renderables().find((i) => i.materialKey.startsWith('animal-'))!;
  check(after.geometry === beforeGeometry, 'een bewegend dier hergebruikt zijn geometrie');
  check(after.matrix?.[12] !== beforeX, 'de transform van het dier is bijgewerkt');
}

// Guest mode: the world draws the blended snapshot stream, so a 20 Hz feed
// still yields motion between snapshots. Without it, the world would only
// change on the host's snapshot ticks.
{
  const sim = new TerrainSim({ seed: 606, animals: 2, bushes: 0 });
  const world = new GameWorld(sim, { localSlot: 0, interpolate: true });
  await world.load();
  check(world.renderables().length >= 2, 'de geïnterpoleerde wereld bouwt op');

  // Feed two snapshots with a gap, then render between them.
  sim.applyInput(1, encodeInput({ buttons: Input.FORWARD, yaw: 900, pitch: 0 }));
  for (let i = 0; i < 3; i++) {
    sim.applyInput(1, encodeInput({ buttons: Input.FORWARD, yaw: 900, pitch: 0 }));
    sim.step(FIXED_DT);
  }
  world.update(FIXED_DT, { x: 0, y: 0, z: 0 });
  world.feedSnapshot(sim.snapshot());
  world.update(FIXED_DT, { x: 0, y: 0, z: 0 });
  const firstAnimal = world.renderables().find((i) => i.materialKey.startsWith('animal-'));
  check(firstAnimal !== undefined, 'de gast ziet de dieren uit de snapshot');

  for (let i = 0; i < 3; i++) {
    sim.applyInput(1, encodeInput({ buttons: Input.FORWARD, yaw: 900, pitch: 0 }));
    sim.step(FIXED_DT);
  }
  world.feedSnapshot(sim.snapshot());
  world.update(FIXED_DT, { x: 0, y: 0, z: 0 });
  const stillThere = world.renderables().find((i) => i.materialKey.startsWith('animal-'));
  check(stillThere !== undefined, 'na een tweede snapshot staat de wereld er nog');
}

// The raycast is the terrain's: aimed down at the ground it hits, aimed up it
// misses, and after dispose the provider is inert.
{
  const sim = new TerrainSim({ seed: 3, animals: 2, bushes: 2 });
  const world = new GameWorld(sim);
  await world.load();
  const hit = world.raycast({ x: 40, y: 40, z: 40 }, { x: 0, y: -1, z: 0 });
  check(hit !== null, 'raycast naar beneden raakt de grond');
  check(world.raycast({ x: 40, y: 40, z: 40 }, { x: 0, y: 1, z: 0 }) === null, 'raycast omhoog mist');

  world.dispose();
  check(world.renderables().length === 0, 'dispose ruimt de renderables op');
  check(world.raycast({ x: 40, y: 40, z: 40 }, { x: 0, y: -1, z: 0 }) === null, 'raycast na dispose geeft null');
  world.update(FIXED_DT, { x: 0, y: 0, z: 0 });
  check(world.renderables().length === 0, 'update na dispose doet niets');
}

// Every renderable in the world sits on the terrain (nothing floats).
{
  const sim = new TerrainSim({ seed: 4, animals: 6, bushes: 4 });
  const world = new GameWorld(sim);
  await world.load();
  let allGrounded = true;
  for (const item of world.renderables()) {
    if (item.materialKey === 'water' || item.materialKey === 'terrain') continue;
    const m = item.matrix;
    if (!m) { allGrounded = false; continue; }
    const x = m[12];
    const y = m[13];
    const z = m[14];
    if (x < 0 || x > WORLD_SIZE || z < 0 || z > WORLD_SIZE) allGrounded = false;
    if (Math.abs(y - sim.heightAt(x, z)) > 0.05) allGrounded = false;
  }
  check(allGrounded, 'alle dieren en struiken staan op het terrein, binnen de wereld');
}

// The palette covers every material key the provider hands out, so nothing
// renders as the fallback grey.
{
  const sim = new TerrainSim({ seed: 8, animals: 3, bushes: 2 });
  const world = new GameWorld(sim);
  await world.load();
  sim.applyInput(1, encodeInput({ buttons: 0, yaw: 0, pitch: 0 }));
  sim.step(FIXED_DT);
  world.update(FIXED_DT, { x: 0, y: 0, z: 0 });
  const palette = GameWorld.palette();
  const keys = new Set(world.renderables().map((i) => i.materialKey));
  keys.delete('terrain');
  keys.delete('water');
  let covered = true;
  for (const key of keys) if (!(key in palette)) covered = false;
  check(covered, `elke materialKey heeft een kleur (${[...keys].join(', ')})`);
}

if (failures > 0) {
  console.error(`\n${failures} test(s) gefaald`);
  process.exit(1);
}
console.log('\nALLE WERELD-TESTS OK');
