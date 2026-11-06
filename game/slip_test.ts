// Slippery ground: momentum as game state (#25).
//
// Why this lives in the sim and not in the renderer: where the player ends up
// is a game rule. On a wet day he keeps sliding for a moment after he lets go of
// W, and a guest has to see exactly the same slide as the host. So the velocity
// is state, it travels in the snapshot, and it is derived from the weather that
// both sides already share.
//
// Run: node game/slip_test.ts

import { TerrainSim, Input, WALK_SPEED, encodeInput } from './sim.ts';
import { STEP_HZ } from './step.ts';
import {
  weatherAt, WeatherKind, slipperiness, slipExplanation, tractionPerSecond, SLIP_NOTICEABLE,
} from './weather.ts';
import { encodeState, decodeState } from './state.ts';
import { TerrainWorld } from './terrain-world.ts';

let failed = 0;
let checks = 0;
function check(ok: boolean, message: string): void {
  checks++;
  if (!ok) {
    failed++;
    console.log(`FAIL: ${message}`);
  } else {
    console.log(`ok: ${message}`);
  }
}

const SEED = 4242;

/** The first tick from `from` where the weather is what we need. */
function findWeather(predicate: (w: ReturnType<typeof weatherAt>) => boolean, from = 0): number {
  for (let tick = from; tick < from + 200000; tick++) {
    if (predicate(weatherAt(SEED, tick))) return tick;
  }
  throw new Error('geen weer gevonden dat aan de voorwaarde voldoet');
}

const wetTick = findWeather((w) => w.kind === WeatherKind.RAIN || w.kind === WeatherKind.STORM);
const dryTick = findWeather((w) => w.kind === WeatherKind.CLEAR && slipperiness(w) < 0.01);

/** Walk forward for `steps`, then let go and measure how far the player drifts. */
function newSim(): TerrainSim {
  const sim = new TerrainSim({ seed: SEED, animals: 0, bushes: 0 });
  // The first input for an unknown slot spawns the player and is consumed, so
  // create the body before measuring anything.
  sim.ensurePlayer(0);
  return sim;
}

/** The bytes of a fresh world moved to `tick`: the tick is part of the world. */
function jumpTo(sim: TerrainSim, tick: number): Uint8Array {
  const decoded = decodeState(sim.serialize())!;
  decoded.state.tick = tick;
  return encodeState(decoded.state, decoded.deltas);
}

/**
 * Give the player a running start at `tick`, let go, and measure how far he still
 * travels. The start velocity is set directly instead of walking first: walking
 * would also measure how fast he *accelerates*, and on ice that ramp is so slow
 * that the player would never reach the speed we want to test the braking from.
 */
function driftAfterRelease(tick: number, speed = WALK_SPEED): number {
  const sim = newSim();
  const decoded = decodeState(jumpTo(sim, tick))!;
  // Straight along -z: yaw 0 walks that way, so a slide is the same direction.
  Object.assign(decoded.state.players[0], { vx: 0, vz: -speed });
  sim.deserialize(encodeState(decoded.state, decoded.deltas));

  const start = sim.playerAt(0)!;
  const x0 = start.x;
  const z0 = start.z;
  const stop = encodeInput({ buttons: 0, yaw: 0, pitch: 0 });
  for (let i = 0; i < 90; i++) {
    sim.applyInput(0, stop);
    sim.step(1 / STEP_HZ);
  }
  const rest = sim.playerAt(0)!;
  return Math.hypot(rest.x - x0, rest.z - z0);
}

// ---- glibberen is te voelen -------------------------------------------------
{
  const wetSlip = slipperiness(weatherAt(SEED, wetTick));
  const drySlip = slipperiness(weatherAt(SEED, dryTick));
  check(wetSlip > SLIP_NOTICEABLE, `op een natte dag is de grond glad (${wetSlip.toFixed(2)})`);
  check(drySlip < 0.01, `op een heldere dag niet (${drySlip.toFixed(2)})`);

  const wetDrift = driftAfterRelease(wetTick);
  const dryDrift = driftAfterRelease(dryTick);
  check(wetDrift > 10, `na loslaten glijdt de speler nog door op natte grond (${wetDrift.toFixed(1)} cm)`);
  check(dryDrift < 2, `en staat hij op droge grond meteen stil (${dryDrift.toFixed(1)} cm)`);
  check(wetDrift > dryDrift * 5, `dat verschil is groot genoeg om te voelen (${wetDrift.toFixed(0)} vs ${dryDrift.toFixed(0)} cm)`);
}

