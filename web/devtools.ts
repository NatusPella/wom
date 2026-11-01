// The DOM side of dev flags and accessibility, kept out of web/main.ts.
//
// engine/devflags.ts parses the URL and engine/a11y.ts decides which classes the
// root element needs, but both were only used by their own tests: the app never
// asked. This module is the glue, and it takes its DOM as arguments so the
// behaviour can be checked headless.
//
// Run: node web/devtools_test.ts

import { a11yClasses, defaultA11y, type A11yConfig } from '../engine/a11y.ts';
import { hasFlag } from '../engine/devflags.ts';

/** The minimum of an element this module needs. */
export interface ClassTarget {
  className: string;
  setAttribute?(name: string, value: string): void;
  style?: { setProperty(name: string, value: string): void };
}

export interface DevReadout {
  /** Update the numbers once per frame. Returns the text to show. */
  update(stats: DevStats): string;
}

export interface DevStats {
  frames: number;
  tick: number;
  renderables: number;
  /** ms spent in the last frame */
  frameMs: number;
  seed: number;
  slot: number;
  /**
   * Precipitation particles drawn this frame (#20). Optional: only the game knows
   * it, and `?perf` uses it to show what the quality knob actually saved.
   */
  particles?: number;
}

/**
 * The dev readout as text. `frameMs` is smoothed so the number is readable: a raw
 * per-frame value flickers too fast to see what a hitch costs. Returns null when
 * neither flag is set, so the game never grows an overlay for players.
 *
 * Deliberately DOM-free: the caller owns the element, which keeps this testable
 * and stops the module from inventing fake elements.
 */
export function devReadout(search: string): DevReadout | null {
  if (!hasFlag('dev', search) && !hasFlag('perf', search)) return null;

  const showPerf = hasFlag('perf', search);
  let smoothed = 16.7;

  return {
    update(stats: DevStats): string {
      // 0.1 keeps the number steady enough to read while still reacting within
      // about ten frames, which is the window in which a hitch matters.
      smoothed = smoothed * 0.9 + stats.frameMs * 0.1;
      const fps = smoothed > 0 ? Math.round(1000 / smoothed) : 0;
      // The particle count belongs on the perf line only: it is the number that
      // moves when the quality knob does, so it is what makes the difference
      // visible instead of a feeling (#20).
      const particles = stats.particles === undefined ? '' : ` · ${stats.particles} deeltjes`;
      return showPerf
        ? `fps ${fps} · ${smoothed.toFixed(1)} ms · tick ${stats.tick} · ${stats.renderables} obj${particles}`
        : `tick ${stats.tick} · frame ${stats.frames} · ${stats.renderables} obj · fps ${fps} · seed ${stats.seed} · slot ${stats.slot}`;
    },
  };
}

/** Should a dev overlay be shown at all? */
export function wantsDevOverlay(search: string): boolean {
  return hasFlag('dev', search) || hasFlag('perf', search);
}

/** Apply the accessibility configuration to the root element. */
export function applyA11y(target: ClassTarget, config: A11yConfig): void {
  const classes = a11yClasses(config);
  target.className = [target.className, ...classes].filter(Boolean).join(' ');
  if (target.setAttribute) {
    target.setAttribute('data-a11y-motion', config.reducedMotion ? 'reduced' : 'full');
    target.setAttribute('data-a11y-colour', config.colorBlind);
    target.setAttribute('data-a11y-subtitles', String(config.subtitleScale));
  }
}

/**
 * The accessibility config for this session: the OS preference wins over the
 * default, because a player who asked their system for less motion should not
 * have to discover a settings screen first.
 */
export function a11yFromPreferences(prefersReducedMotion: boolean, stored?: Partial<A11yConfig>): A11yConfig {
  return { ...defaultA11y(), ...stored, reducedMotion: prefersReducedMotion || stored?.reducedMotion === true };
}

