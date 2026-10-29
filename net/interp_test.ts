// Tests for interp.ts. Run with: node net/interp_test.ts
import { SnapshotBuffer, lerp } from './interp.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

check(lerp(0, 10, 0.5) === 5, 'lerp(0,10,0.5) = 5');

{
  const buf = new SnapshotBuffer<number>();
  check(buf.sample(1, 0.1) === null, 'null zonder genoeg data');
  buf.feed(0, 0, 0);
  buf.feed(1, 0.1, 10);
  buf.feed(2, 0.2, 20);
  const s = buf.sample(0.25, 0.1); // target 0.15 -> tussen 0.1(10) en 0.2(20)
  check(s !== null && s.a === 10 && s.b === 20 && Math.abs(s.t - 0.5) < 1e-9, 'sample tussen seq1 en seq2, t=0.5');
  const s2 = buf.sample(0.1, 0.05); // target 0.05 -> tussen 0(0) en 0.1(10)
  check(s2 !== null && s2.a === 0 && s2.b === 10, 'sample tussen seq0 en seq1');
  check(buf.sample(0.05, 0.1) === null, 'target vóór oudste -> null');
}

{
  const buf = new SnapshotBuffer<number>();
  buf.feed(5, 0, 0);
  buf.feed(6, 0.1, 10);
  buf.feed(5, 0.15, 99); // duplicate seq -> gedropt
  buf.feed(4, 0.2, 88);  // stale -> gedropt
  check(buf.size === 2, 'stale/duplicate seq wordt gedropt');
}

console.log(failures === 0 ? 'ALLE TESTS OK' : `${failures} TEST(S) GEFAALD`);
process.exit(failures === 0 ? 0 : 1);
