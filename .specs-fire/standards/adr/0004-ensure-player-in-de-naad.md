# ADR 0004 — De kernel vraagt om een speler, niet om een wereld

Status: voorgesteld · Datum: 2026-10-30

## Context

Epic #1 eist dat spec en code exact hetzelfde zeggen: `contracts/` is de
canonieke bron en `system-architecture.md` beschrijft dezelfde methodes. Elke
uitbreiding van de naad moet dus bewust zijn, niet een bijproduct van een bugfix.

Bij het naspelen in de browser bleek dat een gast die binnenkomt **geen lichaam**
had in de sim. De host kende hem wel als gast (slot gereserveerd, `Welcome`
gestuurd, volledige staat verzonden), maar er was geen speler voor dat slot tot
de gast zijn eerste invoer stuurde. Gevolg: de gast had niets om uit te kijken,
de host had een leeg slot, en de renderer moest raden.

De kernel kan dit niet zelf oplossen: hij kent `Sim` alleen als bytes
(`applyInput`, `step`, `snapshot`, `serialize`, `deserialize`). "Er moet een
speler bestaan" is wereldkennis — een wereld zonder spelers (een pure
terrein-sim, een test-sim) heeft er niets aan, en de kernel mag dat onderscheid
niet kennen.

## Besluit

`Sim` krijgt één **optionele** methode:

```ts
ensurePlayer?(slot: number): void;
```

De net-kernel roept hem aan op het moment dat een gast wordt geaccepteerd
(`HostSession.accept`), vóór de volledige staat de deur uit gaat. Een sim die
spelers kent, maakt het lichaam aan; een sim die dat niet kent, laat de methode
weg en verandert niet van gedrag.

## Waarom

- **De kernel blijft wereld-agnostisch.** Hij zegt "zorg dat er een speler is
  voor dit slot", niet "maak een speler met deze beginselen". Hoe dat lichaam
  eruitziet blijft volledig in de wereld.
- **Optioneel houdt bestaande sims geldig.** Dezelfde reden als bij
  `applySnapshot` (ADR 0002): geen gedwongen implementatie zonder winst, en de
  bestaande tests blijven precies zo gelden.
- **Vóór de state, niet erna.** De gast moet het lichaam in de eerste volledige
  staat al zien; anders is er een frame waarin het slot leeg is en de renderer
  geen oogpunt heeft.
- **Idempotent.** `ensurePlayer` doet niets als het slot al bestaat. Dat maakt
  herverbinden (zelfde token, zelfde slot) veilig: er ontstaat geen spooklichaam.

## Afgewezen alternatieven

- **De host laten wachten op de eerste invoer van de gast.** Dat is wat er
  feitelijk gebeurde, en het is de bron van de bug: niets garandeert dat een
  gast binnen redelijke tijd invoer stuurt, en tot die tijd is de wereld
  inconsistent. Afgewezen.
- **De host bij join een speler laten spawnen buiten de kernel om** (in de
  web-laag, na `accept`). Dan moet elke client die een host bouwt dit weten, en
  vergeet de volgende adapter het. De kernel is juist de plek waar "een gast is
  aangenomen" één keer wordt bepaald. Afgewezen.
- **Een verplichte `spawn`/`addPlayer` in `Sim`.** Dwingt spelers af op werelden
  die er geen hebben en breekt bestaande sims. Afgewezen.
- **Een `Player`-type in de contracten zetten.** Dan lekt de vorm van een speler
  (positie, health, behoeften) de wereld in en is de naad niet langer
  wereld-agnostisch. Afgewezen.

## Gevolgen

- De naad is één optionele methode breder: `contracts/sim.ts` documenteert hem,
  `system-architecture.md` noemt hem bij de `Sim`-verantwoordelijkheden, en
  `net/session.ts` roept hem aan bij accept.
- Een nieuwe `Sim`-implementatie met spelers implementeert `ensurePlayer`; een
  wereld zonder spelers laat hem weg. Wie hem weglaat bij een wereld mét
  spelers, krijgt gasten zonder lichaam — daarom legt `net/join_test.ts` het
  gedrag vast.
- De kernel kent nog steeds geen spelers: hij kent alleen een slotnummer dat hij
  al kende uit het protocol.
