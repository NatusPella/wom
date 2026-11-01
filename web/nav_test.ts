// Tests for nav.ts: the HUD arrow must point at the target, in the same
// convention the sim moves the player in. Getting this backwards is invisible
// in a unit test of nav.ts alone, so the last block checks it against the sim.
// Run: node web/nav_test.ts
import { directionOf, describeSupply, relativeToView } from './nav.ts';
import { FIXED_DT, Input, STEP_HZ, TerrainSim, encodeInput } from '../game/sim.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) < eps;

// Looking along +x: a target straight ahead must have angle ~0.
{
  // Forward is (-sin(yaw), -cos(yaw)); for +x that needs yaw = -pi/2.
  const yaw = -Math.PI / 2;
  const ahead = relativeToView(yaw, { distance: 10, bearing: 0 });
  check(near(ahead.angle, 0, 1e-9), `target recht vooruit heeft hoek 0 (${ahead.angle.toFixed(4)})`);

  const behind = relativeToView(yaw, { distance: 10, bearing: Math.PI });
  check(near(Math.abs(behind.angle), Math.PI, 1e-9), `target recht achter heeft hoek pi (${behind.angle.toFixed(4)})`);
}

// Turning right must move a target to the left in view space, and vice versa.
{
  const yaw = -Math.PI / 2; // looking +x
  const target = { distance: 10, bearing: 0 }; // straight ahead
  const turned = relativeToView(yaw + 0.5, target);
  check(turned.angle > 0, `na rechts draaien staat het doel links (${turned.angle.toFixed(3)})`);
}

// The angle always lands in (-pi, pi]: no HUD value should ever be 7 radians.
{
  let ok = true;
  for (let yaw = -10; yaw < 10; yaw += 0.37) {
    for (let bearing = -10; bearing < 10; bearing += 0.41) {
      const { angle } = relativeToView(yaw, { distance: 5, bearing });
      if (!(angle > -Math.PI - 1e-9 && angle <= Math.PI + 1e-9)) ok = false;
    }
  }
  check(ok, 'de hoek blijft altijd binnen (-pi, pi]');
}

// Directions are stable and cover the full circle without gaps.
{
  check(directionOf(0) === 'voor', 'hoek 0 is voor');
  check(directionOf(0.9) === 'rechtsvoor', 'hoek 0.9 is rechtsvoor');
  check(directionOf(1.8) === 'rechts', 'hoek 1.8 is rechts');
  check(directionOf(2.8) === 'achter', 'hoek 2.8 is achter');
  check(directionOf(-2.8) === 'achter', 'hoek -2.8 is achter');
  check(directionOf(-1.8) === 'links', 'hoek -1.8 is links');
  check(directionOf(-0.9) === 'linksvoor', 'hoek -0.9 is linksvoor');

  const seen = new Set<string>();
  for (let a = -Math.PI; a < Math.PI; a += 0.01) seen.add(directionOf(a));
  check(seen.size === 6, `alle zes richtingen komen voor (${seen.size})`);
}

// The rendered line is Dutch and readable.
{
  const line = describeSupply('Water', -Math.PI / 2, { distance: 34, bearing: 0 });
  check(/^Water \d+ m (voor|rechtsvoor|rechts|achter|links|linksvoor) · (ver|dichtbij)$/.test(line), `HUD-regel: "${line}"`);
  check(describeSupply('Water', 0, null) === '', 'zonder doel is er geen regel');
}

// End-to-end: the HUD direction agrees with what the sim does when the player
// walks forward. This is the check that catches a reversed convention.
{
  const sim = new TerrainSim({ seed: 404, animals: 0, bushes: 0 });
  const yawCm = 1234; // some arbitrary heading
  const input = encodeInput({ buttons: Input.FORWARD, yaw: yawCm, pitch: 0 });
  sim.applyInput(1, input);
  sim.step(FIXED_DT);
  const before = { ...sim.playerAt(1)! };
  for (let i = 0; i < STEP_HZ; i++) {
    sim.applyInput(1, input);
    sim.step(FIXED_DT);
  }
  const after = sim.playerAt(1)!;
  const movedX = after.x / 100 - before.x / 100;
  const movedZ = after.z / 100 - before.z / 100;
  check(Math.hypot(movedX, movedZ) > 3, `de speler is echt opgeschoven (${Math.hypot(movedX, movedZ).toFixed(1)} m)`);

  // Put a "supply" in the direction the player actually moved: the HUD must say
  // it is straight ahead.
  const bearing = Math.atan2(movedZ, movedX);
  const rel = relativeToView(yawCm / 100, { distance: 20, bearing });
  check(Math.abs(rel.angle) < 0.2, `wat vooruit ligt heet vooruit (hoek ${rel.angle.toFixed(3)})`);
  check(directionOf(rel.angle) === 'voor', 'en de richting is "voor"');
}

// The supplies the sim reports are real: a reported water node is water, and a
// reported bush has berries.
{
  const sim = new TerrainSim({ seed: 404, animals: 0, bushes: 6 });
  sim.applyInput(1, encodeInput({ buttons: 0, yaw: 0, pitch: 0 }));
  sim.step(FIXED_DT);
  const supplies = sim.nearestSupplies(1);
  check(supplies.water !== null && supplies.water.distance >= 0, 'de sim wijst water aan');
  check(supplies.food !== null && supplies.food.distance >= 0, 'de sim wijst voedsel aan');

  if (supplies.food) {
    const player = sim.playerAt(1)!;
    const bx = player.x / 100 + Math.cos(supplies.food.bearing) * supplies.food.distance;
    const bz = player.z / 100 + Math.sin(supplies.food.bearing) * supplies.food.distance;
    const bush = sim.bushStates.find((b) => Math.hypot(b.x / 100 - bx, b.z / 100 - bz) < 0.5);
    check(bush !== undefined && bush.berries > 0, 'en die struik bestaat en heeft bessen');
  }

  // A player who does not exist gets nothing rather than a crash.
  check(sim.nearestSupplies(9).water === null, 'een onbekend slot krijgt geen aanwijzing');
}

if (failures > 0) {
  console.error(`\n${failures} test(s) gefaald`);
  process.exit(1);
}
console.log('\nALLE NAV-TESTS OK');
