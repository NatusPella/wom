// Seizoensplanten (#36): bessen in lente en zomer, paddenstoelen in de herfst,
// kaal in de winter.
//
// Run: node game/plants_test.ts
//
// De regel (hoeveel een plant per seizoen kan dragen) is puur en staat in
// game/plants.ts; de gevolgen staan in de wereldstaat. Deze test pint beide
// kanten, en bewijst dat een oude save zonder soort als struik leest.
import { FIXED_DT, Input, TerrainSim, encodeInput } from './sim.ts';
import {
  PlantKind,
  decodeState,
  encodeState,
  type WorldState,
} from './state.ts';
import {
  AUTUMN_BUSH_CAPACITY,
  BUSH_CAPACITY,
  SAPLING_GROW_MS,
  TREE_WOOD,
  MUSHROOM_CAPACITY,
  isEdible,
  plantCapacity,
  plantExplanation,
} from './plants.ts';
import { Season, weatherAt } from './weather.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

const SEED = 4242;
const IDLE = encodeInput({ buttons: 0, yaw: 0, pitch: 0 });

function findWeather(predicate: (w: ReturnType<typeof weatherAt>) => boolean): number {
  for (let tick = 0; tick < 300000; tick++) {
    if (predicate(weatherAt(SEED, tick))) return tick;
  }
  throw new Error('geen weer gevonden dat aan de voorwaarde voldoet');
}

const springTick = findWeather((w) => w.season === Season.SPRING);
const summerTick = findWeather((w) => w.season === Season.SUMMER);
const autumnTick = findWeather((w) => w.season === Season.AUTUMN);
const winterTick = findWeather((w) => w.season === Season.WINTER);

function newSim(): TerrainSim {
  const sim = new TerrainSim({ seed: SEED, animals: 0, bushes: 12 });
  sim.ensurePlayer(0);
  return sim;
}

/** De bytes van dezelfde wereld op een ander moment. */
function jumpTo(sim: TerrainSim, tick: number): Uint8Array {
  const decoded = decodeState(sim.serialize())!;
  decoded.state.tick = tick;
  return encodeState(decoded.state, decoded.heights);
}

// ---- de regel zelf --------------------------------------------------------
{
  const spring = weatherAt(SEED, springTick);
  const summer = weatherAt(SEED, summerTick);
  const autumn = weatherAt(SEED, autumnTick);
  const winter = weatherAt(SEED, winterTick);

  check(plantCapacity(PlantKind.BUSH, spring) === BUSH_CAPACITY,
    `lente: een struik draagt ${BUSH_CAPACITY} bessen`);
  check(plantCapacity(PlantKind.BUSH, summer) === BUSH_CAPACITY, 'zomer: ook');
  check(plantCapacity(PlantKind.BUSH, autumn) === AUTUMN_BUSH_CAPACITY,
    `herfst: nog maar ${AUTUMN_BUSH_CAPACITY}`);
  check(plantCapacity(PlantKind.BUSH, winter) === 0, 'winter: kaal');

  check(plantCapacity(PlantKind.MUSHROOM, spring) === 0, 'lente: geen paddenstoelen');
  check(plantCapacity(PlantKind.MUSHROOM, summer) === 0, 'zomer: geen paddenstoelen');
  check(plantCapacity(PlantKind.MUSHROOM, autumn) === MUSHROOM_CAPACITY,
    `herfst: ${MUSHROOM_CAPACITY} paddenstoelen`);
  check(plantCapacity(PlantKind.MUSHROOM, winter) === 0, 'winter: weg');

  check(plantExplanation(PlantKind.BUSH).includes('bessen'), 'de HUD noemt bessen bij een struik');
  check(plantExplanation(PlantKind.MUSHROOM).includes('paddenstoelen'),
    'en paddenstoelen bij een paddenstoel');
}

// ---- de wereld: soorten, seizoenen en eten -------------------------------
{
  const sim = newSim();
  const mushrooms = sim.bushStates.filter((plant) => plant.kind === PlantKind.MUSHROOM);
  const bushes = sim.bushStates.filter((plant) => plant.kind === PlantKind.BUSH);
  check(mushrooms.length >= 2, `de wereld heeft paddenstoelen (${mushrooms.length})`);
  check(bushes.length >= 5, `en struiken (${bushes.length})`);

  // Winter: alles kaal, ook als er nog een bes in de staat stond.
  sim.deserialize(jumpTo(sim, winterTick));
  for (let i = 0; i < 3; i++) { sim.applyInput(0, IDLE); sim.step(FIXED_DT); }
  // Bomen houden hun hout (#74); de eetbare planten zijn kaal.
  check(sim.bushStates.every((plant) => plant.berries === 0 || plant.kind === PlantKind.TREE), 'in de winter is alles kaal');

  // Herfst: de paddenstoelen komen op en zijn eetbaar; struiken niet boven 2.
  sim.deserialize(jumpTo(sim, autumnTick));
  for (let i = 0; i < 200; i++) { sim.applyInput(0, IDLE); sim.step(FIXED_DT); }
  const autumnMushrooms = sim.bushStates.filter((plant) => plant.kind === PlantKind.MUSHROOM);
  check(autumnMushrooms.some((plant) => plant.berries > 0),
    `in de herfst staan er paddenstoelen (${autumnMushrooms.map((p) => p.berries).join(', ')})`);
  check(autumnMushrooms.every((plant) => plant.berries <= MUSHROOM_CAPACITY),
    'en nooit meer dan de capaciteit');
  check(sim.bushStates.filter((plant) => plant.kind === PlantKind.BUSH)
    .every((plant) => plant.berries <= AUTUMN_BUSH_CAPACITY),
  'struiken zijn in de herfst niet voller dan twee');

  // Eten van een paddenstoel: honger zakt, en de paddenstoel raakt leeg.
  const player = sim.playerAt(0)!;
  const mushroom = autumnMushrooms.find((plant) => plant.berries > 0)!;
  player.x = mushroom.x;
  player.z = mushroom.z;
  player.hunger = 600;
  const hungerBefore = player.hunger;
  const berriesBefore = mushroom.berries;
  sim.applyInput(0, encodeInput({ buttons: Input.USE, yaw: 0, pitch: 0 }));
  sim.step(FIXED_DT);
  check(player.hunger < hungerBefore, `USE eet van de paddenstoel (${hungerBefore} -> ${player.hunger})`);
  check(mushroom.berries <= berriesBefore, 'en de paddenstoel raakt leger');

  // Lente: de paddenstoelen verdwijnen weer, ook al stond er nog een bes in de
  // staat (dat is de seizoensregel die de staat bijwerkt).
  sim.deserialize(jumpTo(sim, springTick));
  for (let i = 0; i < 3; i++) { sim.applyInput(0, IDLE); sim.step(FIXED_DT); }
  check(sim.bushStates.filter((plant) => plant.kind === PlantKind.MUSHROOM)
    .every((plant) => plant.berries === 0), 'in de lente zijn paddenstoelen weer weg');
}

