// Who is in the room, and how the host removes someone.
//
// The constitution (rule 7) requires that the host can kick a player, and that a
// session never shows real names. Both live here as pure functions so the web
// layer stays wiring: this module decides the labels and what a kick means, the
// DOM only shows the result.
//
// Pure: no DOM, no session import. The caller passes in the slots.

/** One line in the host's participant list. */
export interface ParticipantRow {
  slot: number;
  /** Dutch label for the player. Slot number only: no names, per rule 7. */
  label: string;
  /** What this player is doing, in the few words a player would use. */
  state: string;
  /** The host itself cannot be removed from its own room. */
  removable: boolean;
}

/** Host slot. The kernel's convention: host = 0, guests 1..15. */
export const HOST_SLOT = 0;

export function playerLabel(slot: number): string {
  return slot === HOST_SLOT ? 'Jij (host)' : `Speler ${slot}`;
}

/**
 * Rows for the host's list: itself first, then the guests by slot.
 *
 * Sorted deliberately. The guest map's order is an implementation detail of the
 * kernel; a list that reshuffles when someone leaves looks like a bug to the
 * person reading it.
 */
export function participantRows(guestSlots: readonly number[], room: string): ParticipantRow[] {
  const rows: ParticipantRow[] = [{
    slot: HOST_SLOT,
    label: playerLabel(HOST_SLOT),
    state: room ? `host van kamer ${room}` : 'host',
    removable: false,
  }];
  for (const slot of [...guestSlots].sort((a, b) => a - b)) {
    rows.push({ slot, label: playerLabel(slot), state: 'in de kamer', removable: true });
  }
  return rows;
}

/** Header line above the list, so an empty room still says something. */
export function participantsSummary(guestCount: number): string {
  if (guestCount === 0) return 'Nog niemand doet mee.';
  if (guestCount === 1) return 'Eén speler doet mee.';
  return `${guestCount} spelers doen mee.`;
}

/** What the host sees after removing someone. */
export function kickNotice(slot: number): string {
  return `${playerLabel(slot)} is verwijderd. Diegene kan niet opnieuw meedoen met dezelfde code.`;
}

/**
 * What the removed guest is told.
 *
 * Deliberately not "je bent weggevallen": that suggests waiting for a reconnect
 * that will never come, because the host refuses the token. A player should not
 * sit in front of a spinner that will not move.
 */
export function kickedNotice(): string {
  return 'De host heeft je uit de kamer verwijderd. Opnieuw meedoen met dezelfde code lukt niet; vraag de host om een nieuwe kamer.';
}
