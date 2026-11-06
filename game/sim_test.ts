// Tests for sim.ts (TerrainSim). Run: node game/sim_test.ts
//
// The sim is the heart of "one sim, three modes": if it is not deterministic and
// its bytes do not round-trip, Samen spelen silently desyncs. These tests pin
// exactly that, plus the survival and snapshot behaviour a player feels.
import {
  FIXED_DT,
  Input,
  STEP_HZ,
  TerrainSim,
  decodeInput,
  encodeInput,
} from './sim.ts';
import { decodeSnapshot, decodeState } from './state.ts';
import { decodeState as decodeStateAgain } from './state.ts';
import { AnimalAction, SPECIES } from './nature.ts';
import { NEED_MAX, type AnimalState, type BushState } from './state.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Run a world where slot 1 walks forward; the canonical test input. */
function drive(sim: TerrainSim, steps: number): void {
  for (let i = 0; i < steps; i++) {
    sim.applyInput(1, encodeInput({ buttons: Input.FORWARD, yaw: 0, pitch: 0 }));
    sim.step(FIXED_DT);
  }
}

// Input frames round-trip through bytes.
{
  const bytes = encodeInput({ buttons: Input.FORWARD | Input.USE, yaw: 1234, pitch: -321 });
  const back = decodeInput(bytes);
  check(back !== null, 'input decodeert');
  check(back?.buttons === (Input.FORWARD | Input.USE), 'knoppen komen terug');
  check(back?.yaw === 1234 && back?.pitch === -321, 'kijkrichting komt terug (centiradialen)');
  check(decodeInput(new Uint8Array([1, 2])) === null, 'een te kort inputframe geeft null');
}

// Same seed + same input = the same world, step by step and in its bytes.
{
  const a = new TerrainSim({ seed: 99 });
  const b = new TerrainSim({ seed: 99 });
  drive(a, 120);
  drive(b, 120);
  check(sameBytes(a.serialize(), b.serialize()), 'zelfde seed en invoer geven identieke serialize-bytes');
  check(a.tick === b.tick, 'beide werelden staan op dezelfde tick');
  const pa = a.playerAt(1);
  const pb = b.playerAt(1);
  check(pa !== undefined && pb !== undefined && pa.x === pb.x && pa.z === pb.z && pa.thirst === pb.thirst,
    'spelertoestand is identiek in beide werelden');
}

// A different seed must actually produce a different world.
{
  const a = new TerrainSim({ seed: 100 });
  const b = new TerrainSim({ seed: 101 });
  check(!sameBytes(a.serialize(), b.serialize()), 'een andere seed geeft een andere wereld');
}

// serialize -> deserialize is a bit-identical world, and it keeps running
// identically afterwards (this is what a joining guest relies on).
{
  const original = new TerrainSim({ seed: 7 });
  drive(original, 90);
  const bytes = original.serialize();

  const restored = new TerrainSim({ seed: 999 });
  restored.deserialize(bytes);
  check(sameBytes(restored.serialize(), bytes), 'deserialize(save) serialiseert terug naar dezelfde bytes');

  drive(original, 60);
  drive(restored, 60);
  check(sameBytes(original.serialize(), restored.serialize()),
    'na deserialize lopen beide werelden identiek verder');
}

// A corrupt save must not throw and must leave the world usable.
{
  const sim = new TerrainSim({ seed: 3 });
  const before = sim.serialize();
  sim.deserialize(new Uint8Array([1, 2, 3]));
  check(sameBytes(sim.serialize(), before), 'een kapotte save laat de wereld ongemoeid');
  check(decodeState(new Uint8Array(0)) === null, 'een lege save decodeert naar null');
}

