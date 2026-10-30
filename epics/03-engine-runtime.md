# Epic: Engine-runtime (wereld-agnostisch)

> Epic-issue: #3
> Repo: `engine`.

## Doel

De wereld-agnostische runtime bouwen die elke game via de `WorldProvider`-
interface draait: de lus, scene + camera, input, save/migratie, audio,
quality/presets, spatial grid, workers, a11y en dev-tools. De runtime kent alleen
de naad (`load`/`update`/`renderables`/`raycast`/`dispose`) en weet niets van
voxels of OSM-steden. Eerste mijlpaal: een WoM-voxel-loop draait erop, inclusief
lokaal Samen spelen.

## Waarom

World of Macedonia (voxel survival-sandbox) en GDE Groningen (OSM-stad) zijn
werelden die fundamenteel verschillen, maar ze delen de saaie, dure rand: de
loop, het tekenen, invoer, opslaan, audio, kwaliteit, spatial queries, workers,
toegankelijkheid en tooling. Door alleen dát als runtime te delen (en de
wereld-tech achter `WorldProvider` te laten), onderhouden we één engine in plaats
van twee. De ADR `0001-de-naad-runtime-vs-wereld` is de basis; dit epic is de
eerste implementatie van die runtime.

## Scope

- **loop** — vaste-stap-simulatielus die de framevolgorde afdwingt: input
  verzamelen/ontvangen → `sim.step(dt)` → `WorldProvider.update(dt, camera)` →
  `renderables()` tekenen → HUD/audio → `input.endFrame()`. Geïmplementeerd als
  `engine/host.ts` (`WorldHost`): de game levert `step`/`camera`/`present`, de
  runtime bepaalt de volgorde, laadt de wereld en telt de frames.
- **scene + camera** — een minimale renderbaar-voorziening en camera die de
  runtime doorgeeft aan `WorldProvider.update` en `renderables`.
- **input** — herbindbare invoer, met ondersteuning voor toetsenbord/muis,
  controller en touch.
- **save + migratie** — opslaan/laden van de sim (via `serialize`/`deserialize`)
  en migratie tussen versies.
- **audio** — geluidsvoorziening los van de wereld (`engine/audio.ts`; de wereld
  meldt wat er gebeurt, de runtime bepaalt hoe het klinkt).
- **quality/presets** — kwaliteitsniveaus en automatische preset.
- **spatial grid** — een lichte spatial/collision-primitive die de game kan
  hergebruiken.
- **workers** — offload van geometry (meshing) en sim naar workers waar nuttig.
  De framing (`engine/worker/mesh-offload.ts`: id, ok, transferables,
  latest-wins) is wereld-agnostisch; de mesh-functie zelf hoort bij de wereld.
- **a11y** — toegankelijkheidsvoorzieningen in de runtime.
- **dev-tools** — overlay/debug-hulpmiddelen.
- De `WorldProvider`-plugin: de runtime draait tegen de interface, niet tegen een
  concrete wereld.

## Acceptatiecriteria

- Een WoM-voxel-loop draait op de runtime: de game levert een `WorldProvider` en
  de runtime stuurt de volledige framevolgorde aan.
- De eerste mijlpaal werkt: lokaal Samen spelen (host + gast) draait op de
  runtime, met de net-kernel eronder.
- Input is herbindbaar en werkt op controller en touch; save + migratie laden een
  eerdere save correct.
- Worker-offload draait voor geometry/sim zonder de hoofdloop te blokkeren.
- De runtime importeert geen voxel- of OSM-specifieke code; alles game-specifiek
  zit achter de `WorldProvider`-interface.
- Dev-tools en a11y-voorzieningen zijn bruikbaar tijdens het draaien.

## Buiten scope

- Voxel-techniek (greedy meshing, Perlin, chunk-beheer) en OSM-streaming: die
  horen in de game-laag (`world-of-macedonia` respectievelijk `gde-groningen`).
- De `Sim`-implementatie en de net-kernel zelf; de runtime verbindt ze, bouwt ze
  niet.
- De dedicated-server-modus en de WebRTC/IPC-adapters (zie het net-kernel-epic).
