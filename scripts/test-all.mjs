// Run every net/*_test.ts and engine/*_test.ts and report a single result.
// Usage: node scripts/test-all.mjs   (paths resolve from the script location)
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const dirs = ['net', 'engine', 'game', 'web'];
const files = [];
for (const d of dirs) {
  let entries = [];
  try { entries = readdirSync(join(root, d)); } catch { continue; }
  for (const f of entries) if (f.endsWith('_test.ts')) files.push(join(root, d, f));
}

let failed = 0;
for (const f of files) {
  const r = spawnSync(process.execPath, [f], { stdio: 'inherit' });
  if (r.status !== 0) failed++;
}

console.log(failed === 0 ? `ALLE ${files.length} TESTBESTANDEN OK` : `${failed} TESTBESTAND(EN) GEFAALD`);
process.exit(failed === 0 ? 0 : 1);