// ---- de bytevorm: soort overleeft de save, en een oude save leest als struik
{
  const sim = newSim();
  const kinds = sim.bushStates.map((plant) => plant.kind).join(',');
  const back = new TerrainSim({ seed: 1, animals: 0, bushes: 0 });
  back.deserialize(sim.serialize());
  check(back.bushStates.map((plant) => plant.kind).join(',') === kinds,
    'de plantsoorten overleven opslaan en laden');

  // Met de hand een v4-save: één plant, zonder soortveld. Die moet als struik
  // gelezen worden - dat was hij.
  const v4 = new Uint8Array([
    4, // versie
    1, 0, 0, 0, // seed
    5, 0, 0, 0, // tick
    7, 0, 0, 0, // rng-cursor
    0, 0, // geen hoogtes
    0, // geen spelers
    0, // geen dieren
    1, // één plant
    9, // id
    0x64, 0x00, // x = 100 cm
    0xc8, 0x00, // z = 200 cm
    3, // berries
    0, 0, // regrowMs
    0, 0, // geen vuren (v4: twee bytes)
  ]);
  const decoded = decodeState(v4);
  check(decoded !== null, 'een v4-save wordt nog gelezen');
  check(decoded!.state.bushes.length === 1, 'met zijn plant');
  check(decoded!.state.bushes[0]!.kind === PlantKind.BUSH, 'en die plant is een struik');
  check(decoded!.state.bushes[0]!.berries === 3, 'met de bessen die erop stonden');

  // En een v5-wereld met een paddenstoel rondt bit-identiek rond.
  const state: WorldState = {
    seed: 1, tick: 2, players: [], animals: [],
    bushes: [{ id: 1, kind: PlantKind.MUSHROOM, x: 10, z: 20, berries: 2, regrowMs: 5 }],
    fires: [], blocks: [], rngState: 3,
  };
  const bytes = encodeState(state, new Uint8Array(0));
  const again = decodeState(bytes)!;
  check(again.state.bushes[0]!.kind === PlantKind.MUSHROOM, 'een paddenstoel blijft een paddenstoel');
  check(again.state.bushes[0]!.berries === 2 && again.state.bushes[0]!.regrowMs === 5,
    'met dezelfde bessen en regrow-teller');
}

if (failures > 0) {
  console.error(`\n${failures} test(s) gefaald`);
  process.exit(1);
}
// ---- bomen en zaailingen (#74) -------------------------------------------
{
  const spring = weatherAt(SEED, 0);
  check(plantCapacity(PlantKind.TREE, spring) === 0, 'een boom draagt geen bessen');
  check(plantCapacity(PlantKind.SAPLING, spring) === 0, 'een zaailing ook niet');
  check(!isEdible({ kind: PlantKind.TREE, berries: 3 }, spring), 'en je eet geen boom');
  check(plantExplanation(PlantKind.TREE).includes('hak'), 'de HUD zegt dat je een boom hakt');
  check(plantExplanation(PlantKind.SAPLING).includes('groeit'), 'en dat een zaailing groeit');
  check(TREE_WOOD > 0 && SAPLING_GROW_MS > 0, 'de boom levert hout en de zaailing heeft tijd nodig');

  // De bytevorm: een boom blijft een boom.
  const state: WorldState = {
    seed: SEED, tick: 0, players: [], animals: [],
    bushes: [{ id: 1, kind: PlantKind.TREE, x: 10, z: 20, berries: 3, regrowMs: 0 }],
    fires: [], blocks: [], rngState: 3,
  };
  const again = decodeState(encodeState(state, new Uint8Array(0)))!;
  check(again.state.bushes[0]!.kind === PlantKind.TREE, 'een boom overleeft de save');
  check(again.state.bushes[0]!.berries === 3, 'met zijn hout');
}

console.log('\nALLE PLANTEN-TESTS OK');






