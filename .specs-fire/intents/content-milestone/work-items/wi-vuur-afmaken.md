# Work item: vuur afmaken (#33, #34)

> Epic #41 · mode: confirm · geen bytevormwijziging

## Doel

Het vuur van "aan of uit" naar "iets om te onderhouden" brengen: doven,
aanwakkeren, en warmte die van afstand en weer afhangt in plaats van een cirkel
van drie meter.

## Acceptatie

### #33 — doven en aanwakkeren

- `USE` binnen `FIRE_WARMTH_CM` van een brandend vuur haalt het vuur weg.
- `FIRE` bij een brandend vuur kost één hout en zet `remainingMs` terug naar
  `FIRE_BURN_MS` (nooit erboven), mits de speler hout heeft.
- De HUD leest dezelfde pure functie als de sim; een gast ziet hetzelfde vuur
  verdwijnen of langer branden.
- Test in `game/wet_test.ts` (of een nieuwe `game/fire_test.ts`): doven, weigeren
  zonder hout, aanwakkeren precies één hout, geen tweede vuur op dezelfde plek.
- Browsercontrole: vuur aanleggen → `USE` dooft → opnieuw aanleggen → `FIRE` met
  hout wakkert aan.

### #34 — warmte uit afstand en weer

- Pure functie: warmte 1 op het vuur, 0 op `FIRE_WARMTH_CM`, monotoon dalend
  daartussen; regen en kou dempen hem.
- `chillFactor`, droogsnelheid en HUD-uitleg gebruiken die ene functie; de
  `warms()`-binair blijft alleen als "is er een vuur in de buurt".
- Test: dezelfde speler droogt sneller op 1 m dan op 2,5 m, en langzamer in de
  regen dan droog; deterministische test blijft bit-identiek.

## Buiten scope

- Andere brandstoffen, rook, vuur dat overslaat.
- Wind als aparte weervariabele; onderdak is #40.

## Notities

- `game/fire.ts` is puur en blijft dat: geen `Sim`-state, geen THREE.
- De warmte is afgeleid van staat + `(seed, tick)`, dus er gaat niets extra over
  de lijn en de gast rekent hetzelfde uit.
