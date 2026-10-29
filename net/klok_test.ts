// Tests for klok.ts. Run with: node net/klok_test.ts
import { Clock } from './klok.ts';
import { decode, MsgType } from './protocol.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

{
  const c = new Clock();
  const p = c.maybePing(0);
  check(p !== null && decode(p)!.type === MsgType.PING, 'PING verstuurd op t=0');
  c.onPong(0.3);
  check(Math.abs(c.rttMs - 0.3) < 1e-9, 'rtt = 0.3 na PONG');
  check(c.maybePing(0.5) === null, 'geen PING binnen het interval');
  check(c.maybePing(1.1) !== null, 'wel PING na het interval');
}

console.log(failures === 0 ? 'ALLE TESTS OK' : `${failures} TEST(S) GEFAALD`);
process.exit(failures === 0 ? 0 : 1);
