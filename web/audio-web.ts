// The only place that knows about AudioContext: it turns the mixer's commands
// into sound. Everything is generated in code (oscillator + noise buffer), so
// the repo carries no audio assets and nothing is fetched.
//
// Why a shared noise buffer: building a new buffer per footstep is allocation
// churn on the audio thread. One two-second buffer, played at a random offset,
// sounds different every time and costs nothing.

import type { AudioCommand } from '../engine/audio.ts';

/** WebAudio needs a sample rate; this one is plenty for short blips. */
const SAMPLE_RATE = 22050;
const NOISE_SECONDS = 2;

export interface AudioSink {
  /** Resume the context after a user gesture; browsers require it. */
  unlock(): Promise<void>;
  /** Play every queued command. */
  play(commands: readonly AudioCommand[]): void;
  /** How many voices have been started since load. */
  readonly played: number;
  /** Current AudioContext state, for the browser check. */
  readonly state: string;
  /** Master gain, 0..1 (the mixer already scaled each command). */
  setVolume(v: number): void;
  close(): void;
}

export function createAudioSink(): AudioSink {
  const Ctor = (window as any).AudioContext ?? (window as any).webkitAudioContext;
  if (!Ctor) return silentSink('geen AudioContext');

  let ctx: AudioContext;
  try {
    ctx = new Ctor({ sampleRate: SAMPLE_RATE });
  } catch (error) {
    return silentSink(String(error));
  }

  const master = ctx.createGain();
  master.gain.value = 0.8;
  master.connect(ctx.destination);

  // One noise buffer for every noisy sound, filled once.
  const noise = ctx.createBuffer(1, SAMPLE_RATE * NOISE_SECONDS, SAMPLE_RATE);
  const data = noise.getChannelData(0);
  // Deterministic: a fixed LCG, so the same build sounds the same everywhere.
  let seed = 12345;
  for (let i = 0; i < data.length; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    data[i] = (seed / 0x7fffffff) * 2 - 1;
  }

  let played = 0;

  const start = (cmd: AudioCommand, when: number) => {
    const node = ctx.createGain();
    node.gain.setValueAtTime(0, when);
    // A short attack avoids the click that a hard gain jump produces.
    node.gain.linearRampToValueAtTime(cmd.gain, when + 0.008);
    node.gain.exponentialRampToValueAtTime(0.0001, when + cmd.spec.seconds);

    let panner: StereoPannerNode | null = null;
    let target: AudioNode = node;
    if (typeof ctx.createStereoPanner === 'function') {
      panner = ctx.createStereoPanner();
      panner.pan.value = cmd.pan;
      node.connect(panner);
      target = panner;
    }
    target.connect(master);

    if (cmd.spec.wave === 'noise') {
      const src = ctx.createBufferSource();
      src.buffer = noise;
      // A random offset keeps repeated footsteps from sounding like a loop.
      const offset = (played * 0.37) % (NOISE_SECONDS - cmd.spec.seconds);
      src.connect(node);
      src.start(when, offset, cmd.spec.seconds);
      src.stop(when + cmd.spec.seconds + 0.02);
    } else {
      const osc = ctx.createOscillator();
      osc.type = cmd.spec.wave;
      osc.frequency.setValueAtTime(cmd.spec.hz, when);
      // A small downward glide reads as "something happened" rather than a beep.
      osc.frequency.exponentialRampToValueAtTime(
        Math.max(40, cmd.spec.hz * 0.6),
        when + cmd.spec.seconds,
      );
      osc.connect(node);
      osc.start(when);
      osc.stop(when + cmd.spec.seconds + 0.02);
    }
    played++;
  };

  return {
    async unlock() {
      // Chrome starts the context suspended until a gesture; a resume that is
      // already running resolves immediately, so calling it is always safe.
      if (ctx.state === 'suspended') {
        try { await ctx.resume(); } catch { /* stays suspended; the game is silent */ }
      }
    },
    play(commands) {
      if (ctx.state !== 'running') return;
      const now = ctx.currentTime;
      for (const cmd of commands) start(cmd, now);
    },
    get played() { return played; },
    get state() { return ctx.state; },
    setVolume(v) {
      master.gain.value = Math.max(0, Math.min(1, v));
    },
    close() {
      void ctx.close().catch(() => {});
    },
  };
}

/**
 * A sink that does nothing, for environments without WebAudio. It keeps the
 * game code free of `if (audio)` checks: the mixer still runs and drains, so
 * nothing else in the loop has to change.
 */
function silentSink(reason: string): AudioSink {
  return {
    async unlock() {},
    play() {},
    played: 0,
    state: `stil (${reason})`,
    setVolume() {},
    close() {},
  };
}
