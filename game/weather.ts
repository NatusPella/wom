// Weather and seasons: the world changes over time, and the animals and the
// player feel it. A hot summer afternoon makes you thirsty faster; rain slows
// that down and makes berries grow back quicker; winter makes you hungry.
//
// Everything here is a *pure function of (seed, tick)*. That is deliberate:
// there is no weather state to serialize, synchronize or roll back. The host and
// every guest derive the same season, the same rain and the same sky from the
// same two numbers they already share, so weather costs zero bytes on the wire
// and can never disagree between players.
//
// Pure: no THREE, no DOM, no Math.random, no clock.

import { STEP_HZ } from './step.ts';

/** One game day. Short enough to feel a cycle, long enough to explore in. */
export const DAY_TICKS = STEP_HZ * 60 * 8;
/** Days per season; four seasons make a year. */
export const DAYS_PER_SEASON = 3;
export const SEASON_TICKS = DAY_TICKS * DAYS_PER_SEASON;
export const YEAR_TICKS = SEASON_TICKS * 4;

/** One weather block: the smallest unit the sky can change on. */
const WEATHER_BLOCK_TICKS = STEP_HZ * 45;

export const Season = {
  SPRING: 0,
  SUMMER: 1,
  AUTUMN: 2,
  WINTER: 3,
} as const;
export type Season = (typeof Season)[keyof typeof Season];

export const WeatherKind = {
  CLEAR: 0,
  CLOUDY: 1,
  RAIN: 2,
  STORM: 3,
} as const;
export type WeatherKind = (typeof WeatherKind)[keyof typeof WeatherKind];

/** Player-facing Dutch names (the constitution: what a player sees is Dutch). */
export const SEASON_NAMES: Record<Season, string> = {
  [Season.SPRING]: 'lente',
  [Season.SUMMER]: 'zomer',
  [Season.AUTUMN]: 'herfst',
  [Season.WINTER]: 'winter',
};

export const WEATHER_NAMES: Record<WeatherKind, string> = {
  [WeatherKind.CLEAR]: 'helder',
  [WeatherKind.CLOUDY]: 'bewolkt',
  [WeatherKind.RAIN]: 'regen',
  [WeatherKind.STORM]: 'onweer',
};

export interface WeatherState {
  season: Season;
  /** 0 at the start of the season, 1 at its end. */
  seasonProgress: number;
  kind: WeatherKind;
  /** How hard it is doing what `kind` says: 0 just started, 1 at full force. */
  intensity: number;
  /** Temperature in degrees Celsius, for display and for the need rates. */
  temperature: number;
  /** How much light reaches the ground: 0.2 at night, 1 at noon. */
  light: number;
  /** Position in the day, 0 = midnight, 0.5 = noon. */
  dayFraction: number;
}

/** An integer hash to [0, 1): deterministic across platforms and runs. */
function hash01(a: number, b: number): number {
  let h = (a | 0) ^ 0x9e3779b9;
  h = Math.imul(h ^ (h >>> 16), 0x21f0aaad);
  h = Math.imul(h ^ (b | 0), 0x735a2d97);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2545f491);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

function smoothstep(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return t * t * (3 - 2 * t);
}

/** Value noise over the weather blocks: smooth, deterministic, no state. */
function weatherNoise(seed: number, tick: number): number {
  const block = Math.floor(tick / WEATHER_BLOCK_TICKS);
  const t = smoothstep((tick % WEATHER_BLOCK_TICKS) / WEATHER_BLOCK_TICKS);
  const a = hash01(seed, block);
  const b = hash01(seed, block + 1);
  return a + (b - a) * t;
}

function seasonAt(tick: number): { season: Season; progress: number } {
  const yearPos = ((tick % YEAR_TICKS) + YEAR_TICKS) % YEAR_TICKS;
  const index = Math.floor(yearPos / SEASON_TICKS);
  const season = (index % 4) as Season;
  return { season, progress: (yearPos % SEASON_TICKS) / SEASON_TICKS };
}

