# ADR 0011 - Gereedschap is spelerstoestand, en de tiende knop is crafting

Status: voorgesteld — Datum: 2026-11-05

## Context

Issue #38 voegt het eerste gereedschap toe: een bijl die van twee hout gemaakt
wordt en daarna drie hout per kale struik oplevert in plaats van één. Twee
vragen moeten vóór de code beslist worden, want allebei raken ze de bytevorm.

1. **Waar woont de bijl?** In de wereld (een ding dat op de grond ligt), in een
   inventory-scherm, of bij de speler?
2. **Hoe maak je hem?** De bestaande acht knoppen zijn bezet en de `FIRE`-bit
   gebruikt al de negende. Een tiende knop vraagt een keuze over het inputframe.

## Besluit

1. **De bijl is `PlayerState.tool`** (één byte): `NONE = 0`, `AXE = 1`. Hij reist
   mee in de snapshot en de save, dus een gast ziet en gebruikt zijn eigen bijl.
   `STATE_VERSION` en `SAVE_VERSION` gaan naar 6 met een migratie; `PROTO_VERSION`
   mee (ADR 0009). Een v5-speler leest als "geen gereedschap".
2. **Craften is de tiende knop**, `Input.CRAFT = 512`. Die past niet in de
   buttons-byte; hij reist in dezelfde staartbyte als `FIRE` (die was tot nu toe
   half leeg). Het inputframe wordt dus **niet** langer: `encodeInput` schrijft
   `(buttons >>> 8) & 0xff` al, en `decodeInput` leest die byte al.
3. **De regel is puur** in `game/tools.ts`: `canCraftAxe(tool, wood)`,
   `woodPerPickup(tool)` en `toolExplanation(...)`. De sim gebruikt ze; de HUD
   leest dezelfde functies.
4. **Eigenschappen**: de bijl kost twee hout, kan maar één keer gemaakt worden,
   geeft drie hout per kale struik, heeft geen slijtage, en blijft na de dood
   (hout en natheid niet: dat is verbruiksmateriaal).
5. **Pariteit**: dezelfde actie is er voor toetsenbord (`C`), gamepad (RB) en
   touch (`Bijl`), en hij staat in de herbindlijst.

## Waarom

- **Spelerstoestand, geen wereldobject.** Een bijl op de grond zou een nieuw
  wereldobject met eigen delta en save-veld zijn; de speler is al een rij in de
  snapshot. En "ik heb een bijl" is een eigenschap van de speler, niet van de
  wereld.
- **De tiende knop kost geen byte.** `FIRE` opende een staartbyte met acht vrije
  bits. `CRAFT` in dezelfde byte gebruiken is goedkoper en compatibeler dan het
  frame laten groeien: een oude gast leest dezelfde vijf bytes en ziet de bit
  nooit, en een nieuwe host leest hem als 0.
- **Geen inventory-UI.** Een vakje-scherm is een tweede systeem (openen, kiezen,
  slepen) voor één voorwerp. De HUD-regel zegt wat de toets doet; de bijl is
  bezit, geen keuze.
- **Geen slijtage.** Slijtage vraagt een teller, een reparatieregel en een derde
  staat die spelers moeten begrijpen; dat is een eigen issue, geen bijproduct.

## Afgewezen alternatieven

- **Automatisch craften bij genoeg hout.** Dan kun je geen hout meer sprokkelen
  zonder meteen een bijl te maken, en de speler verliest de keuze.
- **`USE` hergebruiken voor craften.** `USE` is drinken, eten en hout sprokkelen;
  er een vierde betekenis aan hangen maakt de knop onvoorspelbaar.
- **De bijl als wereldobject met durability in `WorldState`.** Meer bytes, meer
  delta, en de bijl zou van de speler af kunnen raken — allemaal voor een stuk
  gereedschap dat je één keer maakt.
- **Een inventory-scherm als eerste versie.** Zie hierboven.

## Gevolgen

- `PlayerState` groeit met één byte per speler; de snapshot en de save blijven
  ver onder elke grens.
- De tiende knop is nu vergeven; een elfde knop past nog steeds in dezelfde
  staartbyte (bits 8..15), maar daarna is er een nieuw frame-ontwerp nodig.
- Craften is een sim-regel: een gast die `C` indrukt, stuurt de bit en de host
  maakt de bijl in de wereldstaat. De gast ziet het resultaat in de snapshot.
