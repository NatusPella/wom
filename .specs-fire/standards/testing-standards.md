# Testing standards

## Overzicht

Geen testframework. Tests zijn gewone Node-scripts die met `node` draaien en met
exitcode 0 of 1 antwoorden. Type-check is de poort van `tsc --noEmit`; de tests
zelf zijn `.mjs`-scripts die de pure modules importeren. Dat houdt de game
dependency-vrij en de tests leesbaar.

## Frameworks en runners

| Soort | Gereedschap | Locatie | Wanneer |
| --- | --- | --- | --- |
| Type/syntax-poort | `tsc --noEmit` (of `node --check` voor `.mjs`) | — | bij elke wijziging |
| Unittest (pure modules) | `node <script>_test.mjs` | `*_test.mjs` | bij elke wijziging aan die module |
| Net-tests (memtransport) | deterministische RNG, geen echt netwerk | `*_test.mjs` | bij protocol-/session-wijzigingen |
| Save-migratie-tests | fixtures per save-versie | `*_test.mjs` | bij elke save-vormwijziging |

Alles in één keer draait de coördinator via een runner met **fasen**
(`--fase=licht|zwaar`), met een Nederlands rapport en per item de echte duur.

## Fasen

| Fase | Wat erin zit | Wanneer |
| --- | --- | --- |
| **licht** | type-check, pure-module-tests, import-cyclus-check, memtransport-tests | vóór elke merge |
| **zwaar** | lange/grote fixtures, save-migraties, stress, determinisme-herhalingen | vóór een release |

De agent draait alleen **licht** op zijn eigen wijziging; **zwaar** draait de
coördinator. Nooit de zware fase stiekem overslaan en "geslaagd" melden.

## Wie draait wat

- **Een agent** test alleen zijn eigen wijziging: `tsc --noEmit` (of
  `node --check`) op wat hij aanraakte, plus de paar `*_test.mjs` die die code
  dekken.
- **De coördinator** draait bij een release de volledige suite (licht én zwaar),
  de determinisme-herhalingen en de migratietests. Geen agent doet dat zelf.
- **Wat niet gedraaid is, heet "niet getest"** — nooit "geslaagd". Eerlijk melden
  wat wel en niet is uitgevoerd.

## Verplichte poorten per wijziging

1. `tsc --noEmit` (en `node --check` op gewijzigde `.mjs`-tests).
2. De tests die de gemaakte code dekken (pure regelmodule → eigen `*_test.mjs`).
3. Import-cyclus-check wanneer je imports toevoegt of verplaatst.
4. Save-migratietest wanneer je de save-vorm wijzigt (zie onder).

## Net-tests: memtransport met deterministische RNG

De sync-kernel is transport-agnostisch, dus net-tests draaien tegen een
**memtransport** (in-process, geen socket). Om protocolgedrag te bewijzen wordt
netwerkonbetrouwbaarheid gesimuleerd met een **deterministische RNG**: latency,
jitter en loss komen uit een seeded generator, zodat elke run exact
reproduceerbaar is.

- Geen echt netwerk, behalve de eventuele transport-specifieke tests die
  daarvoor bedoeld zijn (WebRTC/IPC apart).
- Een test bewijst hoe de kernel reageert op loss/latency/jitter en op een
  gast die wegvalt (token-rebind), met een voorspelbare seed.

## Save-migratie-tests

- Wie de vorm van een save wijzigt, voegt een migratie toe én een fixture met de
  oude vorm (`serialize`-bytes van een eerdere versie).
- De test bewijst: oude bytes → `deserialize` → migratie → geldige nieuwe
  toestand, zonder dataverlies.
- Eén fixture per save-versie; fixtures staan bij de tests en bevatten nooit
  echte persoonsgegevens.

## Namen en vorm

- Bestandsnaam: `<onderwerp>_test.mjs`, naast de bron of in een `tests/`-map.
- Eén script test één onderwerp, print bij falen de oorzaak en eindigt met een
  niet-nul exitcode.
- Pure modules (geen THREE, geen DOM, geen klok) worden direct geïmporteerd; is
  er THREE of DOM nodig, test dan de pure kern en laat de glue aan een visuele
  sweep over.

## Wat een test moet bewijzen

Een test bewijst gedrag, geen implementatie. Concreet:

- **Sim**: zelfde `seed` + zelfde inputs = zelfde `snapshot`/`serialize`
  (determinisme); `serialize`→`deserialize` is identiek aan de bron.
- **Transport-kernel**: berichten komen aan ondanks loss/latency; volgorde en
  `onstate` kloppen; een gast die wegvalt kan zijn token terugkrijgen.
- **WorldProvider**: `load`/`update`/`renderables`/`raycast`/`dispose` voldoen
  aan het contract; streamen rond de camera laadt/lost chunks zoals bedoeld.
- **Migraties**: oude save komt ongeschonden in de nieuwe vorm.

## Harde regels

- **Nooit naar echte opslag of het echte netwerk schrijven** in een test;
  memtransport en in-memory saves.
- **Geen echte persoonsgegevens** in fixtures of testdata.
- **Geen ongeseedde willekeur** in net- of sim-tests; alles reproduceerbaar.
- **Determinisme-falen is geen ruis**: een sim die met dezelfde seed twee
  uitkomsten geeft, laat de test falen.

## Dekking

Er is geen procentueel doel. Wat dekking moet hebben:

- de deterministische sim (same-seed-gelijkheid, round-trip serialize),
- het Samen spelen-protocol (transport, session, interp, host/gast),
- save en migraties,
- de import-graaf (cycli = 0),
- de naad: elke `Sim`/`WorldProvider`-implementatie tegen het contract.

## CI

Een CI-run draait de **lichte** fase op Linux en Windows bij elke push
(type-check + pure-module-tests + import-cyclus). De **zware** fase en alles wat
een visuele sweep of een dedicated server nodig heeft, draaien lokaal bij de
coördinator, niet in CI.
