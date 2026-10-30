// Audio for the world-agnostic runtime: the world says WHAT happens, the
// runtime decides HOW it sounds. Pure: no WebAudio, no DOM, no clock. Time comes
// in from outside, and drain() hands out plain commands that an adapter plays.
//
// Why a queue instead of direct playback: keeping the mixer pure is what lets it
// be tested in Node and reused unchanged on a dedicated server (where it plays
// nothing) or in Electron. The browser adapter (web/audio-web.ts) is the only
// place that knows about AudioContext.
//
// Distances are in metres; positions are the same V3 the rest of the runtime
// uses, so a caller never has to convert.

import type { V3 } from '../contracts/world-provider.ts';

/** A sound the runtime knows how to play. Adding one is a data change. */
export interface SoundSpec {
  /** Base frequency in Hz; 0 means "noise burst" (footsteps, water). */
  hz: number;
  /** How long it rings, in seconds. */
  seconds: number;
  /** Peak gain at the listener, 0..1. */
  gain: number;
  /** Waveform for tonal sounds. Noise ignores it. */
  wave: 'sine' | 'square' | 'triangle' | 'sawtooth' | 'noise';
  /** Metres at which the sound has fallen to half gain. 0 = no falloff. */
  halfAt: number;
}

/**
 * The catalogue. Values are picked to be recognisable rather than realistic:
 * a jump is a short upward blip, landing is a duller thud, and the two need
 * shapes are deliberately different so a player can tell them apart eyes-closed.
 *
 * Every entry has a halfAt: a sound that is played *without* a position is never
 * distance-attenuated (that is how the local player's own sounds work), so a
 * falloff here only ever affects other players, which is exactly what we want.
 */
export const SOUNDS: Record<string, SoundSpec> = {
  jump: { hz: 340, seconds: 0.14, gain: 0.22, wave: 'square', halfAt: 25 },
  land: { hz: 150, seconds: 0.16, gain: 0.3, wave: 'triangle', halfAt: 25 },
  step: { hz: 0, seconds: 0.06, gain: 0.1, wave: 'noise', halfAt: 12 },
  drink: { hz: 0, seconds: 0.3, gain: 0.22, wave: 'noise', halfAt: 30 },
  eat: { hz: 520, seconds: 0.12, gain: 0.2, wave: 'triangle', halfAt: 30 },
  hurt: { hz: 210, seconds: 0.25, gain: 0.35, wave: 'sawtooth', halfAt: 30 },
  die: { hz: 90, seconds: 0.7, gain: 0.4, wave: 'sawtooth', halfAt: 40 },
  respawn: { hz: 660, seconds: 0.3, gain: 0.25, wave: 'sine', halfAt: 30 },
  bush: { hz: 700, seconds: 0.18, gain: 0.25, wave: 'sine', halfAt: 18 },
  animal: { hz: 420, seconds: 0.2, gain: 0.2, wave: 'triangle', halfAt: 20 },
};

/** One thing to play, resolved against the listener. */
export interface AudioCommand {
  name: string;
  spec: SoundSpec;
  /** 0..1 after distance falloff and the master volume. */
  gain: number;
  /** -1 (left) .. 1 (right). */
  pan: number;
  /** Where it happened, so a stereo panner can be re-evaluated if needed. */
  at: V3 | null;
}

/** Everything a sound needs to be positioned; a UI sound passes null. */
export interface AudioSource {
  name: string;
  /** Where the sound came from; null for sounds that follow the player. */
  at?: V3 | null;
  /** Extra gain multiplier, e.g. quieter steps while crouching. */
  gain?: number;
}

export interface AudioConfig {
  /** 0..1; multiplies every sound. */
  volume: number;
  /** When true nothing is queued at all, so a muted game costs nothing. */
  muted: boolean;
  /** Cap on commands per frame, so a burst cannot spike the audio thread. */
  maxPerFrame: number;
}

export function defaultAudio(): AudioConfig {
  return { volume: 0.8, muted: false, maxPerFrame: 6 };
}