// Thirst climbs while the player does nothing, and drinking at the waterline
// brings it back down.
{
  const sim = new TerrainSim({ seed: 11, animals: 0, bushes: 0 });
  sim.applyInput(2, encodeInput({ buttons: Input.FORWARD, yaw: 0, pitch: 0 }));
  sim.step(FIXED_DT);
  const start = sim.playerAt(2);
  check(start !== undefined, 'een speler ontstaat bij de eerste invoer');

  for (let i = 0; i < STEP_HZ * 5; i++) sim.step(FIXED_DT);
  const thirsty = sim.playerAt(2)!;
  check(thirsty.thirst > 0, `dorst loopt op zonder drinken (${thirsty.thirst})`);

  // Put the player in the shallows and hold USE: thirst drops again.
  const thirstyBefore = thirsty.thirst;
  const shallows = findShallow(sim);
  thirsty.x = Math.round(shallows.x * 100);
  thirsty.z = Math.round(shallows.z * 100);
  thirsty.y = Math.round(sim.heightAt(shallows.x, shallows.z) * 100 + 170);
  for (let i = 0; i < 60; i++) {
    sim.applyInput(2, encodeInput({ buttons: Input.USE, yaw: 0, pitch: 0 }));
    sim.step(FIXED_DT);
  }
  check(sim.playerAt(2)!.thirst < thirstyBefore, 'drinken aan de waterkant verlaagt de dorst');
}

// A player who never drinks dies of thirst, and a dead player stops moving.
{
  const sim = new TerrainSim({ seed: 12, animals: 0, bushes: 0 });
  sim.applyInput(3, encodeInput({ buttons: Input.FORWARD, yaw: 0, pitch: 0 }));
  sim.step(FIXED_DT);
  // Faster bookkeeping than a real session: raise thirst to the brim and step.
  sim.playerAt(3)!.thirst = 998;
  let died = false;
  // Starving costs a health point every 25 steps, so 100 health needs ~83 s.
  for (let i = 0; i < STEP_HZ * 120; i++) {
    sim.applyInput(3, encodeInput({ buttons: 0, yaw: 0, pitch: 0 }));
    sim.step(FIXED_DT);
    if (sim.playerAt(3)!.alive === false) { died = true; break; }
  }
  check(died, 'een speler zonder drinken overlijdt aan dorst');
  const deadX = sim.playerAt(3)!.x;
  for (let i = 0; i < 10; i++) {
    sim.applyInput(3, encodeInput({ buttons: Input.FORWARD, yaw: 0, pitch: 0 }));
    sim.step(FIXED_DT);
  }
  check(sim.playerAt(3)!.x === deadX, 'een dode speler beweegt niet meer');
}

// Pacing: a fresh player survives minutes of walking without dying, and the
// needs move visibly. Survival is a game, not a stopwatch.
{
  const sim = new TerrainSim({ seed: 71, animals: 0, bushes: 0 });
  sim.applyInput(1, encodeInput({ buttons: Input.FORWARD, yaw: 0, pitch: 0 }));
  sim.step(FIXED_DT);
  const player = sim.playerAt(1)!;
  for (let i = 0; i < STEP_HZ * 60; i++) {
    sim.applyInput(1, encodeInput({ buttons: Input.FORWARD, yaw: 300, pitch: 0 }));
    sim.step(FIXED_DT);
  }
  check(player.alive, 'een speler overleeft een minuut wandelen');
  check(player.health === 100, `de speler houdt zijn leven (${player.health})`);
  check(player.thirst > 30 && player.thirst < 400, `dorst loopt zichtbaar maar rustig op (${player.thirst})`);
  check(player.hunger > 20 && player.hunger < 400, `honger loopt zichtbaar maar rustig op (${player.hunger})`);

  // Three minutes in, still no death and still meaningful headroom.
  for (let i = 0; i < STEP_HZ * 120; i++) {
    sim.applyInput(1, encodeInput({ buttons: Input.FORWARD, yaw: 300, pitch: 0 }));
    sim.step(FIXED_DT);
  }
  check(player.alive && player.health > 60, `na drie minuten leeft de speler nog (${player.health})`);
}

// Exactly one survival step per tick: a player who sends input must not age
// twice as fast as one who stands still. This was a real bug.
{
  const walking = new TerrainSim({ seed: 71, animals: 0, bushes: 0 });
  const idle = new TerrainSim({ seed: 71, animals: 0, bushes: 0 });
  walking.applyInput(1, encodeInput({ buttons: Input.FORWARD, yaw: 0, pitch: 0 }));
  idle.applyInput(1, encodeInput({ buttons: 0, yaw: 0, pitch: 0 }));
  walking.step(FIXED_DT);
  idle.step(FIXED_DT);
  const a = walking.playerAt(1)!;
  const b = idle.playerAt(1)!;
  for (let i = 0; i < STEP_HZ * 60; i++) {
    walking.applyInput(1, encodeInput({ buttons: Input.FORWARD, yaw: 300, pitch: 0 }));
    idle.applyInput(1, encodeInput({ buttons: 0, yaw: 300, pitch: 0 }));
    walking.step(FIXED_DT);
    idle.step(FIXED_DT);
  }
  check(Math.abs(a.thirst - b.thirst) <= 2, `wandelen en stilstaan verouderen even snel (${a.thirst} vs ${b.thirst})`);
  check(Math.abs(a.hunger - b.hunger) <= 2, `ook de honger loopt gelijk op (${a.hunger} vs ${b.hunger})`);
}

