# Work item: bouwen afmaken (#51, #52)

> Epic #57 · mode: confirm · geen bytevormwijziging (blokken bestaan al)

## Doel

De twee gaten die de speler meteen voelt dichten: een dak om onder te staan en
muren waar je niet doorheen loopt.

## Acceptatie

### #51 — een dak boven je hoofd

- Kijk omhoog (pitch boven de drempel) en druk `Z`: het blok komt in de cel waar
  de speler staat, op dakhoogte (niveau >= 2), en kost één hout.
- `groundHeightAt` telt alleen de aaneengesloten stapel vanaf de grond: een dak
  boven je hoofd tilt je niet op.
- `shelterAt` is 1 onder een dak (of met twee muren); de natheidsregel en de HUD
  lezen dezelfde functie.
- In de regen stijgt de natheid onder een dak niet; zonder dak wel.
- De gast ziet het dak via de delta; determinisme-test blijft bit-identiek.
- Browsercontrole: omhoog kijken, `Z`, `__womStats().shelter === 1`, HUD zegt
  "beschut".

### #52 — muren die tegenhouden

- Beweging naar een cel die meer dan één blok hoger is wordt geblokkeerd; op één
  blok stappen mag.
- Langs de muur schuiven blijft mogelijk (alleen de as die de muur in gaat wordt
  geblokkeerd).
- Determinisme-test blijft bit-identiek; host en gast hebben dezelfde blokkade
  (afgeleid uit de staat, geen extra bytes).
- Browsercontrole: met een muur voor de speler komt hij niet in die cel.

## Buiten scope

- Schuine daken, daken over meerdere cellen in één handeling.
- Plafonds, over een muur springen, momentum langs muren.

## Notities

- Beide zijn regels in `game/build.ts`/`game/sim.ts`; de blokken zelf en hun
  bytevorm veranderen niet, dus `STATE_VERSION` blijft 7.
- De dak-detectie hoort in `game/shelter.ts`, naast de muren-regel, zodat er één
  plek is die "beschut" definieert.
  plek is die "beschut" definieert.
