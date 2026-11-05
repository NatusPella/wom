# Work item: polish en sluitstuk (#55, #56)

> Epic #57 · mode: confirm · alleen presentatie en docs

## Doel

De laatste laag: de nieuwe toetsen overal te vinden, de touch-indeling leesbaar,
de HUD-regel binnen zijn vak, en daarna alles documenteren en afsluiten.

## Acceptatie

### #55 — HUD, menu en touch

- De toetsenlijst en de herbindlijst noemen C (bijl), Z (blok plaatsen) en X
  (blok breken), met Nederlandse labels.
- Acht touch-knoppen staan leesbaar en zonder overlap op 1280×800; labels kort en
  Nederlands.
- De `#why`-regel loopt niet over de HUD heen: begrensd op hoogstens twee hints,
  of visueel afgekapt met de volledige tekst in een `title`/aria-label.
- Browsercontrole meet: toetsen in menu en herbindlijst, touch-labels en
  -posities, en de breedte van `#why` tegen zijn vak.
- Bestaande menu-, weer- en a11y-controles blijven groen.

### #56 — sluitstuk

- HANDOFF, README en de ADR-lijst kloppen met de code.
- HANDOFF bevat een definition-of-done/release-checklist: wat moet groen zijn,
  welke metingen er moeten zijn, en wat bewust open blijft (echte hardware).
- Alle werkitems en het epic gesloten met een stand-comment.
- Eindverificatie: `npm run check`, `npm run test`, `npm run build:web` en drie
  keer `node scripts/browser-check.mjs` groen.
- Geen tag, release of publicatie: dat vraagt expliciet akkoord van de eigenaar.

## Buiten scope

- Een nieuw menu-ontwerp of instellingenscherm.
- Nieuwe content.

## Notities

- De HUD-regel is één string uit de sim; als hij te lang wordt, is de oplossing
  twee hints in plaats van drie, niet een kleinere letter.
- Het sluitstuk raakt alleen docs en bordwerk; als er nog code moet wijzigen, is
  er een werkitem niet af en gaat het sluitstuk terug naar de wachtrij.
