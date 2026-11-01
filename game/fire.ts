// Fires: the rule, not the drawing (#28).
//
// A fire is world state because it stands somewhere: a guest has to see the
// same fire, at the same spot, burning for the same time. What a fire *looks*
// like is the renderer's business (ADR 0005); what it *does* is here, and it is
// pure so the sim and the HUD read the same numbers.
//
// Kept out of game/sim.ts for the same reason `slipperiness` lives in
// game/weather.ts: a rule that is only reachable through a whole simulated
// world is a rule nobody tests on its own.

/** How long one fire burns, in milliseconds. Five minutes: long enough to matter. */
export const FIRE_BURN_MS = 5 * 60 * 1000;

/** How close (cm) a player has to be to feel the heat. Three metres. */
export const FIRE_WARMTH_CM = 300;

/** Hout per vuur: one fire costs this much wood. */
export const FIRE_WOOD_COST = 2;

/** How much wood one bundle from a bush gives. */
export const WOOD_PER_PICKUP = 1;

/** A player can carry this much wood, so the field stays a single byte. */
export const WOOD_MAX = 255;

/**
 * Is this fire still burning?
 *
 * `remainingMs` counts down; zero means out. A separate function rather than
 * `remainingMs > 0` at every call site, so "a fire that is out" has one meaning
 * in the sim, in the renderer and in the tests.
 */
export function isBurning(remainingMs: number): boolean {
  return remainingMs > 0;
}

/** Can the player light a fire with what he is carrying? */
export function canLightFire(wood: number): boolean {
  return wood >= FIRE_WOOD_COST;
}

/**
 * Does a fire at (fx, fz) warm a player at (px, pz)?
 *
 * Squared distance, no square root: the comparison is the whole question and a
 * root would only cost time and add a rounding difference between host and
 * guest.
 */
export function warms(fx: number, fz: number, px: number, pz: number): boolean {
  const dx = fx - px;
  const dz = fz - pz;
  return dx * dx + dz * dz <= FIRE_WARMTH_CM * FIRE_WARMTH_CM;
}

/**
 * How much wetness a fire takes off per step.
 *
 * Not a divisor on the open-air rate: that rate is an integer number of steps
 * per unit (2..6), and dividing it would round to "one step" in every season,
 * which would make the constant a lie. Two units a step dries a soaked player in
 * under twenty seconds, which is the "sit by the fire and recover" beat this is
 * for. Only a fire is this fast; the sky never is.
 */
export const FIRE_DRY_UNITS = 2;

/**
 * The nearest burning fire within reach of a position, or null.
 *
 * Deterministic tie-break: the lower id wins, so two clients always point at the
 * same fire even when two are exactly the same distance away.
 */
export function nearestBurning(
  fires: ReadonlyArray<{ id: number; x: number; z: number; remainingMs: number }>,
  x: number,
  z: number,
): { id: number; x: number; z: number; remainingMs: number } | null {
  let best: { id: number; x: number; z: number; remainingMs: number } | null = null;
  let bestDistance = Infinity;
  for (const fire of fires) {
    if (!isBurning(fire.remainingMs)) continue;
    if (!warms(fire.x, fire.z, x, z)) continue;
    const dx = fire.x - x;
    const dz = fire.z - z;
    const distance = dx * dx + dz * dz;
    if (distance < bestDistance || (distance === bestDistance && best !== null && fire.id < best.id)) {
      best = fire;
      bestDistance = distance;
    }
  }
  return best;
}

/** What the fire is doing, in the player's words. */
export function fireExplanation(wood: number, nearFire: boolean, burning: boolean): string | null {
  if (nearFire && burning) return 'vuur: je droogt op';
  if (wood >= FIRE_WOOD_COST) return 'hout: je kunt een vuur aanleggen';
  if (wood > 0) return 'hout: nog te weinig voor een vuur';
  return null;
}
