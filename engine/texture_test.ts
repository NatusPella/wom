// Procedurele textures (#76). Run: node engine/texture_test.ts
//
// De textuur is puur en deterministisch: dezelfde sleutel geeft dezelfde bytes,
// dus dit kan zonder GPU en zonder browser getest worden. De renderer plakt hem
// als map op de materialen; deze test pint alleen de generator en de regel welke
// materialen er een krijgen.

import { noiseTexture, wantsTexture } from './texture.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

const block = noiseTexture('block-0');
check(block.size === 16, `standaard 16×16 (${block.size})`);
check(block.data.length === 16 * 16 * 4, `RGBA per pixel (${block.data.length} bytes)`);
check(block.data.every((value, index) => index % 4 !== 3 || value === 255),
  'elke pixel is dekkend');

const again = noiseTexture('block-0');
check(block.data.every((value, index) => value === again.data[index]),
  'dezelfde sleutel geeft dezelfde bytes');

const other = noiseTexture('block-1');
check(other.data.some((value, index) => value !== block.data[index]),
  'een andere sleutel geeft een ander patroon');

const flat = noiseTexture('block-0', 8, 0);
const greys = new Set<number>();
for (let i = 0; i < flat.data.length; i += 4) greys.add(flat.data[i]);
check(greys.size === 1, `zonder sterkte is de textuur effen (${greys.size} grijstinten)`);
check([...greys][0]! > 0 && [...greys][0]! < 255, 'en niet zwart of wit');

check(wantsTexture('block-1'), 'blokken krijgen een textuur');
check(wantsTexture('tree'), 'bomen ook');
check(wantsTexture('animal-0'), 'dieren ook');
check(!wantsTexture('terrain'), 'het terrein niet: dat heeft vertexkleuren');
check(!wantsTexture('water'), 'water niet: dat is een vlak');

if (failures > 0) {
  console.error(`\n${failures} test(s) gefaald`);
  process.exit(1);
}
console.log('\nALLE TEXTUUR-TESTS OK');