function kindFor(value: number): WeatherKind {
  if (value < 0.44) return WeatherKind.CLEAR;
  if (value < 0.72) return WeatherKind.CLOUDY;
  if (value < 0.9) return WeatherKind.RAIN;
  return WeatherKind.STORM;
}

function intensityFor(kind: WeatherKind, value: number): number {
  switch (kind) {
    case WeatherKind.CLEAR:
      // 0 just above the clear band, 1 as far below it as the noise can go.
      return Math.min(1, Math.max(0, (0.44 - value) / 0.44));
    case WeatherKind.CLOUDY:
      return Math.min(1, Math.max(0, (value - 0.44) / 0.28));
    case WeatherKind.RAIN:
      return Math.min(1, Math.max(0, (value - 0.72) / 0.18));
    case WeatherKind.STORM:
      return Math.min(1, Math.max(0, (value - 0.9) / 0.1));
  }
}

/** The season's base temperature at noon, before the weather and the hour. */
const SEASON_BASE_TEMPERATURE: Record<Season, number> = {
  [Season.SPRING]: 15,
  [Season.SUMMER]: 27,
  [Season.AUTUMN]: 12,
  [Season.WINTER]: 2,
};

export function weatherAt(seed: number, tick: number): WeatherState {
  const t = Math.max(0, Math.floor(tick));
  const { season, progress } = seasonAt(t);
  const value = weatherNoise(seed >>> 0, t);
  const kind = kindFor(value);
  const intensity = intensityFor(kind, value);

  // Day runs midnight -> midnight; the warmest point is a couple of hours past
  // noon. `light` is the cosine of the sun, floored so night is dark but not
  // pitch black (the game has to stay playable).
  const dayFraction = (t % DAY_TICKS) / DAY_TICKS;
  const sun = Math.cos((dayFraction - 0.5) * Math.PI * 2);
  const light = 0.2 + 0.8 * Math.max(0, sun);

  // Seasons ease in and out: the start of a season already leans towards the
  // next one, so the temperature curve is smooth instead of a staircase.
  const seasonal = SEASON_BASE_TEMPERATURE[season];
  const nextSeason = SEASON_BASE_TEMPERATURE[((season + 1) % 4) as Season];
  const blended = seasonal + (nextSeason - seasonal) * smoothstep((progress - 0.7) / 0.3);

  let temperature = blended;
  // The day swings a few degrees; rain and storm pull it down, clear sky up.
  temperature += sun * 5;
  if (kind === WeatherKind.RAIN) temperature -= 4 * intensity;
  if (kind === WeatherKind.STORM) temperature -= 6 * intensity;
  if (kind === WeatherKind.CLEAR) temperature += 2 * intensity;

  return {
    season,
    seasonProgress: progress,
    kind,
    intensity,
    temperature,
    light,
    dayFraction,
  };
}

/** Below this much light a winter day counts as cold for the body. */
export const COLD_LIGHT = 0.45;

/**
 * Does the player feel the cold? Winter plus little light: a bright winter noon
 * is cold outside but not cold *to the body*, and it is the dark hours that
 * change what the player needs.
 */
export function isCold(w: WeatherState): boolean {
  return w.season === Season.WINTER && w.light < COLD_LIGHT;
}

export interface NeedRates {
  /** Multiplier on how fast thirst builds (1 = normal). */
  thirst: number;
  /** Multiplier on how fast hunger builds (1 = normal). */
  hunger: number;
}

/**
 * Bounds on a need's multiplier, in two stages.
 *
 * The weather's own temperature term is clamped to the *neutral* band first, and
 * the cold factor is applied to that. Without the two stages a winter night sits
 * on the floor already, and the cold would have nowhere left to show up (#18):
 * the numbers would say "cold" while the rate stayed identical. The final band
 * is wider so the cold factor stays visible instead of being clamped away.
 */
export const THIRST_RATE_MIN = 0.3;
export const THIRST_RATE_MAX = 2.2;
export const HUNGER_RATE_MIN = 0.6;
export const HUNGER_RATE_MAX = 2;
const THIRST_NEUTRAL_MIN = 0.45;
const THIRST_NEUTRAL_MAX = 2.2;
const HUNGER_NEUTRAL_MIN = 0.6;
const HUNGER_NEUTRAL_MAX = 1.8;

