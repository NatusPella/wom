# Epic: Inhoud — vuur, levende wereld en bouwen

> Epic-issue: #41
> Bouwt op: epic #4 (de game), #13 (weer), #25/#27/#28/#30 (gladheid, nat, vuur, licht).

## Doel

De wereld heeft een fundament en een survival-lus, maar nog weinig *inhoud*: het
vuur is aan of uit, de natuur is drie soorten die hetzelfde doen, en er is niets
om te maken. Deze epic brengt drie dingen: een vuur dat je onderhoudt, een wereld
die per seizoen en per soort anders is, en de eerste bouw- en gereedschaplussen.

Alles blijft één deterministische `Sim`: de runtime en de net-kernel weten nog
steeds niets van de wereld (ADR 0001).

## Waarom

- **Keuzes.** Een vuur dat je kunt doven en aanwakkeren maakt van hout een
  besteding in plaats van een teller.
- **Variatie.** Drie soorten met dezelfde beslisregel en andere getallen zijn één
  dier in drie kleuren. Twee soorten met eigen gedrag maken observeren de moeite.
- **Iets om te maken.** Bouwen is de eerste lus waarin de speler de wereld
  verandert met iets anders dan terraformen, en de eerste die om een echte
  world-state-uitbreiding vraagt sinds de dieren.

## Scope

Drie sporen, acht werkitems (#33-#40):

- **A. Vuur en kou afmaken** — doven/aanwakkeren (#33), warmte uit afstand en
  weer (#34).
- **B. Wereld levendiger** — twee nieuwe diersoorten met eigen gedrag (#35),
  seizoensplanten (#36), terrein-look (#37).
- **C. Bouwen en gereedschap** — bijl en hout hakken (#38), blokken plaatsen en
  verwijderen (#39), schuilplaats die beschutting geeft (#40).

## Buiten scope

- Mensen als NPC's, tekst- en voicechat, dedicated server: ongewijzigd buiten
  scope volgens de constitution.
- Een grotere wereld, streaming, LOD: het eiland blijft 96 m.
- Echte-hardwaremetingen (vuurlicht op een GPU, prestaties op een zwakke laptop,
  P2P tussen twee machines): die blijven "nog niet bekeken" en staan niet in deze
  epic.
- Materiaalsoorten, slijtage, een inventory-UI met vakken, physics/instorting.

## Per functie: Samen spelen

| Functie | Van de wereld? | Gast doet mee? | Wie heeft de voortgang? | Test |
| --- | --- | --- | --- | --- |
| Vuur doven/aanwakkeren (#33) | ja, `FireState` | ja, via snapshot | host simuleert | `wet_test.ts` + browsercontrole |
| Warmte uit afstand/weer (#34) | afgeleid van staat + `(seed, tick)` | ja, rekent zelf | host | `wet_test.ts` (determinisme) |
| Nieuwe diersoorten (#35) | ja, `AnimalState` | ja, via delta | host | `nature_test.ts` + `multiplayer_test.ts` |
| Seizoensplanten (#36) | ja, plantstaat + seizoen uit `(seed, tick)` | ja | host | `wet_test.ts`/planttest |
| Terrein-look (#37) | nee, presentatie | elk eigen beeld | n.v.t. | browsercontrole |
| Bijl (#38) | ja, `PlayerState` | ja, via snapshot | host | save-/determinismetest |
| Blokken (#39) | ja, `WorldState.blocks` | ja, via delta en volle staat | host | `multiplayer_test.ts` + browser |
| Schuilplaats (#40) | afgeleid van blokken | ja, rekent zelf | host | beschuttingstest |

Elke state-uitbreiding volgt de regel uit ADR 0009: `STATE_VERSION` omhoog, en
`PROTO_VERSION` minstens zo hoog; een oude save blijft leesbaar via de
"aanwezig sinds versie N"-lezer.

## Acceptatie

- `npm run check`, `npm run test` (alle testbestanden), `npm run build:web` en
  `node scripts/browser-check.mjs` groen.
- Per spoor minstens één handeling in de browser bewezen: vuur doven en
  aanwakkeren, een nieuwe diersoort zien, een blok plaatsen en weghalen, beschut
  blijven in de regen.
- Deterministisch: dezelfde seed en invoer geven dezelfde snapshot en
  `serialize()`-bytes, ook na een rondje `deserialize`.
- Een gast ziet dezelfde vuren, dieren, planten en blokken als de host, en een
  late join krijgt ze in de volle staat.
- De docs (HANDOFF, README, ADR's) kloppen met de code, en elk issue heeft een
  stand-comment.

## Werkitems

1. #33 Vuur doven en aanwakkeren
2. #34 Warmte die van afstand en weer afhangt
3. #35 Twee nieuwe diersoorten met eigen gedrag
4. #36 Seizoensplanten
5. #37 Terrein-look afstemmen
6. #38 Gereedschap: bijl maken en hout hakken
7. #39 Blokken plaatsen en verwijderen
8. #40 Schuilplaats geeft beschutting
