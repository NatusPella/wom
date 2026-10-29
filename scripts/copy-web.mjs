// Copy the static web assets into dist/ after tsc has emitted the JS:
// web/index.html and the local three.module.js (no CDN at runtime).
import { copyFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const dist = join(root, 'dist');
mkdirSync(dist, { recursive: true });

copyFileSync(join(root, 'web', 'index.html'), join(dist, 'index.html'));

const three = join(root, 'node_modules', 'three', 'build', 'three.module.js');
if (!existsSync(three)) {
  console.error('three.module.js niet gevonden; draai eerst: npm install');
  process.exit(1);
}
copyFileSync(three, join(dist, 'three.module.js'));

console.log('dist klaar: index.html + three.module.js (lokaal)');
