# Epic: De game — survival + utility-AI-natuur op de terrein-sim

> Epic-issue: #4
> Repo: `world-of-macedonia` (deze repo).
> Bouwt op: epic #1 (de naad), #2 (net-kernel), #3 (engine-runtime).

## Doel

De terrein-sim veranderen van een wandel-demo in het spel dat de naam belooft:
een survival-sandbox waarin je dorst en honger moet stillen op een eiland met
weer en dieren die zelf beslissingen nemen. De wereld is één deterministische
`Sim`; de runtime en de net-kernel weten daar niets van.

## Waarom

Epic #3 leverde de naad werkend af (lopen, kijken, terraformen), maar de wereld
had nog geen spel: geen dood, geen behoefte, geen natuur die iets doet. Zonder
die drie is er niets om te verliezen, niets om te plannen en niets om te
observeren — en dus geen spel. De natuur als utility-AI is bovendien het
onderdeel waar de wereld zich later mee onderscheidt van een generieke voxel-demo.

## Scope

- **Codec** (`game/codec.ts`) — één compact bytes-formaat voor state en save,
  met expliciete little-endian integers en een `Reader` die nooit voorbij het
  einde leest.
- **Terrein als data** (`game/terrain-data.ts`) — hoogtekaart met node-grid,
  mesh-geometrie met flat-shading, raycast en terraform; puur, geen THREE.
- **Toestand** (`game/state.ts`) — `WorldState`/`PlayerState`/`AnimalState`/
  `BushState` als draad- én schijf-formaat.
- **Sim** (`game/sim.ts`) — `TerrainSim implements Sim`: spelers op slots,
  zwaartekracht en lopen, survival (dorst, honger, leven, dood), struiken met
  bessen, dieren die grazen/drinken/vluchten/rusten. `serialize`,
  `deserialize`, `snapshot` (delta) en `applySnapshot`.
- **Natuur** (`game/nature.ts`) — utility-AI: elke actie scoort op behoefte en
  afstand, met vluchten dat alles overheerst zolang er gevaar is.
- **Terrein-delta's** (`game/terrain-delta.ts`) — alleen gewijzigde hoogtes over
  de lijn, niet de hele kaart.
- **Wereld** (`game/world-game.ts`) — `WorldProvider` die terrein, water,
  struiken, dieren en medespelers als renderables aanlevert; her-mesht alleen
  als de hoogtekaart echt wijzigde.
- **Samen spelen** — `HostSession`/`GuestSession` op de echte sim, met
  late join (volledige staat eerst), delta's daarna, en rebind na wegval.
- **Browser** (`web/`) — HUD (leven, honger, dorst), startmenu met alleen /
  host / meedoen, en een `BroadcastChannel`-transport zodat twee tabs samen
  kunnen spelen zonder externe dienst.

## Buiten scope

- ~~Weer en seizoenen als *zichtbaar* effect: er zijn nog geen deeltjes of
  natte oppervlakken~~ - **inmiddels gebouwd** in epic #13 "Weer dat je voelt":
  regen en sneeuw als deeltjes (#15), natte grond die opdroogt (#16) en een
  bewegende zon (#17). De zon en het licht staan in de render-laag, niet in de
  sim (ADR 0005).
- Mensen als NPC's; de natuur is dierlijk.
- Tekst- en voicechat (later, opt-in, volgens de constitution).
- ~~Echte P2P over het internet~~ — **inmiddels gebouwd** als issue #8:
  `net/webrtc.ts` doet de handshake zonder signaleringsserver (één plakbare code
  per kant, de spelers dragen hem zelf over), `web/webrtc-rtc.ts` is de echte
  `RTCPeerConnection`. Zonder STUN/TURN, dus het werkt op hetzelfde netwerk en
  over NAT heen alleen als de router meewerkt.

## Per functie: Samen spelen

| Functie | Van de wereld? | Gast doet mee? | Wie heeft de voortgang? |
| --- | --- | --- | --- |
| Lopen/springen | ja (speler op slot) | ja, invoer naar host | host simuleert |
| Dorst/honger/leven | ja (speler op slot) | ja, per speler | host |
| Struiken plukken | ja (struiktoestand) | ja, via delta | host |
| Terrain-formen | ja (hoogtekaart) | ja, via delta | host |
| Dieren | ja (utility-AI) | ja, via delta | host |

Late join krijgt eerst de volledige staat (betrouwbaar, met retransmit), daarna
delta's. Wegvallen → rebind met hetzelfde token → dezelfde slot en opnieuw de
volledige staat. Zonder die volgorde mist een late joiner terrein-edits.

## Acceptatie

- `npm run check` en `npm run test` groen (37 testbestanden, alle mappen).
- In de browser nagespeeld met `scripts/browser-check.mjs`: solo (lopen,
  springen, terraformen, HUD, behoeftes die leeglopen) en Samen spelen met
  host + gast in twee tabs, inclusief het bewijs dat de invoer van de gast het
  lichaam in de sim van de host verplaatst.
- Deterministisch: dezelfde seed en invoer geven dezelfde snapshot en
  `serialize()`-bytes, ook na een rondje `deserialize`.
- Een gast ziet na join exact dezelfde hoogtes, dieren en struiken als de host,
  en ziet daarna elke edit aankomen.
- Een speler overleeft een minuut wandelen en bezwijkt wel als hij niets drinkt.
- De dieren blijven na tien seconden host en gast identiek.
- Alle negen werkitems zijn klaar; de vier dingen die pas het naspelen in de
  browser vond, staan hieronder en zijn gefixt.

## Werkitems

1. Codec + state-formaat.
2. Terrein als pure data (hoogtekaart, mesh, raycast, terraform).
3. `TerrainSim` met spelers en survival.
4. Utility-AI-natuur.
5. Terrein-delta's + `applySnapshot` (ADR 0002).
6. Samen spelen op de echte sim (join, late join, rebind, delta's).
7. `GameWorld` als `WorldProvider`.
8. Browser: HUD, menu, `BroadcastChannel`-transport.
9. Opruimen van de oude voxel/iso-delen.

Alle negen zijn klaar. Wat het naspelen in een browser daarna nog aan het licht
bracht, staat hieronder; dat zijn de dingen die tests niet zagen.

### Nagespeeld, en wat dat kostte

- **Springen was een lancering.** `vy` stond in cm/s maar werd zonder `dt` bij de
  positie opgeteld, en de zwaartekracht had het verkeerde teken: een sprong ging
  84 m de lucht in en duurde twee seconden. `game/physics_test.ts` legt de
  getallen nu vast (4,6 m/s lopen, 0,64 m hoog, 0,53 s in de lucht).
- **Het menu was onbereikbaar.** De pagina startte solo en verborg het menu, dus
  "Samen spelen" was alleen via de URL te gebruiken. Het menu is nu het
  startpunt; `Escape` gaat terug.
- **Een gast had geen lichaam.** Dat ontstond pas bij zijn eerste invoer. De host
  maakt de speler nu aan bij join via `Sim.ensurePlayer` (optioneel in de naad).
- **Een host in een andere tab bevroor de kamer.** De sim draaide in
  `requestAnimationFrame`, dat browsers in een achtergrondtab stilzetten. Een
  watchdog houdt de sim stappende zolang rAF stil ligt.

`scripts/browser-check.mjs` is het gereedschap dat deze vier vond: het bestuurt
Chromium via het DevTools-protocol, zonder puppeteer of `npm install`. Het staat
bewust buiten `npm run test`, want die suite mag nooit een browser nodig hebben.
