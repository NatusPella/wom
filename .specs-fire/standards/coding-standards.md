# Coding standards

## Overzicht

De code is de bron van waarheid; dit bestand vat de afspraken samen die in de
contracten en de naad al gelden. Bij twijfel: kijk hoe de buren het doen en volg
dat. De bindende constitution staat in `AGENTS.md`; die wint bij tegenspraak.

## Taal

Drie talen, elk met een eigen domein:

| Wat | Taal |
| --- | --- |
| Code: bestandsnamen, modules, functies, variabelen, constanten, type-namen | **Engels** |
| Code-comments | **Engels** |
| Proza en docs: specs, ADR's, CHANGELOG, issues, commits, testuitvoer | **Nederlands** |
| Wat de speler ziet of hoort | **Nederlands** |

Nederlands in een code-comment is een fout; Engels in een spec-document ook.
Bestaande afwijkende namen blijven staan tot je dat bestand toch al aanraakt;
geen massale hernoeming.

## Vormgeving

- **Formatter/linter**: geen. `tsc --noEmit` (types + syntax) is de minimale
  poort. Tests zijn `.ts`-scripts die `node` draait via type-stripping (Node
  24); daarom: geen `enum`, geen parameter properties (`constructor(private
  x)`), geen `namespace`. Gebruik een `const`-object voor enums en expliciete
  veld-toewijzing in constructors.
- **Stijl**: 2 spaties, enkele quotes, puntkomma's, `const`/`let` (geen `var`),
  `interface`/`type` waar het contract dat vraagt.
- **Commentaar** alleen waar het iets uitlegt wat de code zelf niet zegt;
  commentaardichtheid volgt het bestand waar je in werkt.
- **Geen nieuwe npm-pakketten** zonder reden; Three.js is de enige
  render-afhankelijkheid van de engine.

## Naamgeving

| Element | Conventie | Voorbeeld |
| --- | --- | --- |
| Bestanden | kleine letters, Engels, streepjes waar nodig | `world-provider.ts`, `sim.ts` |
| Interfaces | beschrijvend zelfstandig naamwoord, geen `I`-prefix | `Sim`, `Transport`, `WorldProvider` |
| Functies | werkwoord + zelfstandig naamwoord, Engels | `applyInput`, `raycast` |
| Variabelen | Engels, geen afkorting die niemand kent | `slot`, `renderable` |
| Multiplayer | **"Samen spelen"**, nooit "coop" | `samen-spelen`, `SamenSpelen` |
| Blokken/items | data, geen per-type code | `blocks.json`, `items.json` |

## Pure modules vs glue

De naad is bepalend: de sim en de net-kernel zijn **puur**.

- **Pure modules**: geen `THREE`, geen DOM, geen wall clock, geen ongeseedde
  `Math.random`. Alleen zo draaien `Sim` en `Transport`-kernel identiek op host,
  gast en dedicated server en zijn ze direct in Node te testen.
- **Glue**: DOM/THREE/klok hoort in de render- en net-laag, niet in de sim.

Concreet uit de contracten: `Sim` is headless (`applyInput`, `step`, `snapshot`,
`serialize`, `deserialize`, optioneel `applySnapshot` en `ensurePlayer`, en een
`seed` die `deserialize` herstelt) en mag niets aanraken wat niet deterministisch
is. Alles wat niet deterministisch is, hoort
in de render- of net-laag.

## Determinisme

- **Geen ongeseedde `Math.random` in de sim.** Elke willekeur in de wereldlogica
  komt uit een seeded PRNG, zodat host en gasten dezelfde toestand berekenen.
- De wereld wordt deterministisch opgebouwd uit `Sim.seed`; dezelfde seed =
  dezelfde wereld.
- Vaste stap (`step(dt)` met constante `dt`, bijvoorbeeld 1/30 s) — geen
  framerate-afhankelijke logica.

## Datagestuurd

- **Blokken en items zijn data, niet hardcoded.** Eigenschappen (id, naam,
  zichtbaarheid, loot, interactie) staan in een databestand of tabel; code loopt
  er generiek overheen.
- Nieuwe content = een rij in data, geen nieuwe `if`-tak in de sim.

## Import-graaf

- **De import-graaf is acyclisch; import-cyclus = 0.** `engine/agnostic_test.ts`
  bewaakt dit met een test: de engine importeert alleen `contracts/` en zichzelf,
  en raakt geen DOM, opslag of render-bibliotheek. `contracts/` is een blad.
- Breek een cyclus met een bladmodule, een query-facade of een hook die de
  andere kant registreert — nooit met een `import()` die de cyclus verbergt
  zonder reden.
- De afhankelijkheid loopt maar één kant op: de game hangt af van `engine` en
  `net`; `engine` en `net` weten niets van een specifieke game.

## Structuur (drie repo's)

```
engine/                 wereld-agnostische runtime (loop, scene, camera, input,
                        save/migratie, audio, quality/presets, spatial grid,
                        workers, a11y, dev-tools) — definieert WorldProvider
net/                    sync-kernel (transport, protocol, interp, klok, session,
                        dedicated-server-modus) — definieert Transport en Sim
world-of-macedonia/     de game: voxel-chunks, survival, utility-AI-natuur,
                        content — implementeert Sim én WorldProvider
gde-groningen/ (later)  de tweede game op dezelfde runtime
contracts/              uitvoerbare interfaces (de naad), gedeeld tussen repo's
```

## Belangrijke patronen

- **Eén sim, drie modi**: Solo, Samen spelen en dedicated server verschillen
  alleen in wié de sim draait, nooit in de sim zelf. Voeg geen `world.player`-
  aannames toe in nieuwe code.
- **De naad is een interface**: implementeer `Sim`/`WorldProvider`, verander de
  interface alleen via een ADR, nooit in een game-repo.
- **Pure kern + glue**: rekenregels in een pure module, THREE/DOM in de glue.

## Error handling en logging

- Faalt iets onverwacht, log dan met context (`console.warn`/`console.error`) en
  houd het spel speelbaar; één blok of één gast mag nooit de frame-loop slopen.
- Nooit stil falen zonder spoor in de console bij ontwikkelvlaggen.
- Nooit een save van een speler overschrijven zonder migratie.

## Wat je niet doet

- Geen refactor buiten de opdracht; geen "verbeteringen" langs de weg.
- Geen echte merken, personen of persoonsgegevens in code, tekst of testdata.
- Geen secrets, geen `.env`, niets naar buiten sturen.
- Geen import-cyclus introduceren; geen ongeseedde willekeur in de sim.
- Multiplayer heet "Samen spelen", nooit "coop" — ook niet in code of comments.
