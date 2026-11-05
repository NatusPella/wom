# Intent: afbouw naar v1

> Epic: #57 · Werkitems: #51–#56 · Vertakt van `main` na #40 (beschutting).

## Doel

Het spel afbouwen tot een complete, betrouwbare v1. Geen nieuwe wereld, maar de
gaten die de speler raakt dichten en de checks betrouwbaar maken:

1. **#51 Een dak boven je hoofd** — blokken kunnen boven de stapel geplaatst
   worden, zodat beschutting een dak kan zijn en niet alleen een muur.
2. **#52 Muren die de speler tegenhouden** — op één blok stappen mag, door een
   muur van twee niet.
3. **#53 De browsercontrole betrouwbaar** — de flakiness vind en repareer, en
   drie groene runs als bewijs.
4. **#54 Prestatie meten** — frame-tijd en renderables op de software-renderer,
   met een dev-hook en cijfers in HANDOFF.
5. **#55 HUD, menu en touch afbouwen** — de nieuwe toetsen overal, een leesbare
   touch-indeling en een `#why`-regel die binnen zijn vak blijft.
6. **#56 Sluitstuk** — docs, bord en een definitieve verificatie.

## Waarom

De inhoudsmijlpaal (#41) is klaar, maar drie dingen staan tussen "het werkt" en
"het is af": beschutting is nog een muur, blokken zijn nog vloer, en de
browsercontrole is één keer rood geweest zonder oorzaak. Een check die af en toe
faalt, is erger dan geen check. Daarbij ontbreekt een gemeten prestatiecijfer en
een checklist om het project over te dragen.

## Volgorde

De twee spelersgaten eerst (dak, muren), dan de betrouwbaarheid (controle,
prestatie), dan de presentatie (HUD/menu/touch), en als laatste het sluitstuk.
Elk werkitem is een eigen branch en een eigen PR; het sluitstuk is de enige PR
die meerdere bestanden in één keer mag aanraken, omdat het alleen docs en
bordwerk is.

## Succescriteria

- `npm run check`, `npm run test`, `npm run build:web` groen.
- Drie opeenvolgende `node scripts/browser-check.mjs`-runs groen.
- Onder een dak word je niet nat; door een muur van twee blokken kun je niet
  lopen; op één blok stap je gewoon.
- Prestatiecijfers staan in HANDOFF met datum en omstandigheid.
- Alle issues en het epic gesloten met een stand-comment; checklist in HANDOFF.

## Buiten scope

- Tag, release, publicatie: expliciet akkoord van de eigenaar.
- Echte-hardwaremetingen: GPU-beeld, prestaties op een zwakke laptop, gamepad in
  de hand, P2P tussen twee machines. Die blijven "nog niet bekeken" en staan in
  de checklist.
- Nieuwe content (dieren, planten, gereedschap, materialen).