/**
 * How the weather changes the player's needs. Warm and dry costs water; rain
 * gives some back; cold costs energy, which shows up as hunger.
 *
 * `wetness` is optional and defaults to dry: wet clothes make the same cold
 * worse (#27) without changing anything for a player who is not wet, and a
 * caller that does not track wetness (an old test, an animal) keeps the old
 * numbers exactly.
 */
export function needRates(w: WeatherState, wetness = 0): NeedRates {
  let thirst = 1;
  // Above ~18 degrees every degree costs more water, below it saves some.
  thirst += (w.temperature - 18) * 0.035;
  if (w.kind === WeatherKind.RAIN) thirst -= 0.25 * w.intensity;
  if (w.kind === WeatherKind.STORM) thirst -= 0.15 * w.intensity;
  if (w.kind === WeatherKind.CLEAR) thirst += 0.1 * w.intensity;

  let hunger = 1;
  // Cold burns calories; a hot day suppresses the appetite a little.
  if (w.temperature < 10) hunger += (10 - w.temperature) * 0.035;
  if (w.temperature > 26) hunger -= 0.1;

  thirst = Math.min(THIRST_NEUTRAL_MAX, Math.max(THIRST_NEUTRAL_MIN, thirst));
  hunger = Math.min(HUNGER_NEUTRAL_MAX, Math.max(HUNGER_NEUTRAL_MIN, hunger));

  // The dark winter hours cost body heat on top of the temperature itself: the
  // player burns more and drinks less. A separate factor rather than a colder
  // "temperature", because it is a different effect and has to stay testable
  // on its own.
  if (isCold(w)) {
    thirst *= 0.85;
    hunger *= 1.25;
    // Wet clothes and cold: the same cold, worse. Applied after the cold factor
    // so it stacks on top instead of replacing it (#27).
    hunger *= chillFactor(w, wetness);
  }

  return {
    thirst: Math.min(THIRST_RATE_MAX, Math.max(THIRST_RATE_MIN, thirst)),
    hunger: Math.min(HUNGER_RATE_MAX, Math.max(HUNGER_RATE_MIN, hunger)),
  };
}

/** Rain waters the plants: berries grow back faster in wet weather. */
export function regrowMultiplier(w: WeatherState): number {
  let speed = 1;
  if (w.kind === WeatherKind.RAIN) speed += 0.8 * w.intensity;
  if (w.kind === WeatherKind.STORM) speed += 0.5 * w.intensity;
  // In winter growth nearly stops; in spring it surges.
  if (w.season === Season.WINTER) speed *= 0.35;
  if (w.season === Season.SPRING) speed *= 1.3;
  if (w.season === Season.AUTUMN) speed *= 0.8;
  return Math.min(2.2, Math.max(0.15, speed));
}

/**
 * How hard it is raining, 0 (dry) .. 1 (a downpour).
 *
 * One function, used by the wetness rule AND by the precipitation the renderer
 * draws. A storm is a downpour even at low storm intensity; rain scales from a
 * drizzle. Two copies of this floor would sooner or later disagree, and then
 * the player would get soaked in weather that looks dry.
 */
export function rainIntensity(w: WeatherState): number {
  if (w.kind === WeatherKind.STORM) return 0.55 + 0.45 * w.intensity;
  if (w.kind === WeatherKind.RAIN) return 0.2 + 0.8 * w.intensity;
  return 0;
}

// ---- nat worden en weer droog (#27) ----------------------------------------

/** Wet clothes run 0 (bone dry) .. WET_MAX (soaked through), in milli-units. */
export const WET_MAX = 1000;
/** Above this the player notices, and the HUD speaks up. */
export const WET_NOTICEABLE = 250;

