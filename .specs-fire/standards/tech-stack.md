# Tech stack

## Overzicht

World of Macedonia (reborn) is browser-first en bestaat uit drie losse repo's
(`engine`, `net`, `world-of-macedonia`) die samen één spel vormen. Alles is
TypeScript met gewone ES-modules, zonder bundler: `tsc` zet `.ts` om naar
`.js`-ES-modules en de browser laadt ze via een import map. De naad tussen de
repo's ligt in `contracts/` (TypeScript-interfaces); `system-architecture.md` is
de kaart.

## Kern

### Taal

**Primair**: TypeScript, gecompileerd met `tsc` naar ES-modules (target ES2022,
`strict` aan). Geen bundler, geen transpilatie naar een ander module-systeem.

**Waarom TypeScript boven plain JavaScript**: type-veiligheid vangt fouten op de
naad al bij het compileren — `Sim`, `Transport` en `WorldProvider` zijn
interfaces, en een verkeerde implementatie is een compileerfout in plaats van
een runtime-bug. De typen zijn bovendien een contract dat betere AI-hulp
oplevert: hints, refactors en review vragen worden preciezer naarmate de
signature klopt. Voor een runtime en kernel die door meerdere games worden
gedeeld, wegen die twee voordelen zwaarder dan de extra `tsc`-stap.

**Afgewezen**: plain JavaScript (wat GDE Groningen gebruikt). De reden dat GDE
geen TS gebruikt is zijn historie en bestaande code; WoM begint schoon en wil de
naad juist als typen vastleggen. Een volledige native taal (C++/Rust) is
afgewezen: browser-first vereist JS of WASM, en de ontwikkelsnelheid van TS
weegt zwaarder dan de laatste procent performance.

### Engine en rendering

**Engine**: Three.js **r160+**, geladen via een import map (CDN, gepinde
versie). Er is geen bundler; Three.js is de enige render-afhankelijkheid van de
`engine`-repo.

**Waarom**: Three.js is bewezen in GDE Groningen, is actief onderhouden,
ondersteunt WebGL2 en legt ons niet vast aan een eigen renderlaag. **Afgewezen**:
Babylon.js (zwaarder, geen ervaring in huis), een eigen WebGL-engine (te veel
werk, fout buiten de opdracht) en Unity/Godot/Bevy (geen van drie is browser-
first in de zin die wij nodig hebben, en ze brengen hun eigen ecosysteem en
buildketen mee).

### Build en modules

- **Geen bundler.** De bron is de bron van waarheid; `tsc` compileert naar
  ES-modules en `index.html` wijst met een import map de bare specifiers aan.
- **Lichte `tsc`-stap**: `tsc --noEmit` is de syntax/type-poort; voor de runtime
  wordt `tsc` gebruikt om `.ts` naar `.js` te bouwen. Er is geen bundel-stap
  die alles in één bestand samenvoegt.

**Waarom**: ES-modules zijn native in de browser; een bundler voegt een
toolchain en een build-artifact toe die voor dit formaat niet nodig is.
**Afgewezen**: Vite/Rollup/Webpack — extra complexiteit en een extra laag die
kan afwijken van wat er daadwerkelijk draait, zonder winst zolang we één
import-map beheren.

### Runtime

| Doel | Runtime | Status |
| --- | --- | --- |
| Browser (hoofddoel) | moderne Chromium/Firefox, WebGL2 | eerste klas |
| Desktop | Electron | later |
| Headless server | Node | later (dedicated server-modus) |

**Browser-first**: het spel draait zonder installatie in de browser; dat houdt
de test-loop kort en de drempel laag. Electron komt pas wanneer een desktop-
distributie echt nodig is; dezelfde code draait dan in een Electron-schil.

### Data en art

- **Procedurele art en audio in code**: geen externe assets. Texturen, geluid en
  modellen worden gegenereerd of als data beschreven en in code gebouwd.

**Waarom**: klein in de repo, geen assetlicenties, direct herbruikbaar en het
past bij de voxel-esthetiek. Blokken en items zijn data (zie
`coding-standards.md`), geen hardcoded per-item code.

### Multiplayer — "Samen spelen"

P2P via de `Transport`-naad: de sync-kernel is transport-agnostisch en draait op
memtransport (tests/lokaal), WebRTC (browser), IPC (Electron) en later een
dedicated server. Eén sim, drie modi (Solo / Samen spelen / dedicated server) —
zie `system-architecture.md`. Naamgeving is "Samen spelen", nooit "coop".

### Fysica

**Fysica is per game.** De engine deelt hooguit een lichte
spatial/collision-primitive (bijvoorbeeld een grid voor ruimtelijke queries);
de echte botsing/fysica van WoM (voxel-collisie) hoort in
`world-of-macedonia`, die van GDE (voertuigen) in `gde-groningen`.

**Waarom**: fysica is het meest game-specifieke deel; een "universele" fysica is
premature generalisatie. De naad `WorldProvider` heeft bewust geen
fysica-interface.

### WASM

**WASM (Rust → WASM) alleen voor de voxel-mesher, en alleen als profiling dat
vraagt.** De greedy mesher (chunks → meshes) is het enige deel dat potentieel
CPU-zwaar genoeg is om een native hot-loop te rechtvaardigen; dat wordt pas
geïntroduceerd als metingen aantonen dat de TS-versie het budget overschrijdt.

**Waarom niet vooraf**: alles in Rust/WASM bouwen is premature optimalisatie en
vertraagt de dev-loop. De mesher begint in TypeScript; WASM is een bekende,
later inzetbare uitwijkroute, geen voorschot.

## Licentie

**GPL** (open source). De hele stack — engine, net, game — is vrij te delen en
te bewerken onder GPL. Dit stuurt ook de keuze voor procedurele art (geen
gelicentieerde assets) en tegen gesloten middleware.

## Ontwikkelgereedschap

- **Packagemanager**: npm, per repo; de contracten (`contracts/*.ts`) zijn de
  gedeelde afspraak, geen gedeelde dependency-grafiek over repo's heen.
- **Build**: `tsc`; geen bundler, geen root-`package.json` dat alles samenbouwt.
- **Tests**: gewone Node-scripts (`*_test.mjs`), geen framework — zie
  `testing-standards.md`.
- **Lint/format**: geen linter; `tsc --noEmit` is de minimale poort, stijl volgt
  de omliggende code.

## Versie-eisen

| Gereedschap | Minimaal | Op de dev-machine |
| --- | --- | --- |
| Node | 18 | 24 |
| npm | 9 | mee met Node |
| TypeScript | ^5.5 | aanwezig via `devDependencies` |
| Three.js | r160 | gepinde CDN-versie |

## Afgewezen alternatieven (samenvatting)

| Alternatief | Waarom afgewezen |
| --- | --- |
| Unity / Godot / Bevy | niet browser-first op de manier die wij nodig hebben; eigen ecosysteem en buildketen |
| Volledige native taal (C++/Rust) | browser-first vereist JS/WASM; dev-snelheid van TS weegt zwaarder |
| Plain JavaScript | typen op de naad (`Sim`/`Transport`/`WorldProvider`) wegen zwaarder dan de extra `tsc`-stap |
| Babylon.js / eigen WebGL-engine | zwaarder resp. te veel werk en fout buiten de opdracht |
| Bundler (Vite/Rollup/Webpack) | extra toolchain zonder winst; ES-modules + import map volstaan |
| Alles in WASM | premature optimalisatie; alleen de mesher komt in aanmerking, en pas na profiling |
| Universele fysica in de engine | game-specifiek; hooguit een lichte spatial/collision-primitive delen |
