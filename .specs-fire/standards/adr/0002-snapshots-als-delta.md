# ADR 0002 — Snapshots zijn delta's; de gast past ze zelf toe

Status: voorgesteld · Datum: 2026-10-30

## Context

`Sim` (zie `contracts/sim.ts`) definieert `snapshot(): Uint8Array` als "delta,
best-effort" en `serialize()` als "volledige toestand". De net-kernel stuurde
die delta's naar de gast, maar er was geen contract-methode om ze aan de
gastkant *toe te passen*: de session bewaarde alleen de laatste bytes. Zolang er
alleen test-sims waren, viel dat niet op.

De eerste echte wereld (het terrein, 97×97 hoogtepuntnoden) maakt het punt
concreet: het terrein is statisch op edits na, dus de volledige staat 20 keer
per seconde versturen is ~10 kB per snapshot — onacceptabel. De delta is hier
juist wél nodig (alleen gewijzigde hoogtepuntnoden), maar de gast moet hem
kunnen verwerken.

## Besluit

1. `snapshot()` blijft de (best-effort) delta. De kernel weet niet wat erin zit.
2. `Sim` krijgt een **optionele** methode `applySnapshot?(bytes)`: een sim die
   zelfstandige delta's produceert, implementeert hem om ze aan de gastkant toe
   te passen. Een sim wiens deltas de volledige staat bevatten (de oude
   test-sims) laat hem weg.
3. `serialize()` blijft de enige bron voor join/resync/save. De session stuurt
   die bij join en bij rebind over de **betrouwbare** laag (retransmit tot ack),
   en pas daarna leeft de gast van de snapshots.

## Waarom

- De delta blijft Game-specifiek (de kernel blijft bytes-blind), maar de gast
  kan hem nu toepassen zonder dat de session het formaat hoeft te kennen.
- Optioneel houdt de bestaande sims (en de tests ervan) geldig; geen
  gedwongen implementatie voor een sim die alles al meestuurt.
- De volgorde "eerst volledige staat, dan delta's" is de enige die late join en
  resync met één mechanisme afdekt.

## Afgewezen alternatieven

- **De session laten decoderen**: dan kent de net-kernel het game-formaat en
  verdwijnt de bytes-grens uit `contracts/sim.ts`. Afgewezen.
- **Alleen snapshots, geen volledige staat**: een late joiner of een gast die
  een paar seconden wegviel, mist dan onherstelbaar terrein-edits en
  struiktoestand. Afgewezen.
- **Altijd de volledige staat sturen**: ~10 kB × 20 Hz × 15 gasten. Afgewezen.
- **Verplicht `applySnapshot`**: breekt bestaande sims zonder winst. Afgewezen.

## Gevolgen

- De naad is één methode breder; `contracts/sim.ts` documenteert hem en
  `system-architecture.md` noemt hem in de dataflow.
- De net-kernel blijft vrij van wereldkennis: hij transporteert en levert af,
  de sim past toe.
- Elke nieuwe `Sim`-implementatie moet óf `applySnapshot` implementeren, óf
  snapshots sturen die de volledige staat zijn (en dat documenteren).