/**
 * Steps per milli-unit of wetness gained in the open air, or null when nothing
 * falls.
 *
 * Integers on purpose: the stored value must stay exact, or a deserialized
 * world drifts away from the one that saved it. The rule is therefore expressed
 * as "one unit every N steps" rather than a rate per second, and the test
 * measures the resulting soak time in the sim instead of trusting a constant.
 * A downpour soaks the player in about half a minute, a drizzle in a few
 * minutes, which is the difference a player is meant to feel.
 */
export function soakSteps(w: WeatherState): number | null {
  const intensity = rainIntensity(w);
  if (intensity <= 0) return null;
  return Math.max(1, Math.round(1 / intensity));
}

/**
 * Steps per milli-unit of wetness lost when nothing is falling on the player.
 *
 * Cold air holds moisture, so drying is slow in winter and quicker in a summer
 * sun; that is also what makes a wet winter the dangerous combination rather
 * than just an inconvenience.
 */
export function drySteps(w: WeatherState): number {
  const factor = w.season === Season.WINTER ? 2.2
    : w.season === Season.AUTUMN ? 1.4
      : w.season === Season.SUMMER ? 0.7
        : 1;
  return Math.max(1, Math.round(2.5 * factor));
}

/**
 * How much wet clothes make the cold bite, 1 (dry, or not cold) .. 1.5.
 *
 * A separate multiplier rather than a colder "temperature", for the same reason
 * `isCold` is separate from the temperature itself: it is a different effect
 * and has to stay testable on its own.
 */
export function chillFactor(w: WeatherState, wetness: number): number {
  if (!isCold(w)) return 1;
  const soaked = Math.min(1, Math.max(0, wetness / WET_MAX));
  return 1 + 0.5 * soaked;
}

/**
 * What the wet clothes are doing to the player, in his words.
 *
 * `warmth` is how much of a fire's heat reaches him, 0..1 (#34), computed by the
 * world from the same fires and weather the sim uses. It is passed in rather
 * than looked up so this stays pure and the HUD and the sim still read one
 * function; a weak fire (far away, or rained on) dries him, but "zwak" says so
 * instead of promising a warm hearth.
 */
export function wetExplanation(w: WeatherState, wetness: number, warmth: number): string | null {
  if (wetness < WET_NOTICEABLE) return null;
  if (warmth >= 0.75) return 'vuur: je kleren drogen';
  if (warmth > 0) return 'vuur: je kleren drogen, maar zwak';
  if (isCold(w) && wetness >= WET_MAX / 2) return 'nat en koud: je kleren koelen je af';
  if (w.kind === WeatherKind.STORM) return 'nat: je kleren zijn doorweekt';
  return 'nat: je kleren zijn nat';
}

/**
 * How slippery the ground is, 0 (grip) .. 1 (ice).
 *
 * Unlike wetness this is *not* presentation: it changes where the player ends
 * up, so it is a game rule and it has to be a pure function of the weather that
 * host and guest already share. That is also why it is derived from
 * `(seed, tick)` rather than from `web/wet-ground.ts`: the ground can look wet
 * for a moment after a shower, but a guest must never slide further than the
 * host because his own puddles dried at a different rate.
 *
 * Rain alone is not the whole story: it wets the ground and cold keeps the water
 * on the surface instead of letting it drain, so a wet winter morning is the
 * worst case and a hot summer shower dries almost as fast as it falls.
 */
export function slipperiness(w: WeatherState): number {
  let slip = 0;
  if (w.kind === WeatherKind.RAIN) slip += 0.55 * w.intensity;
  if (w.kind === WeatherKind.STORM) slip += 0.8 * w.intensity;
  if (w.season === Season.WINTER) slip += 0.35;
  if (w.season === Season.AUTUMN) slip += 0.1;
  if (w.season === Season.SUMMER) slip *= 0.6;
  return Math.min(1, Math.max(0, slip));
}

/** Above this, the player notices the ground slipping away under him. */
export const SLIP_NOTICEABLE = 0.25;

/** On dry ground the player comes to a stop in about a third of a second. */
export const TRACTION = 3;

