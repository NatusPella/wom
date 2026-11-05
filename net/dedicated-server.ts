// De dedicated server (#77): een headless host met echte persistentie.
//
// Dezelfde `Sim` en dezelfde host-sessie als de browser; alleen de runner en de
// opslag verschillen. Dat is de afspraak uit AGENTS.md: een dedicated server is
// een deployment, geen andere kern.
//
// Alleen Node (http, fs). De browser gebruikt dit bestand nooit.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { createServer, type Server } from 'node:http';
import { TerrainSim } from '../game/sim.ts';
import { STEP_HZ } from '../game/step.ts';
import { HostSession } from './session.ts';
import { attachWebSocket } from './ws-server.ts';

export interface DedicatedOptions {
  /** 0 kiest een vrije poort (handig in tests). */
  port?: number;
  /** Bestand waarin de wereld bewaard wordt; leeg betekent niet opslaan. */
  savePath?: string;
  seed?: number;
  /** Hoe vaak de wereld naar schijf gaat, in ms. */
  saveEveryMs?: number;
}

export interface DedicatedServer {
  port: number;
  /** De URL die een gast in de browser opent (ws://…/ws). */
  url: string;
  sim: TerrainSim;
  host: HostSession;
  connections(): number;
  /** Nu opslaan (de interval doet dit ook). */
  save(): void;
  close(): Promise<void>;
}

/**
 * Start een dedicated wereld: HTTP + WebSocket, een host-sessie en een
 * opslaglus. De wereld wordt bij het starten geladen als het savebestand bestaat.
 */
export async function startDedicatedServer(options: DedicatedOptions = {}): Promise<DedicatedServer> {
  const port = options.port ?? 0;
  const savePath = options.savePath ?? '';
  const sim = new TerrainSim({ seed: options.seed ?? 4242 });
  if (savePath && existsSync(savePath)) {
    sim.deserialize(new Uint8Array(readFileSync(savePath)));
  }
  const host = new HostSession(sim);

  const server: Server = createServer((request, response) => {
    if (request.url === '/health') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ ok: true, tick: sim.tick, players: sim.playerList().length }));
      return;
    }
    response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('World of Macedonia — dedicated server. Verbind met een WebSocket op /ws.\n');
  });
  const sockets = attachWebSocket(server, (transport) => host.accept(transport));
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', () => resolve()));
  const address = server.address();
  const actualPort = typeof address === 'object' && address !== null ? address.port : port;

  const save = (): void => {
    if (!savePath) return;
    try {
      mkdirSync(dirname(savePath), { recursive: true });
      const tmp = `${savePath}.tmp`;
      writeFileSync(tmp, Buffer.from(sim.serialize()));
      renameSync(tmp, savePath);
    } catch (error) {
      console.error('opslaan mislukte', error);
    }
  };

  const tickMs = Math.max(1, Math.round(1000 / STEP_HZ));
  const loop = setInterval(() => host.tick(tickMs / 1000), tickMs);
  const saver = saveEveryMs(options) > 0
    ? setInterval(save, saveEveryMs(options))
    : null;

  return {
    port: actualPort,
    url: `ws://127.0.0.1:${actualPort}/ws`,
    sim,
    host,
    connections: () => sockets.connections(),
    save,
    async close(): Promise<void> {
      clearInterval(loop);
      if (saver) clearInterval(saver);
      save();
      sockets.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function saveEveryMs(options: DedicatedOptions): number {
  return options.saveEveryMs ?? 10_000;
}
