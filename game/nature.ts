// Utility AI for the animals. Every animal has needs (thirst, hunger, energy)
// and picks, at each decision moment, the action with the highest utility
// score. A need room maps a need level to a 0..1 utility with a curve, so an
// animal does not flip-flop: a mild thirst barely scores, a severe thirst
// dominates. Danger (a nearby player) is an emergency that overrides most
// needs but not all of them.
//
// Pure and deterministic: same state + same perception = same action. No THREE,
// no DOM, no Math.random, no clock (the caller passes time via dt).

/** What an animal is doing between decision moments. */
export const AnimalAction = {
  WANDER: 0,
  DRINK: 1,
  GRAZE: 2,
  FLEE: 3,
  REST: 4,
} as const;
export type AnimalAction = (typeof AnimalAction)[keyof typeof AnimalAction];

/** Need levels are 0 (sated) .. 1 (desperate). */
export interface Needs {
  thirst: number;
  hunger: number;
  /** 0 = exhausted, 1 = fully rested. Higher is better, unlike the others. */
  energy: number;
}

/** What an animal can see right now, in world units. */
export interface Perception {
  /** Distance to the nearest drinkable water, or Infinity. */
  waterDistance: number;
  /** Distance to the nearest berry bush with food, or Infinity. */
  foodDistance: number;
  /** Distance to the nearest threat (a player), or Infinity. */
  threatDistance: number;
}

/** Species parameters: how fast needs build up and how the curves bend. */
export interface Species {
  name: string;
  /** Thirst gained per second, in need units. */
  thirstRate: number;
  /** Hunger gained per second. */
  hungerRate: number;
  /** Energy regained per second while resting. */
  restRate: number;
  /** Energy spent per second while moving. */
  walkCost: number;
  /** Speed in metres per second when wandering, grazing or drinking. */
  walkSpeed: number;
  /** Speed in metres per second when fleeing. */
  fleeSpeed: number;
  /** Distance at which a threat counts. */
  alertRange: number;
  /** Seconds between two decisions. */
  decisionInterval: number;
}

export const SPECIES: Record<string, Species> = {
  hert: {
    name: 'hert', thirstRate: 0.011, hungerRate: 0.009, restRate: 0.10,
    walkCost: 0.006, walkSpeed: 1.9, fleeSpeed: 5.4, alertRange: 14,
    decisionInterval: 0.6,
  },
  konijn: {
    name: 'konijn', thirstRate: 0.016, hungerRate: 0.014, restRate: 0.14,
    walkCost: 0.010, walkSpeed: 2.5, fleeSpeed: 6.2, alertRange: 9,
    decisionInterval: 0.4,
  },
  geit: {
    name: 'geit', thirstRate: 0.010, hungerRate: 0.011, restRate: 0.09,
    walkCost: 0.005, walkSpeed: 1.7, fleeSpeed: 4.6, alertRange: 11,
    decisionInterval: 0.7,
  },
};

/**
 * A utility curve: 0 below `low`, ramping to 1 at `high`. Quadratic so mild
 * needs stay quiet and strong needs take over — the classic utility shape.
 */
export function needUtility(level: number, low: number, high: number): number {
  if (!Number.isFinite(level)) return 0;
  if (level <= low) return 0;
  if (level >= high) return 1;
  const t = (level - low) / (high - low);
  return t * t;
}

/** Closer is better: full utility at/inside `inside`, 0 at/beyond `outside`. */
export function proximityUtility(distance: number, inside: number, outside: number): number {
  if (!Number.isFinite(distance)) return 0;
  if (distance <= inside) return 1;
  if (distance >= outside) return 0;
  const t = (outside - distance) / (outside - inside);
  return t * t;
}

export interface Decision {
  action: AnimalAction;
  /** The utility of the winning action (useful for debugging and tests). */
  score: number;
  /** Every candidate score, in a fixed order, for inspection. */
  scores: Record<string, number>;
}

/**
 * Score every action and return the winner. Ties go to the earlier action in
 * the fixed order below, which makes the outcome reproducible.
 */
export function decideAction(needs: Needs, perception: Perception, species: Species): Decision {
  const thirst = clamp01(needs.thirst);
  const hunger = clamp01(needs.hunger);
  const energy = clamp01(needs.energy);

  const danger = proximityUtility(perception.threatDistance, species.alertRange * 0.35, species.alertRange);

  const scores: Record<string, number> = {
    // Danger dominates: a scared animal gets away first and only drinks or
    // grazes once the threat is gone, so it never walks into the player to eat.
    flee: danger * 3,
    // Drinking needs water within reach; a thirsty animal prefers the closest
    // water because the payoff is higher the sooner it arrives.
    drink: needUtility(thirst, 0.3, 0.85) * (0.55 + 0.45 * proximityUtility(perception.waterDistance, 4, 34)) * (1 - danger),
    // Grazing needs a bush with food within reach.
    graze: needUtility(hunger, 0.3, 0.85) * (0.55 + 0.45 * proximityUtility(perception.foodDistance, 4, 34)) * (1 - danger * 0.8),
    // Resting matters only when the animal is tired and not in danger.
    rest: needUtility(1 - energy, 0.35, 0.9) * (1 - danger) * 0.7,
    // Wandering is the baseline: never zero, so an idle animal still moves.
    wander: 0.05 + (1 - danger) * 0.05,
  };

  const order: AnimalAction[] = [
    AnimalAction.FLEE,
    AnimalAction.DRINK,
    AnimalAction.GRAZE,
    AnimalAction.REST,
    AnimalAction.WANDER,
  ];
  const names = ['flee', 'drink', 'graze', 'rest', 'wander'];

  let best = 0;
  let bestScore = -1;
  for (let i = 0; i < order.length; i++) {
    if (scores[names[i]] > bestScore) {
      bestScore = scores[names[i]];
      best = i;
    }
  }

  return { action: order[best], score: bestScore, scores };
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}
