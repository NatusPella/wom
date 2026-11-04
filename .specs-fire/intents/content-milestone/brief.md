# Intent: inhoud — vuur, levende wereld en bouwen

> Epic: #41 · Werkitems: #33–#40 · Vertakt van `main` na #31 (vuurlicht).

## Doel

De wereld inhoud geven zonder het fundament aan te raken: een vuur dat je
onderhoudt, een natuur die per seizoen en per soort anders is, en de eerste
bouw- en gereedschaplussen. Alles blijft één deterministische `Sim`; de runtime
en de net-kernel weten nog steeds niets van de wereld (ADR 0001).

## Waarom

De fundament-epics (#1–#4) en de weer-epic (#13) zijn klaar. Wat overblijft is
inhoud, en die is nu drie keer hetzelfde: een vuur dat alleen aan of uit gaat,
dieren die hetzelfde doen met andere getallen, en geen enkele manier om de wereld
blijvend te veranderen. Deze mijlpaal voegt keuzes (vuur onderhouden), variatie
(seizoenen en soorten) en een lus (bouwen) toe.

## Succescriteria

- `npm run check`, `npm run test`, `npm run build:web` en
  `node scripts/browser-check.mjs` groen na elk spoor.
- Per spoor minstens één handeling in een echte browser bewezen.
- Deterministisch: dezelfde seed en invoer geven dezelfde snapshot en
  `serialize()`-bytes, ook na `deserialize`.
- Een gast ziet dezelfde vuren, dieren, planten en blokken; late join krijgt ze
  in de volle staat.
- Elke state-uitbreiding: `STATE_VERSION` +1, `PROTO_VERSION` minstens zo hoog
  (ADR 0009), migratie in `web/save-game.ts`, en een "aanwezig sinds vN"-lezer
  die de oude vorm nog leest.

## Volgorde

De sporen zijn bewust gesorteerd op risico: eerst wat geen bytevorm raakt, dan
wat de staat raakt, en bouwen pas als de rest staat.

1. **Vuur afmaken** (#33, #34) — geen formaatwijziging.
2. **Wereld levendiger** (#35, #37) — geen formaatwijziging; #36 is de eerste
   state-bump (plantsoort).
3. **Bouwen en gereedschap** (#38, #39, #40) — #38 en #39 raken de staat, #40
   volgt op #39.

Twee werkitems tegelijk op dezelfde bestanden is vragen om een conflict; één
work item = één branch = één PR.

## Buiten scope

- Mensen-NPC's, tekst/voicechat, dedicated server.
- Grotere wereld, streaming, LOD, textures.
- Echte-hardwaremetingen (GPU, prestaties, P2P tussen machines): die blijven
  "nog niet bekeken" en vragen een toestel, geen code.
- Materiaalsoorten, slijtage, inventory-UI, physics/instorting.

## Werkitems

| # | werkitem | bestanden (verwacht) | staat? |
| --- | --- | --- | --- |
| #33 | vuur doven en aanwakkeren | `game/fire.ts`, `game/sim.ts`, HUD | nee |
| #34 | warmte uit afstand en weer | `game/fire.ts`, `game/weather.ts`, `game/sim.ts` | nee |
| #35 | twee nieuwe diersoorten | `game/nature.ts`, `game/sim.ts`, `game/world-game.ts` | nee |
| #36 | seizoensplanten | `game/state.ts`, `game/sim.ts`, `game/weather.ts` | ja |
| #37 | terrein-look | `web/render-three.ts`, `game/terrain-mesh.ts` | nee |
| #38 | bijl en hout hakken | `game/state.ts`, `game/sim.ts`, menu | ja |
| #39 | blokken plaatsen/verwijderen | `game/state.ts`, `game/sim.ts`, `game/world-game.ts` | ja |
| #40 | schuilplaats geeft beschutting | `game/shelter.ts` (nieuw), `game/sim.ts` | nee |