// Terraforming shows up in the snapshot as a delta, and only once.
{
  const sim = new TerrainSim({ seed: 21, animals: 0, bushes: 0 });
  sim.applyInput(1, encodeInput({ buttons: 0, yaw: 0, pitch: 0 }));
  sim.step(FIXED_DT);
  sim.snapshot(); // drain the initial delta

  const changed = sim.terraform(40, 40, 3, 1);
  check(changed, 'terraform wijzigt het terrein');
  const snap = decodeSnapshot(sim.snapshot());
  check(snap !== null, 'snapshot decodeert na terraform');
  check((snap?.terrain.nodes.length ?? 0) > 0, `de snapshot bevat gewijzigde terreinpunten (${snap?.terrain.nodes.length})`);
  const again = decodeSnapshot(sim.snapshot());
  check((again?.terrain.nodes.length ?? -1) === 0, 'een tweede snapshot bevat geen terreinpunten meer');
}

// A guest applies a snapshot and ends up with the host's entities and terrain.
{
  const host = new TerrainSim({ seed: 31 });
  host.applyInput(1, encodeInput({ buttons: Input.FORWARD, yaw: 500, pitch: 0 }));
  for (let i = 0; i < 30; i++) host.step(FIXED_DT);

  const guest = new TerrainSim({ seed: 31 });
  guest.applySnapshot(host.snapshot());

  const hp = host.playerAt(1);
  const gp = guest.playerAt(1);
  check(hp !== undefined && gp !== undefined, 'de gast kent de hostspeler na een snapshot');
  check(hp!.x === gp!.x && hp!.z === gp!.z, 'de gast ziet dezelfde spelerspositie');
  check(host.tick === guest.tick, 'de gast staat op dezelfde tick');
  check(host.animalStates.length === guest.animalStates.length, 'de gast ziet evenveel dieren');
  check(host.bushStates.length === guest.bushStates.length, 'de gast ziet evenveel struiken');

  host.terraform(50, 50, 4, 1);
  guest.applySnapshot(host.snapshot());
  check(guest.heightAt(50, 50) === host.heightAt(50, 50), 'terrein-delta komt aan bij de gast');
}

// The animals live: after a while at least one animal has moved.
{
  const sim = new TerrainSim({ seed: 41, animals: 8, bushes: 6 });
  const start = sim.animalStates.map((a) => `${a.x},${a.z}`);
  for (let i = 0; i < STEP_HZ * 6; i++) sim.step(FIXED_DT);
  let moved = 0;
  sim.animalStates.forEach((a, i) => {
    if (`${a.x},${a.z}` !== start[i]) moved++;
  });
  check(moved > 0, `dieren bewegen zich (${moved} van ${start.length})`);
  // #118: er is geen wereldrand meer; posities moeten geldig blijven, niet
  // binnen 192 m. De oude klem is weg, dus dit is een echte eindeloos-check.
  const finite = sim.animalStates.every((a) => Number.isFinite(a.x) && Number.isFinite(a.z));
  check(finite, 'dieren houden geldige posities (geen wereldklem meer)');
}

