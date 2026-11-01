// Tests that the weather really reaches the sim: the needs it scales, the
// berries it grows, and the fact that it costs zero bytes on the wire.
// Run: node game/sim-weather_test.ts
import { FIXED_DT, Input, STEP_HZ, TerrainSim, encodeInput } from './sim.ts';
import {
  DAY_TICKS, SEASON_TICKS, Season, WeatherKind, isCold, needExplanation, weatherAt,
} from './weather.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

const NEUTRAL = encodeInput({ buttons: 0, yaw: 0, pitch: 0 });

/**
 * Fast-forward to an absolute tick. The passenger is kept fed and watered: this
 * is a jump in time to a season, not a survival run, and a starved player would
 * stop accumulating needs and quietly invalidate the measurement.
 */
function advance(sim: TerrainSim, targetTick: number): void {
  const todo = targetTick - sim.tick;
  for (let i = 0; i < todo; i++) {
    const player = sim.playerAt(1);
    if (player) {
      player.thirst = 0;
      player.hunger = 0;
      player.health = 100;
      player.alive = true;
    }
    sim.applyInput(1, NEUTRAL);
    sim.step(FIXED_DT);
  }
  const player = sim.playerAt(1);
  if (player) {
    player.thirst = 0;
    player.hunger = 0;
    player.health = 100;
    player.alive = true;
  }
}

/** Thirst gained over `steps` ticks, measured without hitting the maximum. */
function thirstGain(sim: TerrainSim, steps: number): number {
  const player = sim.playerAt(1)!;
  let gained = 0;
  let previous = player.thirst;
  for (let i = 0; i < steps; i++) {
    sim.applyInput(1, NEUTRAL);
    sim.step(FIXED_DT);
    if (player.thirst > previous) gained += player.thirst - previous;
    // Never let the need saturate: we are measuring a rate, not a total.
    player.thirst = 0;
    previous = 0;
  }
  return gained;
}

// The sim exposes the derived weather, and it is the same function the module
// gives for its seed and tick.
{
  const sim = new TerrainSim({ seed: 909, animals: 0, bushes: 0 });
  sim.applyInput(1, NEUTRAL);
  sim.step(FIXED_DT);
  const fromSim = sim.weather;
  const fromModule = weatherAt(909, sim.tick);
  check(JSON.stringify(fromSim) === JSON.stringify(fromModule), 'sim.weather komt uit weatherAt(seed, tick)');
}

// Weather changes with the date: a summer noon is warmer than a winter noon.
{
  const summer = new TerrainSim({ seed: 909, animals: 0, bushes: 0 });
  advance(summer, SEASON_TICKS + Math.round(DAY_TICKS * 0.5));
  const winter = new TerrainSim({ seed: 909, animals: 0, bushes: 0 });
  advance(winter, SEASON_TICKS * 3 + Math.round(DAY_TICKS * 0.5));

  check(summer.weather.season === Season.SUMMER, 'de zomer-sim staat in de zomer');
  check(winter.weather.season === Season.WINTER, 'de winter-sim staat in de winter');
  check(summer.weather.temperature > winter.weather.temperature + 10,
    `zomer is duidelijk warmer (${summer.weather.temperature.toFixed(0)}° vs ${winter.weather.temperature.toFixed(0)}°)`);
}

// Hot weather costs more water than a cold night, measured on the sim itself.
{
  const hot = new TerrainSim({ seed: 909, animals: 0, bushes: 0 });
  advance(hot, SEASON_TICKS + Math.round(DAY_TICKS * 0.55));
  const cold = new TerrainSim({ seed: 909, animals: 0, bushes: 0 });
  advance(cold, SEASON_TICKS * 3 + Math.round(DAY_TICKS * 0.02));

  const hotGain = thirstGain(hot, STEP_HZ * 30);
  const coldGain = thirstGain(cold, STEP_HZ * 30);
  check(hotGain > 0 && coldGain > 0, `dorst loopt in beide gevallen op (${hotGain} vs ${coldGain})`);
  check(hotGain > coldGain, `heet weer kost meer water (${hotGain} vs ${coldGain} milli-dorst per 30 s)`);
}

