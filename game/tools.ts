// Gereedschap: de bijl (#38) en de pikhouweel met slijtage (#69).
//
// Gereedschap is spelerstoestand (ADR 0011): één byte voor de soort en één byte
// voor de resterende duurzaamheid, dus hij reist mee in de snapshot en de save
// en een gast gebruikt zijn eigen gereedschap. Deze module is de ene plek met de
// getallen: de sim en de HUD lezen dezelfde functies, zodat de HUD nooit een
// andere regel belooft dan de sim uitvoert.

import { WOOD_PER_PICKUP } from './fire.ts';

/**
 * Wire-waarden van het gereedschap. `NONE` moet nul blijven: een save van vóór
 * #38 leest als "geen gereedschap".
 */
export const Tool = {
  NONE: 0,
  AXE: 1,
  PICK: 2,
} as const;
export type Tool = (typeof Tool)[keyof typeof Tool];

/** Hout om een bijl of een pikhouweel te maken. */
export const AXE_WOOD_COST = 2;
export const PICK_WOOD_COST = 2;

/** Hout dat een kale struik met een bijl oplevert (zonder bijl is het één). */
export const AXE_WOOD_PER_PICKUP = 3;

/** Hoeveel handelingen een vers gereedschap meegaat (#69). */
export const TOOL_USES = 24;

/** Vanaf hoeveel resterende gebruiken de HUD waarschuwt dat het bijna op is. */
export const TOOL_WEAR_WARNING = 4;

export function hasAxe(tool: number): boolean {
  return tool === Tool.AXE;
}

export function hasPick(tool: number): boolean {
  return tool === Tool.PICK;
}

/** Kan deze speler nu een bijl maken? */
export function canCraftAxe(tool: number, wood: number): boolean {
  return tool === Tool.NONE && wood >= AXE_WOOD_COST;
}

/**
 * Kan deze speler nu een pikhouweel maken (#69)? Pas als hij een bijl heeft:
 * eerst hout, dan steen. Zo blijft de keten één richting op lopen.
 */
export function canCraftPick(tool: number, wood: number): boolean {
  return tool === Tool.AXE && wood >= PICK_WOOD_COST;
}

/** Hoeveel hout één struik oplevert met dit gereedschap. */
export function woodPerPickup(tool: number): number {
  return hasAxe(tool) ? AXE_WOOD_PER_PICKUP : WOOD_PER_PICKUP;
}

/** Verbruikt een handeling één gebruik van het gereedschap? */
export function usesToolForPickup(tool: number): boolean {
  return hasAxe(tool);
}

/** Mag dit gereedschap een blok van deze soort breken (#69)? */
export function canBreakKind(tool: number, kind: number): boolean {
  // Steen (1) vraagt een pikhouweel; hout en klei breek je met de hand.
  return kind !== 1 || hasPick(tool);
}

/** Na één gebruik: hoeveel duurzaamheid blijft er over? */
export function wearDown(tool: number, usesLeft: number): number {
  if (tool === Tool.NONE) return 0;
  return Math.max(0, usesLeft - 1);
}

/** Is het gereedschap na dit gebruik op? */
export function isBroken(tool: number, usesLeft: number): boolean {
  return tool !== Tool.NONE && usesLeft <= 0;
}

/**
 * De HUD-hint over gereedschap, of null als er niets te zeggen is.
 *
 * Alleen als er iets te maken valt of als het gereedschap bijna op is: wie een
 * verse bijl heeft hoeft elke frame geen herinnering.
 */
export function toolExplanation(tool: number, wood: number, usesLeft: number = TOOL_USES): string | null {
  if (tool === Tool.NONE) {
    // #159: geen hardcoded toets hier: craften is herbindbaar, dus de hint
    // noemt de actie en laat de toets aan het menu en de promptlaag.
    if (canCraftAxe(tool, wood)) return 'bijl: maak er een van twee hout';
    return null;
  }
  if (usesLeft <= TOOL_WEAR_WARNING) {
    const name = tool === Tool.PICK ? 'pikhouweel' : 'bijl';
    return `${name}: nog ${usesLeft} gebruiken, daarna breekt hij`;
  }
  if (canCraftPick(tool, wood)) return 'pikhouweel: maak er een van twee hout';
  return null;
}

/** Naam van het gereedschap, voor de HUD en de hotbar. */
export function toolName(tool: number): string {
  if (tool === Tool.AXE) return 'bijl';
  if (tool === Tool.PICK) return 'pikhouweel';
  return 'geen gereedschap';
}
