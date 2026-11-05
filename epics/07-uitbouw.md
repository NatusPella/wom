# Epic: Uitbouw — alles wat nog buiten scope stond

> Epic-issue: #79
> Bouwt op: epic #41 (inhoud) en #57 (afbouw naar v1).

## Doel

Alles wat in de issues als "buiten scope" of "nog niet bekeken" stond, uitbouwen
tot werkende functies — mijlpaal voor mijlpaal — met dezelfde eisen als altijd:
determinisme, Samen spelen, browserbewijs en docs.

## Waarom

De v1 is af, maar de issues noemen bewust uitgestelde onderdelen: materiaalsoorten,
grotere bouwwerken, springen en plafonds, slijtage, een inventory, vliegende dieren,
jagen, agressieve soorten, bomen, een grotere wereld, textures en een dedicated
server. De eigenaar wil die allemaal opgelost hebben, niet als wensenlijst maar als
werk.

## Mijlpalen en werkitems

### M1 — Bouwen afmaken

- #66 materiaalsoorten voor blokken
- #67 bouwen over meerdere cellen in één handeling
- #68 springen op blokken en plafonds
- #69 slijtage en meerdere gereedschappen
- #70 inventory en hotbar

### M2 — Natuur uitbouwen

- #71 vliegende dieren met hoogte
- #72 jagen en vlees
- #73 agressieve soorten
- #74 bomen en planten planten en groeien

### M3 — Wereld en net

- #75 grotere wereld met streaming en LOD
- #76 textures voor zover zinvol
- #77 dedicated server-modus met echte persistentie

### M4 — Notities en hardware

- #78 hardware-verificatie en de resterende notities

## Buiten scope

- Accounts, matchmaking, TLS en deployment-automatisering.
- Fotorealistische assets en een asset-pipeline.
- Een oneindige wereld of chunks buiten de kaart.
- Tag, release of publicatie: dat vraagt expliciet akkoord van de eigenaar.

## Per functie: Samen spelen

| Functie | Van de wereld? | Gast doet mee? | Wie heeft de voortgang? | Test |
| --- | --- | --- | --- | --- |
| Materiaalsoorten (#66) | ja, blokstaat | via delta | host | blocks_test + browser |
| Bouwen in één handeling (#67) | ja, blokstaat | via delta | host | blocks_test + browser |
| Springen/plafonds (#68) | afgeleid van staat | zelfde regel | host | physics-test + browser |
| Slijtage/gereedschap (#69) | ja, spelerstoestand | via snapshot | host | tools_test + browser |
| Inventory (#70) | ja, spelerstoestand | via snapshot | host | tools_test + browser |
| Vliegende dieren (#71) | ja, dierstaat | via delta | host | nature/sim-test + browser |
| Jagen/vlees (#72) | ja, wereldstaat | via delta | host | hunt-test + browser |
| Agressieve soorten (#73) | ja, wereldstaat | via delta | host | hunt-test + browser |
| Bomen/planten (#74) | ja, plantstaat | via delta | host | plants-test + browser |
| Grotere wereld (#75) | ja, hoogtekaart | volle staat bij join | host | sim-test + browser |
| Textures (#76) | nee, presentatie | eigen beeld | n.v.t. | browser |
| Dedicated server (#77) | ja, wereld | volle staat | server | end-to-end test |
| Hardware/notities (#78) | n.v.t. | n.v.t. | n.v.t. | verificatieplan |

Elke state-uitbreiding volgt ADR 0009: `STATE_VERSION` en `PROTO_VERSION` omhoog,
met een migratie en een lezer voor de oude vorm.

## Acceptatie

- Elke mijlpaal: eigen branch, determinisme- en Samen-spelen-tests waar van
  toepassing, browserbewijs, bijgewerkte docs en een stand-comment, en een merge
  met merge-commit na groene CI.
- `npm run check`, `npm run test`, `npm run build:web` en de browsercontrole
  groen; drie opeenvolgende browserruns als eindverificatie.
- Geen hardwarepunt wordt "klaar" genoemd zonder bewijs: die staan als "wacht op
  eigenaar" met een concreet stappenplan in HANDOFF.
