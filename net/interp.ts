// Snapshot buffer for interpolation. The guest stores recent snapshots and
// samples a render state interpolated between the two snapshots bracketing
// (now - delay). Pure: no THREE/DOM/clock; time comes in via feed/sample.
//
// The buffer is generic over the snapshot type T (opaque to the net-kernel);
// the game supplies the mix function that blends a.data -> b.data by t.

import { seqNewer } from './protocol.ts';

interface Entry<T> {
  seq: number;
  at: number;
  data: T;
}

export class SnapshotBuffer<T> {
  private entries: Entry<T>[] = [];

  /** Feed a received snapshot that arrived at guest-clock time `at`. */
  feed(seq: number, at: number, data: T): void {
    const last = this.entries[this.entries.length - 1];
    if (last && !seqNewer(seq, last.seq)) return; // stale/duplicate
    this.entries.push({ seq, at, data });
    if (this.entries.length > 64) this.entries.shift();
  }

  /** Sample the render state at (now - delay). Returns the two bracketing
      snapshots and the blend t in [0,1), or null if not enough data. */
  sample(now: number, delay: number): { a: T; b: T; t: number } | null {
    if (this.entries.length < 2) return null;
    const target = now - delay;
    const first = this.entries[0];
    const last = this.entries[this.entries.length - 1];
    if (target < first.at || target > last.at) return null;
    let i = 0;
    for (let k = 0; k < this.entries.length - 1; k++) {
      if (this.entries[k].at <= target && target < this.entries[k + 1].at) { i = k; break; }
    }
    const a = this.entries[i];
    const b = this.entries[i + 1];
    const span = b.at - a.at;
    const t = span > 0 ? (target - a.at) / span : 0;
    return { a: a.data, b: b.data, t };
  }

  get size(): number { return this.entries.length; }

  /** The most recent snapshot, or null before the first one arrived. */
  get newest(): T | null {
    const last = this.entries[this.entries.length - 1];
    return last ? last.data : null;
  }
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
