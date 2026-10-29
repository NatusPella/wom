// Tests for engine.ts. Run with: node engine/engine_test.ts
import { Engine } from './engine.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

{
  let steps = 0;
  let renders = 0;
  let lastAlpha = -1;
  const e = new Engine({ fixedDt: 1 / 30, maxSteps: 5 }, {
    step: () => { steps++; },
    render: (alpha) => { renders++; lastAlpha = alpha; },
  });

  e.frame(1 / 30);
  check(steps === 1, 'één step bij dt = fixedDt');
  check(renders === 1, 'één render per frame');
  check(lastAlpha === 0, 'alpha 0 na een exacte step');

  e.frame(1 / 15);
  check(steps === 3, 'twee extra steps bij dt = 2*fixedDt');
  check(renders === 2, 'nog steeds één render per frame (ook bij meerdere steps)');

  // alpha reflecteert de restfractie
  e.frame(1 / 60);
  check(renders === 3 && lastAlpha > 0 && lastAlpha < 1, 'alpha in (0,1) bij een halve step');
}

{
  let threw = false;
  try { new Engine({ fixedDt: 0, maxSteps: 5 }, { step: () => {}, render: () => {} }); } catch { threw = true; }
  check(threw, 'fixedDt = 0 gooit een RangeError');
  threw = false;
  try { new Engine({ fixedDt: 1 / 30, maxSteps: 0 }, { step: () => {}, render: () => {} }); } catch { threw = true; }
  check(threw, 'maxSteps = 0 gooit een RangeError');
}

console.log(failures === 0 ? 'ALLE TESTS OK' : `${failures} TEST(S) GEFAALD`);
process.exit(failures === 0 ? 0 : 1);
