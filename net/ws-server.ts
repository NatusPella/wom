// WebSocket-server als Transport-bron (#77).
//
// De dedicated server heeft één taak op de transportlaag: elke inkomende
// WebSocket als `Transport` aan de host-sessie geven. Het HTTP-handshake-werk
// staat hier, het frame-werk in ws-frames.ts, en de sessie weet van geen socket.
//
// Alleen Node: dit bestand hoort niet in de browser-bundel.

import { createHash } from 'node:crypto';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import type { Transport, TransportState } from '../contracts/transport.ts';
import { FrameParser, encodeFrame } from './ws-frames.ts';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/** Eén WebSocket als Transport. */
class WsTransport implements Transport {
  readonly id: number;
  onmessage: ((bytes: Uint8Array) => void) | null = null;
  onstate: ((state: TransportState) => void) | null = null;
  private socket: Duplex;
  private parser = new FrameParser();
  private open = true;

  constructor(socket: Duplex, id: number) {
    this.socket = socket;
    this.id = id;
    socket.on('data', (chunk: Buffer) => {
      for (const frame of this.parser.push(new Uint8Array(chunk))) {
        if (frame.opcode === 0x2) this.onmessage?.(frame.payload);
        else if (frame.opcode === 0x8) this.close();
        else if (frame.opcode === 0x9) this.socket.write(Buffer.from(encodeFrame(frame.payload, false)));
      }
    });
    socket.on('close', () => this.markClosed());
    socket.on('error', () => this.markClosed());
    this.onstate?.('open');
  }

  send(bytes: Uint8Array): boolean {
    if (!this.open) return false;
    try {
      this.socket.write(Buffer.from(encodeFrame(bytes, false)));
      return true;
    } catch {
      this.markClosed();
      return false;
    }
  }

  close(): void {
    if (!this.open) return;
    this.open = false;
    try { this.socket.end(); } catch { /* al dicht */ }
    this.onstate?.('closed');
  }

  isOpen(): boolean {
    return this.open;
  }

  private markClosed(): void {
    if (!this.open) return;
    this.open = false;
    this.onstate?.('closed');
  }
}

/**
 * Hang een WebSocket-endpoint aan een bestaande HTTP-server. Elke nieuwe
 * verbinding wordt als Transport aan `onTransport` gegeven.
 */
export function attachWebSocket(
  server: Server,
  onTransport: (transport: Transport) => void,
  path = '/ws',
): { close(): void; connections(): number } {
  const sockets = new Set<WsTransport>();
  let nextId = 1;
  server.on('upgrade', (request: IncomingMessage, socket: Duplex) => {
    const url = request.url ?? '';
    if (!url.startsWith(path)) {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }
    const key = request.headers['sec-websocket-key'];
    if (typeof key !== 'string' || key.length === 0) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }
    const accept = createHash('sha1').update(`${key}${GUID}`).digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n'
      + 'Upgrade: websocket\r\n'
      + 'Connection: Upgrade\r\n'
      + `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    const transport = new WsTransport(socket, nextId++);
    sockets.add(transport);
    transport.onstate = (state) => {
      if (state === 'closed') sockets.delete(transport);
    };
    onTransport(transport);
  });
  return {
    close(): void {
      for (const transport of sockets) transport.close();
      sockets.clear();
    },
    connections(): number {
      return sockets.size;
    },
  };
}
