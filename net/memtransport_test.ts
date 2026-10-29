// Tests for memtransport.ts. Run with: node net/memtransport_test.ts
import { createLink, makeRng } from './memtransport.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

// 1. makeRng is deterministic
const seq1 = [makeRng(42)(), makeRng(42)(), makeRng(42)()];
const seq2 = [makeRng(42)(), makeRng(42)(), makeRng(42)()];
check(seq1.every((v, i) => v === seq2[i]), 'makeRng(seed) is deterministisch');

// 2. delivery after latency
{
  const link = createLink({ latency: 0.1 });
  const received: Uint8Array[] = [];
  link.b.onmessage = (b) => received.push(b);
  check(link.a.send(new Uint8Array([1, 2, 3])), 'send retourneert true bij open link');
  check(received.length === 0, 'nog niet afgeleverd vóór advance');
  link.advance(0.05);
  check(received.length === 0, 'nog niet afgeleverd vóór latency verstreken');
  link.advance(0.06);
  check(received.length === 1 && received[0][0] === 1 && received[0][2] === 3, 'afgeleverd na latency, bytes intact');
}

// 3. loss is deterministic for the same seed
{
  function sendAndCount(seed: number, n: number) {
    const l = createLink({ loss: 0.5, seed });
    const got: Uint8Array[] = [];
    l.b.onmessage = (b) => got.push(b);
    for (let i = 0; i < n; i++) l.a.send(new Uint8Array([i]));
    l.advance(100);
    return got.length;
  }
  const n = 200;
  check(sendAndCount(7, n) === sendAndCount(7, n), 'loss is deterministisch bij dezelfde seed');
  check(sendAndCount(7, n) < n, 'er is daadwerkelijk verlies bij loss=0.5');
}

// 4. close -> isOpen false, onstate closed, send false
{
  const link = createLink();
  let closed: boolean = false;
  link.a.onstate = (s) => { if (s === 'closed') closed = true; };
  link.a.close();
  check(link.a.isOpen() === false, 'isOpen false na close');
  check(closed, 'onstate("closed") gevuurd');
  check(link.a.send(new Uint8Array([1])) === false, 'send retourneert false na close');
}

console.log(failures === 0 ? 'ALLE TESTS OK' : `${failures} TEST(S) GEFAALD`);
process.exit(failures === 0 ? 0 : 1);
