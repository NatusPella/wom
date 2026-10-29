// Clock sync: RTT estimation via PING/PONG. The guest uses the RTT to pick an
// interpolation delay. Pure: no THREE/DOM/clock; the guest clock comes in via
// the `now` arguments.

import { encode, MsgType } from './protocol.ts';

export class Clock {
  private rtt = 0.05;         // initial estimate (s)
  private pingAt = -1;        // guest clock when the last PING was sent
  private lastPing = -Infinity;

  /** Return a PING frame to send at guest clock `now`, or null (interval). */
  maybePing(now: number, every = 1): Uint8Array | null {
    if (now - this.lastPing >= every) {
      this.lastPing = now;
      this.pingAt = now;
      return encode(MsgType.PING, 0, 0);
    }
    return null;
  }

  /** Feed a PONG frame received at guest clock `now`. Updates RTT. */
  onPong(now: number): void {
    if (this.pingAt >= 0) {
      this.rtt = Math.max(0, now - this.pingAt);
      this.pingAt = -1;
    }
  }

  get rttMs(): number { return this.rtt; }
}
