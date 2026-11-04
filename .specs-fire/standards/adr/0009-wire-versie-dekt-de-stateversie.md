# ADR 0009 - De wire-versie dekt de stateversie, en een weigering is een antwoord

Status: voorgesteld — Datum: 2026-11-04

## Context

De stapel #26/#29/#31 veranderde de bytevorm van de wereld drie keer
(`STATE_VERSION` 1 → 2 → 3), maar `PROTO_VERSION` bleef al die tijd 1. De
handshake keek dus alleen naar een versienummer dat niets meer zei over de bytes
die erachteraan kwamen.

Gevolg, en dat is de reden voor dit besluit: een gast van een oudere build werd
toegelaten. Hij kreeg een `WELCOME` met een slot, en de volle wereld op de
reliable channel. `decodeState` wees die bytes af, maar `GuestSession` zette
`stateLoaded = true` zonder naar de uitkomst te kijken. De gast stond daarna op
`active`: hij rendert zijn eigen, lege wereld en gooit elke snapshot weg. Van
buitenaf lijkt dat op een speler die meedoet; van binnen zijn het twee spellen.
Dezelfde vorm van stilte zat bij een volle kamer: de host sloot de verbinding
zonder iets te zeggen.

## Besluit

1. **`PROTO_VERSION` is minstens de `STATE_VERSION` van de game**, en
   `game/multiplayer_test.ts` eist dat. De kernel vervoert uitsluitend sim-bytes
   (volle staat op `RELIABLE`, delta's op `SNAP`), dus elke wijziging aan die
   bytevorm is een wire-breuk. Een wijziging aan net zelf die onverenigbaar is,
   mag `PROTO_VERSION` verder ophogen; een state-bump zonder protocol-bump laat
   de test falen.
2. **De host weigert een `HELLO` met een andere versie** met een `BYE` met reden
   `VERSION`, en sluit daarna de verbinding. Stil laten vallen is geen optie: de
   gast blijft dan eindeloos `HELLO` herhalen en denkt dat het netwerk traag is.
3. **`BYE` draagt een reden** in één byte: `KICKED` (0, en ook de betekenis van
   een `BYE` zonder payload), `VERSION` (1) en `FULL` (2). De gast vertaalt dat
   naar een eindtoestand (`kicked`, `incompatible`, `full`), stopt met zenden en
   het scherm zegt wat er aan de hand is. Een oude gast die de byte negeert valt
   terug op "verwijderd", wat nog steeds een eindtoestand is en geen lus.
4. **`Sim.deserialize` blijft `void`.** De kernel hoeft niet te weten of een
   decode lukte zolang de versiecontrole ervoor zorgt dat alleen een
   compatibele build tot hier komt.

## Waarom

- **De versie is de bron, niet het retourgetal.** Een boolean op
  `Sim.deserialize` zou corrupte bytes kunnen melden, maar niet de fout uit dit
  issue: daar lukte de handshake en faalde de decode *omdat* de builds
  verschilden. De versiecontrole grijpt eerder aan en kost geen contractwijziging
  op de naad (ADR 0004 laat zien wat dat kost).
- **"Geen antwoord" is een slechte toestand voor een speler.** Kicken kreeg al
  een `BYE`; een volle kamer en een versieverschil verdienden dezelfde
  behandeling. Een eindtoestand met uitleg is beter dan een spinner.
- **Eén byte, geen nieuw berichttype.** `BYE` bestond al en de reden past in de
  payload; een oude peer leest een lege payload als "verwijderd". Zo blijft de
  framevorm hetzelfde en hoeft er geen nieuwe `MsgType` bij.
- **De grens staat in een test, niet in een gewoonte.** Zonder
  `PROTO_VERSION >= STATE_VERSION` schuift dit terug zodra iemand haast heeft;
  dat is precies hoe het deze keer misging.

## Afgewezen alternatieven

- **De stateversie in de handshake onderhandelen** (host stuurt zijn
  `STATE_VERSION` mee en de gast vergelijkt). Dat kan, maar dan moet de kernel
  een getal van de game kennen dat hij nu niet heeft: `Sim` draagt geen
  stateversie. De invariant hierboven bereikt hetzelfde met één constante en één
  test, en de kernel blijft wereld-agnostisch.
- **`Sim.deserialize` een boolean laten teruggeven.** Zie hierboven: het dekt de
  corruptie-rand, niet de versiescheef, en het is een wijziging op de naad met
  een eigen ADR en alle implementaties erbij.
- **De oude gast stil laten vallen.** Dat is wat er nu gebeurde: de gast blijft
  `HELLO` sturen en de speler ziet een verbinding die maar niet doorkomt.
- **Alleen de gast laten controleren en de host niets laten zeggen.** Dan moet de
  gast raden waarom de wereld niet aankomt, en een gast die zijn eigen wereld al
  had, zou alsnog kunnen doorspelen.

## Gevolgen

- Elke state-bump is vanaf nu een wire-bump; de test in
  `game/multiplayer_test.ts` dwingt dat af.
- Een build van vóór deze wijziging wordt geweigerd in plaats van stil
  toegelaten. Dat is de bedoeling: die build leest de wereld van de huidige host
  niet.
- `GuestSession.status` heeft twee eindtoestanden meer (`incompatible`, `full`);
  de web-laag toont ze als HUD-regel en zet de speler terug in het menu.
- Wat dit besluit *niet* dekt: corrupte bytes op de reliable channel. Daarvoor
  zou `Sim.deserialize` iets moeten teruggeven; dat is een aparte beslissing.
