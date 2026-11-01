// Turning sim state into sound cues. The sim deliberately emits no events: it
// is a pure state machine whose bytes must be identical on host and guest, and
// an event log would be one more thing to serialize. So the runtime *observes*:
// compare the player before and after a step, and the difference is the cue.
//
// This is a pure function of two states, which is what makes it testable: no
// clock, no DOM, no audio. `AudioMixer` decides how loud it is, this decides
// whether it happened.
//
// Run: node game/cues_test.ts

import type { AudioSource } from '../engine/audio.ts';

/** The slice of a player the watcher needs. Structurally compatible with PlayerState. */
export interface WatchedPlayer {
  x: number;
  y: number;
  z: number;
  vy: number;
  onGround: boolean;
  alive: boolean;
  health: number;
  hunger: number;
  thirst: number;
}

/** A step is only heard after moving this far (cm), so standing still is silent. */
export const STEP_DISTANCE_CM = 90;

/** Landing is only a thud after falling at least this fast (cm/s). */
export const LAND_MIN_SPEED = 220;

/**
 * Watches one player and reports what changed. Feed it every rendered frame;
 * it never accumulates state beyond the previous sample.
 */
export class CueWatcher {
  private prev: WatchedPlayer | null = null;
  private sinceStep = 0;

  /** Forget the previous sample, e.g. after a reload or a respawn. */
  reset(): void {
    this.prev = null;
    this.sinceStep = 0;
  }

  /**
   * Cues for the transition from the previous sample to `now`.
   *
   * `at` places the sound in the world; pass null for sounds that belong to the
   * local player, which must not be attenuated or panned. Every cue carries the
   * same `at`, so one watcher serves both the local player and the others.
   */
  next(now: WatchedPlayer, at: { x: number; y: number; z: number } | null): AudioSource[] {
    const prev = this.prev;
    this.prev = { ...now };
    if (!prev) return [];

    const cues: AudioSource[] = [];

    if (prev.alive && !now.alive) cues.push({ name: 'die', at });
    if (!prev.alive && now.alive) cues.push({ name: 'respawn', at });
    if (!now.alive) return cues;

    if (now.health < prev.health) cues.push({ name: 'hurt', at });

    // A jump is a rise that starts from the ground; comparing onGround keeps a
    // teleport or a slope hop from sounding like one.
    if (prev.onGround && !now.onGround && now.vy > 0) cues.push({ name: 'jump', at });

    // Landing needs speed behind it: stepping down a centimetre is not a thud.
    if (!prev.onGround && now.onGround && prev.vy < -LAND_MIN_SPEED) {
      cues.push({ name: 'land', at });
    }

    // Drinking and eating both drive a need down; which need tells them apart.
    if (now.thirst < prev.thirst) cues.push({ name: 'drink', at });
    if (now.hunger < prev.hunger) cues.push({ name: 'eat', at });

    if (now.onGround && prev.onGround) {
      this.sinceStep += Math.hypot(now.x - prev.x, now.z - prev.z);
      if (this.sinceStep >= STEP_DISTANCE_CM) {
        this.sinceStep = 0;
        cues.push({ name: 'step', at });
      }
    }

    return cues;
  }
}
