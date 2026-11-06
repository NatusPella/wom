# ADR 0013 — Eindeloze wereld met procedurele chunks en deltas

**Status:** geaccepteerd (epic #119, werkitem #118)
**Datum:** 2026-11-06

## Context

De wereld is één vaste `Heightmap` van 192 × 192 cellen (`WORLD_SIZE`,
`TERRAIN_SAMPLES`, 16 chunks). De hoogtemap zit in de save (u16 per sample) en
gaat bij een gast als volledige `serialize()` over de lijn. Groter maken kan met
dezelfde vorm (256 of 384), maar de eigenaar wil een **theoretisch eindeloze**
wereld; een vaste kaart blijft dan altijd te klein en de save groeit mee met de
kaart in plaats van met wat de speler heeft aangepast.

## Beslissing

De wereld wordt procedureel: `heightAt(ix, iz)` is een pure functie van seed en
coördinaten (fractal noise), zonder globale array. Chunks van 48 × 48 cellen
worden op aanvraag gegenereerd, gecached en weer vrijgegeven als ze buiten de
streaming-radius vallen. Bewerkingen (grond omhoog/omlaag, blokken) leven in een
sparse `Map<cel, delta>`; de save en de gast-overdracht bevatten seed, deltas en
spelers — geen hoogtemap.

Determinisme blijft de kern: dezelfde seed + dezelfde deltas geven op elke
machine dezelfde hoogtes, snapshot en serialize. Samen spelen deelt seed en
deltas; een gast genereert dezelfde chunks zelf.

## Gevolgen

- `WORLD_SIZE`/`TERRAIN_SAMPLES` verdwijnen als wereld-eigenschap; ze blijven
  alleen als chunk-constanten bestaan. Grenzen en "buiten de kaart" bestaan niet
  meer; wel een praktische streaming-radius en een verre-reis-test.
- Save- en protocolformaat veranderen: `STATE_VERSION`, `SAVE_VERSION` en
  `PROTO_VERSION` omhoog, met een migratie die een oude vaste kaart omzet in
  seed + deltas voor het gebied dat de speler had (of als "nieuwe wereld" leest
  als dat niet kan).
- `web/save-game.ts` en de tests die 192/16 aannemen worden herschreven; de
  browsercontrole loopt ver weg en ziet nieuwe chunks.
- Geheugen is begrensd door de streaming-radius, niet door de wereld.

## Afgewezen alternatieven

1. **Alleen groter (256 × 256).** Kleinste stap, maar de eigenaar wil eindeloos;
   over een jaar is dit weer te klein en de save groeit mee.
2. **Groter (384 × 384) met dezelfde array-vorm.** Zelfde bezwaar plus een trage
   save en een grote sprong in testtijd; geen eindeloosheid.
3. **Eindeloos zonder deltas (alleen seed, geen bewerkingen bewaren).** Simpel,
   maar dan verdwijnen gebouwde muren en gegraven grond bij herladen; dat breekt
   de kern van een sandbox.
4. **Wereld in de browser genereren en alleen een seed delen.** Dan verschillen
   bewerkingen tussen host en gast; de sim-first-regel verbiedt dat.