/** Falloff shape: half gain at halfAt, a quarter at twice that, and so on. */
function falloff(distance: number, halfAt: number): number {
  if (halfAt <= 0) return 1;
  if (!Number.isFinite(distance) || distance < 0) return 0;
  return 1 / (1 + distance / halfAt);
}

/** Pan from the angle between the listener's facing and the source. */
function panFor(listener: V3, yawRad: number, at: V3): number {
  const dx = at.x - listener.x;
  const dz = at.z - listener.z;
  const len = Math.hypot(dx, dz);
  if (len < 1e-6) return 0;
  // Yaw 0 looks along -z (the sim's convention), so "right" is +x at yaw 0.
  const sin = Math.sin(yawRad);
  const cos = Math.cos(yawRad);
  const right = dx * cos - dz * sin;
  return Math.max(-1, Math.min(1, right / len));
}

export class AudioMixer {
  private cfg: AudioConfig;
  private queue: AudioCommand[] = [];
  /** Sounds seen this frame, so a held button cannot machine-gun the mix. */
  private lastPlayed = new Map<string, number>();

  constructor(cfg: AudioConfig = defaultAudio()) {
    this.cfg = { ...cfg };
  }

  get config(): AudioConfig {
    return { ...this.cfg };
  }

  /** Change settings; returns the effective configuration afterwards. */
  configure(patch: Partial<AudioConfig>): AudioConfig {
    if (patch.volume !== undefined) {
      if (!Number.isFinite(patch.volume)) throw new RangeError('Audio: volume must be finite');
      this.cfg.volume = Math.max(0, Math.min(1, patch.volume));
    }
    if (patch.muted !== undefined) this.cfg.muted = !!patch.muted;
    if (patch.maxPerFrame !== undefined) {
      if (!Number.isInteger(patch.maxPerFrame) || patch.maxPerFrame < 1) {
        throw new RangeError('Audio: maxPerFrame must be an integer >= 1');
      }
      this.cfg.maxPerFrame = patch.maxPerFrame;
    }
    return this.config;
  }

  /** Play `name` from `source` as heard by `listener` looking along `yawRad`. */
  play(source: AudioSource, listener: V3, yawRad: number, now: number): boolean {
    if (this.cfg.muted || this.cfg.volume <= 0) return false;
    const spec = SOUNDS[source.name];
    if (!spec) return false;

    // A sound that repeats every step must not stack: one per 30 ms is plenty.
    const last = this.lastPlayed.get(source.name);
    if (last !== undefined && now - last < 0.03) return false;

    let gain = spec.gain * this.cfg.volume * (source.gain ?? 1);
    let pan = 0;
    const at = source.at ?? null;
    if (at) {
      const distance = Math.hypot(at.x - listener.x, at.y - listener.y, at.z - listener.z);
      gain *= falloff(distance, spec.halfAt);
      pan = panFor(listener, yawRad, at);
    }
    if (gain <= 0.001) return false;

    this.lastPlayed.set(source.name, now);
    this.queue.push({ name: source.name, spec, gain, pan, at });
    return true;
  }

  /** Commands queued since the last drain, capped at maxPerFrame (oldest kept). */
  drain(): AudioCommand[] {
    if (this.queue.length === 0) return [];
    const out = this.queue.length > this.cfg.maxPerFrame
      ? this.queue.slice(0, this.cfg.maxPerFrame)
      : this.queue;
    // Anything over the cap is dropped, not deferred: a late footstep is noise.
    this.queue = [];
    return out;
  }

  /** Drop the queue, e.g. when a session ends or the page is hidden. */
  clear(): void {
    this.queue = [];
  }
}

/**
 * The events the game reports, mapped to sounds. Kept here rather than in the
 * game so a second game on this runtime gets the same vocabulary and only the
 * mapping to its own events.
 */
export type PlayerCue =
  | 'jump' | 'land' | 'step' | 'drink' | 'eat' | 'hurt' | 'die' | 'respawn';

export function cueFor(name: PlayerCue): SoundSpec | null {
  return SOUNDS[name] ?? null;
}
