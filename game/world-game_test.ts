// Tests for world-game.ts (the WorldProvider on the survival sim).
// Run: node game/world-game_test.ts
import { GameWorld, playerLook, playerMaterialKey } from './world-game.ts';
import { FIXED_DT, Input, STEP_HZ, TerrainSim, encodeInput } from './sim.ts';
import { WORLD_SIZE } from './terrain-data.ts';
import { workerMesher, type TerrainRequest, meshFromHeights, toGeometry } from './terrain-mesh.ts';
import { FIRE_WOOD_COST } from './fire.ts';
import { WET_MAX } from './weather.ts';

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
    // #117: decoratie is één samengevoegde geometry per chunk (dus geen eigen
    // matrix), en de ambient-vogels horen juist in de lucht; die twee vallen
    // buiten deze "los voorwerp op de grond"-regel.
    if (item.materialKey === 'water' || item.materialKey === 'terrain'
      || item.materialKey === 'scatter' || item.materialKey === 'bird') continue;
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
  // Five animals, so every species index appears (#35): the species list and the
  // palette are read from the same source, and this proves it at the renderable.
  const sim = new TerrainSim({ seed: 8, animals: 5, bushes: 2 });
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
  // Elke soort heeft ook een eigen lichaam, anders is "twee nieuwe soorten" alleen
  // een kleurtje op hetzelfde blok.
  const geometries = new Set(
    world.renderables().filter((i) => i.materialKey.startsWith('animal-')).map((i) => i.geometry),
  );
  check(geometries.size >= 5, `elke soort heeft een eigen lichaam (${geometries.size} maten)`);
}


// ---- vuur en natte kleren in de wereld (#27, #28) -------------------------

// A fire is a world object, so it must be drawn at the spot the sim put it, on
// the ground, for host and guest alike.
{
  const sim = new TerrainSim({ seed: 61, animals: 0, bushes: 3 });
  sim.ensurePlayer(0);
  const player = sim.playerAt(0)!;
  player.wood = FIRE_WOOD_COST;
  sim.applyInput(0, encodeInput({ buttons: Input.FIRE, yaw: 0, pitch: 0 }));
  sim.step(FIXED_DT);
  check(sim.fireStates.length === 1, `de sim heeft een vuur (${sim.fireStates.length})`);

  const world = new GameWorld(sim);
  await world.load();
  const fires = world.renderables().filter((i) => i.materialKey === 'fire');
  check(fires.length === 1, `het vuur wordt getekend (${fires.length})`);
  const fire = sim.fireStates[0];
  const m = fires[0].matrix!;
  check(Math.abs(m[12] - fire.x / 100) < 1e-4 && Math.abs(m[14] - fire.z / 100) < 1e-4,
    'op de plek waar de sim hem neerzette');
  check(Math.abs(m[13] - sim.heightAt(fire.x / 100, fire.z / 100)) < 0.05,
    'en op de grond, niet erboven of eronder');
  check(GameWorld.palette().fire !== undefined, 'het vuur heeft een eigen kleur');

  // A guest that never saw the fire being lit still draws it, from the snapshot.
  const guest = new GameWorld(sim, { localSlot: 1 });
  await guest.load();
  guest.feedSnapshot(sim.snapshot());
  guest.update(FIXED_DT, { x: 0, y: 0, z: 0 });
  check(guest.renderables().filter((i) => i.materialKey === 'fire').length === 1,
    'een gast ziet het vuur via de snapshot');
}

// A fire that burned out disappears from the drawing, not just from the sim.
{
  const sim = new TerrainSim({ seed: 62, animals: 0, bushes: 2 });
  sim.ensurePlayer(0);
  sim.playerAt(0)!.wood = FIRE_WOOD_COST;
  sim.applyInput(0, encodeInput({ buttons: Input.FIRE, yaw: 0, pitch: 0 }));
  sim.step(FIXED_DT);
  const world = new GameWorld(sim);
  await world.load();
  check(world.renderables().some((i) => i.materialKey === 'fire'), 'het vuur brandt en is zichtbaar');

  const fire = sim.fireStates[0];
  fire.remainingMs = 0;
  sim.step(FIXED_DT);
  world.update(FIXED_DT, { x: 0, y: 0, z: 0 });
  check(sim.fireStates.length === 0, 'een gedoofd vuur wordt opgeruimd in de sim');
  check(!world.renderables().some((i) => i.materialKey === 'fire'), 'en verdwijnt uit beeld');
}

