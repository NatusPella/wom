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
  // clamp: 5 step-cap, restfractie blijft behouden
  const r = advanceLoop(0, 0.55, 0.1, 3);
  check(r.steps === 3, 'maxSteps begrenst het aantal steps (3)');
  check(Math.abs(r.accumulator - 0.05) < 1e-9, 'backlog gedropt, restfractie (0.05) behouden');
}
{
  // NaN/negatieve dt mag de accumulator niet vergiftigen
  const nan = advanceLoop(0, NaN, 1 / 30);
  check(nan.steps === 0 && nan.alpha === 0 && nan.accumulator === 0, 'NaN-dt: 0 steps, geen NaN in accumulator');
  const neg = advanceLoop(0, -0.01, 1 / 30);
  check(neg.steps === 0 && neg.alpha === 0 && neg.accumulator === 0, 'negatieve dt: 0 steps, alpha 0');
}

console.log(failures === 0 ? 'ALLE TESTS OK' : `${failures} TEST(S) GEFAALD`);
process.exit(failures === 0 ? 0 : 1);
