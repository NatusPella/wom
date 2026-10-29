# ADR 0001 — De naad: runtime vs wereld

Status: voorgesteld · Datum: 2026-10-29

## Context

World of Macedonia (reborn) en GDE Groningen moeten op dezelfde engine draaien,
maar hun wereld is fundamenteel anders: GDE is een gestreamde OSM-stad (vaste
gebouw/weg-meshes), WoM een bewerkbare voxel-wereld (chunks, greedy meshing,
blokken plaatsen/verwijderen). De verleiding is om "één universele engine" te
bouwen die beide werelden kan.

## Besluit

We delen **alleen de runtime** (loop, scene, camera, input, save, audio,
quality, spatial grid, workers, a11y, dev-tools) en niet de wereld-tech. De
naad is de `WorldProvider`-interface: de runtime kent alleen `load` / `update` /
`renderables` / `raycast` / `dispose`. De voxel-mesher (greedy meshing, Perlin)
hoort in de WoM-game-laag, niet in de engine.

De deterministische wereldlogica (`Sim`) en de net-laag (`Transport`) volgen
hetzelfde principe: gedeelde kernel, game-specifieke implementatie.

## Waarom

- De "wereld" is het minst herbruikbare deel; de runtime het meest.
- Een wereld-agnostische runtime is precies het deel dat niets met Groningen
  of Macedonië te maken heeft en maar één keer onderhouden moet worden.
- Door de naad als interface te leggen, kan GDE later op dezelfde runtime
  migreren zonder dat WoM of de engine daarvoor wordt aangepast.

## Afgewezen alternatieven

- **Eén universele engine** die ook voxel-meshing en OSM-streaming bevat:
  premature generalisatie; de verkeerde abstractie voor beide games.
- **Per game een eigen runtime** (huidige situatie van GDE): dubbele
  onderhoudskosten, geen "één engine".

## Gevolgen

- `contracts/world-provider.ts` is de canonieke interface.
- GDE migreert later (strangler) naar deze runtime; zijn huidige `scene3d.js`
  wordt dan een `WorldProvider`-implementatie.
