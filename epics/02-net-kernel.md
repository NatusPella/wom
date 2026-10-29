# Epic: Net-kernel (Samen spelen)

> Epic-issue: TBD. Verwijs op het bord naar `Refs #NNN` zodra het nummer bestaat.
> Repo: `net`.

## Doel

De sync-kernel bouwen die Samen spelen draagt: een sterntopologie met maximaal
16 spelers (host + gasten 1..15), host-authoritative, bovenop het `Transport`-
contract. De kernel bestaat uit `memtransport` (referentie-implementatie),
`session` (host/gast), `protocol` (Reliable-laag + handshake), `interp`
(snapshot-interpolatie) en klok-sync. Alles pure TypeScript met node-tests en
zonder enige 3D- of DOM-afhankelijkheid.

## Waarom

De net-kernel is het deel dat overal identiek moet draaien: lokaal Samen spelen,
WebRTC in de browser, IPC in Electron en later een dedicated server. Door de
kernel tegen het `Transport`-contract te bouwen (in plaats van tegen één
netwerktechnologie), schrijf je de logica één keer en test je die deterministisch
in-memory — met gesimuleerde latency, jitter en packet loss. De wereldlogica
(`Sim`) en de rendering blijven volledig buiten beeld; de kernel weet alleen van
bytes en slots.

## Scope

- `memtransport` — een in-memory `Transport`/`TransportListener` waarmee twee (of
  meer) kanten in één proces praten, met injecteerbare latency, jitter en loss.
  Referentie voor tests en lokaal Samen spelen.
- `session` — de host/gast-rollen: host simuleert alles en accepteert gasten;
  gasten sturen invoer en ontvangen toestand. Slot-toekenning (host = 0,
  gasten 1..15) en gast-drop/rebind met hetzelfde token.
- `protocol` — een Reliable-laag (ack/retransmit) bovenop het onbetrouwbare
  transport, plus de handshake die host en gast op één lijn brengt.
- `interp` — interpolatie over de binnenkomende snapshots (20 Hz), zodat gasten
  een vloeiende toestand zien ondanks jitter/loss.
- klok-sync — een lichte synchronisatie tussen host- en gast-klok voor
  interpolatie (niet voor de sim-stap; die is een vaste stap).
- Sterntopologie en de grens van 16 slots, afgedwongen in de session-laag.

## Acceptatiecriteria

- Een node-test laat een host en een gast volledig over `memtransport` draaien:
  gast stuurt invoer, host `applyInput`/`step`/`snapshot`, gast ontvangt en
  interpoleert — deterministisch en herhaalbaar.
- De test injecteert latency, jitter en loss; het systeem blijft consistent en
  herstelt via de Reliable-laag en resync.
- De handshake en het Reliable-protocol werken over het onbetrouwbare transport.
- Meer dan 16 spelers (host + 15 gasten) wordt geweigerd; slots zijn 0..15.
- De kernel importeert geen `THREE`, DOM of andere 3D/render-afhankelijkheid;
  alle tests draaien headless in node.
- De kernel werkt tegen het `Transport`-contract uit `wom`/`contracts`, niet
  tegen één specifieke transport-implementatie.

## Buiten scope

- Dedicated-server-modus: dat is een later work item, niet in dit epic.
- Werkelijke netwerkadapters (WebRTC, Electron-IPC) en elke deployment-code.
- De `Sim`-implementatie (game-logica) en de renderlaag; de kernel spreekt alleen
  het contract en bytes.