// Wet clothes: dry is the old colour exactly, soaked is visibly darker, and the
// buckets are monotone so the body cannot flicker while it dries.
{
  const dry = playerLook(0);
  check(dry[0] === GameWorld.palette().player[0] && dry[1] === GameWorld.palette().player[1]
    && dry[2] === GameWorld.palette().player[2], 'droge kleren houden precies de oude kleur');

  const soaked = playerLook(WET_MAX);
  check(soaked[0] < dry[0] && soaked[1] < dry[1] && soaked[2] < dry[2],
    `doorweekte kleren zijn donkerder (${soaked.map((v) => v.toFixed(2)).join(', ')})`);
  // Every shade is darker than dry; the deep ones sit in the 0.55-0.8 band, so
  // the soak reads clearly without turning the player into a black box.
  const shadeRatio = (shade: number): number => playerLook((shade / 3) * WET_MAX)[2] / dry[2];
  check(shadeRatio(1) < 1, `de eerste spat regen is al zichtbaar donkerder (${shadeRatio(1).toFixed(2)}x)`);
  for (const shade of [2, 3]) {
    check(shadeRatio(shade) >= 0.55 && shadeRatio(shade) <= 0.8,
      `natte kleur ${shade} blijft zichtbaar maar donker (${shadeRatio(shade).toFixed(2)}x)`);
  }

  let monotone = true;
  let previous = Infinity;
  for (let w = 0; w <= WET_MAX; w += 50) {
    const value = playerLook(w)[2];
    if (value > previous + 1e-9) monotone = false;
    previous = value;
  }
  check(monotone, 'en droogt monotoon op, dus geen geflikker');

  check(playerMaterialKey(true, 0) === 'player', 'een droge speler houdt de bestaande key');
  check(playerMaterialKey(false, WET_MAX) === 'player-dead', 'een dood lichaam blijft dood, ook als het nat is');
  check(playerMaterialKey(true, WET_MAX) === 'player-wet-3', `doorweekt is de donkerste stand (${playerMaterialKey(true, WET_MAX)})`);
  check(playerMaterialKey(true, 10) === 'player-wet-1', 'een spat regen is de lichtste stand');

  const palette = GameWorld.palette();
  for (let shade = 1; shade <= 3; shade++) {
    check(palette[`player-wet-${shade}`] !== undefined, `en stand ${shade} heeft een kleur in het palet`);
  }
}

// A mesher that runs the real meshing code but on a timer, to prove the provider
// waits for the answer instead of assuming it is instant.
{
  let starts = 0;
  const slowMesher = {
    offloaded: true,
    build(request: TerrainRequest) {
      starts++;
      const response = meshFromHeights(request);
      // Resolving on a timer, not immediately: the point is that the provider
      // must not assume the mesh is ready the moment it asks.
      return new Promise((resolve) => {
        setTimeout(() => resolve({ geometry: toGeometry(response), heights: response.heights }), 5);
      });
    },
    dispose() {},
  };

  const sim = new TerrainSim({ seed: 77, animals: 0, bushes: 0 });
  const world = new GameWorld(sim, { mesher: slowMesher as never });
  await world.load();
  const before = world.terrainMeshCount;

  // Terraform hard enough that the heightmap really changes.
  sim.map.heights[100] += 5;
  world.update(FIXED_DT, { x: 0, y: 0, z: 0 });
  check(world.terrainMeshCount === before, 'de mesh landt niet meteen: de worker doet het werk');

  await new Promise((r) => setTimeout(r, 40));
  check(world.terrainMeshCount === before + 1, 'de mesh landt zodra de worker klaar is');
  // #75: het terrein bestaat uit chunks op twee LOD-niveaus, dus één wijziging
  // vraagt een mesh per chunk per niveau.
  const CHUNK_REQUESTS = 16 * 2;
  check(starts === CHUNK_REQUESTS, 'een mesh-aanvraag per chunk en LOD-niveau');

  // A second edit while the first is still running must not be applied twice in
  // the wrong order: the newest height map wins.
  sim.map.heights[200] += 5;
  world.update(FIXED_DT, { x: 0, y: 0, z: 0 });
  sim.map.heights[200] += 5;
  world.update(FIXED_DT, { x: 0, y: 0, z: 0 });
  await new Promise((r) => setTimeout(r, 60));
  check(world.terrainMeshCount === before + 2, 'twee wijzigingen geven twee meshes, niet drie');
  check(starts === 3 * CHUNK_REQUESTS, 'elke wijziging vroeg een mesh per chunk en niveau');
  world.dispose();
}

