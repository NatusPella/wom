// Minimal binary writer/reader for the sim's wire and save formats. Everything
// the sim exchanges is bytes, so the codec lives here and stays pure: no DOM,
// no clock, no randomness. Little-endian throughout, growable buffer.
//
// Positions travel as int32 centimetres since #118: the world is endless, so a
// fixed 16-bit range would be a world border of ±327 m. Integers keep host and
// guests bit-identical (no float drift on the wire).

export class Writer {
  private buf: Uint8Array;
  private view: DataView;
  private pos: number;

  constructor(initialSize: number = 256) {
    this.buf = new Uint8Array(initialSize);
    this.view = new DataView(this.buf.buffer);
    this.pos = 0;
  }

  private ensure(extra: number): void {
    if (this.pos + extra <= this.buf.length) return;
    let size = this.buf.length;
    while (size < this.pos + extra) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.buf.subarray(0, this.pos));
    this.buf = next;
    this.view = new DataView(next.buffer);
  }

  u8(value: number): this {
    this.ensure(1);
    this.view.setUint8(this.pos, value & 0xff);
    this.pos += 1;
    return this;
  }

  u16(value: number): this {
    this.ensure(2);
    this.view.setUint16(this.pos, value & 0xffff, true);
    this.pos += 2;
    return this;
  }

  i16(value: number): this {
    this.ensure(2);
    const v = Math.max(-32768, Math.min(32767, Math.round(value)));
    this.view.setInt16(this.pos, v, true);
    this.pos += 2;
    return this;
  }

  u32(value: number): this {
    this.ensure(4);
    this.view.setUint32(this.pos, value >>> 0, true);
    this.pos += 4;
    return this;
  }

  i32(value: number): this {
    this.ensure(4);
    const v = Math.max(-2147483648, Math.min(2147483647, Math.round(value)));
    this.view.setInt32(this.pos, v, true);
    this.pos += 4;
    return this;
  }

  bool(value: boolean): this {
    return this.u8(value ? 1 : 0);
  }

  /** Metres on the wire, centimetres in the bytes (rounded). */
  cm(value: number): this {
    return this.i16(Math.round(value * 100));
  }

  bytes(bytes: Uint8Array): this {
    this.ensure(bytes.length);
    this.buf.set(bytes, this.pos);
    this.pos += bytes.length;
    return this;
  }

  finish(): Uint8Array {
    return this.buf.slice(0, this.pos);
  }
}

export class Reader {
  private data: Uint8Array;
  private view: DataView;
  private pos: number;

  constructor(data: Uint8Array) {
    this.data = data;
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    this.pos = 0;
  }

  get remaining(): number {
    return this.data.length - this.pos;
  }

  u8(): number {
    if (this.pos + 1 > this.data.length) throw new RangeError('Reader: out of bytes');
    const v = this.view.getUint8(this.pos);
    this.pos += 1;
    return v;
  }

  u16(): number {
    if (this.pos + 2 > this.data.length) throw new RangeError('Reader: out of bytes');
    const v = this.view.getUint16(this.pos, true);
    this.pos += 2;
    return v;
  }

  i16(): number {
    if (this.pos + 2 > this.data.length) throw new RangeError('Reader: out of bytes');
    const v = this.view.getInt16(this.pos, true);
    this.pos += 2;
    return v;
  }

  u32(): number {
    if (this.pos + 4 > this.data.length) throw new RangeError('Reader: out of bytes');
    const v = this.view.getUint32(this.pos, true);
    this.pos += 4;
    return v;
  }

  i32(): number {
    if (this.pos + 4 > this.data.length) throw new RangeError('Reader: out of bytes');
    const v = this.view.getInt32(this.pos, true);
    this.pos += 4;
    return v;
  }

  bool(): boolean {
    return this.u8() !== 0;
  }

  cm(): number {
    return this.i16() / 100;
  }

  bytes(n: number): Uint8Array {
    if (this.pos + n > this.data.length) throw new RangeError('Reader: out of bytes');
    const out = this.data.slice(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }
}
