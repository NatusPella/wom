# Intent: net-kernel (Samen spelen sync)

> Epic: #2 · Repo: `net` (voorlopig `net/` in deze repo).

## Doel

De sync-kernel bouwen die Samen spelen draagt: sterntopologie, maximaal 16
spelers (host + gasten 1..15), host-authoritative, bovenop het `Transport`-
contract. Pure TypeScript, geen 3D/DOM, node-tests.

## Waarom

De net-kernel is het deel dat overal identiek moet draaien (lokaal Samen spelen,
WebRTC, IPC, later dedicated server). Door tegen het `Transport`-contract te
bouwen test je de logica deterministisch in-memory, met gesimuleerde latency,
jitter en loss.

## Succescriteria

- Host + gast draaien volledig over `memtransport` in een deterministische
  node-test: invoer omhoog, `step`/`snapshot`/`serialize` omlaag.
- Handshake + Reliable-laag werken over het onbetrouwbare transport.
- Max 16 slots (host + 1..15) afgedwongen in de session-laag.
- Geen `THREE`/DOM; alle tests draaien headless in node.

## Buiten scope

- WebRTC/IPC/dedicated-server-adapters (later werkitem).
- De `Sim`-implementatie (game-logica) en de renderlaag.

## Werkitems

1. `wi-memtransport` — referentie-implementatie van `Transport`.
2. `wi-protocol` — Reliable-laag + handshake.
3. `wi-session` — host/gast-rollen, slots, drop/rebind.
4. `wi-interp` — snapshot-interpolatie.
5. `wi-klok` — lichte klok-sync (voor interpolatie).
