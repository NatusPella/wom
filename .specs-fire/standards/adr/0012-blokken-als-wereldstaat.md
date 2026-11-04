# ADR 0012 - Blokken zijn wereldstaat op het bestaande raster

Status: voorgesteld — Datum: 2026-11-05

## Context

Issue #39 voegt de eerste bouwlaag toe: blokken die je neerzet en weer weghaalt.
Ze moeten door de host gesimuleerd worden, in de snapshot en de save staan, en een
gast moet hetzelfde blok op dezelfde plek zien. Daarmee is het de eerste echte
wereldstaat sinds de dieren die *niet* uit de seed volgt.

Drie vragen: waar wonen blokken, welk raster gebruiken ze, en wat doen ze met de
speler?

## Besluit

1. **`WorldState.blocks` en `Snapshot.blocks`** (`BlockState`: id, bx, bz, by,
   kind). Eén lijst, één telling (u16), één delta-blok. `STATE_VERSION` en
   `SAVE_VERSION` gaan naar 7 met een migratie; `PROTO_VERSION` mee (ADR 0009).
2. **Het raster is het bestaande terrein-raster.** `bx`/`bz` zijn celindices
   (0..95, `CELL_SIZE = 1 m`) en `by` is de stapel boven de grond (0..8). Geen
   tweede coördinatenstelsel: een blok staat op een cel die de speler al kent.
3. **Plaatsen kost één hout** en gebeurt in de cel 1,5 m vóór de speler, op de
   stapel van die cel. Breken haalt de bovenste stapel weg. Beide zijn
   sim-regels; de HUD leest dezelfde pure functies.
4. **Lopen gebruikt de stapel als grond.** `groundHeightAt(x, z)` is de
   terreinhoogte plus het aantal blokken in die cel. Een speler stapt dus op een
   blok, en de botsing is dezelfde regel als de vloer: geen aparte physics-laag.
5. **De tekening volgt de staat**: elk blok is een kubus van 1 m, op zijn cel.

## Waarom

- **Wereldstaat, geen presentatie.** Een blok verandert waar je kunt lopen en wat
  een gast ziet; het moet dus in de delta. De dieren zijn het voorbeeld: dezelfde
  lijst in `WorldState` en `Snapshot` houdt host en gast identiek.
- **Het terrein-raster, geen voxel-engine.** De wereld is al een heightmap van
  1 m-cellen; blokken op dat raster kosten geen tweede mesh-systeem, geen
  streaming en geen eigen coördinaten. De blokken voegen zich naar de wereld die
  er is (HANDOFF: één terrein, één sim).
- **Eén kubus, geen bloktypes.** Materiaalsoorten zijn een eigen werkitem; één
  bloktype houdt de bytevorm (5 bytes per blok) en de regel klein.
- **Stapel als grond in plaats van physics.** Een volwaardige botsingslaag
  (zijkanten, plafonds) is een eigen project. Door de stapel als grondhoogte te
  lezen kan de speler erop staan, en dat is de handeling die het werkitem vraagt.

## Afgewezen alternatieven

- **Blokken als heightmap-edits** (de terraform-weg). Dan is een blok geen object
  maar een hoogte, en kun je geen brug of dak boven je hoofd bouwen - precies wat
  #40 nodig heeft.
- **Een aparte voxel-wereld of chunk-systeem.** Dat is een tweede wereld naast de
  bestaande, met eigen streaming, meshing en save. De epic vraagt inhoud, geen
  nieuwe engine.
- **Zijwaartse botsing meteen meenemen.** Meer regels (welke kant, wanneer
  blokkeren, traplopen) en een groter risico op vastlopen; de stapel-als-grond
  geeft het grootste deel van het gevoel voor een fractie van de code.
- **Blokken gratis maken.** Dan is bouwen een onbeperkte editor en verliest de
  bijl zijn nut; één hout per blok houdt de lus heel.

## Gevolgen

- `WorldState`/`Snapshot` groeien met een lijst; de save-migratie zet v6 op "geen
  blokken", wat voor die wereld waar is.
- De speler kan op zijn eigen bouwwerk staan; van een blok af lopen is vallen,
  zoals van een heuvel.
- Plaatsen met de toets ingedrukt stapelt (elke stap kost hout) tot de
  stapellimiet; dat is bouwen, en het stopt vanzelf als het hout op is.
- Een blok breekt zonder teruggave: breken is opruimen, geen oogst.
