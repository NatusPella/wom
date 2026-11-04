# ADR 0006 - Gladheid is snelheid als toestand, geen vertraging in de renderlaag

Status: voorgesteld — Datum: 2026-11-01

## Context

Issue #25 voegt gladheid toe: op natte grond glijdt de speler door als hij een
toets loslaat. Dat is de eerste keer dat de besturing van de speler *niet*
onmiddellijk is. Daarmee komt een vraag op die je maar één keer goed kunt
beantwoorden, want het antwoord staat in de bytevorm van de save.

De verleiding is groot om het in de renderlaag te doen. De bestaande regel is
juist dat weer-effecten daar horen (ADR 0005: natte grond, regen, sneeuw), en
gladheid *voelt* als een weer-effect. Maar er is een verschil dat ertoe doet:
natte grond verandert wat je ziet, gladheid verandert **waar je eindigt**.

## Besluit

1. `PlayerState` krijgt `vx` en `vz` (cm/s, integers) en dat is **momentum**:
   de snelheid waarmee het lichaam beweegt, niet de richting die de speler vraagt.
2. `STATE_VERSION` gaat naar 2. `decodeState` en `decodeSnapshot` lezen v1 én v2;
   een v1-speler krijgt `vx = vz = 0`. Een v2-save in een oudere build is
   onleesbaar en dat is de bedoeling.
3. De regel zelf staat in `game/weather.ts`, als twee pure functies naast elkaar:
   `slipperiness(w)` (0 = grip, 1 = spekglad) en `tractionPerSecond(slip)`. De sim
   gebruikt ze, de HUD leest ze, en niets anders rekent ze opnieuw uit.
4. De grond begrenst de **verandering** van snelheid, niet de snelheid zelf: per
   stap mag de snelheid hoogstens `WALK_SPEED * tractionPerSecond(slip) * dt`
   cm/s opschuiven richting wat de toetsen vragen.

## Waarom

- **Het is speltoestand, dus het moet over de lijn.** De host simuleert; een gast
  ziet de host doorschuiven en zichzelf niet als de snelheid alleen lokaal
  bestaat. Snelheid in `PlayerState` betekent dat de bestaande snapshot het al
  meeneemt, zonder protocolwijziging en zonder extra bericht.
- **Pure functie van `(seed, tick)` betekent gratis overeenstemming.** De
  gladheid komt uit het weer, het weer uit `(seed, tick)`, en beide clients
  hebben dat al. Er gaat geen enkel getal over de lijn, en een gast kan niet
  verder glijden dan de host omdat zijn eigen plasjes anders opdroogden.
- **Wrijving is een kracht, geen damping-factor.** Een dempingsfactor per stap
  kan alleen "hij remt" uitdrukken; de remweg is dan een meetkundige reeks en
  dus altijd kort. Met een vertraging in cm/s² is de remweg `v²/(2a)`: één getal
  geeft zowel een korte hop op nat asfalt als een lange glijbaan op ijs. Dat is
  precies het verschil dat de speler moet voelen, uit één constante.
- **De verandering begrenzen, niet altijd remmen.** Als de grond de speler ook
  afremt terwijl hij een toets inhoudt, wordt hij in de regen langzamer. Dan maakt
  regen de speler traag in plaats van glibberig, en dat is een andere feature.
  Daarom geldt de grens voor *hoe snel de snelheid mag veranderen*, in beide
  richtingen; de topsnelheid blijft gelijk (`game/slip_test.ts` meet dat).
- **Droge grond houdt geen glijfase.** Onder een drempel (0,05) zet de sim de
  snelheid direct gelijk aan wat de toetsen vragen. Zo blijft het spel buiten het
  weer exact zoals het was, en is er geen "bijna stil" dat alsnog doorwerkt.

## Afgewezen alternatieven

- **Gladheid in de renderlaag** (de camerapositie na-ijlen). De speler zou op
  zijn scherm doorschuiven terwijl de sim hem al stil heeft gezet: de host ziet
  iets anders dan de gast, interacties (terraformen, vallen) gebeuren op een
  andere plek dan waar hij staat, en de volgende sessie vindt de speler terug
  waar de sim hem had. Afgewezen.
- **Snelheid als los, niet-geserialiseerd veld in de sim.** Bespaart twee bytes
  en breekt de belofte dat een gast dezelfde wereld ziet: na een save of een late
  join staat iedereen stil terwijl de wereld doorging. Afgewezen.
- **Een `slide`-getal per stap in de state opslaan** (zoals het issue het eerst
  noemde). Dat is een tweede bron van waarheid naast `slipperiness(w)`; als de
  twee ooit uiteenlopen, glijdt de speler anders dan de HUD belooft. De state
  bewaart wat een feit is (de snelheid), niet een tussenstap. Afgewezen.
- **`SAVE_VERSION` niet ophogen.** Dan laadt een oude save zonder melding en
  zonder de nieuwe velden, en is de migratie stil. De versie gaat mee naar 2 met
  een migratie die de speler vertelt wat er gebeurt. Afgewezen.
- **Gladheid uit de natte-grond-renderer halen** (`web/wet-ground.ts`). Die
  droogt met de klok van de renderer op, dus twee clients met een andere
  frametijd zouden anders glijden. Afgewezen.

## Gevolgen

- `game/state.ts` heeft twee versies in de lezer en een `STATE_VERSION_MIN`; een
  nieuwe versie erbij is een tak in `readPlayer`, geen tweede lezer.
- `web/save-game.ts` staat op `SAVE_VERSION = 2` met een v1→v2-migratie, en
  `scripts/browser-check.mjs` leest de versie uit de bron in plaats van hem te
  herhalen, zodat een volgende bump geen controle breekt die niets met het
  weer te maken heeft.
- Wie later een tweede kracht op de speler zet (wind, ijs, een helling), doet
  dat in `stepPlayer` op dezelfde snelheid, en niet in de renderer.
