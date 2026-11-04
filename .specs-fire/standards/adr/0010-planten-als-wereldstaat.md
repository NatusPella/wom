# ADR 0010 - Planten zijn wereldstaat met een soortveld

Status: voorgesteld — Datum: 2026-11-05

## Context

Issue #36 maakt de planten seizoensgebonden: bessenstruiken dragen in lente en
zomer, in de herfst komen er paddenstoelen bij, en in de winter is alles kaal.
De vraag is waar dat thuishoort, en het antwoord raakt de bytevorm.

Drie dingen wijzen verschillende kanten op:

1. **Eetbaarheid is toestand.** Een geplukte struik moet leeg blijven tot hij
   teruggroeit, en een gast moet dat zien. Dat kan alleen als de plant in de
   wereldstaat zit — en dat deed hij al (`BushState`).
2. **Het seizoen is afgeleid.** Seizoen en weer komen uit `(seed, tick)`; daar
   hoeft geen byte voor over de lijn.
3. **"Een paddenstoel" is een tweede soort.** Een struik met een ander kleurtje
   zou de speler een verkeerde regel leren: een paddenstoel groeit niet aan een
   struik en is er niet in de zomer.

## Besluit

1. **`BushState` krijgt een `kind`** (één byte): `BUSH = 0`, `MUSHROOM = 1`. De
   bestaande array blijft de ene plantenlijst; een paddenstoel is een plant met
   een ander soort, geen tweede entiteit met een eigen telling en eigen
   delta-regels.
2. **`STATE_VERSION` gaat naar 5** (en `PROTO_VERSION` mee, ADR 0009), met een
   migratie van v4. De lezer is "aanwezig sinds vN": een v4-plant leest als
   `BUSH`, wat voor die wereld de waarheid is.
3. **De seizoensregel is puur** in een nieuwe module `game/plants.ts`:
   `plantCapacity(kind, weer)` geeft hoeveel eetbaars er maximaal staat
   (struik: 3, behalve 0 in de winter; paddenstoel: 2, alleen in de herfst), en
   `plantExplanation(kind)` geeft de HUD-woorden. De sim gebruikt die capaciteit
   in `stepBushes` en bij het spawnen; de HUD leest dezelfde functie.
4. **De tekening volgt de staat.** De wereld levert alleen paddenstoel-renderables
   als het herfst is (de rest van het jaar staan ze er niet), en een kale struik
   is de bestaande `bush-bare`-vorm.

## Waarom

- **Eén lijst, één delta.** Een tweede entiteit zou een tweede telling, een
  tweede delta-blok en een tweede plek in de save betekenen — drie kansen om host
  en gast uit elkaar te laten lopen, voor een byte per plant.
- **Het seizoen hoeft niet over de lijn.** `(seed, tick)` is op beide kanten
  hetzelfde; alleen de *gevolgen* (berries, soort) staan in de staat. Dat is
  dezelfde scheiding als bij natte grond en gladheid (ADR 0003/0006).
- **De capaciteit is de regel, niet de tekenaar.** "In de winter is er niets te
  eten" moet in de sim staan, anders kan een gast eten van een struik die de host
  leeg ziet.

## Afgewezen alternatieven

- **Paddenstoelen puur uit de seed afleiden** (geen state). Dan kan een geplukte
  paddenstoel niet leeg blijven, en eet een gast hem opnieuw. Eetbaarheid is
  toestand.
- **Een aparte `PlantState`-lijst naast de struiken.** Meer bytes, meer
  codec-werk, en de delta zou twee lijsten moeten dragen; het soortveld kost één
  byte per plant.
- **De paddenstoel als een struik met een andere kleur.** De speler leert dan dat
  een paddenstoel aan een struik groeit en in de zomer bestaat; dat is een
  verkeerde regel, en die leer je maar één keer af.
- **Paddenstoelen altijd laten staan en alleen de eetbaarheid seizoensgebonden
  maken.** Zichtbaar lege paddenstoelen in de zomer zijn verwarrender dan geen
  paddenstoelen.

## Gevolgen

- Elke state-uitbreiding blijft "aanwezig sinds vN": v4-saves en v4-gasten zijn
  leesbaar respectievelijk geweigerd volgens de bestaande versieregel.
- `game/plants.ts` is de enige plek met de seizoensregel; de sim en de HUD lezen
  hem, en een test pint de capaciteit per seizoen.
- De wereldstaat groeit met één byte per plant (14 planten in de standaardwereld:
  14 bytes), wat ver onder elke delta-grens blijft.
