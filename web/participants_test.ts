// The host's participant list has one job that matters: the host can remove
// someone, and cannot remove itself. The labels carry no names (constitution
// rule 7), so this also guards against a friendly-looking "naam" creeping in.
//
// Run: node web/participants_test.ts

import {
  HOST_SLOT, kickedNotice, kickNotice, participantRows, participantsSummary, playerLabel,
} from './participants.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

// ---- labels carry no names ----------------------------------------------

check(playerLabel(HOST_SLOT) === 'Jij (host)', `host heet "Jij (host)" (${playerLabel(HOST_SLOT)})`);
check(playerLabel(3) === 'Speler 3', `gast heet "Speler 3" (${playerLabel(3)})`);
for (const slot of [HOST_SLOT, 1, 15]) {
  check(/^[A-Za-z ()\d]+$/.test(playerLabel(slot)), `label ${slot} is gewoon tekst zonder rare tekens`);
}

// ---- the host is first and not removable --------------------------------

const rows = participantRows([3, 1, 2], 'macedonie');
check(rows.length === 4, `één host plus drie gasten (${rows.length})`);
check(rows[0].slot === HOST_SLOT, 'de host staat bovenaan');
check(!rows[0].removable, 'de host kan zichzelf niet verwijderen');
check(rows[0].state.includes('macedonie'), 'de hostregel noemt de kamer');
const guestSlots = rows.slice(1).map((r) => r.slot);
check(guestSlots.join(',') === '1,2,3', `gasten gesorteerd op slot (${guestSlots.join(',')})`);
check(rows.slice(1).every((r) => r.removable), 'elke gast is verwijderbaar');

// A room with nobody in it still renders: the host is a participant.
const alone = participantRows([], 'stil');
check(alone.length === 1, 'een lege kamer toont alleen de host');
check(alone[0].removable === false, 'en die is niet verwijderbaar');

// ---- the summary reads like a person wrote it ---------------------------

check(participantsSummary(0) === 'Nog niemand doet mee.', `leeg: ${participantsSummary(0)}`);
check(participantsSummary(1) === 'Eén speler doet mee.', `één: ${participantsSummary(1)}`);
check(participantsSummary(4) === '4 spelers doen mee.', `vier: ${participantsSummary(4)}`);
check(!/\d+ spelers doet/.test(participantsSummary(4)), 'geen enkelvoud bij meervoud');

// ---- a kick is final, and says so on both sides -------------------------

const hostText = kickNotice(2);
check(hostText.includes('Speler 2'), `host ziet wie er weg is (${hostText})`);
check(/niet opnieuw/i.test(hostText), 'de host weet dat terugkomen niet lukt');

const guestText = kickedNotice();
check(/verwijderd/i.test(guestText), 'de gast leest dat hij verwijderd is');
check(!/weggevallen/i.test(guestText), 'de gast denkt niet dat hij moet wachten op herverbinden');
check(/nieuwe kamer/i.test(guestText), 'de gast weet wat hij moet vragen');
for (const text of [hostText, guestText]) {
  check(!/\bnaam\b/i.test(text), 'geen vraag om een naam');
}

if (failures) { console.error(`\n${failures} CONTROLE(S) MISLUKT`); process.exit(1); }
console.log('\nALLE DEELNEMER-CONTROLES OK');
