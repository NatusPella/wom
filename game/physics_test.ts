// Physics tests. These exist because a jump of 84 metres once shipped: `vy` was
// in cm/s but was added to the position without scaling by the step, and no test
// looked at how high a jump goes. Numbers below are the contract, not a log.
// Run: node game/physics_test.ts
import { FIXED_DT, Input, STEP_HZ, TerrainSim, encodeInput } from './sim.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

const IDLE = encodeInput({ buttons: 0, yaw: 0, pitch: 0 });
const JUMP = encodeInput({ buttons: Input.JUMP, yaw: 0, pitch: 0 });

function fresh(seed = 71): TerrainSim {
  const sim = new TerrainSim({ seed, animals: 0, bushes: 0 });
  sim.applyInput(1, IDLE);
  sim.step(FIXED_DT);
  return sim;
}

/** Walk forward and report the distance covered in `seconds`. */
function walkDistance(seconds: number): number {
  const sim = fresh();
  const player = sim.playerAt(1)!;
  const x0 = player.x;
  const z0 = player.z;
  const input = encodeInput({ buttons: Input.FORWARD, yaw: 0, pitch: 0 });
  for (let i = 0; i < STEP_HZ * seconds; i++) {
    sim.applyInput(1, input);
    sim.step(FIXED_DT);
  }
  return Math.hypot(player.x - x0, player.z - z0) / 100;
}

// Walking speed: a player has to cover ground like a person, not a rocket and
// not a snail. At 4.6 m/s that is about 23 m in five seconds.
{
  const metres = walkDistance(5);
  check(metres > 18 && metres < 28, `vijf seconden lopen is ongeveer 23 m (${metres.toFixed(1)} m)`);
  const perSecond = metres / 5;
  check(perSecond > 3 && perSecond < 6, `de loopsnelheid is menselijk (${perSecond.toFixed(2)} m/s)`);
}

// A jump: measure the apex above the ground and the time in the air.
{
  const sim = fresh();
  const player = sim.playerAt(1)!;
  const ground = sim.heightAt(player.x / 100, player.z / 100);
  const startY = player.y / 100;
  check(Math.abs(startY - ground - 1.7) < 0.05, `de speler staat met de ogen 1,70 m boven de grond (${(startY - ground).toFixed(2)})`);

  let apex = startY;
  let airborneSteps = 0;
  let landed = false;
  for (let i = 0; i < STEP_HZ * 3; i++) {
    sim.applyInput(1, i === 0 ? JUMP : IDLE);
    sim.step(FIXED_DT);
    apex = Math.max(apex, player.y / 100);
    if (!player.onGround) airborneSteps++;
    else if (i > 2) { landed = true; break; }
  }

  const height = apex - startY;
  check(height > 0.4 && height < 1.4, `een sprong is ongeveer een meter hoog (${height.toFixed(2)} m)`);
  check(landed, 'de speler landt weer');
  const airSeconds = airborneSteps / STEP_HZ;
  check(airSeconds > 0.3 && airSeconds < 1.2, `en blijft ongeveer een halve seconde in de lucht (${airSeconds.toFixed(2)} s)`);
  check(Math.abs(player.y / 100 - startY) < 0.05, `op dezelfde hoogte als waar hij begon (${(player.y / 100).toFixed(2)} vs ${startY.toFixed(2)})`);
  check(player.vy === 0, 'met stilgevallen valsnelheid op de grond');
}

// No double jump: holding the button in the air does nothing.
{
  const sim = fresh();
  const player = sim.playerAt(1)!;
  sim.applyInput(1, JUMP);
  sim.step(FIXED_DT);
  let apex = player.y;
  // Keep pressing jump every step while airborne.
  for (let i = 0; i < STEP_HZ * 2; i++) {
    sim.applyInput(1, JUMP);
    sim.step(FIXED_DT);
    apex = Math.max(apex, player.y);
  }
  const ground = sim.heightAt(player.x / 100, player.z / 100) + 1.7;
  const height = (apex / 100) - ground;
  check(height < 1.4, `in de lucht springen geeft geen tweede sprong (${height.toFixed(2)} m)`);
}

