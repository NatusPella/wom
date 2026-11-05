// WebSocket-framing (#77): het kleine stukje van het protocol dat een dedicated
// server en een test-client nodig hebben.
//
// Geen dependency: de repo heeft er geen en het protocol voor één binaire
// datachannel per verbinding is klein genoeg om het zelf te dragen. Dit bestand
// kent alleen frames (bytes in, bytes uit), geen HTTP en geen transport; dat
// staat in ws-server.ts en ws-client.ts.
//
// Puur en browser-veilig: geen node:-imports, geen sockets.

/** Eén frame uit de socket. */
export interface WsFrame {
  /** 2 = binair, 8 = sluiten, 9 = ping, 10 = pong. */
  opcode: number;
  payload: Uint8Array;
}

/** Bouw één frame. De client maskeert, de server niet (RFC 6455). */
export function encodeFrame(payload: Uint8Array, masked: boolean): Uint8Array {
  const length = payload.length;
  const lengthBytes = length > 0xffff ? 8 : length > 125 ? 2 : 0;
  const maskBytes = masked ? 4 : 0;
  const headerSize = 2 + lengthBytes + maskBytes;
  const frame = new Uint8Array(headerSize + length);
  frame[0] = 0x80 | 0x2; // FIN + binair
  if (length <= 125) {
    frame[1] = masked ? 0x80 | length : length;
  } else if (length <= 0xffff) {
    frame[1] = masked ? 0x80 | 126 : 126;
    frame[2] = (length >>> 8) & 0xff;
    frame[3] = length & 0xff;
  } else {
    frame[1] = masked ? 0x80 | 127 : 127;
    // 64-bits lengte; de bovenste vier bytes zijn altijd nul voor onze berichten.
    frame[6] = (length >>> 24) & 0xff;
    frame[7] = (length >>> 16) & 0xff;
    frame[8] = (length >>> 8) & 0xff;
    frame[9] = length & 0xff;
  }
  const payloadOffset = headerSize;
  if (masked) {
    const mask = new Uint8Array([0x12, 0x34, 0x56, 0x78]);
    frame.set(mask, 2 + lengthBytes);
    for (let i = 0; i < length; i++) frame[payloadOffset + i] = payload[i]! ^ mask[i & 3]!;
  } else {
    frame.set(payload, payloadOffset);
  }
  return frame;
}

/**
 * Lees frames uit een byte-stream. De socket levert willekeurige brokken; deze
 * parser houdt de rest bij tot een frame compleet is.
 */
export class FrameParser {
  private buffer = new Uint8Array(0);

  /** Voeg een brok toe en geef de frames terug die nu compleet zijn. */
  push(chunk: Uint8Array): WsFrame[] {
    const merged = new Uint8Array(this.buffer.length + chunk.length);
    merged.set(this.buffer);
    merged.set(chunk, this.buffer.length);
    this.buffer = merged;
    const frames: WsFrame[] = [];
    for (;;) {
      const frame = this.next();
      if (frame === null) break;
      frames.push(frame);
    }
    return frames;
  }

  private next(): WsFrame | null {
    const bytes = this.buffer;
    if (bytes.length < 2) return null;
    const opcode = bytes[0]! & 0x0f;
    const masked = (bytes[1]! & 0x80) !== 0;
    let length = bytes[1]! & 0x7f;
    let offset = 2;
    if (length === 126) {
      if (bytes.length < 4) return null;
      length = (bytes[2]! << 8) | bytes[3]!;
      offset = 4;
    } else if (length === 127) {
      if (bytes.length < 10) return null;
      if (bytes[2] !== 0 || bytes[3] !== 0 || bytes[4] !== 0 || bytes[5] !== 0) {
        throw new Error('WebSocket-frame te groot');
      }
      length = (bytes[6]! << 24) | (bytes[7]! << 16) | (bytes[8]! << 8) | bytes[9]!;
      offset = 10;
    }
    const maskOffset = offset;
    if (masked) offset += 4;
    if (bytes.length < offset + length) return null;
    const payload = bytes.slice(offset, offset + length);
    if (masked) {
      for (let i = 0; i < length; i++) payload[i] = payload[i]! ^ bytes[maskOffset + (i & 3)]!;
    }
    this.buffer = bytes.slice(offset + length);
    return { opcode, payload };
  }
}
