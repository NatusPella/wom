// Persisting the audio settings. Small enough to live in main.ts, but kept
// here because "does a reload remember that I muted the game" is exactly the
// kind of thing that breaks silently and is trivial to test headless.
//
// Run: node web/audio-settings_test.ts

import type { Storage } from '../engine/save.ts';
import { defaultAudio, type AudioConfig } from '../engine/audio.ts';

export const AUDIO_KEY = 'wom-audio-v1';

/** Read the stored settings, falling back to defaults for anything unusable. */
export function loadAudio(storage: Storage): AudioConfig {
  const base = defaultAudio();
  const raw = storage.get(AUDIO_KEY);
  if (typeof raw !== 'string' || raw.length === 0) return base;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return base;
  }
  if (typeof parsed !== 'object' || parsed === null) return base;
  const obj = parsed as Record<string, unknown>;
  const volume = typeof obj.volume === 'number' && Number.isFinite(obj.volume)
    ? Math.max(0, Math.min(1, obj.volume))
    : base.volume;
  const muted = typeof obj.muted === 'boolean' ? obj.muted : base.muted;
  return { ...base, volume, muted };
}

/** Write the settings as JSON. Returns false when storage refuses. */
export function saveAudio(storage: Storage, cfg: AudioConfig): boolean {
  try {
    storage.set(AUDIO_KEY, JSON.stringify({ volume: cfg.volume, muted: cfg.muted }));
    return true;
  } catch {
    return false;
  }
}
