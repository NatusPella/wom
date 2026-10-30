# ADR 0003 — Weer en seizoenen zijn een pure functie van (seed, tick)

Status: aangenomen · Datum: 2026-10-30

## Context

Het spel heeft weer en seizoenen nodig: temperatuur en regen moeten de dorst en
honger van spelers en dieren beïnvloeden, en bessen moeten in de winter trager
groeien dan in de lente. De verleidelijke aanpak is een `weather`-veld in
`WorldState` dat de host elke tick bijwerkt.

Dat botst met twee bestaande eigenschappen van het ontwerp:

1. **`serialize()` is bit-identiek en deterministisch** (zie `contracts/sim.ts`
   en de determinisme-tests). Elk nieuw veld dat per tick verandert, moet mee in
   de save én in de snapshot, en elke afronding wordt een bron van drift tussen
   host en gast.
2. **De naad is smal.** De net-kernel transporteert bytes en weet niets van de
   wereld; een weerbericht als apart berichttype zou de kernel wereldkennis
   geven.

Daar komt bij dat weer *afgeleide* informatie is: het is geen spelersbeslissing
en er valt niets aan te bedriegen. Het hoeft dus niet gesynchroniseerd te worden
zolang iedereen hetzelfde kan uitrekenen.

## Besluit

`weatherAt(seed, tick)` in `game/weather.ts` is een **pure functie**: geen staat,
geen klok, geen `Math.random`, alleen integer-hash-gebaseerde value noise over
weerblokken van 45 s en een seizoensklok van 3 dagen per seizoen.

- Seizoen, temperatuur, licht, slagregen-intensiteit en de afgeleide
  behoeftefactoren komen allemaal uit die twee getallen.
- `TerrainSim` heeft een `weather`-getter die het resultaat per tick cachet; er
  staat **geen weer in `WorldState`** en er gaan **geen extra bytes** over de
  lijn.
- De behoeftes worden geschaald via de *periode* (`scaledEvery`), niet via de
  hoeveelheid: één heel milli-need per periode houdt de opgeslagen toestand een
  exact geheel getal, zodat `serialize → deserialize` bit-identiek blijft.
- De renderer krijgt `setSky({light, gloom, wet})` en past lichtsterkte en
  luchtkleur aan; de HUD toont één Nederlandse regel
  (`lente · bewolkt · 20°`).

## Waarom

- **Nul bytes, nul drift.** Host en gast leiden hetzelfde weer af uit dezelfde
  seed en tick, die ze al delen. Er kan dus nooit onenigheid over het weer zijn,
  ook niet na een late join of een rebind.
- **Geen nieuwe wereldkennis in de kernel.** De naad blijft zoals hij is.
- **Determinisme blijft testbaar.** De bestaande determinisme-test dekt het weer
  automatisch mee, omdat het weer geen staat is.
- **Goedkoop.** Eén hash per weerblok plus een cache per tick.

## Afgewezen alternatieven

- **Weer in `WorldState` + delta's meesturen**: meer bytes, meer afrondingen,
  en een nieuwe bron van host/gast-drift voor informatie die niemand kan
  beïnvloeden. Afgewezen.
- **Weer als apart berichttype in de net-kernel**: geeft de kernel wereldkennis
  en breekt de bytes-grens uit `contracts/sim.ts`. Afgewezen.
- **Fractionele behoefte-accumulator om de multiplier toe te passen**: de eerste
  implementatie. Die faalde de determinisme-test, omdat de carry niet in
  `serialize()` zit en dus na `deserialize` verschilt. Vervangen door de
  periode schalen. Afgewezen.
- **Echt gesimuleerde wervelwinden/wolken als deeltjessysteem**: buiten scope;
  het weer is sfeer en een behoeftefactor, geen physics.

## Gevolgen

- Wie het weer wil veranderen (seizoenen langer, extremere stormen), past
  `weather.ts` aan; de sim en de kernel merken daar niets van.
- Weer is per definitie **niet** beïnvloedbaar door spelers. Zodra iemand het
  weer wil kunnen veranderen (een ritueel, een gebouw), is dat een
  spelersbeslissing en hoort die wél in `WorldState` — dan vervalt dit besluit
  voor dat deel.
- De HUD-regel en `SEASON_NAMES`/`WEATHER_NAMES` zijn de enige spelergerichte
  teksten; die zijn Nederlands, zoals de constitution eist.
