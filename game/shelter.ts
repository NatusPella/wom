// Beschutting (#40): een muur houdt de regen en de wind tegen.
//
// Door het blokmodel (#39, ADR 0012) stapelen blokken vanaf de grond: er is geen
// zwevend dak om onder te staan. "Beschut" betekent hier dus een muur naast de
// speler - een hoek van twee muren is volledige beschutting, één muur de helft.
// De regel is puur, zodat de sim en de HUD hetzelfde antwoord hebben.

/** Hoeveel blokken hoog een muur moet zijn om te tellen (2 m). */
export const SHELTER_WALL_BLOCKS = 2;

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
