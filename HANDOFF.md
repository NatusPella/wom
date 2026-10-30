# Handoff — stand van zaken

> Voor de volgende agent/sessie. Lees ook `AGENTS.md` (constitution) en
> `.specs-fire/standards/system-architecture.md` (de naad).

## Wat er staat (alles op `main`, gepusht)

- **Fundering**: naad-contracten (`contracts/`), specs (`.specs-fire/standards/`),
  ADR 0001 + 0002, `AGENTS.md`, `README.md`.
- **Net-kernel** (`net/`, epic #2): `memtransport`, `protocol` (Reliable +
  handshake), `session` (host/gast, slots 0..15, rebind), `interp`, `klok`.
  Puur (geen THREE/DOM/klok) en getest.
- **Engine-runtime** (`engine/`, epic #3): `loop`, `engine`, `spatial`, `input`,
  `save`, `quality`, `devflags`, `a11y`. Puur en getest.
- **De game** (`game/`, epic #4): `TerrainSim implements Sim` — eiland met
  hoogtekaart, spelers op slots met zwaartekracht, survival (dorst, honger,
  leven, dood), struiken met bessen, en utility-AI-dieren (grazen, drinken,
  vluchten, rusten). Delta-snapshots via `applySnapshot` (ADR 0002).
- **Wereld** (`game/world-game.ts`): `WorldProvider` die terrein, water,
  struiken, dieren en medespelers levert; her-mesht het terrein alleen als de
  hoogtekaart wijzigde.
- **Samen spelen** (`net/session.ts` + `game/multiplayer_test.ts` +
  `web/multiplayer-channel_test.ts`): host/gast op de echte sim, late join met
  volledige staat eerst, daarna delta's, rebind na wegval.
- **Browser** (`web/`): HUD (leven/honger/dorst), startmenu (alleen / host /
  meedoen met kamercode), `BroadcastChannel`-transport voor twee tabs — geen
  externe dienst (Three.js **lokaal**, geen CDN).

## Draaien

```bash
cd wom
npm install
npm run check      # tsc --noEmit
npm run test       # alle net/engine/game/web *_test.ts
npm run build:web  # tsc -> dist/ + kopieert lokale three.module.js
node scripts/serve.mjs   # -> http://localhost:8123
```

## Stand van het terrein

First-person, gekwantiseerde hoogtes + flat-shading (platte vlakken +
hellingen). De oude alternatieven (`game/voxel.ts`, `game/world-voxel.ts`,
`game/terrain.ts` en hun tests) zijn verwijderd: één terrein, één sim.

## Open

- **Weer en seizoenen**: de behoeftes zijn er klaar voor, het weer niet.
- **Echte P2P**: de kernel en het protocol zijn klaar; de WebRTC-adapter met
  STUN/signalering (en de toestemmingsmelding) ontbreekt nog.
- **Terrein-look** verder afstemmen (vlakgrootte, helling, kleuren).
- **Inhoud**: meer soorten, gereedschap, bouwen.

## Checks voor je begint

`npm run check` + `npm run test` moeten groen zijn (19 testbestanden). De
resterende git-state: schoon, `main` == `origin/main`.
