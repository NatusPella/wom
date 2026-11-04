# Work item: bouwen en gereedschap (#38, #39, #40)

> Epic #41 · mode: confirm · #38 en #39 raken `STATE_VERSION`/`PROTO_VERSION`

## Doel

De eerste lus waarin de speler de wereld blijvend verandert: een bijl om sneller
hout te hakken, blokken om neer te zetten en weg te halen, en een dak dat je
tegen de regen beschermt.

## Acceptatie

### #38 — bijl en hout hakken

- Bijl maken van twee hout; daarna geeft een struik drie hout in plaats van één.
- `PlayerState.tool` (één byte) is spelerstoestand: het reist mee in de snapshot
  en de save, dus een gast ziet en gebruikt zijn eigen bijl.
- `STATE_VERSION` +1 en `PROTO_VERSION` minstens zo hoog; een oude save leest als
  "geen bijl".
- Test: bijl maken kost precies twee hout en kan één keer; met bijl drie hout,
  zonder één; determinisme; gast ziet de bijl.
- Buiten scope: slijtage, meerdere gereedschappen, inventory-UI met vakken.

### #39 — blokken plaatsen en verwijderen

- `WorldState.blocks` als wereldstaat, dus in snapshot, save en late join.
- Plaatsen voor de speler (op de grond of op een bestaand blok), verwijderen met
  dezelfde toets plus modifier; blokken zijn stevig (botsing/hoogte).
- `STATE_VERSION` +1 en `PROTO_VERSION` minstens zo hoog; migratie; een gast ziet
  hetzelfde blok.
- Test: plaatsen/verwijderen binnen één stap, staan op een blok, save en late
  join herstellen de blokken, determinisme.
- Buiten scope: materiaalsoorten, physics/instorting, hotbar-UI.

### #40 — schuilplaats geeft beschutting

- Pure regel op de blokken: beschut als er een dak boven de speler is (of een
  omsloten ruimte); dan geen natheid uit regen en minder kou.
- Geen extra bytes: de regel leest de blokken uit de state, dus host en gast
  rekenen hetzelfde uit.
- Test: onder een dak stijgt de natheid niet in de regen, in de open lucht wel;
  zonder blokken verandert er niets.
- Browsercontrole: dak bouwen, in de regen blijven staan, natheid stijgt niet.
- Buiten scope: muren als windbreker, interieur-systeem.

## Volgorde en afhankelijkheden

1. #38 (raakt `PlayerState`, kleine bump).
2. #39 (raakt `WorldState`, grotere bump; botsing en render).
3. #40 (volgt op #39; leest alleen blokken).

Elke PR verhoogt `STATE_VERSION` en `PROTO_VERSION` met één; de volgorde van
mergen bepaalt het nummer, dus merge in deze volgorde en niet anders.

## Notities

- Blokken zijn de eerste wereldstaat sinds de dieren die niet uit de seed volgt;
  daarom is de delta-route uit ADR 0002 opnieuw het bewijs dat Samen spelen werkt.
- Een blok is een kubus op het node-raster van het terrein; dat houdt de botsing
  en de mesh eenvoudig en deterministisch.
