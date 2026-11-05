// Start de dedicated server (#77): `node scripts/dedicated.ts --save=saves/world.bin`.
//
// De server draait dezelfde `Sim` als de browser. Spelers verbinden met een
// WebSocket; de wereld wordt periodiek naar schijf geschreven en bij de volgende
// start geladen. Geen accounts, geen matchmaking: één wereld per proces.

import { startDedicatedServer } from '../net/dedicated-server.ts';

function arg(name: string, fallback: string): string {
  const prefix = `--${name}=`;
  const found = process.argv.slice(2).find((value) => value.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

const port = Number(arg('port', '8124'));
const savePath = arg('save', 'saves/dedicated-world.bin');
const seed = Number(arg('seed', '4242'));

const server = await startDedicatedServer({ port, savePath, seed });
console.log(`World of Macedonia — dedicated server op ${server.url}`);
console.log(`wereld: seed ${seed}, opslag: ${savePath || '(geen)'}`);
console.log('stop met Ctrl+C; de wereld wordt dan opgeslagen.');

const shutdown = async (): Promise<void> => {
  console.log('opslaan en stoppen…');
  await server.close();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
