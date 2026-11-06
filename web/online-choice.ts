// De eerste-startvraag "Meedoen met andere spelers?" (#98).
//
// De keuze is lokaal en persoonlijk: hij bepaalt of de Samen-spelen-knoppen in
// het menu aan staan, niet of het spel überhaupt mag verbinden. De toestemming
// voor het opzoeken van je adres blijft een eigen vraag (#97); dit is de vraag
// *of* je wilt meedoen, die vraagt het spel één keer bij de eerste start.
//
// Puur: geen DOM, geen window. De caller geeft zijn opslag mee, zodat dit met de
// browser-adapter en in tests werkt.

import type { Storage } from '../engine/save.ts';

/** Waar de keuze van dit apparaat wordt onthouden. */
export const ONLINE_CHOICE_KEY = 'wom-online-choice-v1';

export type OnlineChoice = 'meedoen' | 'alleen';

/** De eerder gemaakte keuze, of null als de eerste start nog moet vragen. */
export function loadOnlineChoice(storage: Storage | null): OnlineChoice | null {
  try {
    const value = storage?.get(ONLINE_CHOICE_KEY);
    return value === 'meedoen' || value === 'alleen' ? value : null;
  } catch {
    // Zonder opslag vraagt het spel het elke start opnieuw; dat is de veilige
    // kant: niemand wordt stil als "meedoen" behandeld.
    return null;
  }
}

/** Onthoud de keuze van dit apparaat. */
export function saveOnlineChoice(storage: Storage | null, choice: OnlineChoice): void {
  try {
    storage?.set(ONLINE_CHOICE_KEY, choice);
  } catch {
    // Niets op te slaan: de keuze geldt dan alleen voor deze pagina-load.
  }
}

/**
 * Mag het menu de Samen-spelen-knoppen aanbieden? Alleen na een expliciet
 * "meedoen" (#154): een niet-beantwoorde of weggeklikte vraag is geen ja.
 */
export function onlineAllowed(choice: OnlineChoice | null): boolean {
  return choice === 'meedoen';
}
