// Hostwissel-verkiezing en -aankondiging (#101). Run: node web/host-migration_test.ts
//
// De verkiezing moet op elke gast hetzelfde uitkomen, anders worden twee gasten
// tegelijk host. Deze test pint dat: het laagste gastslot wint, slot 0 (de oude
// host) doet niet mee, en een gast die geen kandidaat is verliest.

import { HOST_LOST_MS, announceTakeover, electHost, watchTakeover } from './host-migration.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

const slots = [0, 1, 3, 2];
check(electHost(slots, 1), 'het laagste gastslot wordt host');
check(!electHost(slots, 2), 'een hoger gastslot niet');
check(!electHost(slots, 3), 'en het hoogste zeker niet');
check(!electHost(slots, 0), 'slot 0 (de oude host) is geen kandidaat');
check(!electHost([0], 1), 'zonder gasten is er niemand');
check(electHost([1], 1), 'met één gast is die het');
check(electHost([5, 4], 4), 'ook als de laagste niet 1 is');
check(!electHost([], 1), 'een lege lijst levert geen host');
check(HOST_LOST_MS > 0 && HOST_LOST_MS <= 5000, `de time-out is kort maar niet instant (${HOST_LOST_MS} ms)`);

// Aankondigen en ontvangen op dezelfde kamer (BroadcastChannel in Node).
const received: number[] = [];
const stop = watchTakeover('testkamer', (from) => received.push(from));
announceTakeover('testkamer', 2);
announceTakeover('andere-kamer', 3);
await new Promise((resolve) => setTimeout(resolve, 50));
stop();
check(received.length === 1 && received[0] === 2, 'de aankondiging komt aan op dezelfde kamer');
check(!received.includes(3), 'en niet op een andere kamer');
announceTakeover('testkamer', 4);
check(received.length === 1, 'na opruimen komt er niets meer binnen');

if (failures) { console.error(`\n${failures} CONTROLE(S) MISLUKT`); process.exit(1); }
console.log('\nALLE HOSTWISSEL-CONTROLES OK');
