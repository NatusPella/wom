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
  /** Rooting for food in the ground (#35). */
  WROET: 5,
  /** Waiting at the water's edge (#35). */
  WAK: 6,
  /** Flying above the ground (#71). */
  FLY: 7,
  /** Hunting another animal (#72). */
  HUNT: 8,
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
  /** Distance to the nearest threat (a player or a predator), or Infinity. */
  threatDistance: number;
  /** Distance to the nearest prey (for a predator), or Infinity. */
  preyDistance?: number;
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
  /**
   * Roots for food in the ground instead of only at a bush (#35). A boar that
   * cannot find a bush eats where it stands; a deer has to walk.
   */
  root?: boolean;
  /**
   * Waits at the water's edge when nothing is urgent (#35). A heron stands
   * still, recovers energy and lets its large alert range do the watching.
   */
  wade?: boolean;
  /**
   * Vliegt boven de grond (#71). Een vogel kiest FLY als standaardactie en
   * zakt naar de grond voor drinken, grazen en rusten.
   */
  canFly?: boolean;
  /** Jaagt op andere dieren (#72). */
  predator?: boolean;
  /** Afstand waarop een roofdier een prooi ziet, in meters. */
  huntRange?: number;
  /** Snelheid van de jacht in m/s. */
  huntSpeed?: number;
  /** Vliegsnelheid in m/s; alleen voor soorten met canFly. */
  flySpeed?: number;
  /** Kruishoogte boven de grond in meters; alleen voor soorten met canFly. */
  cruiseHeight?: number;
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
  everzwijn: {
    name: 'everzwijn', thirstRate: 0.012, hungerRate: 0.013, restRate: 0.11,
    walkCost: 0.008, walkSpeed: 1.5, fleeSpeed: 4.1, alertRange: 8,
    decisionInterval: 0.8, root: true,
  },
  wolf: {
    name: 'wolf', thirstRate: 0.012, hungerRate: 0.015, restRate: 0.11,
    walkCost: 0.008, walkSpeed: 1.8, fleeSpeed: 5.0, alertRange: 15,
    decisionInterval: 0.6, predator: true, huntRange: 16, huntSpeed: 9.0,
  },
  vogel: {
    name: 'vogel', thirstRate: 0.010, hungerRate: 0.012, restRate: 0.13,
    walkCost: 0.005, walkSpeed: 1.2, fleeSpeed: 6.5, alertRange: 18,
    decisionInterval: 0.5, canFly: true, flySpeed: 3.2, cruiseHeight: 6,
  },
  reiger: {
    name: 'reiger', thirstRate: 0.018, hungerRate: 0.010, restRate: 0.12,
    walkCost: 0.007, walkSpeed: 2.1, fleeSpeed: 7.0, alertRange: 16,
    decisionInterval: 0.5, wade: true,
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
    // Een roofdier vlucht niet van een speler: dat is zijn prooi (#73).
    flee: species.predator ? danger * 0.2 : danger * 3,
    // Drinking needs water within reach; a thirsty animal prefers the closest
    // water because the payoff is higher the sooner it arrives.
    drink: needUtility(thirst, 0.3, 0.85) * (0.55 + 0.45 * proximityUtility(perception.waterDistance, 4, 34)) * (1 - danger),
    // Grazing needs a bush with food within reach.
    graze: needUtility(hunger, 0.3, 0.85) * (0.55 + 0.45 * proximityUtility(perception.foodDistance, 4, 34)) * (1 - danger * 0.8),
    // Rooting is grazing without the bush (#35): the ground always has something.
    // Slightly below a bush within reach, clearly above the long walk to one.
    wroet: species.root ? needUtility(hunger, 0.25, 0.85) * 0.85 * (1 - danger) : 0,
    // A heron waits at the water when no need is pressing (#35). Flat score, and
    // below every real need: standing still is the default, not a priority.
    wak: species.wade
      ? proximityUtility(perception.waterDistance, 2, 8) * 0.45 * (1 - danger)
      : 0,
    // Jagen (#72): een roofdier met een prooi in zicht kiest de jacht, en wint
    // van honger en dorst zolang er iets te vangen is.
    hunt: species.predator
      && (Number.isFinite(perception.preyDistance ?? Infinity) || Number.isFinite(perception.threatDistance))
      ? 1.2 + (1 - proximityUtility(perception.preyDistance ?? Infinity, 2, species.huntRange ?? 12)) * 0.4
      : 0,
    // Vliegen (#71): de standaardactie van een vogel. Honger en dorst winnen
    // (hij moet landen om te eten), vermoeidheid laat hem landen om te rusten.
    fly: species.canFly ? 0.24 + danger * 1.4 + (1 - energy) * 0.45 : 0,
    // Resting matters only when the animal is tired and not in danger.
    rest: needUtility(1 - energy, 0.35, 0.9) * (1 - danger) * 0.7,
    // Wandering is the baseline: never zero, so an idle animal still moves.
    wander: 0.05 + (1 - danger) * 0.05,
  };

  const order: AnimalAction[] = [
    AnimalAction.FLEE,
    AnimalAction.DRINK,
    AnimalAction.GRAZE,
    AnimalAction.WROET,
    AnimalAction.WAK,
    AnimalAction.HUNT,
    AnimalAction.FLY,
    AnimalAction.REST,
    AnimalAction.WANDER,
  ];
  const names = ['flee', 'drink', 'graze', 'wroet', 'wak', 'hunt', 'fly', 'rest', 'wander'];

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






