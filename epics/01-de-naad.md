# Epic: De naad — WorldProvider + Sim + Transport-contracten

> Epic-issue: TBD. Verwijs op het bord naar `Refs #NNN` zodra het nummer bestaat.
> Repo: `wom` (de gedeelde contract-repo / bron van waarheid voor de naad).

## Doel

De naad tussen runtime, wereld, sim en net vastleggen als **uitvoerbare
TypeScript-contracten**, plus de canonieke naad-spec en ADR 0001. Drie interfaces
— `WorldProvider`, `Sim` en `Transport` — leggen de grens vast waarlangs de drie
repo's (`engine`, `net`, `world-of-macedonia`) los van elkaar kunnen bewegen. Dit
epic is puur contractwerk: het levert geen implementatie, geen game-logica en
geen netwerkcode op.

## Waarom

World of Macedonia wordt herbouwd als drie losse repo's die samen één spel
vormen, met een wereld-agnostische runtime die later ook GDE Groningen draagt.
Zonder een bindende, compileerbare naad groeien die repo's uit elkaar en wordt
"één engine" een wens in plaats van een feit. Door de naad als TypeScript-
interfaces te schrijven (die `tsc` daadwerkelijk controleert), is de grens niet
een tekstdocument maar een artefact waar de compiler over waakt. De afhankelijkheid
loopt daardoor maar één kant op: de game hangt af van `engine` en `net`; `engine`
en `net` weten niets van een specifieke game.

## Scope

- `contracts/world-provider.ts` — `WorldProvider` + hulptypes `V3`, `Renderable`,
  `RaycastHit`. De wereld als renderbare bron: `load`, `update` (streamen),
  `renderables`, `raycast`, `dispose`.
- `contracts/sim.ts` — `Sim`. De deterministische wereld als bytes: `seed`,
  `applyInput(slot, bytes)`, `step(dt)`, `snapshot` (delta, best-effort),
  `serialize`/`deserialize` (volledige toestand: save én resync/join). Headless:
  geen DOM/THREE/klok.
- `contracts/transport.ts` — `Transport` + `TransportState` + `TransportListener`.
  Eén verbinding: `send`, `onmessage`, `isOpen`, `close`, `onstate`; plus de
  host-kant die gasten als eigen transports accepteert.
- `.specs-fire/standards/system-architecture.md` — de naad-spec (het *hoe*):
  lagen, de drie contracten, "één sim, drie modi", de dataflow van Samen spelen,
  de framevolgorde van de runtime en de beperkingen.
- `.specs-fire/standards/adr/0001-de-naad-runtime-vs-wereld.md` — het besluit dat
  we *alleen de runtime* delen (niet de wereld-tech), de afgewezen alternatieven
  en de gevolgen.

## Acceptatiecriteria

- `npm run check` (of `tsc --noEmit`) slaagt zonder fouten op de drie
  contractbestanden; de interfaces zijn uitvoerbaar TypeScript.
- `WorldProvider`, `Sim` en `Transport` staan als interfaces in `contracts/` en
  zijn de canonieke contracten; de naad-spec beschrijft exact dezelfde
  methodes en verantwoordelijkheden (geen afwijking tussen spec en code).
- ADR 0001 is geschreven en legt de grens "runtime vs wereld" vast: de runtime
  kent alleen `load`/`update`/`renderables`/`raycast`/`dispose`; voxel-meshing
  en OSM-streaming horen in de game-laag.
- De eenrichtings-afhankelijkheid (game → engine/net, nooit andersom) is
  vastgelegd en er zit niets game-specifieks in de contracten.

## Buiten scope

- Implementaties van de interfaces: geen runtime, geen net-kernel, geen
  voxel-chunks of OSM-stad.
- Elke game-specifieke logica (greedy meshing, Perlin, survival, utility-AI).
- Werkelijke netwerkadapters (WebRTC, IPC, dedicated server) en elke 3D-code.
- Verdere ADR's; dit epic legt alleen ADR 0001 vast.
