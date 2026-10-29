# AGENTS.md: werkafspraken en constitution

Voor iedereen die in deze repo werkt: mensen, Claude Code en andere agents.
Lees eerst de systeemarchitectuur (`.specs-fire/standards/system-architecture.md`)
en de contracten in `contracts/`. Bij twijfel wint dit bestand.

World of Macedonia (reborn): een voxel survival-sandbox met "Samen spelen"
(multiplayer) en utility-AI voor de natuur (dieren met behoeften; nog geen
menselijke NPC's). "Macedonië" is losse inspiratie; een hobby- en
portfolio-project. Drie losse repo's — `engine` (wereld-agnostische 3D-runtime),
`net` (sync-kernel voor Samen spelen) en `world-of-macedonia` (de game) — vormen
samen één spel; dezelfde engine draagt later GDE Groningen.

Stack (vast): TypeScript, Three.js r160+, geen bundler (ES-modules via
import-map) tenzij nodig, GPL (open source), browser-first, procedurele art in
code, WASM alleen als profiling het vraagt.

## Constitution (onaantastbaar)

1. **Alleen Nederlands** in alles wat een speler ziet of hoort. (Code en
   code-comments zijn Engels, proza is Nederlands; zie "Code".)
2. **Geen echte merken, bedrijven of personen** in speltekst of beeld. De
   wereld, personages en namen zijn verzonnen; "Macedonië" is alleen losse,
   niet-herkenbare inspiratie.
3. **Geen echte persoonsgegevens** in de repo, speltekst of tests, en niets
   sturen naar externe diensten — behalve wat Samen spelen technisch vereist en
   de eigenaar goedkeurt: openbare STUN-servers en signalering via openbare
   brokers met end-to-end versleutelde berichten, met een toestemmingsmelding
   voor de speler. Op de eigenaar na schrijft niemand een echte naam in de
   credits.
4. **Geheimen blijven geheim.** Nooit `.env` lezen, printen of committen.
5. **Eén bron voor de roadmap: GitHub.** Wensen en bugs zijn issues op het bord,
   zonder roadmap-markdown in git.
6. **Niets openbaar zonder akkoord van de eigenaar:** zichtbaarheid van de repo,
   publicatie, posts, uploads, geschiedenisherschrijving, force push. GPL is de
   licentie; "openbaar maken" blijft een beslissing van de eigenaar.
7. **Veilig Samen spelen.** IP-adressen zijn alleen zichtbaar voor medespelers
   en goedgekeurde diensten (STUN, brokers) en worden nooit opgeslagen of
   getoond. Sessies zijn standaard privé en werken met een kamercode, geen
   accounts; de host kan spelers kicken. Geen echte persoonsnamen in
   sessienamen. Tekstchat en voicechat komen alleen later, opt-in, met dempen en
   blokkeren, zonder opslag.

## Werkwijze

**Bord eerst.** Elk work item hoort bij een GitHub-issue; geen code zonder
issue. Wensen en bugs zijn issues op het bord. Prioriteit: eerst bugs, daarna
wensen op hoge impact en lage kosten. Doe je iets met een issue (starten,
commit, merge, besluit), werk dan het issue en het bord bij: commit met
`Closes #n`, een comment bij wat niet lukte, de kolom bijwerken.

**Agents** werken in een eigen worktree en branch, in kleine commits. Test
alleen wat bij je eigen wijziging hoort; de volledige suite draait de
coördinator. Geen push, merge, tag of release door agents; dat doet de
coördinator na de tests.

**Context per sessie.** Een nieuwe sessie leest alleen dit bestand en wat hij
zelf opzoekt; een vorig gesprek bestaat niet meer. Daarom doet de agent dit
zelf, zonder dat de eigenaar erom vraagt:

- **Begin:** leid het issuenummer af uit de branchnaam of worktreenaam
  (`w61-454` → #454), anders uit de laatste commits (`#n`). Is er een issue,
  haal het op en open met maximaal 5 regels: doel, stand, volgende stap,
  waarschijnlijke bestanden. Geen nummer en geen issue? Begin gewoon; vraag
  alleen bij echte twijfel om één nummer.
- **Eind:** schrijf de stand als comment op het issue (gedaan, open, gestopt,
  nog niet bekeken), ook als niemand daarom vraagt. Dan begint de volgende
  sessie bij het issue en niet bij een gesprek.

**Specs en uitvoering.** Groter werk plan je met specsmd FIRE; de rolverdeling
is verplicht voor iedere agent, ook voor subagents. `state.yaml` nooit met de
hand, alleen via de FIRE-scripts. De inhoudelijke specs staan in
`.specs-fire/standards/`; de uitvoerbare contracten in `contracts/`. Een keuze
die duur is om terug te draaien, of die iemand opnieuw gaat voorstellen, krijgt
een ADR in `.specs-fire/standards/adr/`, met de afgewezen alternatieven erbij,
in dezelfde commit als de code die hem volgt.

## Testen

- Vóór elke merge: `npm run check` (`tsc --noEmit`) op gewijzigde TypeScript,
  `node --check` op gewijzigd gewoon JavaScript, plus de paar gerichte tests die
  jouw wijziging dekken.
- De volledige suite draait de coördinator, niet de agent. De agent test alleen
  wat bij zijn eigen wijziging hoort.
- Sim-first: een wijziging aan `Sim` of `contracts/sim.ts` krijgt een
  determinisme-test (zelfde seed en invoer → zelfde snapshot en fullState).
- Tests schrijven nooit naar echte opslag of echte netwerkdiensten.
- Zeg eerlijk wat niet is getest. Alles wat een agent niet in beeld heeft
  gezien, staat als "nog niet bekeken" in het issue.

## Code

- **Taal:** code in het Engels (bestandsnamen, modules, functies, variabelen,
  comments); wat de speler ziet of hoort in het Nederlands; proza (docs, specs,
  ADR's, issues, commits, testuitvoer) in het Nederlands.
- **Sim-first.** De wereld is een headless, deterministische `Sim` (zie
  `contracts/sim.ts`): geen DOM, geen THREE, geen klok, geen `Math.random`
  zonder seed. Alles wat niet deterministisch is, hoort in de render- of
  net-laag. De sim draait overal identiek; solo, Samen spelen en dedicated
  server verschillen alleen in wié hem draait en waar de save ligt.
- **De naad.** Drie uitvoerbare contracten in `contracts/`: `Transport` (net),
  `Sim` (net definieert, de game implementeert) en `WorldProvider` (de engine
  definieert, de game implementeert). Afhankelijkheid loopt maar één kant op:
  de game hangt af van `engine` en `net`; `engine` en `net` weten niets van een
  game. Zie
  [ADR 0001](.specs-fire/standards/adr/0001-de-naad-runtime-vs-wereld.md).
- **Samen spelen.** Elke speler is gelijkwaardig; de host is alleen wie de game
  host en mag alleen hosten en kicken. P2P, host-authoritative, sterntopologie,
  max 16 spelers, geen accounts (kamercode). Een dedicated server is een latere
  modus met échte persistentie, geen andere kern. Elke nieuwe functie krijgt
  vóór hij af is een regel over Samen spelen: is het van de wereld, doet een
  gast mee, of doet iedereen het lokaal; wat ziet een gast; wie krijgt de
  voortgang; wat gebeurt er bij wegval of late join; en welke test dekt het.
- **Naamgeving multiplayer:** nieuwe code, tests en docs zeggen multiplayer
  (speler-facing: "Samen spelen"), niet "coop".
- **Bestaande stijl.** Pas de naamgeving, commentaardichtheid en het idioom van
  de omliggende code toe. Geen refactors buiten de opdracht. Bestaande
  Nederlandse namen en comments blijven staan: hernoem ze alleen in de commit
  die dat bestand toch al aanraakt.
