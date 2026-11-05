// WebSocket-client als Transport (#77).
//
// Werkt in de browser én in Node: beide hebben een globale `WebSocket`. Eén
// implementatie voor de gast in de browser en voor de test-client, zodat de
// test dezelfde bytes ziet als een echte speler.

import type { Transport, TransportState } from '../contracts/transport.ts';

/** Een WebSocket als Transport: binair, één bericht per frame. */
export function connectWebSocket(url: string, id = 1): Promise<Transport> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    socket.binaryType = 'arraybuffer';
    let settled = false;
    const transport: Transport = {
      id,
      onmessage: null,
      onstate: null,
      send(bytes: Uint8Array): boolean {
        if (socket.readyState !== 1) return false;
        socket.send(bytes);
        return true;
      },
      close(): void {
        try { socket.close(); } catch { /* al dicht */ }
      },
      isOpen(): boolean {
        return socket.readyState === 1;
      },
    };
    const state = (value: TransportState) => transport.onstate?.(value);
    socket.onopen = () => {
      settled = true;
      state('open');
      resolve(transport);
    };
    socket.onmessage = (event: MessageEvent) => {
      const data = event.data;
      if (data instanceof ArrayBuffer) transport.onmessage?.(new Uint8Array(data));
      else if (typeof data === 'string') transport.onmessage?.(new TextEncoder().encode(data));
    };
    socket.onclose = () => state('closed');
    socket.onerror = () => {
      if (!settled) reject(new Error('WebSocket-verbinding mislukte'));
    };
  });
}