// Snapshots stay small: seed + deltas means the world itself is not resent every
// tick, and the full state no longer carries a heightmap (#118).
{
  const sim = new TerrainSim({ seed: 51, animals: 12, bushes: 14 });
  sim.applyInput(1, encodeInput({ buttons: 0, yaw: 0, pitch: 0 }));
  sim.step(FIXED_DT);
  sim.snapshot();
  for (let i = 0; i < 30; i++) sim.step(FIXED_DT);
  const size = sim.snapshot().length;
  check(size < 1200, `een snapshot zonder terreinwijziging blijft klein (${size} bytes)`);
  const full = sim.serialize().length;
  check(full < 4096, `de volledige staat bevat geen hoogtemap meer (${full} bytes)`);
  check(size <= full, `de delta is niet groter dan de volle staat (${size} vs ${full})`);

  // Graven groeit de volle staat met de deltas, niet met de wereld.
  sim.terraform(70, 70, 3, 1);
  const withDelta = sim.serialize().length;
  check(withDelta > full && withDelta - full < 100,
    `alleen de bewerkte punten reizen mee (${full} -> ${withDelta} bytes)`);
}

// decodeState is idempotent on its own output (guard against codec drift).
{
  const sim = new TerrainSim({ seed: 61, animals: 2, bushes: 2 });
  const bytes = sim.serialize();
  const once = decodeState(bytes);
  const twice = once ? decodeStateAgain(bytes) : null;
  check(once !== null && twice !== null, 'serialize decodeert twee keer');
  check(once!.state.seed === twice!.state.seed && once!.state.rngState === twice!.state.rngState,
    'de gedecodeerde staat is stabiel');
}

/** Any point in the shallows: under the waterline nowhere, at most 0.3 above. */
function findShallow(sim: TerrainSim): { x: number; z: number } {
  // #164: de wereld is groter en heeft echte kusten; zoek wijd genoeg. De
  // stap is een halve meter, want de waterkant zit tussen twee hele nodes.
  for (let z = 2; z < 300; z += 0.5) {
    for (let x = 2; x < 300; x += 0.5) {
      const h = sim.heightAt(x, z);
      if (h > 1.6 && h <= 1.9) return { x, z };
    }
  }
  // Fall back to the wettest spot we can find, so the test still exercises USE.
  let best = { x: 48, z: 48 };
  let bestHeight = Infinity;
  for (let z = 2; z < 300; z += 1) {
    for (let x = 2; x < 300; x += 1) {
      const h = sim.heightAt(x, z);
      if (h < bestHeight) { bestHeight = h; best = { x, z }; }
    }
  }
  return best;
}

// ---- twee nieuwe soorten met eigen gedrag (#35) ---------------------------
{
  const sim = new TerrainSim({ seed: 4242, animals: 10, bushes: 6 });
  const species = new Set(sim.animalStates.map((a) => a.species));
  check(species.size >= 5, `alle vijf soorten spawnen (${[...species].sort().join(', ')})`);

  // Het everzwijn: hongerig en zonder struik in de buurt wroet het waar het staat
  // in plaats van te blijven lopen. De staat ervan is gewone dierenstaat, dus dit
  // is de sim-tak die de utility-AI in gang zet.
  const boar = sim.animalStates[0]!;
  boar.species = Object.keys(SPECIES).indexOf('everzwijn');
  boar.hunger = NEED_MAX;
  boar.thirst = 0;
  boar.energy = NEED_MAX;
  boar.decideMs = 0;
  sim.step(FIXED_DT);
  check(boar.action === AnimalAction.WROET || boar.action === AnimalAction.GRAZE,
    `het hongerige everzwijn eet waar het staat (actie ${boar.action})`);
  check(boar.action === AnimalAction.WROET, 'en dat is wroeten, niet grazen');

  // De reiger: tevreden en bij het water staat hij stil en herstelt energie.
  const heron = sim.animalStates[1]!;
  heron.species = Object.keys(SPECIES).indexOf('reiger');
  const shallows = findShallow(sim);
  heron.x = Math.round(shallows.x * 100);
  heron.z = Math.round(shallows.z * 100);
  heron.thirst = 0;
  heron.hunger = 0;
  // Uitgerust genoeg om niet te gaan liggen (REST wint bij echte uitputting),
  // maar niet vol, zodat het wachten zichtbaar energie oplevert.
  heron.energy = Math.round(NEED_MAX * 0.7);
  heron.decideMs = 0;
  sim.step(FIXED_DT);
  check(heron.action === AnimalAction.WAK, `de reiger wacht bij het water (actie ${heron.action})`);
  const energyBefore = heron.energy;
  sim.step(FIXED_DT);
  check(heron.energy > energyBefore, 'en herstelt energie terwijl hij wacht');
}