// ---- harder weer is gladder -------------------------------------------------
{
  // The function itself, not the world: a downpour must beat a drizzle, and a
  // storm must beat a downpour, or the weather does not reach the player's feet.
  const drizzle = slipperiness(weatherAt(SEED, wetTick));
  const stormTick = findWeather((w) => w.kind === WeatherKind.STORM);
  const storm = slipperiness(weatherAt(SEED, stormTick));
  check(storm >= drizzle, `onweer is minstens zo glad als regen (${storm.toFixed(2)} vs ${drizzle.toFixed(2)})`);
  check(storm <= 1, `en blijft binnen 0..1 (${storm.toFixed(2)})`);
}

// ---- de glibberigheid is van de wereld, niet van de renderer ---------------
{
  // Samen spelen: gladheid komt uit (seed, tick), dus een gast rekent hem zelf
  // uit. Er gaat geen enkel getal over de lijn. Twee clients met hetzelfde weer
  // moeten dus hetzelfde antwoord krijgen.
  const a = slipperiness(weatherAt(SEED, wetTick));
  const b = slipperiness(weatherAt(SEED, wetTick));
  check(a === b, `twee clients leiden dezelfde gladheid af (${a.toFixed(3)})`);
  const other = slipperiness(weatherAt(SEED + 1, wetTick));
  check(other >= 0 && other <= 1, `en een andere seed geeft een geldige waarde (${other.toFixed(3)})`);
}

// ---- snelheid is staat: het reist mee --------------------------------------
{
  const sim = newSim();
  const walk = encodeInput({ buttons: Input.FORWARD, yaw: 0, pitch: 0 });
  for (let i = 0; i < 20; i++) {
    sim.applyInput(0, walk);
    sim.step(1 / STEP_HZ);
  }
  const player = sim.playerAt(0)!;
  check(player.vx !== 0 || player.vz !== 0,
    `een lopende speler heeft snelheid (${player.vx}, ${player.vz})`);

  // The guest gets the host's velocity over the wire, not a guess: restoring
  // the serialized state must restore the momentum too.
  const restored = new TerrainSim({ seed: 1, animals: 0, bushes: 0 });
  restored.deserialize(sim.serialize());
  const back = restored.playerAt(0)!;
  check(back.vx === player.vx && back.vz === player.vz,
    `de snelheid overleeft een save (${back.vx}, ${back.vz})`);
}

// ---- nat is niet hetzelfde als traag ---------------------------------------
{
  // A wet day must not turn the player into a snail: the top speed has to stay
  // the same, only how fast you *get* there and how fast you stop changes.
  const speedAfter = (tick: number): number => {
    const sim = newSim();
    sim.deserialize(jumpTo(sim, tick));
    const walk = encodeInput({ buttons: Input.FORWARD, yaw: 0, pitch: 0 });
    let last = 0;
    for (let i = 0; i < 90; i++) {
      sim.applyInput(0, walk);
      sim.step(1 / STEP_HZ);
      last = Math.hypot(sim.playerAt(0)!.vx, sim.playerAt(0)!.vz);
    }
    return last;
  };
  const wet = speedAfter(wetTick);
  const dry = speedAfter(dryTick);
  check(Math.abs(wet - dry) < 30, `op natte grond loop je even hard (${wet.toFixed(0)} vs ${dry.toFixed(0)} cm/s)`);
  check(wet > 400, `en dat is gewoon wandelsnelheid (${wet.toFixed(0)} cm/s)`);
}