// Walking off a ledge must fall, and falling must not be instant.
{
  const sim = fresh();
  const player = sim.playerAt(1)!;
  // #164: zoek een droge, redelijk vlakke plek; de oude vaste spawn kan nu aan
  // de kust liggen en dan eindigt de wandeling in zee.
  let spot: { x: number; z: number } | null = null;
  for (let z = 4; z < 400 && spot === null; z++) {
    for (let x = 4; x < 400 && spot === null; x++) {
      if (sim.heightAt(x, z) > 1.6 + 2 && sim.heightAt(x, z + 2) > 1.6 + 2
        && sim.heightAt(x, z + 4) > 1.6 + 2) spot = { x, z };
    }
  }
  player.x = Math.round(spot!.x * 100);
  player.z = Math.round(spot!.z * 100);
  player.y = Math.round((sim.heightAt(spot!.x, spot!.z) + 1.7) * 100);
  player.onGround = true;
  // Terraform a step down in front of the player, then walk off it.
  const px = player.x / 100;
  const pz = player.z / 100;
  sim.terraform(px, pz + 2, 3, -1);
  for (let i = 0; i < 8; i++) sim.terraform(px, pz + 2, 2, -1);

  const before = player.y;
  for (let i = 0; i < STEP_HZ * 3; i++) {
    sim.applyInput(1, encodeInput({ buttons: Input.FORWARD, yaw: 0, pitch: 0 }));
    sim.step(FIXED_DT);
  }
  check(player.y <= before, `van een rand lopen laat de speler zakken (${(before / 100).toFixed(2)} → ${(player.y / 100).toFixed(2)})`);
  check(player.onGround, 'en hij komt weer op de grond terecht');
  const expected = (sim.heightAt(player.x / 100, player.z / 100) + 1.7) * 100;
  check(Math.abs(player.y - expected) < 6, 'precies op het terrein, niet erboven of eronder');
}

// Falling never leaves the world: a player on the lowest terrain is still on it.
{
  const sim = fresh();
  const player = sim.playerAt(1)!;
  // Dig straight down a long way.
  for (let i = 0; i < 40; i++) sim.terraform(player.x / 100, player.z / 100, 3, -1);
  for (let i = 0; i < STEP_HZ * 4; i++) {
    sim.applyInput(1, IDLE);
    sim.step(FIXED_DT);
  }
  const expected = (sim.heightAt(player.x / 100, player.z / 100) + 1.7) * 100;
  check(Math.abs(player.y - expected) < 6, `na diep graaien staat de speler op de nieuwe bodem (${(player.y / 100).toFixed(2)} vs ${(expected / 100).toFixed(2)})`);
  check(player.onGround, 'en niet te vallen');
}

// Y stays an integer in cm, so serialize stays bit-identical over a jump.
{
  const make = () => {
    const sim = fresh(99);
    for (let i = 0; i < 40; i++) {
      sim.applyInput(1, i === 0 ? JUMP : IDLE);
      sim.step(FIXED_DT);
    }
    return sim;
  };
  const a = make();
  const b = make();
  const sa = a.serialize();
  const sb = b.serialize();
  check(sa.length === sb.length && sa.every((v, i) => v === sb[i]), 'een sprong is deterministisch');
  check(Number.isInteger(a.playerAt(1)!.y), `de hoogte blijft een geheel aantal cm (${a.playerAt(1)!.y})`);
  check(Number.isInteger(a.playerAt(1)!.vy), `en de snelheid ook (${a.playerAt(1)!.vy})`);
}

if (failures > 0) {
  console.error(`\n${failures} test(s) gefaald`);
  process.exit(1);
}
console.log('\nALLE PHYSICA-TESTS OK');