// ---- vliegen: de vogel krijgt hoogte en de gast ziet hetzelfde (#71) -----
{
  const sim = new TerrainSim({ seed: 4242, animals: 6, bushes: 0 });
  const birdIndex = Object.keys(SPECIES).indexOf('vogel');
  const bird = sim.animalStates.find((animal) => animal.species === birdIndex)!;
  check(bird !== undefined, 'de vogel is gespawnd');
  let flew = false;
  for (let i = 0; i < 600 && !flew; i++) {
    sim.step(FIXED_DT);
    if (bird.y > 100) flew = true;
  }
  check(flew, `de vogel stijgt op (${bird.y} cm)`);
  check(sim.animalStates.every((animal) => animal.y === 0 || animal.species === birdIndex),
    'en alleen de vogel hangt boven de grond');

  // De hoogte reist mee in de save en is deterministisch.
  const copy = new TerrainSim({ seed: 1, animals: 0, bushes: 0 });
  copy.deserialize(sim.serialize());
  const copiedBird = copy.animalStates.find((animal) => animal.species === birdIndex)!;
  check(copiedBird.y === bird.y, `de hoogte overleeft de save (${copiedBird.y} vs ${bird.y})`);

  const one = new TerrainSim({ seed: 77, animals: 6, bushes: 0 });
  const two = new TerrainSim({ seed: 77, animals: 6, bushes: 0 });
  for (let i = 0; i < 120; i++) { one.step(FIXED_DT); two.step(FIXED_DT); }
  const a = one.serialize();
  const b = two.serialize();
  check(a.length === b.length && a.every((value, index) => value === b[index]),
    `vliegen is deterministisch (${a.length} bytes)`);
}

// ---- jagen en vlees (#72) -------------------------------------------------
{
  const sim = new TerrainSim({ seed: 4242, animals: 0, bushes: 0 });
  sim.ensurePlayer(0);
  const player = sim.playerAt(0)!;
  const wolfSpecies = Object.keys(SPECIES).indexOf('wolf');
  const rabbitSpecies = Object.keys(SPECIES).indexOf('konijn');
  const base = (id: number, species: number, dx: number, dz: number) => ({
    id, species,
    x: player.x + dx, z: player.z + dz, y: 0, yaw: 0,
    action: AnimalAction.WANDER,
    thirst: 200, hunger: 200, energy: 800,
    decideMs: 0, targetX: 0, targetZ: 0, actionMs: 0,
  });
  (sim.animalStates as AnimalState[]).push(base(900, wolfSpecies, 200, 0));
  (sim.animalStates as AnimalState[]).push(base(901, rabbitSpecies, 250, 0));
  let caught = false;
  for (let i = 0; i < 400 && !caught; i++) {
    sim.step(FIXED_DT);
    caught = sim.animalStates.every((animal) => animal.id !== 901);
  }
  check(caught, 'de wolf vangt het konijn');
  check(sim.animalStates.length === 1, 'en de prooi verdwijnt uit de wereld');
  check(player.meat === 1, `de speler in de buurt krijgt vlees (${player.meat})`);

  // Vlees eten stilt honger en raakt op.
  player.hunger = 500;
  sim.applyInput(0, encodeInput({ buttons: Input.USE, yaw: 0, pitch: 0 }));
  sim.step(FIXED_DT);
  check(player.meat === 0 && player.hunger === 200,
    `USE eet het vlees (meat ${player.meat}, honger ${player.hunger})`);

  const copy = new TerrainSim({ seed: 1, animals: 0, bushes: 0 });
  copy.deserialize(sim.serialize());
  check(copy.playerAt(0)!.meat === player.meat, 'het vlees overleeft de save');

  const hunt = (): Uint8Array => {
    const run = new TerrainSim({ seed: 4242, animals: 0, bushes: 0 });
    run.ensurePlayer(0);
    const p = run.playerAt(0)!;
    (run.animalStates as AnimalState[]).push(base(900, wolfSpecies, 200, 0));
    (run.animalStates as AnimalState[]).push(base(901, rabbitSpecies, 250, 0));
    for (let i = 0; i < 200; i++) run.step(FIXED_DT);
    return run.serialize();
  };
  const one = hunt();
  const two = hunt();
  check(one.length === two.length && one.every((value, index) => value === two[index]),
    `jagen is deterministisch (${one.length} bytes)`);
}

