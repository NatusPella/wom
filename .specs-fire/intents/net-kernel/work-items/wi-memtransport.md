# Work item: wi-memtransport

> Ref #2 · mode: confirm · eigen bestanden: `net/memtransport.ts`, `net/memtransport_test.ts`

## Doel

De referentie-implementatie van het `Transport`-contract: een deterministische
in-memory verbinding tussen twee peers, met gesimuleerde latency, jitter en loss
via een seeded PRNG. Dezelfde kernel draait later op WebRTC/IPC/server.

## Acceptatie

- `net/memtransport.ts` implementeert `Transport` (`createLink`, `makeRng`).
- `net/memtransport_test.ts` bewijst: deterministische RNG, aflevering na
  latency, deterministische loss, `close`/`onstate`/`send`-na-close.
- `tsc --noEmit` groen; de test draait met `node`.

## Buiten scope

- De Reliable-laag en handshake (dat is `wi-protocol`).
- `TransportListener` (host accepteert gasten) — komt met `wi-session`.
