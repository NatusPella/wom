// Gereedschap: de bijl (#38). Pure regels voor het maken en het hout hakken.
//
// De bijl is spelerstoestand (één byte, ADR 0011), dus hij reist mee in de
// snapshot en de save en een gast gebruikt zijn eigen bijl. Deze module is de
// ene plek met de getallen: de sim en de HUD lezen dezelfde functies, zodat de
// HUD nooit een andere regel belooft dan de sim uitvoert.

import { WOOD_PER_PICKUP } from './fire.ts';

/**
 * Wire-waarden van het gereedschap. `NONE` moet nul blijven: een save van vóór
 * #38 leest als "geen gereedschap".
 */
export const Tool = {
  NONE: 0,
  AXE: 1,
} as const;
export type Tool = (typeof Tool)[keyof typeof Tool];

/** Hout om een bijl te maken. */
export const AXE_WOOD_COST = 2;

/** Hout dat een kale struik met een bijl oplevert (zonder bijl is het één). */
export const AXE_WOOD_PER_PICKUP = 3;

export function hasAxe(tool: number): boolean {
  return tool === Tool.AXE;
}

/** Kan deze speler nu een bijl maken? */
export function canCraftAxe(tool: number, wood: number): boolean {
  return !hasAxe(tool) && wood >= AXE_WOOD_COST;
}

/** Hoeveel hout één struik oplevert met dit gereedschap. */
export function woodPerPickup(tool: number): number {
  return hasAxe(tool) ? AXE_WOOD_PER_PICKUP : WOOD_PER_PICKUP;
}

/**
 * De HUD-hint over gereedschap, of null als er niets te zeggen is.
 *
 * Alleen als de bijl nog gemaakt kan worden: wie hem al heeft hoeft elke frame
 * herinnerd te worden aan wat hij bezit, en zonder genoeg hout is er geen
 * handeling om aan te kondigen.
 */
export function toolExplanation(tool: number, wood: number): string | null {
  if (canCraftAxe(tool, wood)) return 'bijl: C maakt er een van twee hout';
  return null;
}