// ---- agressieve soorten (#73) --------------------------------------------
{
  const wolfSpecies = Object.keys(SPECIES).indexOf('wolf');
  const makeWolf = (sim: TerrainSim, id = 910) => {
    const player = sim.playerAt(0)!;
    (sim.animalStates as AnimalState[]).push({
      id, species: wolfSpecies, x: player.x + 150, z: player.z, y: 0, yaw: 0,
      action: AnimalAction.WANDER, thirst: 200, hunger: 200, energy: 800,
      decideMs: 0, targetX: 0, targetZ: 0, actionMs: 0,
    });
  };

  const sim = new TerrainSim({ seed: 4242, animals: 0, bushes: 0 });
  sim.ensurePlayer(0);
  const player = sim.playerAt(0)!;
  makeWolf(sim);
  const healthStart = player.health;
  for (let i = 0; i < 90; i++) sim.step(FIXED_DT);
  check(player.health < healthStart, `de wolf bijt de speler (${healthStart} -> ${player.health})`);
  check(healthStart - player.health <= 16, 'en niet elke frame: er zit een cooldown op');

  // Terugvechten met gereedschap: de wolf verdwijnt en levert vlees op.
  player.tool = 1; // Tool.AXE
  player.toolWear = 24;
  sim.applyInput(0, encodeInput({ buttons: Input.USE, yaw: 0, pitch: 0 }));
  sim.step(FIXED_DT);
  check(sim.animalStates.length === 0, 'met de bijl slaat de speler de wolf weg');
  check(player.meat === 1, `en krijgt vlees (${player.meat})`);
  check(player.toolWear === 23, `de bijl slijt van de klap (${player.toolWear})`);

  // Zonder gereedschap doet USE niets tegen een roofdier.
  const bare = new TerrainSim({ seed: 4242, animals: 0, bushes: 0 });
  bare.ensurePlayer(0);
  makeWolf(bare);
  bare.applyInput(0, encodeInput({ buttons: Input.USE, yaw: 0, pitch: 0 }));
  bare.step(FIXED_DT);
  check(bare.animalStates.length === 1, 'zonder gereedschap blijft de wolf staan');

  // Een beet kan dodelijk zijn.
  const fatal = new TerrainSim({ seed: 4242, animals: 0, bushes: 0 });
  fatal.ensurePlayer(0);
  makeWolf(fatal);
  const victim = fatal.playerAt(0)!;
  victim.health = 8;
  for (let i = 0; i < 120 && victim.alive; i++) fatal.step(FIXED_DT);
  check(victim.alive === false, 'een beet kan de speler vellen');

  // En het gevecht is deterministisch.
  const fight = (): Uint8Array => {
    const run = new TerrainSim({ seed: 4242, animals: 0, bushes: 0 });
    run.ensurePlayer(0);
    makeWolf(run);
    for (let i = 0; i < 120; i++) run.step(FIXED_DT);
    return run.serialize();
  };
  const one = fight();
  const two = fight();
  check(one.length === two.length && one.every((value, index) => value === two[index]),
    `het gevecht is deterministisch (${one.length} bytes)`);
}

