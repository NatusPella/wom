# Epic: Rijke wereld en UI

> Bouwt op: v1.0.0 + epic #103 (GDE-praktijken). Wensen eigenaar: **warm en
> geschilderd**, **theoretisch eindeloos**, drie sporen **in subagents**.

## Doel

wom voelt nu als een prototype: platte HUD, één hintregel, kale wereld van
192 × 192 m. Deze epic maakt er een spel van om naar te kijken en in te verdwalen.

## Werkitems

| # | werkitem |
|---|---|
| #115 | UI-fundament: warm-geschilderd HUD en menu als één ontworpen systeem |
| #116 | wereldprompts bij interactables (Watch Dogs 2-stijl) |
| #117 | wereldvulling: deterministische scatter en ambient leven |
| #118 | eindeloze wereld: procedurele chunks, streaming en deltas |

De volgorde, de GDE-research en de Samen-spelen-regel staan in
`.specs-fire/intents/rijke-wereld/brief.md`; de wereldkeuze in **ADR 0013**
(`.specs-fire/standards/adr/0013-eindeloze-wereld.md`).

## Wat we van GDE Groningen overnemen

- **Prompts**: world-anchored `dot → lijn → chip` met een accentkleur per soort,
  dimmen bij afstand, flippen aan de rand en een gestaffelde entree.
- **Wereld**: in cellen streamen en props per cel in één mesh mergen; wij doen
  hetzelfde met chunks.
- **HUD**: panelen met CSS-variabelen en een schaalbare UI.

## Samen spelen per functie

| functie | van de wereld? | gast | voortgang | test |
|---|---|---|---|---|
| UI (#115) | nee | eigen HUD en menu | n.v.t. | browser |
| prompts (#116) | nee, presentatie | eigen prompts | n.v.t. | unit + browser |
| vulling (#117) | deterministisch uit seed | ziet dezelfde vulling | n.v.t. | unit + browser |
| eindeloze wereld (#118) | ja, seed + deltas | bouwt deels zelf | host + deltas | determinisme + save + browser |

## Acceptatie

- Per werkitem een eigen branch, tests, docs, stand-comment en merge na groene CI.
- `npm run check`, `npm run test`, `npm run build:web` en de browsercontrole
  groen; drie opeenvolgende browserruns als eindverificatie.
- Speelbare versie (8123) en dedicated (8124) blijven werken.
- Zichtbaar: één ontworpen UI, prompts in de wereld, een gevulde en een eindeloze
  wereld.

## Buiten scope

- Nieuwe spelmechanieken, GDE's stadsleven/voertuigen/missies.
- Publicatie of een nieuwe release zonder akkoord.
