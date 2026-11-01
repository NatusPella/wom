// Tests for devflags.ts + a11y.ts. Run: node engine/a11y_devflags_test.ts
import { hasFlag, getFlag, FLAGS } from './devflags.ts';
import { defaultA11y, a11yClasses, type A11yConfig } from './a11y.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

check(hasFlag('dev', '?dev'), 'hasFlag dev in ?dev');
check(hasFlag('noworker', '?dev&noworker'), 'hasFlag noworker in ?dev&noworker');
check(!hasFlag('perf', '?dev'), 'hasFlag perf niet in ?dev');
check(getFlag('perf', '?perf=2') === '2', 'getFlag geeft de waarde');
check(getFlag('perf', '?dev') === null, 'getFlag null als afwezig');
// Asking for an exact count would make every new flag a failing test, which
// teaches people to edit the number instead of reading what it guards.
for (const known of ['dev', 'noworker', 'perf', 'touch', 'weer']) {
  check(FLAGS.includes(known as never), `FLAGS bevat ${known}`);
}

{
  const c = defaultA11y();
  check(c.subtitleScale === 1 && c.colorBlind === 'none' && c.reducedMotion === false, 'defaultA11y is neutraal');
  const classes = a11yClasses(c);
  check(classes.includes('sub-100'), 'a11yClasses: sub-100 bij schaal 1');
  check(!classes.some((x) => x.startsWith('cb-')), 'a11yClasses: geen cb- bij none');
}
{
  const c: A11yConfig = { subtitleScale: 1.5, colorBlind: 'deuteranopia', reducedMotion: true };
  const classes = a11yClasses(c);
  check(classes.includes('sub-150'), 'a11yClasses: sub-150 bij schaal 1.5');
  check(classes.includes('cb-deuteranopia'), 'a11yClasses: cb-deuteranopia');
  check(classes.includes('reduce-motion'), 'a11yClasses: reduce-motion');
}

console.log(failures === 0 ? 'ALLE TESTS OK' : `${failures} TEST(S) GEFAALD`);
process.exit(failures === 0 ? 0 : 1);