// Rain waters the plants: berries regrow faster.
{
  // Search a spring where a rainy moment exists, so the test is not brittle.
  let rainTick = -1;
  let clearTick = -1;
  for (let tick = SEASON_TICKS * 4; tick < SEASON_TICKS * 5; tick += 31) {
    const w = weatherAt(1, tick);
    if (rainTick < 0 && w.kind === WeatherKind.RAIN && w.intensity > 0.6) rainTick = tick;
    if (clearTick < 0 && w.kind === WeatherKind.CLEAR && w.intensity > 0.6) clearTick = tick;
  }
  check(rainTick > 0 && clearTick > 0, 'een droog en een nat moment gevonden');

  if (rainTick > 0 && clearTick > 0) {
    const measure = (tick: number): number => {
      const sim = new TerrainSim({ seed: 1, animals: 0, bushes: 3 });
      advance(sim, tick);
      // Empty the bushes so regrowth is what we measure.
      for (const bush of sim.bushStates) {
        (bush as { berries: number }).berries = 0;
        (bush as { regrowMs: number }).regrowMs = 0;
      }
      // Watch the full regrow interval: a fast bush yields one berry in it.
      const steps = STEP_HZ * 2;
      for (let i = 0; i < steps; i++) {
        sim.applyInput(1, NEUTRAL);
        sim.step(FIXED_DT);
      }
      return sim.bushStates.reduce((sum, bush) => sum + bush.berries, 0);
    };
    const wet = measure(rainTick);
    const dry = measure(clearTick);
    check(wet > dry, `regen laat bessen sneller teruggroeien (${wet} vs ${dry} bessen)`);
  }
}

// Winter nearly stops the berries.
{
  const winter = new TerrainSim({ seed: 1, animals: 0, bushes: 3 });
  advance(winter, SEASON_TICKS * 3 + 5);
  const spring = new TerrainSim({ seed: 1, animals: 0, bushes: 3 });
  advance(spring, 5);
  for (const sim of [winter, spring]) {
    for (const bush of sim.bushStates) {
      (bush as { berries: number }).berries = 0;
      (bush as { regrowMs: number }).regrowMs = 0;
    }
  }
  for (let i = 0; i < STEP_HZ * 6; i++) {
    for (const sim of [winter, spring]) {
      sim.applyInput(1, NEUTRAL);
      sim.step(FIXED_DT);
    }
  }
  const berries = (sim: TerrainSim) => sim.bushStates.reduce((sum, bush) => sum + bush.berries, 0);
  check(berries(spring) > berries(winter), `in de winter groeit het traagst (lente ${berries(spring)} vs winter ${berries(winter)})`);
}

// Weather costs nothing on the wire: it is derived, never stored. Two worlds in
// completely different seasons serialize to the same number of bytes.
{
  const a = new TerrainSim({ seed: 5, animals: 0, bushes: 0 });
  advance(a, Math.round(DAY_TICKS * 0.5));
  const b = new TerrainSim({ seed: 5, animals: 0, bushes: 0 });
  advance(b, SEASON_TICKS * 3 + Math.round(DAY_TICKS * 0.5));
  check(a.serialize().length === b.serialize().length, 'het weer voegt geen bytes toe aan de save');
  check(a.weather.season !== b.weather.season, 'maar de seizoenen verschillen wel');
}

// A guest that deserializes a save sees the same weather as the host, because
// the weather follows the restored tick.
{
  const host = new TerrainSim({ seed: 31, animals: 2, bushes: 2 });
  advance(host, SEASON_TICKS * 2 + 1234);
  const guest = new TerrainSim({ seed: 1, animals: 0, bushes: 0 });
  guest.deserialize(host.serialize());
  check(guest.tick === host.tick, 'de gast staat op dezelfde tick');
  check(JSON.stringify(guest.weather) === JSON.stringify(host.weather), 'en ziet hetzelfde weer');
}