// #100: de mesh-resultaten worden over de frames verdeeld, niet allemaal in het
// frame waarin de worker klaar is. De vorige geometry blijft staan tot een chunk
// aan de beurt is.
{
  const spreadMesher = {
    offloaded: true,
    build(request: TerrainRequest) {
      const response = meshFromHeights(request);
      return new Promise((resolve) => {
        setTimeout(() => resolve({ geometry: toGeometry(response), heights: response.heights }), 5);
      });
    },
    dispose() {},
  };
  const sim = new TerrainSim({ seed: 88, animals: 0, bushes: 0 });
  const world = new GameWorld(sim, { mesher: spreadMesher as never });
  await world.load();
  check(world.terrainQueueLength === 0, 'zonder wijziging is de mesh-wachtrij leeg');

  sim.map.heights[101] += 5;
  world.update(FIXED_DT, { x: 0, y: 0, z: 0 });
  await new Promise((r) => setTimeout(r, 60));
  check(world.terrainQueueLength === 32, `na de worker staan 32 chunk-resultaten klaar (${world.terrainQueueLength})`);

  world.update(FIXED_DT, { x: 0, y: 0, z: 0 });
  check(world.terrainQueueLength === 28, `één frame past het budget van vier toe (${world.terrainQueueLength})`);
  for (let i = 0; i < 10; i++) world.update(FIXED_DT, { x: 0, y: 0, z: 0 });
  check(world.terrainQueueLength === 0, 'en na een paar frames is de wachtrij leeg');
  world.dispose();
}

// A mesher that throws must not leave the player on a stale mesh without a new
// one: the provider falls back to meshing in place.
{
  const angry = {
    offloaded: true,
    build() { return Promise.reject(new Error('kapot')); },
    dispose() {},
  };
  const sim = new TerrainSim({ seed: 91, animals: 0, bushes: 0 });
  const world = new GameWorld(sim, { mesher: angry as never });
  await world.load();
  const before = world.terrainMeshCount;
  sim.map.heights[300] += 5;
  const quiet = console.error;
  console.error = () => {};
  world.update(FIXED_DT, { x: 0, y: 0, z: 0 });
  await new Promise((r) => setTimeout(r, 30));
  console.error = quiet;
  check(world.terrainMeshCount === before + 1, 'na een workerfout mesh ik toch, op de hoofdthread');
  world.dispose();
}

// The worker mesher talks the protocol the worker really speaks: it posts a
// request and resolves on the reply that carries the same id.
{
  // The wire format is the engine's: an id next to a `request` payload, so the
  // framing stays generic and only the payload is the terrain's.
  const sent: Array<{ id: number; request: TerrainRequest }> = [];
  const fakeWorker = {
    onmessage: null as null | ((event: MessageEvent) => void),
    onerror: null as null | ((event: ErrorEvent) => void),
    postMessage(msg: { id: number; request: TerrainRequest }) {
      sent.push(msg);
      const response = meshFromHeights(msg.request);
      setTimeout(() => this.onmessage?.({ data: { id: msg.id, ok: true, response } } as MessageEvent), 1);
    },
    terminate() { (this as any).terminated = true; },
  };
  const mesher = workerMesher(() => fakeWorker as unknown as Worker);
  check(mesher.offloaded, 'de worker-mesher zegt dat hij offloadt');
  const sim = new TerrainSim({ seed: 5, animals: 0, bushes: 0 });
  const built = await mesher.build({ heights: sim.map.heights.slice(), seed: 5 });
  check(sent.length === 1, 'er ging precies een bericht naar de worker');
  check(typeof sent[0].id === 'number', 'het bericht heeft een id');
  check(built.geometry.positions.length > 0, 'het antwoord levert een mesh');

  mesher.dispose();
  check((fakeWorker as any).terminated === true, 'dispose stopt de worker');
}

