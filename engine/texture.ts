// Procedurele textures (#76): een klein, deterministisch patroon per materiaal.
//
// Geen bestanden, geen CDN: de textuur wordt in code gemaakt uit een hash van de
// materiaalsleutel. Dezelfde sleutel geeft altijd dezelfde bytes, dus een check
// kan de textuur testen zonder GPU, en de wereld houdt zijn "procedurele art in
// code"-afspraak.
//
// De engine kent geen game: dit is een generieke RGBA-generator, net als de
// rest van engine/.

/** Een klein RGBA-beeld dat de renderer als textuur kan uploaden. */
export interface ProceduralTexture {
  /** Breedte en hoogte in pixels (vierkant). */
  size: number;
  /** RGBA-bytes, `size * size * 4` lang. */
  data: Uint8Array;
}

/** FNV-1a over een string, als basis voor de ruis. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Een deterministische 0..1 waarde per pixel, uit de sleutel en de positie. */
function pixelNoise(seed: number, x: number, y: number): number {
  let h = seed ^ Math.imul(x + 1, 0x9e3779b1) ^ Math.imul(y + 1, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/**
 * Genereer een vierkante grijswaarden-textuur met een lichte korrel. De renderer
 * vermenigvuldigt hem met de paletkleur, dus de textuur zelf is kleurloos en
 * alleen contrast.
 *
 * `strength` bepaalt hoeveel het patroon afwijkt van effen (0 = effen, 1 = veel
 * korrel). Standaard 0,18: zichtbaar als textuur, maar geen ruis die het
 * laagpoly-beeld kapotmaakt.
 */
export function noiseTexture(key: string, size = 16, strength = 0.18): ProceduralTexture {
  const seed = hash(key);
  const data = new Uint8Array(size * size * 4);
  const base = 0.82;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Twee schalen: een grove korrel per 4 pixels en een fijne per pixel.
      const coarse = pixelNoise(seed, x >> 2, y >> 2);
      const fine = pixelNoise(seed ^ 0x5bd1e995, x, y);
      const value = base + (coarse - 0.5) * strength + (fine - 0.5) * strength * 0.5;
      const grey = Math.max(0, Math.min(255, Math.round(value * 255)));
      const offset = (y * size + x) * 4;
      data[offset] = grey;
      data[offset + 1] = grey;
      data[offset + 2] = grey;
      data[offset + 3] = 255;
    }
  }
  return { size, data };
}

/** Welke material keys een textuur krijgen (#76): alleen wat baat heeft. */
export function wantsTexture(materialKey: string): boolean {
  if (materialKey === 'terrain' || materialKey === 'water') return false;
  // Alles wat klein en dichtbij is (blokken, planten, dieren, vuur) krijgt korrel;
  // de lucht en het terrein niet: die hebben hun eigen kleurverloop.
  return true;
}
