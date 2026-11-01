// Persisting the precipitation level (#20).
//
// Separate from engine/quality.ts because that file is pure policy ("what does a
// preset mean") and, more importantly, because the engine may not know this
// world's weather (ADR 0005): "rain" is world, not runtime. So the levels and
// their scale live here, and the presets only carry the knobs the runtime owns.
// The level is stored per player, not saved into the world: it is a machine
// property, and a guest with a weak laptop must be able to turn the rain off
// without changing what the host's world looks like.
//
// Run: node web/particles-setting_test.ts

import type { Storage } from '../engine/save.ts';

export const PARTICLES_KEY = 'wom-particles-v1';

/** The three steps a player can pick, worst machine first. */
export type ParticleLevel = 'uit' | 'minder' | 'vol';

/** All levels, from off to full, in the order the menu shows them. */
export const PARTICLE_LEVELS: readonly ParticleLevel[] = ['uit', 'minder', 'vol'];

/** Never drawn, or drawn at a fraction: the sim does not know this exists. */
export const PARTICLE_SCALE: Record<ParticleLevel, number> = { uit: 0, minder: 0.35, vol: 1 };

/** The scale a renderer should apply to the weather's own intensity. */
export function particleScale(level: ParticleLevel): number {
  return PARTICLE_SCALE[level];
}

/** Dutch label for a level, for the menu. */
export const PARTICLE_LABELS: Record<ParticleLevel, string> = {
  uit: 'uit (meest vloeiend)',
  minder: 'minder',
  vol: 'vol',
};

/** The level a fresh player gets: full quality, because most machines cope. */
export const DEFAULT_PARTICLES: ParticleLevel = 'vol';

function isLevel(value: unknown): value is ParticleLevel {
  return typeof value === 'string' && (PARTICLE_LEVELS as readonly string[]).includes(value);
}

/** Read the stored level, falling back for anything unusable. */
export function loadParticles(storage: Storage): ParticleLevel {
  const raw = storage.get(PARTICLES_KEY);
  if (typeof raw !== 'string' || raw.length === 0) return DEFAULT_PARTICLES;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return DEFAULT_PARTICLES;
  }
  const level = typeof parsed === 'object' && parsed !== null
    ? (parsed as { level?: unknown }).level
    : undefined;
  return isLevel(level) ? level : DEFAULT_PARTICLES;
}

/** Write the level. Returns false when storage refuses (private mode). */
export function saveParticles(storage: Storage, level: ParticleLevel): boolean {
  try {
    storage.set(PARTICLES_KEY, JSON.stringify({ level }));
    return true;
  } catch {
    return false;
  }
}
