// Bouwen: blokken op het terrein-raster (#39). Pure regels.
//
// Een blok staat op een cel van het terrein (1 m), op een stapel boven de grond.
// Deze module heeft de getallen en de cel-rekenkunde; de sim en de HUD lezen
// dezelfde functies, zodat "de knop doet niets" altijd dezelfde reden heeft.

import { TERRAIN_CELLS } from './terrain-data.ts';

/** Hout per blok: bouwen is een besteding, geen onbeperkte editor. */
export const BLOCK_COST = 1;
/** Hoe hoog je op één cel kunt stapelen. */
export const MAX_BLOCKS_PER_CELL = 8;
/** Het enige bloktype; materiaalsoorten zijn een eigen werkitem. */
export const BLOCK_KIND_WOOD = 0;
/** Hoe ver voor de speler een blok komt te staan, in cm. */
export const PLACE_REACH_CM = 150;

/** Vanaf deze kijkhoek (centiradialen, ~23 graden omhoog) plaats je een dak (#51). */
export const ROOF_PITCH_CM = 40;

/** Kijkt de speler ver genoeg omhoog om een dak te plaatsen? */
export function isLookingUp(pitchCentis: number): boolean {
  return pitchCentis >= ROOF_PITCH_CM;
}

/** Hoeveel hoger de grond mag zijn om er nog op te stappen (iets meer dan 1 m). */
export const MAX_STEP_UP_M = 1.05;

/**
 * Mag de speler van `fromGround` naar `toGround` lopen (#52)?
 *
 * Eén blok opstappen mag (de grond wordt 1 m hoger), een muur van twee blokken
 * niet. De marge van 0,05 m is er voor het raster: de hoogtes zijn integers, dus
 * zonder marge zou een stap van precies 1 m op het randje vallen.
 */
export function canStepUp(fromGround: number, toGround: number): boolean {
  return toGround - fromGround <= MAX_STEP_UP_M;
}

/** Een cel op het terrein-raster. */
export interface Cell {
  bx: number;
  bz: number;
}

/** De cel onder een positie in centimeters, geklemd binnen de wereld. */
export function cellOf(xCm: number, zCm: number): Cell {
  const bx = Math.min(TERRAIN_CELLS - 1, Math.max(0, Math.floor(xCm / 100)));
  const bz = Math.min(TERRAIN_CELLS - 1, Math.max(0, Math.floor(zCm / 100)));
  return { bx, bz };
}

/**
 * De cel waar de speler naartoe kijkt: 1,5 m vooruit, met dezelfde hoek als het
 * lopen (`-sin`/`-cos`, zie `stepPlayer`). Zo staat het blok waar je het verwacht.
 */
export function targetCell(xCm: number, zCm: number, yawCentis: number): Cell {
  const yaw = yawCentis / 100;
  return cellOf(xCm - Math.sin(yaw) * PLACE_REACH_CM, zCm - Math.cos(yaw) * PLACE_REACH_CM);
}

/** Kan er op dit niveau nog een blok bij, met dit hout? */
export function canPlaceBlock(wood: number, level: number, cost: number = BLOCK_COST): boolean {
  return wood >= cost && level < MAX_BLOCKS_PER_CELL;
}

/** De HUD-hint voor bouwen, of null als er niets te bouwen valt. */
export function blockExplanation(wood: number): string | null {
  if (wood < BLOCK_COST) return null;
  return 'bouw: Z plaatst een blok, X breekt het';
}

