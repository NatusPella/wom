// Beschutting (#40, #51): een dak of muren houden de regen tegen. Run: node game/shelter_test.ts
//
// De regel is afgeleid uit de blokken naast de speler (geen eigen toestand), dus
// deze test pint de pure factor, de sim (nat worden in de regen met en zonder
// muur) en de HUD-woorden.
import { FIXED_DT, TerrainSim, encodeInput } from './sim.ts';
import { decodeState, encodeState, type BlockState } from './state.ts';
import {
  SHELTER_ROOF_LEVELS,
  SHELTER_WALL_BLOCKS,
  hasRoofAt,
  shelterExplanation,
  shelterFactor,
  shelterFromWalls,
} from './shelter.ts';
import { WET_MAX, rainIntensity, weatherAt } from './weather.ts';
import { WATER_LEVEL } from './terrain-data.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

const SEED = 4242;
const IDLE = encodeInput({ buttons: 0, yaw: 0, pitch: 0 });

function findWeather(predicate: (w: ReturnType<typeof weatherAt>) => boolean): number {
  for (let tick = 0; tick < 200000; tick++) {
    if (predicate(weatherAt(SEED, tick))) return tick;
  }
  throw new Error('geen weer gevonden');
}
const rainTick = findWeather((w) => rainIntensity(w) > 0.5);

function jumpTo(sim: TerrainSim, tick: number): Uint8Array {
  const decoded = decodeState(sim.serialize())!;
  decoded.state.tick = tick;
  return encodeState(decoded.state, decoded.heights);
}

/** Een droge cel met vier droge buren, zodat muren er echt naast kunnen. */
function drySpot(sim: TerrainSim): { x: number; z: number } {
  for (let z = 3; z < 92; z++) {
    for (let x = 3; x < 92; x++) {
      const dry = (cx: number, cz: number): boolean => sim.heightAt(cx + 0.5, cz + 0.5) > WATER_LEVEL + 0.5;
      if (dry(x, z) && dry(x + 1, z) && dry(x - 1, z) && dry(x, z + 1) && dry(x, z - 1)) {
        return { x, z };
      }
    }
  }
  throw new Error('geen droge plek gevonden');
}

function newSim(): TerrainSim {
  const sim = new TerrainSim({ seed: SEED, animals: 0, bushes: 0 });
  sim.ensurePlayer(0);
  const spot = drySpot(sim);
  const player = sim.playerAt(0)!;
  player.x = Math.round((spot.x + 0.5) * 100);
  player.z = Math.round((spot.z + 0.5) * 100);
  return sim;
}

/** Zet `height` blokken op een buurcel van de speler. */
function wall(sim: TerrainSim, dx: number, dz: number, height: number): void {
  const player = sim.playerAt(0)!;
  const bx = Math.floor(player.x / 100) + dx;
  const bz = Math.floor(player.z / 100) + dz;
  const blocks = sim.blockStates as BlockState[];
  for (let by = 0; by < height; by++) {
    blocks.push({ id: 1000 + blocks.length, bx, bz, by, kind: 0 });
  }
}

function run(sim: TerrainSim, steps: number): number {
  const player = sim.playerAt(0)!;
  const before = player.wetness;
  for (let i = 0; i < steps; i++) {
    sim.applyInput(0, IDLE);
    sim.step(FIXED_DT);
  }
  return player.wetness - before;
}

// ---- de pure regel --------------------------------------------------------
{
  check(SHELTER_WALL_BLOCKS === 2, 'een muur telt vanaf twee blokken hoog');
  check(shelterFromWalls([0, 0, 0, 0]) === 0, 'geen muren: geen beschutting');
  check(shelterFromWalls([1, 0, 0, 0]) === 0, 'een blokje is geen muur');
  check(shelterFromWalls([2, 0, 0, 0]) === 0.5, 'één muur: half beschut');
  check(shelterFromWalls([2, 2, 0, 0]) === 1, 'twee muren: vol beschut');
  check(shelterFromWalls([9, 9, 9, 9]) === 1, 'meer dan twee muren is nog steeds vol');

  check(shelterExplanation(1)?.startsWith('beschut') === true, 'vol beschut heeft eigen woorden');
  check(shelterExplanation(0.5)?.includes('half') === true, 'half ook');
  check(shelterExplanation(0) === null, 'en zonder muur zegt de HUD niets');

  // Dak (#51): minstens twee niveaus boven de voeten, anders is het een blok
  // waar je hoofd in zit.
  check(hasRoofAt([], 0) === false, 'geen blokken: geen dak');
  check(hasRoofAt([1], 0) === false, 'een blok op hoofdhoogte is geen dak');
  check(hasRoofAt([2], 0) === true, 'twee niveaus boven de voeten is een dak');
  check(hasRoofAt([SHELTER_ROOF_LEVELS + 1], 1) === true, 'en het telt vanaf de voeten');
  check(hasRoofAt([2], 1) === false, 'sta je op een blok, dan hangt niveau 2 te laag');

  check(shelterFactor(true, []) === 1, 'een dak is vol beschut, ook zonder muren');
  check(shelterFactor(false, [2, 0, 0, 0]) === 0.5, 'zonder dak tellen de muren');
}

