# Epic: GDE-praktijken overnemen

> Bouwt op: v1.0.0 (alle uitbouw-werkitems af, bord leeg).

## Doel

Vijf bewezen praktijken uit GDE Groningen overnemen, gekozen door de eigenaar:
toestemming, eerste-start-onboarding, prestatie (adaptieve zichtafstand en
gespreid meshen), hostwissel en release-discipline. Geen features erbij verzinnen:
dit is afkijken van een project dat verder is, met dezelfde regels (tests,
Samen-spelen-regel, browserbewijs, docs).

## Werkitems

| # | werkitem |
|---|---|
| #97 | één toestemmingsscherm voor alle online routes, met "niet meer vragen" dat herroepbaar is |
| #98 | eerste-startvraag "Meedoen met andere spelers?" met eerlijke uitleg en onthouden keuze |
| #99 | adaptieve zichtafstand op frame-tijd (eerst afstand, dan resolutie) |
| #100 | geometry-werk over frames spreiden tegen haperingen bij terraformen |
| #101 | hostwissel: een gast neemt de wereld over als de host wegvalt |
| #102 | CHANGELOG.md met SemVer en een releasechecklist in HANDOFF |

## Waarom deze vijf

GDE Groningen is verder in Samen spelen en releasehygiëne. Deze vijf zijn daar het
meest overdraagbaar zonder wom's uitgangspunten te breken: geen broker of
openbare lijst (privacy), geen accounts, host-authoritative blijft.

## Per functie: Samen spelen

| functie | van de wereld? | gast doet mee? | wie heeft de voortgang? | test |
|---|---|---|---|---|
| toestemming (#97) | nee, lokaal per apparaat | dezelfde vraag | n.v.t. | browsercontrole |
| eerste start (#98) | nee, lokaal | dezelfde uitleg | n.v.t. | browsercontrole |
| adaptieve zichtafstand (#99) | nee, presentatie per client | eigen beeld | n.v.t. | meting + browser |
| gespreid meshen (#100) | nee, presentatie per client | eigen beeld | n.v.t. | meting + browser |
| hostwissel (#101) | ja, wereldstaat | ja, neemt over | de nieuwe host | end-to-end + browser |
| changelog (#102) | nee | noemt Samen-spelen-wijzigingen | n.v.t. | docs |

## Acceptatie

- Per werkitem een eigen branch vanaf main, kleine commits, tests, docs,
  stand-comment op het issue en een merge-commit na groene CI.
- `npm run check`, `npm run test`, `npm run build:web` en de browsercontrole
  blijven groen; drie opeenvolgende browserruns als eindverificatie.
- De speelbare testversie (http://127.0.0.1:8123) en de dedicated server (8124)
  blijven werken; na elke merge opnieuw bouwen.
- Geen tag, release of publicatie zonder expliciet akkoord van de eigenaar.

## Buiten scope

- Een broker, openbare sessielijst of automatisch sessies zoeken.
- Accounts, matchmaking en publicatie.
- Hostwissel over handmatige P2P-codes (eerst de kanaal- en dedicated-route).