// ---- #118: de wereld is eindeloos ----------------------------------------
// A far-away edit must behave exactly like one on the starting island: the same
// deterministic base + delta, and a save that still round-trips. 1000 cells is
// five times the old 192-cell window, so this is really "beyond the map".
{
  const near = new TerrainSim({ seed: 4242, animals: 0, bushes: 0 });
  near.ensurePlayer(0);
  const far = new TerrainSim({ seed: 4242, animals: 0, bushes: 0 });
  far.ensurePlayer(0);
  const player = far.playerAt(0)!;
  player.x = 1000 * 100;
  player.z = 1000 * 100;
  player.y = Math.round((far.heightAt(1000, 1000) + 1.7) * 100);
  for (let i = 0; i < 60; i++) far.step(FIXED_DT);
  check(far.playerAt(0)!.x > 19200, 'de speler kan voorbij de oude kaart staan');
  check(Number.isFinite(far.heightAt(1000, 1000)), 'de hoogte is ook daar gedefinieerd');
  check(near.heightAt(1000, 1000) === far.heightAt(1000, 1000),
    'en deterministisch: zelfde seed, zelfde hoogte');

  check(far.terraform(1000, 1000, 3, 1), 'je kunt daar ook graven');
  check(far.heightAt(1000, 1000) === near.heightAt(1000, 1000) + 1, 'de delta telt bovenop de basis');
  check(near.terraform(1000, 1000, 3, 1), 'en dezelfde bewerking op een tweede sim lukt ook');
  check(far.heightAt(1000, 1000) === near.heightAt(1000, 1000),
    'twee werelden met dezelfde seed en deltas zijn gelijk');

  const bytes = far.serialize();
  const restored = new TerrainSim({ seed: 1, animals: 0, bushes: 0 });
  restored.deserialize(bytes);
  check(restored.playerAt(0)!.x === far.playerAt(0)!.x, 'de verre speler overleeft de save');
  check(restored.heightAt(1000, 1000) === far.heightAt(1000, 1000), 'en de verre delta ook');
  check(sameBytes(restored.serialize(), bytes), 'de verre wereld serialiseert bit-identiek');
}

// The chunk cache is bounded, so walking far cannot leak memory (#118). The
// water search pulls in chunks around the player; the world must drop them when
// they fall outside the limit.
{
  const sim = new TerrainSim({ seed: 99, animals: 4, bushes: 0 });
  sim.ensurePlayer(0);
  const player = sim.playerAt(0)!;
  for (let i = 0; i < 40; i++) {
    player.x = i * 250 * 100;
    player.z = -i * 175 * 100;
    sim.nearestSupplies(0); // streams chunks around the player
    sim.step(FIXED_DT);
  }
  check(sim.map.chunkCount <= sim.map.maxCachedChunks,
    `de chunkcache blijft begrensd (${sim.map.chunkCount} <= ${sim.map.maxCachedChunks})`);
  const chunk = sim.map.chunkAt(1000, 1000);
  check(chunk.heights.length === 49 * 49, 'een chunk ver weg heeft dezelfde vorm als een chunk thuis');
  const water = sim.map.nearestWater(1000, 1000);
  check(water === null || (Number.isFinite(water.x) && Number.isFinite(water.z)),
    'de waterzoektocht crasht niet ver weg');
}

if (failures > 0) {
  console.error(`\n${failures} test(s) gefaald`);
  process.exit(1);
}
// ---- bomen en zaailingen (#74) -------------------------------------------
{
  const sim = new TerrainSim({ seed: 4242, animals: 0, bushes: 0 });
  sim.ensurePlayer(0);
  const player = sim.playerAt(0)!;
  player.yaw = 0;
  // Plant een zaailing: zoek een kijkrichting met droge, lege grond voor de speler.
  let sapling: BushState | null = null;
  for (const yaw of [0, 157, -157, 314]) {
    player.wood = 1;
    player.yaw = yaw;
    sim.applyInput(0, encodeInput({ buttons: Input.USE, yaw, pitch: 0 }));
    sim.step(FIXED_DT);
    const found = sim.bushStates.find((plant) => plant.kind === 3);
    if (found) { sapling = found; break; }
  }
  check(sapling !== null && player.wood === 0, `USE plant een zaailing van één hout (${player.wood})`);

  // De zaailing groeit na verloop van tijd uit tot een boom.
  for (let i = 0; i < 2600 && sapling !== null && sapling.kind === 3; i++) sim.step(FIXED_DT);
  check(sapling !== null && sapling.kind === 2, `de zaailing wordt een boom (${sapling?.kind})`);

  // Omhakken met de bijl: drie hout erbij en de boom verdwijnt.
  player.x = sapling!.x;
  player.z = sapling!.z;
  player.wood = 0;
  player.tool = 1; // Tool.AXE
  player.toolWear = 24;
  sim.applyInput(0, encodeInput({ buttons: Input.USE, yaw: 0, pitch: 0 }));
  sim.step(FIXED_DT);
  check(player.wood === 3, `de boom levert drie hout (${player.wood})`);
  check(sim.bushStates.length === 0, 'en de boom verdwijnt uit de wereld');
  check(player.toolWear === 23, `de bijl slijt van het hakken (${player.toolWear})`);
}

console.log('\nALLE SIM-TESTS OK');







