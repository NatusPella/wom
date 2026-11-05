# Work item: bouwen afmaken (#66–#70)

> Epic #79 · mode: confirm · raakt `STATE_VERSION`/`PROTO_VERSION`

## Doel

Van één bloktype en één gereedschap naar een echte bouwlus: materialen, grotere
stukken in één handeling, springen en plafonds, slijtage, en een hotbar.

## Acceptatie

- **#66 materiaalsoorten**: `BlockState.kind` krijgt steen en klei met eigen
  kleur; plaatsen kiest de soort; save/snapshot roundtrip; gast ziet dezelfde
  kleur; determinisme.
- **#67 bouwen in één handeling**: Shift+Z (`Input.MODE = 4096`) plaatst drie
  blokken breed, kost drie hout; zonder shift één; gast ziet de rij.
- **#68 springen en plafonds**: horizontaal bewegen mag als de voeten boven de
  doelgrond staan; een plafond boven het hoofd stopt de sprong; geen vastlopen.
- **#69 slijtage en gereedschap**: duurzaamheid in `PlayerState`; bijl slijt en
  breekt; pikhouweel voor steen; oude save leest als "volle duur, geen
  gereedschap".
- **#70 inventory/hotbar**: 1..5 kiest een vak; HUD toont de keuze; de keuze
  reist mee in snapshot en save; gast ziet dezelfde keuze.

Elke state-uitbreiding: `STATE_VERSION` + `PROTO_VERSION` omhoog (ADR 0009) met
migratie en een lezer voor de oude vorm.

## Buiten scope

- Repareren, enchantments, slepen en stapels, een inventory-scherm met grid.

## Notities

- De hotbar (#70) is de eerste: zonder keuze kunnen #66/#67/#69 niet kiezen.
- Houd de kostenregels in `game/build.ts` en `game/tools.ts`, niet in de sim.
