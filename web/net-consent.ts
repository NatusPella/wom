// Consent for the only traffic in this game that leaves the player's machine.
//
// "Samen spelen over het internet" needs a public address to meet, and this game
// asks two public STUN servers for one (`web/webrtc-rtc.ts`). That is allowed by
// the constitution (rule 3 names public STUN explicitly) but only *with* a
// consent message to the player — and the menu used to claim the opposite: it
// said "zonder server" while every session contacted Google.
//
// So the text lives here, next to the check, so the copy cannot quietly drift
// away from what the code does: `net-consent_test.ts` reads both this file and
// `webrtc-rtc.ts` and fails if one changes without the other.
//
// Pure: no DOM, no navigator. The caller passes its storage (the engine's
// `Storage`, so this works with the browser adapter and in tests alike).

import type { Storage } from '../engine/save.ts';

/** Where the consent is remembered, per device (#97). */
export const NET_CONSENT_KEY = 'wom-net-consent-v1';

/** Names of the services a peer connection may contact, for the disclosure. */
export const STUN_HOSTS: readonly string[] = ['stun.l.google.com', 'stun1.l.google.com'];

/**
 * What the player is told before the first peer connection exists.
 *
 * Deliberately concrete: which service, what it learns (a public address), what
 * it does not (no account, no content, nothing stored), and the way out.
 */
export function netDisclosureText(room: string): string {
  const hosts = STUN_HOSTS.join(' en ');
  return (
    `Voor kamer "${room}" zoeken we je openbare internetadres op via ${hosts}. ` +
    'Dat adres gaat naar die twee servers en naar je medespeler; er is geen ' +
    'account, er wordt niets opgeslagen en de inhoud van het spel gaat ' +
    'versleuteld rechtstreeks tussen jullie twee. Zonder dit kunnen twee ' +
    'browsers elkaar op het internet niet vinden. Wil je dit niet, speel dan ' +
    'lokaal: dat werkt met twee tabbladen in dezelfde browser, zonder iets naar ' +
    'buiten te sturen.'
  );
}

/** True when the player already agreed this session. */
export function hasNetConsent(storage: Storage | null): boolean {
  try {
    return storage?.get(NET_CONSENT_KEY) === '1';
  } catch {
    // Private mode can throw on access. Treating that as "no consent" means the
    // player is asked again, which is the safe direction to fail in.
    return false;
  }
}

export function grantNetConsent(storage: Storage | null): void {
  try {
    storage?.set(NET_CONSENT_KEY, '1');
  } catch {
    // Storage unavailable: consent then lasts only for this page load, which
    // still beats not asking.
  }
}

/**
 * Vergeet de toestemming van dit apparaat (#97): de volgende keer vraagt het
 * spel weer. Dit is de herroepbare kant van "niet meer vragen op dit apparaat".
 */
export function clearNetConsent(storage: Storage | null): void {
  try {
    storage?.remove(NET_CONSENT_KEY);
  } catch {
    // Zonder opslag is er ook niets te vergeten.
  }
}
