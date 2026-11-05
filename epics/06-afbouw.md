# Epic: Afbouw naar v1 — dak, muren, betrouwbare checks en polish

> Epic-issue: #57
> Bouwt op: epic #41 (inhoud), #13 (weer), #4 (de game).

## Doel

Het spel afbouwen tot een complete, betrouwbare v1: de twee gaten die de speler
raakt dichten (een echt dak, en muren die je tegenhouden), de browsercontrole
betrouwbaar maken, prestatie vastleggen, HUD/menu/touch afwerken, en alles
documenteren en afsluiten.

## Waarom

De inhoud is er, maar drie dingen staan tussen "het werkt" en "het is af":

- **Beschutting is nog een muur.** Door het blokmodel stapelen blokken vanaf de
  grond, dus er is geen dak om onder te staan. Dat is een gat dat de speler voelt
  zodra hij gaat bouwen.
- **Blokken zijn vloer, geen muur.** Je loopt dwars door een stapel heen in plaats
  van ertegenaan. Ook dat voelt de speler meteen.
- **De controle is één keer rood geweest** zonder duidelijke oorzaak. Een check
  die af en toe faalt, leer je negeren, en dan is hij niets meer waard.

Daarnaast ontbreekt een gemeten prestatiecijfer ("het draait" is nu een gevoel)
en een sluitende checklist om het project over te dragen.

## Scope

Zes werkitems (#51-#56):

1. #51 Een dak boven je hoofd (beschutting afmaken)
2. #52 Muren die de speler tegenhouden
3. #53 De browsercontrole betrouwbaar maken
4. #54 Prestatie meten en vastleggen
5. #55 HUD, menu en touch afbouwen
6. #56 Sluitstuk: docs, bord en eindverificatie

## Buiten scope

- **Tag, release of publicatie**: dat vraagt expliciet akkoord van de eigenaar.
- **Echte-hardwaremetingen** (GPU-beeld, prestaties op een zwakke laptop, gamepad
  in de hand, P2P tussen twee machines): die blijven "nog niet bekeken" en staan
  in de checklist, niet in dit epic.
- **Nieuwe content**: geen dieren, planten, gereedschap of bouwmaterialen erbij;
  dit epic maakt af wat er is.

## Per functie: Samen spelen

| Functie | Van de wereld? | Gast doet mee? | Wie heeft de voortgang? | Test |
| --- | --- | --- | --- | --- |
| Dak (#51) | ja, blokken | ziet het dak via de delta, rekent beschutting zelf uit | host | `shelter_test.ts` + browser |
| Muren (#52) | afgeleid van blokken | dezelfde blokkade, geen extra bytes | host | `blocks_test.ts` + browser |
| Browsercontrole (#53) | n.v.t. | n.v.t. | n.v.t. | drie groene runs |
| Prestatie (#54) | nee, per client | eigen cijfers | n.v.t. | browser leest de meting |
| HUD/menu/touch (#55) | nee, presentatie | eigen UI | n.v.t. | browser |
| Sluitstuk (#56) | n.v.t. | n.v.t. | n.v.t. | eindverificatie |

## Acceptatie

- `npm run check`, `npm run test` en `npm run build:web` groen, en drie
  opeenvolgende `node scripts/browser-check.mjs`-runs groen.
- Onder een dak word je niet nat; door een muur van twee blokken kun je niet lopen.
- Prestatiecijfers staan in HANDOFF, met datum en omstandigheid (headless
  Chromium, software-WebGL).
- Menu en touch noemen en tonen de nieuwe toetsen; de `#why`-regel blijft binnen
  zijn vak.
- Alle werkitems en dit epic zijn gesloten met een stand-comment, en HANDOFF
  bevat de definition-of-done/release-checklist.

## Werkitems

1. #51 Een dak boven je hoofd (beschutting afmaken)
2. #52 Muren die de speler tegenhouden
3. #53 De browsercontrole betrouwbaar maken
4. #54 Prestatie meten en vastleggen
5. #55 HUD, menu en touch afbouwen
6. #56 Sluitstuk: docs, bord en eindverificatie
