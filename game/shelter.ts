// Beschutting (#40, #51): een dak of muren houden de regen en de wind tegen.
//
// Twee soorten beschutting, één regel:
//  - een **dak**: een blok minstens twee niveaus boven de voeten, in de cel waar
//    de speler staat (#51). Twee, want één niveau is een blok waar je hoofd in
//    zit; het dak moet boven je hoofd hangen.
//  - **muren**: buren met een stapel van twee blokken hoog (#40). Eén muur is de
//    helft (de regen komt nog van één kant), twee muren is vol.
//
// De regel is puur, zodat de sim en de HUD hetzelfde antwoord hebben en een gast
// hetzelfde uitrekent zonder extra bytes.

/** Hoeveel blokken hoog een muur moet zijn om te tellen (2 m). */
export const SHELTER_WALL_BLOCKS = 2;

/** Hoeveel niveaus boven de voeten een dak moet hangen (2 m: boven het hoofd). */
export const SHELTER_ROOF_LEVELS = 2;

/**
 * Hoe beschut een plek is, 0..1, uit de hoogte van de vier buren.
 *
 * Eén muur van twee blokken hoog is de helft (de regen komt nog van één kant),
 * twee muren is vol. Meer muren maken het niet beter: je kunt niet droger dan
 * droog.
 */
export function shelterFromWalls(wallHeights: ReadonlyArray<number>): number {
  let walls = 0;
  for (const height of wallHeights) {
    if (height >= SHELTER_WALL_BLOCKS) walls++;
  }
  return Math.min(1, walls * 0.5);
}

/** De HUD-woorden voor de beschutting, of null als er niets te melden is. */
export function shelterExplanation(factor: number): string | null {
  if (factor >= 1) return 'beschut: je blijft droog';
  if (factor > 0) return 'half beschut: één muur houdt de regen niet helemaal tegen';
  return null;
}

/**
 * Hangt er een dak boven de voeten (#51)? `levelsAboveFeet` zijn de niveaus van
 * de blokken in de cel van de speler; `feetLevel` is waar hij op staat.
 */
export function hasRoofAt(levelsAboveFeet: ReadonlyArray<number>, feetLevel: number): boolean {
  const roofLevel = feetLevel + SHELTER_ROOF_LEVELS;
  for (const by of levelsAboveFeet) {
    if (by >= roofLevel) return true;
  }
  return false;
}

/**
 * De ene beschuttingsfactor: een dak is vol, anders tellen de muren. Eén functie
 * voor sim, HUD en test, zodat "beschut" één betekenis heeft.
 */
export function shelterFactor(roof: boolean, wallHeights: ReadonlyArray<number>): number {
  if (roof) return 1;
  return shelterFromWalls(wallHeights);
}
