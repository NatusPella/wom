# Systeemarchitectuur — World of Macedonia (reborn)

Canonieke spec voor de naad tussen runtime, wereld, sim en net. Dit bestand is
het *hoe*; de GitHub-issues zijn het *wat*. De bindende constitution staat in
`AGENTS.md` (die wint bij twijfel).

## Doel

World of Macedonia wordt opnieuw gebouwd als drie losse repo's die samen één
spel vormen, met één wereld-agnostische runtime die later ook GDE Groningen
draagt. Dit document legt vast waar de grenzen lopen, zodat de repo's los van
elkaar kunnen bewegen.

## Lagen

| Repo | Verantwoordelijkheid | Definieert |
| --- | --- | --- |
| `engine` | wereld-agnostische runtime: loop, scene, camera, input, save/migratie, audio, quality/presets, spatial grid, workers, a11y, dev-tools | `WorldProvider` |
| `net` | sync-kernel: transport, protocol, interp, klok, session (host/gast), dedicated-server-modus | `Transport`, `Sim` |
| `world-of-macedonia` | game: voxel-chunks, survival, utility-AI-natuur, content | implementeert `Sim` én `WorldProvider` |
| `gde-groningen` (later) | game: OSM-stad, voertuigen, verhaal | implementeert `Sim` én `WorldProvider` |

Afhankelijkheid loopt maar één kant op: de game hangt af van `engine` en `net`;
`engine` en `net` weten niets van een specifieke game.

## De naad: drie contracten

1. **`Transport`** (`net`) — één onbetrouwbare, ongeordende verbinding:
   `send`, `onmessage`, `isOpen`, `close`, `onstate`; plus `TransportListener`
   (de host accepteert gasten als eigen transports). De enige netwerk-
   afhankelijkheid van de kernel; dezelfde kernel draait op memtransport
   (tests/lokaal), WebRTC (browser), IPC (Electron) en een dedicated server.

2. **`Sim`** (`net` definieert, game implementeert) — de deterministische
   wereld als bytes: `applyInput(slot, bytes)`, `step`, `snapshot` (delta,
   best-effort), `serialize`/`deserialize` (volledige toestand: save én
   resync/join), en optioneel `applySnapshot` (gast past een delta toe, ADR
   0002) en `ensurePlayer` (de kernel meldt een aangenomen gast, ADR 0004).
   Headless, geen DOM/THREE/klok. Eén sim, drie modi (zie onder).

3. **`WorldProvider`** (`engine` definieert, game implementeert) — de wereld
   als renderbare bron: `load`, `update` (streamen), `renderables`,
   `raycast`, `dispose`. GDE implementeert hem met een OSM-stad, WoM met
   voxel-chunks.

De interfaces staan als uitvoerbare contracten in `contracts/` (TypeScript);
dit bestand is de uitleg eromheen.

## Eén sim, drie modi

De sim draait overal identiek en deterministisch. Het enige verschil is wié
hem draait en waar de canonieke save ligt:

| Modus | Wie draait de sim | Persistentie |
| --- | --- | --- |
| Solo | lokaal | eigen save |
| Samen spelen (P2P, host + gasten, max 16) | de host | ieder bewaart een kopie |
| Dedicated server | server (headless) | de canonieke wereld, altijd aan |

Daardoor is "P2P vs server" geen keuze maar een deployment-modus. De net-kernel
bouwt eerst de Samen spelen-modus; dedicated server is een later work item.

## Dataflow (Samen spelen)

```
gast                       host                         gast
input  ──Transport──►  sim.applyInput(slot, bytes)
                       sim.step(dt)  (deterministisch)
sim.snapshot() ◄──Transport──  (20 Hz, onbetrouwbaar)
sim.serialize() ◄──Transport──  (late join / resync, betrouwbaar)
```

De host simuleert alles; gasten sturen alleen invoer en ontvangen toestand
(host-authoritative). De renderlaag (`WorldProvider` + runtime) tekent op basis
van de lokale sim-toestand, met interpolatie in de net-laag.

## Framevolgorde (runtime)

1. input verzamelen (lokaal) of ontvangen (gast)
2. `sim.step(dt)` (vaste stap)
3. `WorldProvider.update(dt, camera)` — streamen rond de speler
4. `WorldProvider.renderables()` → tekenen
5. HUD, audio
6. `input.endFrame()`

## Beperkingen

- De sim is puur: geen `THREE`, geen DOM, geen `Math.random` zonder seed. Alles
  wat niet deterministisch is, hoort in de render- of net-laag.
- Fysica is per game; de engine deelt hooguit een lichte spatial/collision-
  primitive.
- Eén work item = één run = één branch/worktree (zie `AGENTS.md`).
- `state.yaml` nooit met de hand, alleen via de FIRE-scripts.
