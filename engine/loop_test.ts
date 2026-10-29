// Tests for loop.ts. Run with: node engine/loop_test.ts
import { advanceLoop } from './loop.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

const FIXED = 1 / 30;

{
  const r = advanceLoop(0, FIXED, FIXED);
  check(r.steps === 1 && r.alpha === 0, 'exact één step bij dt = fixedDt');
}
{
  const r = advanceLoop(0, 2 * FIXED, FIXED);
  check(r.steps === 2, 'twee steps bij dt = 2*fixedDt');
}
{
  const r = advanceLoop(0, FIXED / 2, FIXED);
  check(r.steps === 0 && Math.abs(r.alpha - 0.5) < 1e-9, 'halve step: 0 steps, alpha 0.5');
}
{
  // accumulator carries over
  const r1 = advanceLoop(0, FIXED / 2, FIXED);
  const r2 = advanceLoop(r1.accumulator, FIXED / 2, FIXED);
  check(r2.steps === 1 && r2.alpha === 0, 'accumulator draagt over naar volgende frame');
}
{
  // clamp: 1 seconde in één frame mag niet 30 steps doen
  const r = advanceLoop(0, 1, FIXED, 5);
  check(r.steps === 5, 'maxSteps begrenst het aantal steps (5)');
  check(r.accumulator === 0, 'backlog wordt gedropt bij de cap');
}

console.log(failures === 0 ? 'ALLE TESTS OK' : `${failures} TEST(S) GEFAALD`);
process.exit(failures === 0 ? 0 : 1);