/**
 * How hard the ground brakes the player, as a rate per second: multiplied by the
 * walking speed it gives a deceleration in cm/s², and the distance a slide
 * covers is v²/(2a).
 *
 * Kept next to `slipperiness` on purpose: the two together are the whole rule,
 * and splitting them over two files would let one change without the other. A
 * linear falloff (not squared) because the interesting range is the wet end: a
 * rain day has to brake in about a metre, a wet winter day in a few metres, and a
 * squared curve would make that last one two dozen metres instead.
 */
export function tractionPerSecond(slip: number): number {
  const s = Math.min(1, Math.max(0, slip));
  return TRACTION * (1 - s);
}

/**
 * What falls from the sky, for a renderer that has to draw it.
 *
 * Kept here next to the weather itself so the HUD and the particles can never
 * disagree: winter falls as snow, everything else as rain. The intensity is the
 * weather's own, so a drizzle and a downpour are the same kind with a different
 * number — one thing to tell a renderer, not two lists of effects.
 *
 * Presentation only (ADR 0005): no game rule reads this and nothing about it is
 * saved or sent. It is a pure function of the weather, which is a pure function
 * of (seed, tick), so host and guest always agree for free.
 */
export interface PrecipitationKind {
  kind: 'geen' | 'regen' | 'sneeuw';
  intensity: number;
}

export function precipitationOf(w: WeatherState): PrecipitationKind {
  const intensity = rainIntensity(w);
  if (intensity <= 0) return { kind: 'geen', intensity: 0 };
  // Snow is rain with a different shape: it soaks the player just the same, and
  // the wetness rule reads the same number, so the two can never disagree.
  const kind = w.season === Season.WINTER ? 'sneeuw' : 'regen';
  return { kind, intensity };
}

/** A one-line Dutch summary, for the HUD. */
export function describeWeather(w: WeatherState): string {
  const degrees = Math.round(w.temperature);
  return `${SEASON_NAMES[w.season]} · ${WEATHER_NAMES[w.kind]} · ${degrees}°`;
}

/**
 * Why a need moves faster (or slower) than normal, in the player's words.
 *
 * The HUD shows this instead of a multiplier: "kou: je eet sneller" tells the
 * player what to do, "honger ×1.25" does not. Derived from the same rates the
 * sim uses, so the text can never contradict the numbers. One reason at a time,
 * the strongest first - a HUD that always lists three lines gets skipped.
 */
export function needExplanation(w: WeatherState): string | null {
  const rates = needRates(w);
  const wet = w.kind === WeatherKind.RAIN || w.kind === WeatherKind.STORM;
  if (isCold(w)) return 'kou: je eet sneller en drinkt langzamer';
  if (rates.thirst > 1.05) return 'hitte: je drinkt sneller';
  if (rates.hunger > 1.05) return 'kou: je eet sneller';
  if (wet && rates.thirst < 0.95) return 'regen: je drinkt langzamer';
  return null;
}

/**
 * Why the player slides, in his words (#25). Separate from `needExplanation`
 * because it answers a different question: that one is about the bars, this one
 * about the ground under his feet, and one line per subject reads better than
 * one line that changes subject halfway.
 *
 * Same rule as the other: derived from `slipperiness`, the function the sim
 * moves the player with, so the text and the movement can never disagree.
 *
 * The wording follows what is actually underfoot, not the calendar: snow packs
 * under a boot, winter rain on frozen ground is ice, and a plain wet autumn day
 * is just wet. A player who is told "bevroren" on a muddy November afternoon
 * stops believing the next line too.
 */
export function slipExplanation(w: WeatherState): string | null {
  if (slipperiness(w) < SLIP_NOTICEABLE) return null;
  if (w.season === Season.WINTER) {
    // Winter precipitation is always snow (see `precipitationOf`), so a winter
    // day without it is frost: the ground is frozen, not wet.
    return precipitationOf(w).kind === 'sneeuw'
      ? 'glad: je glijdt door op de sneeuw'
      : 'glad: je glijdt door op de bevroren grond';
  }
  if (w.kind === WeatherKind.STORM) return 'glad: je glijdt door op de natte grond';
  return 'nat: je glijdt door';
}
