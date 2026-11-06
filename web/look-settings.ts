// Look settings (#168): mouse sensitivity and Y inversion, remembered per
// device.
//
// The pointer-lock handler in web/main.ts multiplies the raw mouse delta by the
// sensitivity, so one number covers both a slow, precise player and someone who
// wants to spin around. Inverting Y is a preference, not a bug: many players
// come from flight/console games where pushing up looks down.
//
// Pure: no DOM, no storage implementation (the caller hands in the engine's
// Storage, so this works with the browser adapter and in tests).

import type { Storage } from '../engine/save.ts';

/** Where the look preferences live. */
export const LOOK_SETTINGS_KEY = 'wom-look-v1';
/** Radians per pixel at 1.0x sensitivity. */
export const BASE_RADIANS_PER_PIXEL = 0.002;
export const MIN_SENSITIVITY = 0.5;
export const MAX_SENSITIVITY = 2.5;

export interface LookSettings {
  /** Multiplier on the raw mouse delta, 0.5 .. 2.5. */
  sensitivity: number;
  /** Push the mouse up to look down (flight-stick style). */
  invertY: boolean;
}

export const DEFAULT_LOOK_SETTINGS: LookSettings = { sensitivity: 1, invertY: false };

function clampSensitivity(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_LOOK_SETTINGS.sensitivity;
  return Math.max(MIN_SENSITIVITY, Math.min(MAX_SENSITIVITY, value));
}

/** Read the preferences, falling back to the defaults on missing/broken data. */
export function loadLookSettings(storage: Storage | null): LookSettings {
  try {
    const raw = storage?.get(LOOK_SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_LOOK_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<LookSettings>;
    return {
      sensitivity: clampSensitivity(typeof parsed.sensitivity === 'number' ? parsed.sensitivity : 1),
      invertY: parsed.invertY === true,
    };
  } catch {
    return { ...DEFAULT_LOOK_SETTINGS };
  }
}

export function saveLookSettings(storage: Storage | null, settings: LookSettings): void {
  try {
    const clean: LookSettings = {
      sensitivity: clampSensitivity(settings.sensitivity),
      invertY: settings.invertY === true,
    };
    storage?.set(LOOK_SETTINGS_KEY, JSON.stringify(clean));
  } catch {
    // Without storage the preference lasts for this page load; still better
    // than refusing the slider.
  }
}

/**
 * The yaw and pitch change for one raw mouse delta (pixels). `invertY` only
 * touches the pitch; yaw stays "move mouse right, look right".
 */
export function lookDelta(dx: number, dy: number, settings: LookSettings): { yaw: number; pitch: number } {
  const radians = BASE_RADIANS_PER_PIXEL * clampSensitivity(settings.sensitivity);
  const safeX = Number.isFinite(dx) ? dx : 0;
  const safeY = Number.isFinite(dy) ? dy : 0;
  return {
    yaw: -safeX * radians,
    pitch: (settings.invertY ? safeY : -safeY) * radians,
  };
}
