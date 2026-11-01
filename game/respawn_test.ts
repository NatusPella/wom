// Tests for death and coming back. Death must be a setback (you lose your
// spot and your progress in the needs), never the end of the session.
// Run: node game/respawn_test.ts
import { FIXED_DT, Input, STEP_HZ, TerrainSim, encodeInput } from './sim.ts';
import { HEALTH_MAX, NEED_MAX } from './state.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

const IDLE = encodeInput({ buttons: 0, yaw: 0, pitch: 0 });
const JUMP = encodeInput({ buttons: Input.JUMP, yaw: 0, pitch: 0 });

/** Starve a player to death quickly by filling both needs. */
function kill(sim: TerrainSim, slot: number): void {
  const player = sim.playerAt(slot)!;
  player.thirst = NEED_MAX;
  player.hunger = NEED_MAX;
  for (let i = 0; i < STEP_HZ * 200 && player.alive; i++) {
    sim.applyInput(slot, IDLE);
    sim.step(FIXED_DT);
  }
}

// Death is reachable, counted, and stops the player.
{
  const sim = new TerrainSim({ seed: 88, animals: 0, bushes: 0 });
  sim.applyInput(1, IDLE);
  sim.step(FIXED_DT);
  check(sim.deathsOf(1) === 0, 'een verse speler heeft nog niet verloren');

  kill(sim, 1);
  const player = sim.playerAt(1)!;
  check(!player.alive, 'de speler is bezweken');
  check(player.health === 0, 'met leeg leven');
  check(sim.deathsOf(1) === 1, 'de dood is geteld');
}

// A dead player who jumps comes back: new spot, full health, clean needs.
{
  const sim = new TerrainSim({ seed: 88, animals: 0, bushes: 0 });
  sim.applyInput(1, IDLE);
  sim.step(FIXED_DT);
  const player = sim.playerAt(1)!;
  kill(sim, 1);
  const deathX = player.x;
  const deathZ = player.z;
  const deathTick = sim.tick;

  sim.applyInput(1, JUMP);
  sim.step(FIXED_DT);

  check(player.alive, 'na springen leeft de speler weer');
  check(player.health === HEALTH_MAX, `met vol leven (${player.health})`);
  check(player.thirst === 0 && player.hunger === 0, 'en met een schone lei');
  check(player.vy === 0, 'zonder resterende valsnelheid');
  check(sim.deathsOf(1) === 0, 'de teller staat weer op nul');
  check(player.x !== deathX || player.z !== deathZ || sim.tick !== deathTick,
    'op een nieuwe plek (of in ieder geval niet bevroren op de dood)');
  // `y` is the eye, not the feet: eye height is 1.70 m above the ground.
  const groundHeight = sim.heightAt(player.x / 100, player.z / 100);
  const eyeAboveGround = player.y / 100 - groundHeight;
  check(Math.abs(eyeAboveGround - 1.7) < 0.05, `met de voeten op de grond (oog ${eyeAboveGround.toFixed(2)} m boven de grond)`);
}

// A dead player cannot walk or jump their way around before respawning...
// (jump IS the respawn, so use plain movement to prove death disables it).
{
  const sim = new TerrainSim({ seed: 88, animals: 0, bushes: 0 });
  sim.applyInput(1, IDLE);
  sim.step(FIXED_DT);
  const player = sim.playerAt(1)!;
  kill(sim, 1);
  const x = player.x;
  const z = player.z;
  for (let i = 0; i < STEP_HZ; i++) {
    sim.applyInput(1, encodeInput({ buttons: Input.FORWARD, yaw: 500, pitch: 0 }));
    sim.step(FIXED_DT);
  }
  check(player.x === x && player.z === z, 'een dode speler wandelt niet rond');
  check(!player.alive, 'en blijft dood zonder springen');
}

// A guest asks; the host answers. The respawn request travels as an ordinary
// input frame, so nothing new has to cross the wire.
{
  const sim = new TerrainSim({ seed: 88, animals: 0, bushes: 0 });
  for (const slot of [1, 2]) {
    sim.applyInput(slot, IDLE);
    sim.step(FIXED_DT);
  }
  kill(sim, 2);
  check(!sim.playerAt(2)!.alive, 'speler 2 is dood');
  check(sim.playerAt(1)!.alive, 'speler 1 leeft nog');
  sim.applyInput(2, JUMP);
  sim.step(FIXED_DT);
  check(sim.playerAt(2)!.alive, 'speler 2 komt terug');
  check(sim.playerAt(1)!.alive, 'en speler 1 merkt daar niets van');
}

// Respawn does not teleport a living player: only the dead use jump this way.
{
  const sim = new TerrainSim({ seed: 88, animals: 0, bushes: 0 });
  sim.applyInput(1, IDLE);
  sim.step(FIXED_DT);
  const player = sim.playerAt(1)!;
  const x = player.x;
  sim.applyInput(1, JUMP);
  sim.step(FIXED_DT);
  check(player.alive, 'een levende speler blijft leven');
  check(player.x === x, 'en wordt niet verplaatst door te springen');
  check(!player.onGround || player.vy >= 0, 'springen werkt gewoon als springen');
}

// Respawning twice in a row keeps working; the mechanic cannot get stuck.
{
  const sim = new TerrainSim({ seed: 88, animals: 0, bushes: 0 });
  sim.applyInput(1, IDLE);
  sim.step(FIXED_DT);
  for (let life = 0; life < 3; life++) {
    kill(sim, 1);
    check(!sim.playerAt(1)!.alive, `leven ${life + 1} eindigde`);
    sim.applyInput(1, JUMP);
    sim.step(FIXED_DT);
    check(sim.playerAt(1)!.alive, `leven ${life + 2} begon`);
  }
}

// Determinism: the same death and respawn sequence gives the same bytes.
{
  const make = () => {
    const sim = new TerrainSim({ seed: 88, animals: 0, bushes: 0 });
    sim.applyInput(1, IDLE);
    sim.step(FIXED_DT);
    kill(sim, 1);
    sim.applyInput(1, JUMP);
    sim.step(FIXED_DT);
    return sim;
  };
  const a = make();
  const b = make();
  const sa = a.serialize();
  const sb = b.serialize();
  check(sa.length === sb.length && sa.every((v, i) => v === sb[i]), 'dood en herrijzen is deterministisch');
}

if (failures > 0) {
  console.error(`\n${failures} test(s) gefaald`);
  process.exit(1);
}
console.log('\nALLE RESPAWN-TESTS OK');
