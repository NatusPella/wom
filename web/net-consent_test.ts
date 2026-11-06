// The disclosure is only worth something if it stays true. Two things can drift:
// the text can stop naming the services the code actually uses, and the claim in
// the menu ("zonder server") can come back.
//
// This test reads the real sources, because the failure it guards against is
// exactly a comment and a `fetch`/`RTCPeerConnection` disagreeing.
//
// Run: node web/net-consent_test.ts

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  NET_CONSENT_KEY, STUN_HOSTS, clearNetConsent, grantNetConsent, hasNetConsent, netDisclosureText,
} from './net-consent.ts';

const here = dirname(fileURLToPath(import.meta.url));

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    get: (k: string) => map.get(k) ?? null,
    set: (k: string, v: string) => { map.set(k, v); },
    remove: (k: string) => { map.delete(k); },
  };
}

// ---- the disclosure says what actually happens ---------------------------

const text = netDisclosureText('macedonie');
check(text.includes('macedonie'), 'de melding noemt de kamer waarvoor je hem vraagt');
check(/openbare internetadres/i.test(text), 'de melding zegt dat je openbare adres wordt opgezocht');
check(/niets opgeslagen/i.test(text), 'de melding zegt dat er niets wordt opgeslagen');
check(/rechtstreeks tussen jullie twee/i.test(text), 'de melding zegt dat de inhoud rechtstreeks gaat');
check(/lokaal/i.test(text), 'de melding noemt de weg terug (lokaal spelen)');

// ---- the text names the services the adapter uses ------------------------

const rtcSource = readFileSync(join(here, 'webrtc-rtc.ts'), 'utf8');
const stunInCode = [...rtcSource.matchAll(/stun:([a-z0-9.-]+):\d+/gi)].map((m) => m[1]);
check(stunInCode.length > 0, `webrtc-rtc.ts gebruikt STUN (${stunInCode.join(', ')})`);
for (const host of stunInCode) {
  check(text.includes(host), `de melding noemt ${host}, dat de adapter echt gebruikt`);
}
for (const host of STUN_HOSTS) {
  check(stunInCode.includes(host), `${host} uit de melding wordt ook echt gebruikt`);
}
check(/peer connection|RTCPeerConnection/i.test(rtcSource), 'de adapter bouwt een peer connection');

// ---- the menu no longer claims there is no server ------------------------

const html = readFileSync(join(here, 'index.html'), 'utf8');
check(!/zonder server/i.test(html), 'de menu-tekst zegt nergens meer "zonder server"');
check(/stun\.l\.google\.com/i.test(html), 'het menu noemt de STUN-servers bij naam');

// ---- consent is a one-way door this session ------------------------------

const store = memoryStorage();
check(!hasNetConsent(store), 'zonder eerder akkoord is er geen toestemming');
grantNetConsent(store);
check(hasNetConsent(store), 'na akkoord is de toestemming onthouden');
check(store.get(NET_CONSENT_KEY) === '1', 'het akkoord staat onder zijn eigen sleutel');

// ---- de toestemming is herroepbaar (#97) --------------------------------

clearNetConsent(store);
check(!hasNetConsent(store), 'na vergeten vraagt het spel weer om toestemming');
check(store.get(NET_CONSENT_KEY) === null, 'en de sleutel is weg');
clearNetConsent(store);
check(true, 'twee keer vergeten is geen fout');

check(!hasNetConsent(null), 'zonder opslag is er geen toestemming (vraag opnieuw)');
const broken = {
  get() { throw new Error('private mode'); },
  set() { throw new Error('private mode'); },
  remove() { throw new Error('private mode'); },
};
check(!hasNetConsent(broken as any), 'als opslag gooit, vraagt de app opnieuw in plaats van te crashen');
grantNetConsent(broken as any);
check(true, 'akkoord geven crasht niet als opslag weigert');

if (failures) { console.error(`\n${failures} CONTROLE(S) MISLUKT`); process.exit(1); }
console.log('\nALLE NET-CONSENT-CONTROLES OK');
