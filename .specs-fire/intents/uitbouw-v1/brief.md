# Intent: uitbouw — alles wat nog buiten scope stond

> Epic: #79 · Werkitems: #66–#78 · Vertakt van `main` na #57 (afbouw v1).

## Doel

De bewust uitgestelde onderdelen uit de eerdere epics alsnog bouwen, mijlpaal voor
mijlpaal, met dezelfde eisen als altijd: determinisme, Samen spelen,
browserbewijs, docs en een stand-comment per issue.

## Waarom

De v1 is af, maar de issues noemen expliciet wat er niet in zat: materiaalsoorten,
grotere bouwwerken, springen en plafonds, slijtage, een inventory, vliegende
dieren, jagen, agressieve soorten, bomen, een grotere wereld, textures en een
dedicated server. De eigenaar wil dat opgelost hebben als werk, niet als
wensenlijst. Daarbij zijn er "nog niet bekeken"-notities die meetbaar of
beslisbaar zijn (#78).

## Mijlpalen

### M1 — Bouwen afmaken (#66–#70)

Materiaalsoorten, bouwen over meerdere cellen, springen/plafonds, slijtage en
meerdere gereedschappen, inventory/hotbar. Dit raakt de staat (blokken,
spelerstoestand) en dus `STATE_VERSION`/`PROTO_VERSION` met migraties.

### M2 — Natuur uitbouwen (#71–#74)

Vliegende dieren met hoogte, jagen en vlees, agressieve soorten, bomen en planten
laten groeien. De dieren- en plantenstaat groeit; de utility-AI blijft dezelfde
vorm (scoren per actie), maar krijgt nieuwe acties.

### M3 — Wereld en net (#75–#77)

Grotere wereld met streaming en LOD, textures waar zinvol, en een
dedicated-servermodus met echte persistentie. Dit zijn de grootste items; de
wereldmaat en de deployment zijn de twee plekken waar de architectuur op de proef
wordt gesteld.

### M4 — Notities en hardware (#78)

Elke "nog niet bekeken"-noot krijgt een stand: meetbaar maken en testen, een
ontwerpbeslissing nemen, of een verificatiestappenplan voor de eigenaar. Niets
wordt "klaar" genoemd zonder bewijs.

## Succescriteria

- Elke mijlpaal is een eigen branch met tests, browserbewijs, docs en een
  stand-comment; merge met merge-commit na groene CI.
- `npm run check`, `npm run test`, `npm run build:web` en de browsercontrole
  groen; drie opeenvolgende browserruns als eindverificatie.
- Elke state-wijziging: `STATE_VERSION` + `PROTO_VERSION` omhoog met migratie en
  een lezer voor de oude vorm (ADR 0009).
- De hardwarepunten staan als "wacht op eigenaar" met een stappenplan in HANDOFF.

## Buiten scope

- Accounts, matchmaking, TLS, deployment-automatisering.
- Fotorealistische assets en een asset-pipeline.
- Een oneindige wereld of chunks buiten de kaart.
- Tag, release of publicatie zonder akkoord van de eigenaar.

## Volgorde en afhankelijkheden

1. #66 en #70 eerst: de hotbar bepaalt hoe je een materiaal kiest, en #67/#69
   lezen die keuze.
2. #68 hangt aan #52 (muren) en #39 (blokken); het is een regel in `stepPlayer`.
3. #71 moet vóór #72/#73: jagen en aanvallen hebben een dier met hoogte nodig om
   te kunnen vliegen of springen.
4. #74 deelt de plantenlijst met #36; doe het als losse uitbreiding.
5. #75 is de grote: eerst wereldmaat en chunks, dan LOD. #76 kan daarna.
6. #77 (dedicated server) deelt de kernel met #2/#8 en is een deployment, geen
   nieuwe kern.
7. #78 sluit af: elke noot krijgt een stand, en de checklist in HANDOFF wordt
   bijgewerkt.