// The real mesher refuses new work after dispose instead of hanging forever.
{
  const fakeWorker = {
    onmessage: null, onerror: null,
    postMessage() {}, terminate() {},
  };
  const mesher = workerMesher(() => fakeWorker as unknown as Worker);
  mesher.dispose();
  let refused = false;
  try {
    await mesher.build({ heights: new Float32Array(0), seed: 1 });
  } catch {
    refused = true;
  }
  check(refused, 'na dispose weigert de mesher nieuwe aanvragen');
}

// #165: dieren zijn echte lichamen (poten, kop, staart), geen bak die half in
// de grond zakt. De poten staan op y = 0 en de soorten verschillen in maat.
{
  const { buildAnimalGeometry } = await import('./scatter-mesh.ts');
  const { SPECIES } = await import('./nature.ts');
  const heights: Record<string, number> = {};
  const signatures = new Set<string>();
  let feetOnGround = true;
  let enoughParts = true;
  for (const name of Object.keys(SPECIES)) {
    const geometry = buildAnimalGeometry(name);
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 1; i < geometry.positions.length; i += 3) {
      minY = Math.min(minY, geometry.positions[i]!);
      maxY = Math.max(maxY, geometry.positions[i]!);
    }
    heights[name] = maxY - minY;
    if (Math.abs(minY) > 0.03) feetOnGround = false;
    // Eén blok is 24 vertices; een dier hoort uit meer dan drie blokken te bestaan.
    if (geometry.positions.length < 24 * 3 * 3) enoughParts = false;
    signatures.add(`${geometry.positions.length}:${Array.from(geometry.positions.slice(0, 18)).join(',')}`);
  }
  check(feetOnGround, 'elk dier staat met de poten op de grond');
  check(enoughParts, 'elk dier bestaat uit meerdere blokken (poten, lijf, kop)');
  check(signatures.size === Object.keys(SPECIES).length,
    `elke soort heeft een eigen lichaam (${signatures.size}/${Object.keys(SPECIES).length})`);
  check((heights['hert'] ?? 0) > (heights['konijn'] ?? 1) * 2,
    `hert is groter dan konijn (${heights['hert']?.toFixed(2)} vs ${heights['konijn']?.toFixed(2)} m)`);
  check((heights['reiger'] ?? 0) > (heights['wolf'] ?? 1),
    `reiger is langer dan wolf (${heights['reiger']?.toFixed(2)} vs ${heights['wolf']?.toFixed(2)} m)`);
  check((heights['vogel'] ?? 1) <= 0.5, `de vogel is klein (${heights['vogel']?.toFixed(2)} m)`);
  check((heights['hert'] ?? 0) > 1 && (heights['hert'] ?? 0) < 2,
    `een hert is een echt hert (${heights['hert']?.toFixed(2)} m)`);
}

// #153: de render-id-groepen mogen elkaar nooit overlappen.
{
  const { RENDER_ID_BASES } = await import('./world-game.ts');
  const maxOffsets: Record<keyof typeof RENDER_ID_BASES, number> = {
    plant: 256,
    animal: 256,
    player: 16,
    scatter: 128,
    ambient: 16,
    terrain: 4096,
    block: 65_536,
    fire: 65_536,
  };
  const groups = (Object.keys(RENDER_ID_BASES) as Array<keyof typeof RENDER_ID_BASES>)
    .map((name) => ({ name, from: RENDER_ID_BASES[name], to: RENDER_ID_BASES[name] + maxOffsets[name] }))
    .sort((a, b) => a.from - b.from);
  let overlap: string | null = null;
  for (let i = 1; i < groups.length; i++) {
    if (groups[i]!.from < groups[i - 1]!.to) overlap = `${groups[i - 1]!.name}/${groups[i]!.name}`;
  }
  check(overlap === null, `de render-id-groepen overlappen niet (${groups.map((g) => `${g.name}:${g.from}`).join(', ')})`);
}

if (failures > 0) {
  console.error(`\n${failures} test(s) gefaald`);
  process.exit(1);
}
console.log('\nALLE WERELD-TESTS OK');