// ---- de sim: in de regen word je nat, achter een muur niet ----------------
{
  const none = newSim();
  none.deserialize(jumpTo(none, rainTick));
  const gainOpen = run(none, 200);
  check(gainOpen > 0, `in de open regen word je nat (${gainOpen})`);

  const two = newSim();
  two.deserialize(jumpTo(two, rainTick));
  wall(two, 1, 0, 2);
  wall(two, 0, 1, 2);
  check(two.shelterAt(0) === 1, `twee muren geven volle beschutting (${two.shelterAt(0)})`);
  const gainSheltered = run(two, 200);
  check(gainSheltered <= 0, `achter twee muren word je niet nat (${gainSheltered})`);

  const one = newSim();
  one.deserialize(jumpTo(one, rainTick));
  wall(one, -1, 0, 2);
  check(one.shelterAt(0) === 0.5, `één muur geeft halve beschutting (${one.shelterAt(0)})`);
  const gainHalf = run(one, 200);
  check(gainHalf > 0 && gainHalf < gainOpen,
    `één muur houdt de helft tegen (${gainHalf} vs ${gainOpen} in de open lucht)`);

  // De HUD leest dezelfde factor: droog en beschut zegt hij dat je droog blijft.
  const player = two.playerAt(0)!;
  player.wetness = 0;
  player.wood = 0;
  check(two.statusLine(0).includes('beschut'), `de HUD noemt de beschutting (${two.statusLine(0)})`);
}

// ---- een dak boven je hoofd (#51) ----------------------------------------
{
  const sim = newSim();
  sim.deserialize(jumpTo(sim, rainTick));
  const player = sim.playerAt(0)!;
  // Een dak in de eigen cel, twee niveaus boven de voeten: hetzelfde wat
  // "omhoog kijken + Z" plaatst, maar dan zonder de toets erbij.
  const blocks = sim.blockStates as BlockState[];
  blocks.push({
    id: 900, bx: Math.floor(player.x / 100), bz: Math.floor(player.z / 100),
    by: SHELTER_ROOF_LEVELS, kind: 0,
  });
  check(sim.shelterAt(0) === 1, `een dak geeft volle beschutting (${sim.shelterAt(0)})`);
  check(sim.groundHeightAt(player.x / 100, player.z / 100) === sim.heightAt(player.x / 100, player.z / 100),
    'en tilt de speler niet op: de grond blijft het terrein');

  const gainRoof = run(sim, 200);
  check(gainRoof <= 0, `onder een dak word je niet nat (${gainRoof})`);

  player.wetness = 0;
  player.wood = 0;
  check(sim.statusLine(0).includes('beschut'), `de HUD zegt dat je beschut staat (${sim.statusLine(0)})`);
}

// ---- determinisme: beschutting verandert de bytes niet vanzelf -------------
{
  const make = (): Uint8Array => {
    const sim = newSim();
    sim.deserialize(jumpTo(sim, rainTick));
    wall(sim, 1, 0, 2);
    wall(sim, -1, 0, 2);
    const player = sim.playerAt(0)!;
    player.wetness = WET_MAX;
    for (let i = 0; i < 60; i++) { sim.applyInput(0, IDLE); sim.step(FIXED_DT); }
    return sim.serialize();
  };
  const one = make();
  const two = make();
  check(one.length === two.length && one.every((value, index) => value === two[index]),
    `determinisme met muren (${one.length} bytes)`);
}

if (failures > 0) {
  console.error(`\n${failures} test(s) gefaald`);
  process.exit(1);
}
console.log('\nALLE BESCHUTTING-TESTS OK');

