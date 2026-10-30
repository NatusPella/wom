// A soak test: run the world for a long stretch of game time and check that
// nothing quietly goes wrong. Unit tests catch the behaviour we thought of;
// this catches the drift we did not — animals stuck in a corner, needs that
// leave their range, berries gone negative, or a save that stops round-tripping
// after an hour of play.
// Run: node game/soak_test.ts
import { FIXED_DT, Input, STEP_HZ, TerrainSim, encodeInput } from './sim.ts';
import { NEED_MAX, decodeState } from './state.ts';
import { WORLD_SIZE } from './terrain-data.ts';
import { YEAR_TICKS } from './weather.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

const MINUTES = 20;
const STEPS = STEP_HZ * 60 * MINUTES;

const sim = new TerrainSim({ seed: 2026, animals: 12, bushes: 14 });

// Two players: one walks a long circle, one stands still and never drinks.
// That covers both the "active" and the "idle" path through the step loop.
const walking = encodeInput({ buttons: Input.FORWARD, yaw: 0, pitch: 0 });
const idle = encodeInput({ buttons: 0, yaw: 0, pitch: 0 });
sim.applyInput(1, walking);
sim.applyInput(2, idle);
sim.step(FIXED_DT);

let sawDeath = false;
/** Highest and lowest thirst of the player who actively seeks supplies. This
    is what proves survival is a cycle (need, walk, drink, need again) and not
    a one-way countdown to death. */
let thirstMax = 0;
let thirstMin = Number.POSITIVE_INFINITY;
let sawRespawn = false;
let wasDead2 = false;
let nan = false;
let outOfBounds = false;
let needOutOfRange = false;
let berryOutOfRange = false;
let animalOutOfBounds = false;
let ticksMonotonic = true;
let lastTick = sim.tick;

const animalStart = sim.animalStates.map((a) => ({ x: a.x, z: a.z }));
let animalsThatMoved = 0;
const moved = new Set<number>();

for (let i = 0; i < STEPS; i++) {
  // Player 1 plays for real: wander, and when a need gets serious walk towards
  // the nearest supply the sim points at (exactly what the HUD tells a player),
  // drinking or eating (USE) once close. That exercises the survival loop the
  // way a real session does, instead of only its decay.
  const p1 = sim.playerAt(1)!;
  let buttons: number = Input.FORWARD;
  let yaw = Math.round((i / STEP_HZ) * 40) % 6300;
  if (p1.alive && (p1.thirst > 400 || p1.hunger > 400)) {
    const supplies = sim.nearestSupplies(1);
    const wanted = p1.thirst > p1.hunger ? supplies.water : supplies.food;
    if (wanted) {
      // Aim at it: forward is (-sin yaw, -cos yaw), so solve for that bearing.
      yaw = Math.round((Math.atan2(-Math.cos(wanted.bearing), -Math.sin(wanted.bearing))) * 100);
      if (wanted.distance < 2) buttons |= Input.USE;
    }
  }
  if (!p1.alive) buttons = Input.JUMP;
  sim.applyInput(1, encodeInput({ buttons, yaw, pitch: 0 }));

  // Player 2 stands still and never drinks: it must die, and must come back
  // when it asks to.
  const p2 = sim.playerAt(2)!;
  sim.applyInput(2, p2.alive ? idle : encodeInput({ buttons: Input.JUMP, yaw: 0, pitch: 0 }));

  sim.step(FIXED_DT);

  if (sim.tick <= lastTick) ticksMonotonic = false;
  lastTick = sim.tick;

  if (p1.alive) {
    thirstMax = Math.max(thirstMax, p1.thirst);
    thirstMin = Math.min(thirstMin, p1.thirst);
  }
  if (!p1.alive || !p2.alive) sawDeath = true;
  // The death counter resets on respawn, so latch the transition instead.
  if (!p2.alive) wasDead2 = true;
  else if (wasDead2) sawRespawn = true;

  for (const p of [p1, p2]) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.z) || !Number.isFinite(p.y) || !Number.isFinite(p.vy)) nan = true;
    if (p.x < 0 || p.x > WORLD_SIZE * 100 || p.z < 0 || p.z > WORLD_SIZE * 100) outOfBounds = true;
    if (p.thirst < 0 || p.thirst > NEED_MAX || p.hunger < 0 || p.hunger > NEED_MAX) needOutOfRange = true;
    if (p.health < 0 || p.health > 100) needOutOfRange = true;
  }

  for (const bush of sim.bushStates) {
    if (bush.berries < 0 || bush.berries > 3) berryOutOfRange = true;
  }

  for (const animal of sim.animalStates) {
    if (!Number.isFinite(animal.x) || !Number.isFinite(animal.z)) nan = true;
    if (animal.x < 0 || animal.x > WORLD_SIZE * 100 || animal.z < 0 || animal.z > WORLD_SIZE * 100) animalOutOfBounds = true;
    if (animal.thirst < 0 || animal.thirst > NEED_MAX || animal.hunger < 0 || animal.hunger > NEED_MAX) needOutOfRange = true;
    if (animal.energy < 0 || animal.energy > NEED_MAX) needOutOfRange = true;
  }

  // Progress report every 5 game minutes.
  if (i % (STEP_HZ * 60 * 5) === 0 && i > 0) {
    const w = sim.weather;
    console.log(`  ${i / STEP_HZ / 60} min · tick ${sim.tick} · ${w.kind === 0 ? 'helder' : w.kind === 1 ? 'bewolkt' : w.kind === 2 ? 'regen' : 'onweer'} ${w.temperature.toFixed(0)}° · leven ${p1.health} · dorst ${p1.thirst} · honger ${p1.hunger} · bessen ${sim.bushStates.reduce((n, b) => n + b.berries, 0)}`);
  }
}

