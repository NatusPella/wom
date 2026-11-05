# Work item: wereld en net (#75–#77)

> Epic #79 · mode: confirm · de grootste items van deze epic

## Doel

De wereld groter maken dan één scherm, het beeld een textuurlaag geven, en de
wereld laten draaien zonder host-tab.

## Acceptatie

- **#75 grotere wereld met streaming en LOD**: wereldmaat oprekken (bijv. 192 m),
  chunks die alleen zichtbaar gemesht worden, LOD voor verre chunks; save-migratie
  voor de oude maat; meting (renderables, frame-tijd) in HANDOFF; gast ziet
  dezelfde wereld.
- **#76 textures**: procedurele textures (DataTexture) per materiaal, geen
  bestanden en geen CDN; deterministisch; browsercontrole ziet dat een materiaal
  een texture heeft; meting voor/na.
- **#77 dedicated server**: Node-proces met de `Sim` en een WebSocket-`Transport`,
  joinen met een URL/kamercode, periodiek opslaan en bij herstart laden; zelfde
  kernel en `Sim`; end-to-end test.

Elke state-uitbreiding: `STATE_VERSION` + `PROTO_VERSION` omhoog met migratie.

## Buiten scope

- Accounts, matchmaking, TLS, deployment-automatisering.
- Een oneindige wereld, chunks buiten de kaart, fotorealistische assets.

## Notities

- #75 is het risico: eerst wereldmaat + chunks, dan LOD, en meet na elke stap.
- #77 is een deployment, geen nieuwe kern (AGENTS.md): dezelfde `Sim`, dezelfde
  kernel, alleen een andere runner en opslag.
