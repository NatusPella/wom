// What the start menu says about the sky (#19).
//
// The menu must not become a second source of truth: the line it shows comes from
// describeWeather/needExplanation in game/weather.ts, the same functions the HUD
// uses, on the same (seed, tick). This module only decides *which* moment it
// previews and how the line is introduced.
//
// Three moments can be previewed, and they are honestly different:
//   'nieuw' - a fresh world, tick 0;
//   'save'  - the world that is about to load, at the tick it was left on;
//   'nu'    - the world that is already running, behind the menu.
// A guest's world belongs to the host, and its clock is unknown until the state
// arrives. Inventing a season there would be a lie that changes every few minutes
// (a season is 24 minutes), so the menu says where the weather comes from instead.

import { describeWeather, needExplanation, weatherAt, type WeatherState } from '../game/weather.ts';

export type SkySource = 'nieuw' | 'save' | 'nu';

export interface MenuSky {
  /** Which moment this is, so the caller can label and check it without parsing text. */
  source: SkySource;
  /** The HUD's own one-liner: "winter · sneeuw · -2°". */
  line: string;
  /** The HUD's own explanation, or null when nothing is out of the ordinary. */
  why: string | null;
  /** Which world this is, in the player's words. */
  note: string;
}

const NOTES: Record<SkySource, string> = {
  // The start menu also covers "meedoen bij iemand anders", and there the weather
  // is the host's: saying so here is cheaper than a player wondering why the sky
  // changed the moment they walked in (#19).
  nieuw: 'Dit is het weer waarmee een nieuwe wereld begint. Doe je mee bij iemand anders, dan geldt het weer van de host.',
  save: 'Je gaat verder waar je was: dit is het weer in jouw wereld.',
  nu: 'Zo is het weer in deze wereld nu.',
};

/**
 * The sky of the world at hand. The tick is clamped and floored here rather than
 * trusted: the menu asks before the world exists, and a negative or fractional
 * tick would otherwise reach weatherAt from a place the sim never runs.
 */
export function ownerSky(seed: number, tick: number, source: SkySource): MenuSky {
  return skyFrom(weatherAt(seed, Math.max(0, Math.floor(tick))), source);
}

/**
 * The same, for a world that is already running. Used when the menu is opened
 * over a live session: the words come from that sim's own weather, so a guest
 * shows the host's weather and not a season derived from its own seed.
 */
export function liveSky(state: WeatherState): MenuSky {
  return skyFrom(state, 'nu');
}

function skyFrom(state: WeatherState, source: SkySource): MenuSky {
  return {
    source,
    line: describeWeather(state),
    why: needExplanation(state),
    note: NOTES[source],
  };
}

/**
 * For a guest whose host has not sent a clock yet. Deliberately no season or
 * temperature: the host decides those, and they are not known before the
 * connection exists.
 */
export const GUEST_WEATHER_NOTE =
  'Doe je mee bij iemand anders? Daar komt het weer van de host mee met de wereld; je ziet het linksonder zodra je binnen bent.';