// ---- een draai blijft even doorwerken --------------------------------------
{
  // The second half of the feeling: walk forward (yaw 0 moves toward -z), then
  // press S. On dry ground the velocity flips in the same step; on a wet day the
  // body keeps going for a few steps before it points the other way.
  const reversal = (tick: number): { steps: number; carried: number } => {
    const sim = newSim();
    sim.deserialize(jumpTo(sim, tick));
    const walk = encodeInput({ buttons: Input.FORWARD, yaw: 0, pitch: 0 });
    for (let i = 0; i < 60; i++) {
      sim.applyInput(0, walk);
      sim.step(1 / STEP_HZ);
    }
    const turning = encodeInput({ buttons: Input.BACK, yaw: 0, pitch: 0 });
    const z0 = sim.playerAt(0)!.z;
    let steps = -1;
    for (let i = 0; i < 20; i++) {
      sim.applyInput(0, turning);
      sim.step(1 / STEP_HZ);
      if (steps < 0 && sim.playerAt(0)!.vz > 0) steps = i + 1;
    }
    // Negative = still moved the old way (-z) after letting go.
    return { steps, carried: sim.playerAt(0)!.z - z0 };
  };
  const wet = reversal(wetTick);
  const dry = reversal(dryTick);
  check(dry.steps === 1, `op droge grond klapt de snelheid in één stap om (${dry.steps})`);
  check(wet.steps > dry.steps, `op natte grond duurt dat langer (${wet.steps} vs ${dry.steps} stappen)`);
  check(wet.carried < dry.carried, `dus legt hij minder af in de nieuwe richting (${wet.carried.toFixed(0)} vs ${dry.carried.toFixed(0)} cm)`);
}

// ---- het ergste geval is echt spekglad -------------------------------------
{
  // A wet winter day is the worst case the world actually produces: wet *and*
  // cold. (There is no winter storm in the weather model - winter's noise never
  // lands on STORM - so the heaviest winter rain is the honest extreme.)
  const iceTick = findWeather((w) => w.kind === WeatherKind.RAIN && w.season === 3 && w.intensity > 0.8);
  const ice = slipperiness(weatherAt(SEED, iceTick));
  check(ice > 0.75, `een natte winterdag is spekglad (${ice.toFixed(2)})`);
  const drift = driftAfterRelease(iceTick);
  check(drift > 60, `daar glijd je ruim een halve meter door (${drift.toFixed(0)} cm)`);
  const summerTick = findWeather((w) => w.kind === WeatherKind.RAIN && w.season === 1 && w.intensity > 0.8);
  check(slipperiness(weatherAt(SEED, summerTick)) < ice,
    `en een zomerbui droogt sneller op (${slipperiness(weatherAt(SEED, summerTick)).toFixed(2)} vs ${ice.toFixed(2)})`);
}

// ---- dezelfde seed, dezelfde wereld ----------------------------------------
{
  const run = (): Uint8Array => {
    const sim = new TerrainSim({ seed: 77, animals: 0, bushes: 0 });
    for (let i = 0; i < 90; i++) {
      sim.applyInput(0, encodeInput({ buttons: i < 45 ? Input.FORWARD : 0, yaw: 240, pitch: 0 }));
      sim.step(1 / STEP_HZ);
    }
    return sim.serialize();
  };
  const one = run();
  const two = run();
  check(one.length === two.length && one.every((v, i) => v === two[i]),
    `determinisme: dezelfde seed en invoer geven dezelfde bytes (${one.length} bytes)`);
}

