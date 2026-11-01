// The one rule that makes "engine-runtime" mean something: the engine knows
// nothing about this game. It may import contracts (the seam) and itself, and
// nothing else.
//
// This is checked as a test, not as a comment, because the rule already slipped
// once: the terrain mesher quietly moved into engine/worker and dragged
// game/terrain-data.ts along with it, which is exactly the coupling epic #3
// exists to prevent.
//
// Run: node engine/agnostic_test.ts

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = dirname(here);

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (entry.endsWith('.ts')) out.push(full);
  }
  return out;
}

/** Import specifiers in a file, without executing anything. */
function importsOf(file: string): string[] {
  const source = readFileSync(file, 'utf8');
  const found: string[] = [];
  const re = /(?:^|\n)\s*(?:import|export)[^;]*?from\s+'([^']+)'/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source)) !== null) found.push(match[1]);
  return found;
}

const engineFiles = walk(here);
check(engineFiles.length > 5, `de engine heeft bestanden om te controleren (${engineFiles.length})`);

const offenders: string[] = [];
for (const file of engineFiles) {
  for (const spec of importsOf(file)) {
    // Only relative imports can reach into the repository; a bare specifier is
    // either a node builtin or, in the browser build, a mapped module.
    if (!spec.startsWith('.')) continue;
    const target = resolve(dirname(file), spec);
    const rel = relative(root, target);
    const insideEngine = rel.startsWith('engine/') || rel.startsWith('engine\\');
    const insideContracts = rel.startsWith('contracts/') || rel.startsWith('contracts\\');
    if (!insideEngine && !insideContracts) {
      offenders.push(`${relative(root, file)} → ${rel}`);
    }
  }
}

check(offenders.length === 0,
  offenders.length === 0
    ? 'de engine importeert alleen zichzelf en contracts/'
    : `de engine leunt op de game: ${offenders.join(', ')}`);

// The engine also promised to be pure: no DOM and no render library. These are
// easy to reach for (one `document.getElementById` is all it takes) and a single
// one makes the module untestable in Node.
const impure: string[] = [];
for (const file of engineFiles) {
  if (file.endsWith('_test.ts')) continue;
  const source = readFileSync(file, 'utf8');
  // Match real usage, not the word: comments may mention `window` freely.
  const patterns: Array<[RegExp, string]> = [
    [/(^|[^.\w])document\s*\./, 'document'],
    [/(^|[^.\w])window\s*\./, 'window'],
    [/(^|[^.\w])localStorage\s*\./, 'localStorage'],
    [/from\s+'three'/, 'three'],
  ];
  for (const [re, label] of patterns) {
    if (re.test(source)) impure.push(`${relative(root, file)} (${label})`);
  }
}
check(impure.length === 0,
  impure.length === 0
    ? 'de engine raakt geen DOM, geen opslag en geen render-bibliotheek'
    : `de engine is niet puur: ${impure.join(', ')}`);

// And the seam itself must stay small: a contracts file that grows a dependency
// on game or web would defeat the same rule from the other side.
const contractFiles = walk(join(root, 'contracts'));
const contractOffenders = contractFiles.filter((file) =>
  importsOf(file).some((spec) => {
    if (!spec.startsWith('.')) return false;
    const rel = relative(root, resolve(dirname(file), spec));
    return rel.startsWith('game') || rel.startsWith('web') || rel.startsWith('engine');
  }),
);
check(contractOffenders.length === 0,
  contractOffenders.length === 0
    ? 'contracts/ is een blad: het leunt op niets'
    : `contracts/ leunt op de rest: ${contractOffenders.map((f) => relative(root, f)).join(', ')}`);

if (failures > 0) {
  console.error(`\n${failures} agnosticisme-check(s) gefaald`);
  process.exit(1);
}
console.log('\nALLE AGNOSTICISME-TESTS OK');