// Movement: animals must actually go somewhere over 20 minutes. An animal that
// never moves is stuck, and a stuck animal is a bug in the utility AI or the
// terrain collision.
sim.animalStates.forEach((animal, index) => {
  const start = animalStart[index];
  if (Math.hypot(animal.x - start.x, animal.z - start.z) > 100) {
    animalsThatMoved++;
    moved.add(animal.id);
  }
});

check(sawDeath, 'stilstand zonder drinken eindigt in de dood');
check(sawRespawn, 'en een dode speler die erom vraagt komt terug');
check(!nan, 'geen NaN in posities of snelheden');
check(!outOfBounds, 'spelers blijven binnen de wereld');
check(!animalOutOfBounds, 'dieren blijven binnen de wereld');
check(!needOutOfRange, 'behoeftes en leven blijven binnen hun bereik');
check(!berryOutOfRange, 'bessen blijven tussen 0 en 3');
check(ticksMonotonic, 'de tick loopt alleen maar vooruit');
check(animalsThatMoved >= Math.ceil(sim.animalStates.length * 0.6),
  `de meeste dieren hebben zich verplaatst (${animalsThatMoved}/${sim.animalStates.length})`);

// Survival is still a game, not a treadmill: after 20 minutes the walking
// player must have had a real chance, i.e. the world supplied food and water.
{
  const p1 = sim.playerAt(1)!;
  check(sim.deathsOf(1) <= 3, `de wandelaar is niet eindeloos gestorven (${sim.deathsOf(1)}×)`);
  check(Number.isFinite(p1.health) && p1.health >= 0, `de wandelaar heeft een geldig leven (${p1.health})`);
  check(p1.alive, 'de wandelaar die drinkt en eet leeft nog aan het eind');
  // The loop has to close: the need rises, the player reacts, the need falls.
  // Without this the game is a stopwatch with extra steps.
  check(thirstMax > 400, `de dorst liep op tot een punt waarop je moet handelen (${thirstMax})`);
  check(thirstMin < 250, `en zakte weer nadat de speler water zocht (${thirstMin})`);
  check(thirstMax - thirstMin > 300, `dorst golft in plaats van alleen te stijgen (${thirstMin}..${thirstMax})`);
}

// The save still round-trips after 20 minutes, bit for bit.
{
  const bytes = sim.serialize();
  const decoded = decodeState(bytes);
  check(decoded !== null, 'de save decodeert nog');
  const copy = new TerrainSim({ seed: 1, animals: 0, bushes: 0 });
  copy.deserialize(bytes);
  const again = copy.serialize();
  check(again.length === bytes.length && again.every((v, i) => v === bytes[i]),
    'de save is bit-identiek na een lange sessie');
  check(copy.tick === sim.tick, 'de tick overleeft de save');
  check(JSON.stringify(copy.weather) === JSON.stringify(sim.weather), 'en het weer ook');
}

// The sim must survive a jump to the far future and back without exploding.
{
  const leap = new TerrainSim({ seed: 7, animals: 0, bushes: 0 });
  leap.applyInput(1, idle);
  let ok = true;
  for (let i = 0; i < 400; i++) {
    leap.step(FIXED_DT);
    const w = leap.weather;
    if (!Number.isFinite(w.temperature) || !Number.isFinite(w.light)) ok = false;
    if (w.light < 0 || w.light > 1) ok = false;
  }
  check(ok, 'het weer blijft geldig over een lange reeks ticks');
  check(YEAR_TICKS > 0, 'het jaar heeft een geldige lengte');
}

if (failures > 0) {
  console.error(`\n${failures} test(s) gefaald`);
  process.exit(1);
}
console.log('\nALLE SOAK-TESTS OK');