// ---- een oude save blijft leesbaar -----------------------------------------
{
  // Bumping the format must not throw away the world a player already has. A v1
  // save has no velocity fields; it must load and start at rest, not vanish.
  const v1 = (() => {
    // Build a v1 player by hand: the same layout as v1, without vx/vz.
    const sim = new TerrainSim({ seed: 9, animals: 0, bushes: 0 });
    sim.ensurePlayer(0);
    const full = decodeState(sim.serialize())!;
    // #118: a v1 save carried a fixed heightmap; build that window from the
    // seed + deltas so the old layout can be written by hand.
    const legacy = new TerrainWorld(full.state.seed);
    legacy.applyDeltas(full.deltas);
    const bytes = writeV1(full.state, Uint8Array.from(legacy.heights));
    return bytes;
  })();
  const decoded = decodeState(v1);
  check(decoded !== null, 'een v1-save wordt nog gelezen');
  check(decoded !== null && decoded.state.players.length > 0, 'en levert een speler op');
  const migrated = decoded!.state.players[0];
  check(migrated.vx === 0 && migrated.vz === 0, 'met snelheid nul, dus geen sprong bij het laden');

  const sim = new TerrainSim({ seed: 1, animals: 0, bushes: 0 });
  sim.deserialize(v1);;
  check(sim.playerAt(migrated.slot) !== undefined, 'en de wereld is speelbaar');
}

function writeV1(state: ReturnType<typeof decodeState> extends null ? never : NonNullable<ReturnType<typeof decodeState>>['state'], heights: Uint8Array): Uint8Array {
  // Local copy of the v1 layout: version 1, and a player without vx/vz.
  const out: number[] = [];
  const u8 = (v: number): void => void out.push(v & 0xff);
  const u16 = (v: number): void => { u8(v); u8(v >> 8); };
  const u32 = (v: number): void => { u16(v); u16(v >>> 16); };
  const i16 = (v: number): void => u16(v & 0xffff);
  u8(1);
  u32(state.seed);
  u32(state.tick);
  u32(state.rngState);
  u16(heights.length);
  for (const b of heights) u8(b);
  u8(state.players.length);
  for (const p of state.players) {
    u8(p.slot); i16(p.x); i16(p.z); i16(p.y); i16(p.vy); i16(p.yaw); i16(p.pitch);
    u8(p.health); u16(p.hunger); u16(p.thirst);
    u8((p.alive ? 1 : 0) | (p.onGround ? 2 : 0));
  }
  u8(state.animals.length);
  u8(state.bushes.length);
  return new Uint8Array(out);
}

// ---- de HUD zegt waarom, in gewone taal -----------------------------------
{
  const dry = slipExplanation(weatherAt(SEED, dryTick));
  check(dry === null, `op droge grond zegt de HUD niets over gladheid (${dry})`);
  const wet = slipExplanation(weatherAt(SEED, wetTick)) ?? '';
  check(wet.length > 0, `op natte grond wel (${wet})`);
  check(/glijdt door/.test(wet), 'en het woord dat de speler voelt staat erin');

  // Winter says what is underfoot, not just "glad": snow packs under a boot,
  // frost does not. A wrong word here teaches the player to ignore the line.
  const snowTick = findWeather((w) => w.season === 3 && w.kind === WeatherKind.RAIN);
  check(/sneeuw/.test(slipExplanation(weatherAt(SEED, snowTick)) ?? ''),
    `in de winter zegt de HUD dat het sneeuw is (${slipExplanation(weatherAt(SEED, snowTick))})`);
  const frostTick = findWeather((w) => w.season === 3 && w.kind === WeatherKind.CLEAR);
  check(/bevroren/.test(slipExplanation(weatherAt(SEED, frostTick)) ?? ''),
    `en op een droge winterdag dat het vriest (${slipExplanation(weatherAt(SEED, frostTick))})`);

  // The text must follow the same function the sim moves the player with, or it
  // would promise grip where there is none.
  let disagreed = -1;
  for (let t = 0; t < 4000; t += 37) {
    const w = weatherAt(SEED, t);
    const slipped = slipperiness(w) >= SLIP_NOTICEABLE;
    if ((slipExplanation(w) !== null) !== slipped) {
      disagreed = t;
      break;
    }
  }
  check(disagreed < 0, `tekst en gladheid zijn altijd eens (${disagreed < 0 ? 'alle ticks' : `tick ${disagreed}`})`);
}

console.log(failed === 0 ? 'alle gladheid-controles ok' : `${failed} controle(s) gefaald (${checks} gedaan)`);
if (failed > 0) process.exit(1);
