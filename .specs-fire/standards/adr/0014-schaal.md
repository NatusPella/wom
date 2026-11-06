# ADR 0014 — Eén metrische schaal: speler, blokken en terrein

**Status:** geaccepteerd (issue #164)
**Datum:** 2026-11-06

## Context

De wereld gebruikte overal losse getallen: cellen van 1 m, een speler met ogen op
1,70 m, blokken van 1 m, bereik van 1,5–2,2 m — maar het terrein had een
**maximum van 8 m** en golflengtes van 4,5–26 m. Een "berg" was daardoor vier
keer de speler hoog en de hele kaart oogde als een miniatuurmodel. Ook de
bewerkingsstap (R/F = 1 m) en de zichtbare korrel stonden los van die maten.

## Beslissing

**1 game-unit = 1 meter, overal.** Er komt één `game/scale.ts` met de tabel hieronder;
andere bestanden leiden hun constanten daaruit af of verwijzen ernaar in een
comment. De getallen die de speler ziet (HUD, prompts, docs) blijven meters.

| grootheid | waarde | betekenis |
|---|---|---|
| 1 unit | 1 m | alle coördinaten, hoogtes, afstanden |
| speler | 1,8 m | ooghoogte 1,70 m, hoofdruimte 12 cm |
| bouwblok | 1 m³ | bewust stylised voxelgrid; één cel = één blok |
| terreinresolutie | 1 m (horizontaal en verticaal) | hoogtes zijn hele meters |
| zeeniveau | 1,6 m | zoals nu; kust en strand blijven herkenbaar |
| reliëf | 0–48 m | heuvels 10–25 m, toppen tot 48 m |
| golflengtes | 120 / 40 / 11 / 4,5 m | grof naar fijn, zoals een echt landschap |
| bewerkingsstap | 1 m | R/F = één terreinlevel = één bouwblok |
| loop-/jogsnelheid | 4,6 m/s | hard draf tempo; geen sprintknop |
| sprong | 0,75 m hoog | minder dan een blok; trappen zijn stapelwerk |
| opstap | 1,05 m | je stapt automatisch op één blok (genre-conventie) |
| interactiebereik | 2,2 m | arm + voorover leunen, niet meer |
| plaatsbereik | 1,5 m | dichterbij dan het interactiebereik |

De **bouwblokken blijven 1 m** en de **bewerkingsstap blijft 1 m**: dat is één
grid, één level, één blok. Dat is een bewuste stilering (zoals Minecraft), geen
bewering dat een mens een kubus van een meter tilt. Alles wat *niet* bouwen is
(speler, dieren, bomen, water, reliëf) volgt de echte maat.

## Gevolgen

- Nieuwe werelden krijgen echt reliëf: heuvels van tientallen meters, kustlijnen
  met strand, rots boven de boomgrens. `MAX_HEIGHT` gaat van 8 naar 48.
- Oude saves mogen hun wereld niet verliezen. Het wereldstaat-formaat krijgt een
  **legacy-eiland**: een save van vóór deze wijziging draagt de oude 192 × 192 m
  regio, waarbinnen de oude terreinregel (`legacyBaseHeightAt`, max 8 m) geldt.
  Daarbuiten geldt het nieuwe reliëf. Nieuwe werelden hebben geen legacy-regio.
  `STATE_VERSION` 13 → 14, `SAVE_VERSION` 13 → 14, `PROTO_VERSION` 14 → 15.
- Terreinkleuren, rotsgrens en strandbreedte gaan van vaste meters naar fracties
  van het reliëf, zodat ze op elke hoogte kloppen.
- De browsercontrole en de terreintests krijgen de nieuwe hoogtes; de
  oude-save-migratie krijgt een test die de oude grond op dezelfde plek houdt.

## Afgewezen alternatieven

1. **Alleen de getallen mooier maken zonder legacy-regio.** Oude saves zouden
   hun niet-bewerkte grond verliezen — precies de save-contractregel (#133).
2. **Hoogtes in decimeters of centimeters opslaan.** Verdubbelt de wire-bytes en
   vraagt een grotere sprong; 1 m is consistent met het bouwgrid.
3. **Bouwblokken verkleinen naar 0,5 m.** Dan moet elke muur, elk dak en elke
   test mee, en wordt bouwen twee keer zo veel klikken zonder dat de wereld er
   echter van wordt.
4. **Alleen de speler groter maken (ogen op 2,5 m).** Dat maakt het reliëf nog
   kleiner; het probleem zat in het terrein, niet in de camera.
