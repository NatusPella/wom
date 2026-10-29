# Handoff — stand van zaken

> Voor de volgende agent/sessie. Lees ook `AGENTS.md` (constitution) en
> `.specs-fire/standards/system-architecture.md` (de naad).

## Wat er staat (alles op `main`, gepusht)

- **Fundering**: naad-contracten (`contracts/`), specs (`.specs-fire/standards/`),
  ADR 0001, `AGENTS.md`, `README.md`.
- **Net-kernel** (`net/`, epic #2): `memtransport`, `protocol` (Reliable +
  handshake), `session` (host/gast, slots 0..15, rebind), `interp`, `klok`.
  Puur (geen THREE/DOM/klok) en getest.
- **Engine-runtime** (`engine/`, epic #3): `loop`, `engine`, `spatial`, `input`,
  `save`, `quality`, `devflags`, `a11y`. Puur en getest.
- **Demo** (`game/` + `web/`): first-person loop over een RCT-achtig
  vlakken-terrein (Three.js **lokaal**, geen CDN), met terraformen.

## Draaien

```bash
cd wom
npm install
npm run check      # tsc --noEmit
npm run test       # alle net/engine/game *_test.ts
npm run build:web  # tsc -> dist/ + kopieert lokale three.module.js
node scripts/serve.mjs   # -> http://localhost:8123
```

## Stand van het terrein (werk in uitvoering)

De look is nog niet definitief. Huidige versie: first-person, gekwantiseerde
hoogtes + flat-shading (platte vlakken + hellingen, RCT 1&2-look). Er staan ook
alternatieven in de repo:

- `game/voxel.ts` + `game/world-voxel.ts` — terraced voxel-wereld (met water).
- `web/render-three.ts` — heeft ook `setIsoCamera` (orthografische iso-view) en
  `pickRay`.
- `game/terrain.ts` — de heightmap-wereld (nu gekwantiseerd voor de RCT-look).

De gebruiker wil "alles een plane met overgangen", first-person. Stem de
vlakgrootte/helling/kleuren nog af.

## Open

- **Terrein-look** afstemmen (vlakgrootte, helling, kleuren).
- **Epic #3 afronden**: Samen spelen op de (terrein-)sim; ongebruikte
  voxel/iso-delen opruimen of documenteren.
- **Daarna de game**: survival (health/honger/dorst) + utility-AI-natuur
  (dieren met een utility-curve).

## Checks voor je begint

`npm run check` + `npm run test` moeten groen zijn (14 testbestanden). De
resterende git-state: schoon, `main` == `origin/main`.