// The needs still behave sanely over a long run: a player who never drinks dies,
// whatever the weather does.
{
  const sim = new TerrainSim({ seed: 12, animals: 0, bushes: 0 });
  advance(sim, SEASON_TICKS + Math.round(DAY_TICKS * 0.55));
  const player = sim.playerAt(1)!;
  let died = false;
  for (let i = 0; i < STEP_HZ * 900 && !died; i++) {
    sim.applyInput(1, NEUTRAL);
    sim.step(FIXED_DT);
    if (!player.alive) died = true;
  }
  check(died, 'ook in de zomer overlijdt een speler die nooit drinkt');
}

// ---- kou die je voelt (#18) ----------------------------------------------

/** The first tick in a season whose light is what `want` asks for. */
function coldTickOf(seed: number, season: Season, cold: boolean): number {
  for (let tick = SEASON_TICKS * season + 41; tick < SEASON_TICKS * (season + 1); tick += 17) {
    if (isCold(weatherAt(seed, tick)) === cold) return tick;
  }
  return -1;
}

/**
 * How many times each need rose over `steps` identical inputs, starting from a
 * clean player. Both sims get the same seed and the same input bytes; only the
 * moment in the year differs, so any difference in the counts comes from the
 * cold rule. Counted rather than summed: the need is reset every step so the
 * maximum never hides a faster rate behind a ceiling.
 */
function needTicks(seed: number, startTick: number, steps: number): { thirst: number; hunger: number } {
  const sim = new TerrainSim({ seed, animals: 0, bushes: 0 });
  advance(sim, startTick);
  const player = sim.playerAt(1)!;
  let thirst = 0;
  let hunger = 0;
  for (let i = 0; i < steps; i++) {
    player.thirst = 0;
    player.hunger = 0;
    sim.applyInput(1, NEUTRAL);
    sim.step(FIXED_DT);
    thirst += player.thirst;
    hunger += player.hunger;
  }
  return { thirst, hunger };
}

// Determinism first: the same seed and input give the same needs, cold or not.
{
  const seed = 606;
  const cold = coldTickOf(seed, Season.WINTER, true);
  const warm = coldTickOf(seed, Season.WINTER, false);
  check(cold > 0 && warm > 0, `een koud en een warm wintermoment gevonden (${cold}/${warm})`);

  if (cold > 0 && warm > 0) {
    const a = needTicks(seed, cold, 300);
    const b = needTicks(seed, cold, 300);
    check(a.thirst === b.thirst && a.hunger === b.hunger,
      `zelfde seed + invoer geeft dezelfde behoeftes in de kou (${a.thirst}/${a.hunger})`);

    const c = needTicks(seed, warm, 300);
    const d = needTicks(seed, warm, 300);
    check(c.thirst === d.thirst && c.hunger === d.hunger,
      `en dat geldt ook zonder winterkou (${c.thirst}/${c.hunger})`);

    // And the cold itself is visible in the sim, not just in the pure module:
    // thirst slower, hunger faster, measured on the world the player is in.
    check(a.thirst < c.thirst, `kou laat de dorst langzamer lopen (${a.thirst} vs ${c.thirst})`);
    check(a.hunger > c.hunger, `en de honger sneller (${a.hunger} vs ${c.hunger})`);
  }
}

// A save plus a guest: the cold follows the restored tick, so both feel it.
{
  const seed = 707;
  const cold = coldTickOf(seed, Season.WINTER, true);
  if (cold > 0) {
    const host = new TerrainSim({ seed, animals: 0, bushes: 0 });
    advance(host, cold);
    const guest = new TerrainSim({ seed: 1, animals: 0, bushes: 0 });
    guest.deserialize(host.serialize());
    check(JSON.stringify(guest.weather) === JSON.stringify(host.weather), 'de gast staat in dezelfde kou');
    check(needExplanation(guest.weather) === needExplanation(host.weather),
      'en leest dezelfde uitleg in de HUD');
  }
}

if (failures > 0) {
  console.error(`\n${failures} test(s) gefaald`);
  process.exit(1);
}
console.log('\nALLE SIM-WEER-TESTS OK');
