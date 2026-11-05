// Plants: what a berry bush or a mushroom carries, by season (#36).
//
// Whether a plant is picked bare is world state (it travels and is saved), but
// how much it can carry is a rule of the season. That rule lives here, pure, so
// the sim and the HUD read the same numbers and a test can pin the seasons
// without building a world.
//
// Two plants, one list: `BushState.kind` says which (ADR 0010). A berry bush
// carries three berries from spring to autumn and nothing in winter; a mushroom
// only exists in autumn, with two caps.

import { PlantKind } from './state.ts';
import { Season, type WeatherState } from './weather.ts';

/** How many berries a bush can carry in its good seasons. */
export const BUSH_CAPACITY = 3;
/** How many mushrooms one spot carries in autumn. */
export const MUSHROOM_CAPACITY = 2;
/** In autumn the bushes are past their best: fewer berries before winter. */
export const AUTUMN_BUSH_CAPACITY = 2;
/** Hoeveel hout een boom oplevert (#74). */
export const TREE_WOOD = 3;
/** Hoe lang een zaailing nodig heeft om een boom te worden (#74), in ms. */
export const SAPLING_GROW_MS = 60_000;

/**
 * How much food this plant can carry right now, 0 when it is not in season.
 *
 * `kind` is the wire value from the state, not the renderer's look: the sim has
 * to know that a mushroom outside autumn cannot be eaten, otherwise a guest eats
 * from a plant that the host sees empty.
 */
export function plantCapacity(kind: number, w: WeatherState): number {
  // Bomen en zaailingen dragen geen bessen (#74).
  if (kind === PlantKind.TREE || kind === PlantKind.SAPLING) return 0;
  if (kind === PlantKind.MUSHROOM) {
    return w.season === Season.AUTUMN ? MUSHROOM_CAPACITY : 0;
  }
  if (w.season === Season.WINTER) return 0;
  if (w.season === Season.AUTUMN) return AUTUMN_BUSH_CAPACITY;
  return BUSH_CAPACITY;
}

/** Is there something to eat on this plant right now? */
export function isEdible(plant: { kind: number; berries: number }, w: WeatherState): boolean {
  if (plant.kind === PlantKind.TREE || plant.kind === PlantKind.SAPLING) return false;
  return plant.berries > 0 && plantCapacity(plant.kind, w) > 0;
}

/** What the HUD calls the food on this plant. */
export function plantExplanation(kind: number): string {
  if (kind === PlantKind.TREE) return 'boom: E hakt hem om met een bijl';
  if (kind === PlantKind.SAPLING) return 'zaailing: hij groeit tot een boom';
  return kind === PlantKind.MUSHROOM ? 'eten: paddenstoelen' : 'eten: bessen';
}

