# Work item: wereld levendiger (#35, #36, #37)

> Epic #41 · mode: confirm · #35 en #37 zonder bytevormwijziging, #36 met

## Doel

De wereld moet per seizoen en per soort anders zijn: twee nieuwe diersoorten met
eigen gedrag, planten die met de seizoenen mee-leven, en een terrein dat minder
als een testvlakte oogt.

## Acceptatie

### #35 — twee nieuwe diersoorten

- `SPECIES` in `game/nature.ts` krijgt `everzwijn` en `reiger`, met eigen
  parameters en minstens één eigen actie (bijv. `WROET`, `WAK`).
- Per soort een test die bij vaste behoeften het bedoelde gedrag laat winnen;
  deterministische test blijft groen.
- De gast ziet de soorten via de bestaande delta; `AnimalState` houdt dezelfde
  velden (species is al een index in een byte), dus geen formaatwijziging.
- Buiten scope: jagen/vlees, vliegen op hoogte (geen `y` in `AnimalState`).

### #36 — seizoensplanten

- Pure seizoensregel uit `(seed, tick)`: lente/zomer meer bessen en sneller
  herstel, herfst paddenstoelen, winter kaal.
- De plantsoort is wereldstaat: `BushState` krijgt een `kind` (of een tweede
  plantstaat), dus `STATE_VERSION` +1 en `PROTO_VERSION` minstens zo hoog.
- Eten via de bestaande `USE`-toets; HUD noemt wat er te eten is; de gast ziet
  dezelfde planten en dezelfde seizoensstand.
- Test: bessenproductie per seizoen, paddenstoelen alleen in de herfst, nooit
  negatief of boven het maximum; oude save leest als "gewone struik, vol".

### #37 — terrein-look

- Vlakgrootte/quantisatie, hellingsdrempels en een klein samenhangend kleurenpalet
  afstemmen; puur presentatie, geen state en geen protocol.
- Browsercontrole meet de gebruikte waarden en het aantal vlakken; geen
  prestatieregressie.
- Natte grond, vuurlicht en seizoenskleuren blijven werken; de eigenaar bekijkt
  het beeld zelf en dat staat als "bekeken" in het issue.

## Buiten scope

- Textures, HD-meshes, LOD, een grotere wereld.
- Planten die je zelf kunt planten, bomen, groei-animatie.

## Notities

- #36 is de eerste state-bump van deze epic: doe hem als losse PR, zodat de
  versienummering niet door elkaar loopt met #38/#39.
