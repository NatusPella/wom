# Work item: wi-protocol

> Ref #2 · mode: confirm · eigen bestanden: `net/protocol.ts`, `net/protocol_test.ts`

## Doel

Reliability, ordering en de handshake bovenop het onbetrouwbare `Transport`:
sequencenummers, acks en retransmissie zodat RELIABLE-berichten precies één keer
en in volgorde aankomen, plus de HELLO/WELCOME-handshake. Puur, geen
THREE/DOM/klok (tijd komt binnen via `tick`/`now`).

## Acceptatie

- `net/protocol.ts`: `seqNewer`/`seqDiff` (16-bit wraparound), `encode`/`decode`
  (framing), `Reliable` (`queue`/`tick`/`onAck`/`receive`), en
  `makeHello`/`readHello`/`makeWelcome`/`readWelcome`.
- `net/protocol_test.ts` bewijst: seq-arithmetiek, frame round-trip, in-order
  exactly-once delivery met loss/latency (via `memtransport` + retransmit), en
  de handshake.
- `tsc --noEmit` groen; de test draait met `node`.

## Buiten scope

- De session-laag (host/gast, slots 0..15, drop/rebind) — dat is `wi-session`.
- De interp- en klok-lagen.
