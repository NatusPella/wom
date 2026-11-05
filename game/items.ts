// Items en de hotbar (#70) en de materiaalsoorten (#66).
//
// De hotbar is een vaste lijst vakken: drie bloksoorten en de bijl. Welk vak
// gekozen is, is spelerstoestand (`PlayerState.hotbar`); de inhoud van de vakken
// is een ontwerpconstante. Zo is de keuze één byte op de draad en hoeft de gast
// geen inventaris te synchroniseren die hij toch niet kan veranderen.
//
// De kosten en de bloksoort per vak staan hier, niet in de sim: de sim voert de
// regel uit, de HUD leest hem.

/** De bloksoorten die een vak kan plaatsen (#66). */
export const BlockKind = {
  WOOD: 0,
  STONE: 1,
  CLAY: 2,
} as const;
export type BlockKind = (typeof BlockKind)[keyof typeof BlockKind];

/** Wat een vak bevat. `blockKind` is -1 voor gereedschap (niets te plaatsen). */
export interface HotbarSlot {
  label: string;
  blockKind: number;
  /** Hout per blok; 0 voor gereedschap. */
  cost: number;
}

/** De vaste hotbar: hout, steen, klei, bijl. */
export const HOTBAR: ReadonlyArray<HotbarSlot> = [
  { label: 'hout', blockKind: BlockKind.WOOD, cost: 1 },
  { label: 'steen', blockKind: BlockKind.STONE, cost: 2 },
  { label: 'klei', blockKind: BlockKind.CLAY, cost: 1 },
  { label: 'gereedschap', blockKind: -1, cost: 0 },
];

export const HOTBAR_SLOTS = HOTBAR.length;

/** Het vak, geklemd binnen de hotbar (een gast kan een rommelig slot sturen). */
export function slotAt(index: number): HotbarSlot {
  const safe = Math.max(0, Math.min(HOTBAR_SLOTS - 1, Math.trunc(index)));
  return HOTBAR[safe];
}

/** Is dit vak een blok (en dus plaatsbaar)? */
export function isBlockSlot(index: number): boolean {
  return slotAt(index).blockKind >= 0;
}

/** Welke bloksoort dit vak plaatst; -1 voor gereedschap. */
export function blockKindForSlot(index: number): number {
  return slotAt(index).blockKind;
}

/** Hoeveel hout een blok uit dit vak kost. */
export function blockCostForSlot(index: number): number {
  return slotAt(index).cost;
}

/**
 * De hotbar als HUD-regel, met het actieve vak tussen blokhaken:
 * `[hout] steen klei bijl`.
 */
export function hotbarLine(index: number): string {
  const active = Math.max(0, Math.min(HOTBAR_SLOTS - 1, Math.trunc(index)));
  return HOTBAR.map((slot, i) => (i === active ? `[${slot.label}]` : slot.label)).join(' ');
}

