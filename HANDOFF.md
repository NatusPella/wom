# Handoff — stand van zaken

> Voor de volgende agent/sessie. Lees ook `AGENTS.md` (constitution) en
> `.specs-fire/standards/system-architecture.md` (de naad).

## Wat er staat (alles op `main`, gepusht)

> **De basis is nu `main`.** PR #10 heeft de game, de netwerk-laag en epic #13
> naar `main` gebracht (`f510223`). Vertak nieuwe takken van `main`. De oude
> `epic-4-de-game` en `w13-kou-menu-kwaliteit` zijn gemerged en niet meer nodig.
> `main` is geverifieerd op een schone clone: check + 46/46 tests + build +
> 144 browsercontroles groen.

Alles hieronder is gepusht en getest.

- **Fundering**: naad-contracten (`contracts/`), specs (`.specs-fire/standards/`),
  ADR 0001 + 0002, `AGENTS.md`, `README.md`.
- **Net-kernel** (`net/`, epic #2): `memtransport`, `protocol` (Reliable +
  handshake), `session` (host/gast, slots 0..15, rebind), `interp`, `klok`.
  Puur (geen THREE/DOM/klok) en getest.
- **Engine-runtime** (`engine/`, epic #3): `loop`, `engine`, `host`, `spatial`,
  `input`, `save`, `quality`, `devflags`, `a11y`, `audio`, `worker/mesh-offload`.
  Puur en getest, en `engine/agnostic_test.ts` houdt dat zo: de engine mag alleen
  `contracts/` en zichzelf importeren, en raakt geen DOM, opslag of `three`.
- **De runtime stuurt de frame, niet de game.** `engine/host.ts` (`WorldHost`)
  dwingt de volgorde af: `step(dt)` → `camera()` → `world.update(dt, camera)` →
  `world.renderables()` → `present(renderables, alpha)`. De game vult alleen die
  drie haken in. Dit is wat "de runtime draait de wereld" betekent; zonder
  `WorldHost` besliste `web/main.ts` zelf over de volgorde en kon een tweede game
  er een andere definitie van "een frame" op nahouden.
  - `start()` laadt de wereld en is idempotent; voor die tijd tekent de runtime
    niets (een half-geladen wereld die een leeg scherm toont lijkt op een
    werkend spel met een lege wereld).
  - De accumulator loopt niet tijdens het laden, dus een trage load wordt geen
    inhaalslag van `maxSteps` stappen.
  - `present` draait elke frame, ook als er geen fixed step liep, zodat het beeld
    niet stopt bij een korte frame.
- **Geluid** (`engine/audio.ts` + `game/cues.ts` + `web/audio-web.ts`): de mixer
  is puur (geluid als data, stemmenbudget, afstandsdemping en stereo-panning op
  de luisteraar), de adapter is de enige plek met een `AudioContext`, en de cues
  worden afgeleid uit twee opeenvolgende sim-toestanden. Alles in code
  gegenereerd (oscillator + ruisbuffer), geen assets.
- **De game** (`game/`, epic #4): `TerrainSim implements Sim` — eiland met
  hoogtekaart, spelers op slots met zwaartekracht, survival (dorst, honger,
  leven, dood), struiken met bessen, en utility-AI-dieren (grazen, drinken,
  vluchten, rusten). Delta-snapshots via `applySnapshot` (ADR 0002).
- **Wereld** (`game/world-game.ts`): `WorldProvider` die terrein, water,
  struiken, dieren en medespelers levert; her-mesht het terrein alleen als de
  hoogtekaart wijzigde.
- **Samen spelen** (`net/session.ts` + `game/multiplayer_test.ts` +
  `web/multiplayer-channel_test.ts`): host/gast op de echte sim, late join met
  volledige staat eerst, daarna delta's, rebind na wegval. Twee transporten op
  dezelfde kernel: `BroadcastChannel` tussen tabs, en **WebRTC** over het netwerk
  (`net/webrtc.ts`: versiecode met SDP erin, geen signaleringsserver; de spelers
  dragen de codes zelf over).
- **Deelnemers en verwijderen** (`net/session.ts` + `web/participants.ts`): de
  host ziet in het menu wie er meedoet ("Speler 3", nooit een naam) en kan een
  gast verwijderen. Dat is geen UI-detail maar een constitutie-eis (regel 7):
  `HostSession.kick(slot)` stuurt een `BYE`, onthoudt het token zodat dezelfde
  gast niet terugkomt, geeft het slot meteen vrij en haalt het lichaam uit de
  sim. De gast krijgt status `kicked` — een eindtoestand, geen `lost` — en leest
  in het menu dat hij verwijderd is in plaats van te wachten op een herverbinding
  die de host toch weigert.
- **Een weigering is een antwoord** (`net/protocol.ts` + `net/session.ts`,
  ADR 0009): de wire-versie dekt de stateversie, dus een gast van een oudere
  build wordt bij de handshake geweigerd in plaats van toegelaten en daarna stil
  op zijn eigen wereld door te spelen. De `BYE` draagt een reden — kick, versie,
  volle kamer — en de gast maakt daar een eindtoestand met uitleg van in plaats
  van te blijven herverbinden. `game/multiplayer_test.ts` eist
  `PROTO_VERSION >= STATE_VERSION`, zodat een state-bump zonder wire-bump rood
  wordt in plaats van stil terug te schuiven.
- **Toestemming voor STUN** (`web/net-consent.ts`): het enige verkeer dat de
  machine verlaat is de STUN-lookup, dus de speler leest eerst welke twee servers
  het zijn, wat ze leren en wat niet — en pas daarna bestaat er een
  `RTCPeerConnection`. Weigeren is geen dood spoor: het codepaneel blijft open met
  de geplakte code er nog in. Het akkoord wordt per browser onthouden
  (`wom-net-consent-v1`), een weigering niet.
- **Browser** (`web/`): HUD (leven/honger/dorst), startmenu (alleen / host /
  meedoen met kamercode), `BroadcastChannel`-transport voor twee tabs én een
  WebRTC-pad (`?p2p`) met code-uitwisseling en toestemmingsvraag — geen externe
  dienst (Three.js **lokaal**, geen CDN).

## Draaien

```bash
cd wom
npm install
npm run check      # tsc --noEmit
npm run test       # alle net/engine/game/web *_test.ts
npm run build:web  # tsc -> dist/ + kopieert lokale three.module.js
node scripts/serve.mjs   # -> http://localhost:8123
node scripts/browser-check.mjs   # speelt het spel echt in Chromium
```

CI (`.github/workflows/checks.yml`) draait bij elke push naar `main` en bij elke
pull request `npm ci`, `npm run check`, `npm run test` en `npm run build:web`.
De browsercontrole zit er bewust **niet** in: die eist een browser en een scherm,
en deze suite moet dat nooit nodig hebben.

`scripts/browser-check.mjs` bestuurt een lokale Chromium via het
DevTools-protocol: geen puppeteer, geen `npm install`, geen netwerk. Het kiest
"Alleen spelen", loopt, springt, terraformt, leest de HUD, en start daarna een
host en een gast in twee tabs met dezelfde kamercode om te bewijzen dat de gast
de wereld krijgt en zijn invoer op de host landt. Draai het met de hand (het
hoort bewust **niet** in `npm run test`: die suite mag nooit een browser of een
scherm nodig hebben). Sinds de laatste ronde doen de menu-knoppen wat ze zeggen:
de pagina start in het menu en `Escape` brengt je er terug.

## Stand van het terrein

First-person, gekwantiseerde hoogtes + flat-shading (platte vlakken +
hellingen). De oude alternatieven (`game/voxel.ts`, `game/world-voxel.ts`,
`game/terrain.ts` en hun tests) zijn verwijderd: één terrein, één sim.

## Open

Alle vier de epics (#1 naad, #2 net-kernel, #3 engine-runtime, #4 de game) zijn
klaar en hun acceptatiecriteria zijn gehaald. De vier deelissues van #3 staan
hieronder; ze zijn dicht omdat het werk in de code zit en in de browser bewezen
is, niet omdat ze vergeten zijn.

| issue | wat er mist |
|---|---|
| ~~#5~~ | **Klaar.** Terrein-mesh wordt in een echte `Worker` gebouwd, met `?noworker` als fallback en latest-wins zodat een oude mesh een nieuwe nooit overschrijft. De *framing* (id, ok, transferables, latest-wins) zit in `engine/worker/mesh-offload.ts`; het *meshen* zelf in `game/terrain-mesh.ts`, want de engine mag de wereld niet kennen. |
| ~~#6~~ | **Klaar.** Gamepad en touch voeren dezelfde `InputState` als het toetsenbord (`web/input-sources.ts`), herbinden staat in het menu en overleeft een herlaad. |
| ~~#7~~ | **Klaar.** Save met versie + migraties, dev-tools (`?dev`, `?perf`) en a11y zijn aangesloten en in de browser gecontroleerd. |
| ~~#9~~ | **Klaar.** Audio: `engine/audio.ts` (pure mixer, geluid als data, afstand + stereo) met `web/audio-web.ts` als enige WebAudio-plek. Cues komen uit `game/cues.ts`, dat twee sim-toestanden vergelijkt — de sim stuurt nog steeds geen events. Volume en dempen staan in het menu, `M` dempt, en beide overleven een herlaad. |
| ~~#8~~ | **Klaar.** Echt P2P: `net/webrtc.ts` (handshake zonder server, één plakbare code per kant) + `web/webrtc-rtc.ts` (echte `RTCPeerConnection`). De host geeft pas antwoord na toestemming in een `dialog`. In de browser bewezen met twee losse pagina's. |

De laatste twee gaten van epic #3 zaten niet in die vier issues maar in het
fundament zelf, en zijn pas bij het nalezen van de acceptatiecriteria gevonden:

- De engine importeerde `game/terrain-data.ts`, dus de runtime kon niet zonder
  deze ene game gebouwd worden. Gesplitst in `engine/worker/mesh-offload.ts`
  (framing) en `game/terrain-mesh.ts` (het meshen), en nu afgedwongen door
  `engine/agnostic_test.ts`.
- De runtime *stuurde de frame niet*: `web/main.ts` besliste zelf over de
  volgorde. `engine/host.ts` (`WorldHost`) doet dat nu, met `engine/host_test.ts`
  dat de volgorde zelf test.

Wat overblijft is inhoud, geen fundament. Die inhoud is nu gepland als **epic
#41 "Inhoud — vuur, levende wereld en bouwen"**, met acht werkitems:

- **Vuur afmaken**: #33 vuur doven en aanwakkeren, #34 warmte uit afstand en weer.
- **Wereld levendiger**: #35 twee nieuwe diersoorten, #36 seizoensplanten, #37
  terrein-look.
- **Bouwen en gereedschap**: #38 bijl en hout hakken, #39 blokken plaatsen en
  verwijderen, #40 schuilplaats die beschutting geeft.

De volgorde, de Samen-spelen-regel per functie en de state-impact staan in
`.specs-fire/intents/content-milestone/brief.md`. Alles wat een bytevorm raakt
(#36, #38, #39) haalt `STATE_VERSION` en `PROTO_VERSION` samen op (ADR 0009), met
een migratie en een lezer die de oude vorm nog kent.

Die inhoud is klaar; wat overbleef was **afbouw naar v1**, gepland als **epic #57
"Afbouw naar v1 — dak, muren, betrouwbare checks en polish"**:

- #51 een dak boven je hoofd (beschutting afmaken), #52 muren die de speler
  tegenhouden.
- #53 de browsercontrole betrouwbaar maken (er was één flakiness), #54 prestatie
  meten en vastleggen.
- #55 HUD, menu en touch afbouwen, #56 het sluitstuk (docs, bord, eindverificatie).

**Die afbouw is klaar.** Wat overblijft is geen werk in de code maar bewijs op
echte hardware; dat staat in de "Definition of done" hieronder. Nieuwe wensen
horen als issue op het bord, niet in dit bestand.

De volgorde en de grenzen staan in `.specs-fire/intents/afbouw-v1/brief.md`. Wat
dat epic bewust niet deed: tag, release of publicatie (eerst akkoord van de
eigenaar) en de echte-hardwaremetingen (GPU, zwakke laptop, gamepad, P2P tussen
machines).

**Wat daarna komt: de uitbouw.** De eigenaar wil ook de bewust uitgestelde
onderdelen: materiaalsoorten, grotere bouwwerken, springen en plafonds, slijtage,
een inventory, vliegende dieren, jagen, agressieve soorten, bomen, een grotere
wereld, textures en een dedicated server. Dat is **epic #79 "Uitbouw — alles wat
nog buiten scope stond"** met #66-#78 in vier mijlpalen; de volgorde, de
afhankelijkheden en de Samen-spelen-regel staan in
`.specs-fire/intents/uitbouw-v1/brief.md`.

**Wat daarna komt: GDE-praktijken.** Na v1.0.0 neemt wom vijf bewezen praktijken
uit GDE Groningen over: één toestemmingsscherm, een eerste-startvraag
("meedoen?"), adaptieve zichtafstand op frame-tijd, gespreid meshen en een
hostwissel. Dat is **epic #103 "GDE-praktijken overnemen"** met #97-#102; de
volgorde en de Samen-spelen-regel staan in
`.specs-fire/intents/gde-overnemen/brief.md`. Een broker, openbare sessielijst of
automatisch zoeken valt bewust af (privacy).

**Wat daarna komt: een rijke wereld en UI.** Na de GDE-praktijken is wom aan de
beurt: warm-geschilderd UI-fundament (#115), Watch-Dogs-2-achtige wereldprompts
(#116), deterministische wereldvulling (#117) en een theoretisch eindeloze wereld
met procedurele chunks en deltas (#118). Dat is **epic #119 "Rijke wereld en
UI"**; de volgorde staat in `.specs-fire/intents/rijke-wereld/brief.md` en de
wereldkeuze in **ADR 0013** (`.specs-fire/standards/adr/0013-eindeloze-wereld.md`).

### Gladheid (#25)

Op natte of bevroren grond is de besturing niet meer onmiddellijk: de speler
houdt zijn snelheid even vast. Snelheid is daarom **toestand** (`PlayerState.vx`
en `vz`), geen renderertruc, want een gast moet dezelfde glijbaan zien als de
host. De volledige afweging staat in ADR 0006.

| wat | waar | hoe het getest is |
|---|---|---|
| de regel | `game/weather.ts`: `slipperiness(w)` en `tractionPerSecond(slip)` | `slip_test.ts`: 30 controles |
| de beweging | `game/sim.ts`: `stepPlayer` begrenst de *verandering* van snelheid | `slip_test.ts` meet de remweg: 128 cm op regen, 367 cm op een natte winterdag, 0 op droog |
| de uitleg | `slipExplanation(w)` + HUD-regel `#why` | `slip_test.ts` en de browsercontrole lezen dezelfde functie als de sim gebruikt |
| de bytevorm | `STATE_VERSION = 2`, `SAVE_VERSION = 2` | `save-game_test.ts` laadt een echte v1-save; `slip_test.ts` leest een met de hand geschreven v1 |

Drie dingen om niet opnieuw te doen:

- **Demping per stap in plaats van wrijving.** Een factor `v *= k` kan alleen
  "hij remt" uitdrukken; de remweg is dan een meetkundige reeks en blijft altijd
  kort. Mijn eerste poging gaf 7 cm op een winterdag - onvoelbaar. Met een
  vertraging in cm/s² is de remweg `v²/(2a)`, en één constante geeft zowel een
  korte hop als een lange glijbaan.
- **Altijd remmen in plaats van de verandering begrenzen.** Dan loopt de speler
  in de regen langzamer (ik mat 367 in plaats van 460 cm/s). Regen hoort hem
  glibberig te maken, niet traag.
- **De gladheid uit de natte-grond-renderer halen.** Die droogt op de klok van de
  renderer, dus twee clients zouden anders glijden. De gladheid komt uit
  `(seed, tick)`, net als het weer zelf.

### Natte kleren en vuur (#27, #28)

Regen maakt de kleren van de speler nat, nat in de kou kost meer honger, en een
vuur droogt hem weer. Natheid en vuur zijn **toestand**, niet presentatie: de host
simuleert ze en een gast moet dezelfde natheid en hetzelfde vuur op dezelfde plek
zien. De afweging staat in ADR 0007.

| wat | waar | hoe het getest is |
|---|---|---|
| nat worden en drogen | `game/weather.ts`: `soakSteps`, `drySteps`, `chillFactor`, `WET_MAX` | `wet_test.ts` meet de sim: nat in de regen, droog in de zon, sneller aan een vuur |
| het vuur | `game/fire.ts` (puur) + `game/sim.ts`: `stepFires`, `tryLightFire`, `warmthAt` | `wet_test.ts`: hout kost een vuur, een tweede vuur op dezelfde plek niet, doven na de brandduur, geen vuur in het water |
| hout sprokkelen | `sim.eatNearby` valt terug op `pickUpWood` bij een kale struik | `wet_test.ts`: hout bij de struik, niets drie meter verderop |
| de uitleg | `wetExplanation` / `fireExplanation` via `sim.statusLine`, HUD `#why` | `wet_test.ts` en de browsercontrole lezen dezelfde functie als de sim |
| de bytevorm | `STATE_VERSION = 4`, `SAVE_VERSION = 4`, `Input.FIRE = 256` | `wet_test.ts`: v1/v2/v3-saves blijven leesbaar, 300 vuren overleven state én snapshot, een vijf-byte inputframe ook |
| de tekening | `game/world-game.ts` (`playerLook`, vuur-renderable) + `web/render-three.ts` | `world-game_test.ts` en de browsercontrole: een vuur in de sim is een vuur in beeld |

Vijf dingen om niet opnieuw te doen:

- **Natheid in de renderlaag.** Natte grond mag daar wonen (ADR 0005); natte
  kleren niet, want daar hangen honger en leven aan. Twee clients zouden anders
  met dezelfde regen verschillend hongeren.
- **De negende knop invoegen in het inputframe.** De `FIRE`-bit reist in een
  staartbyte achter de bestaande vijf. Invoegen zou yaw verschuiven en elke
  oudere gast scheef laten lopen.
- **Een water-check met de hand naschrijven.** De eerste versie had
  `!isUnderWater && height <= WATER_LEVEL`, wat precies omgekeerd was: een vuur
  in de branding mocht en een vuur op de oever niet. Nu is de grens
  `heightAt <= WATER_LEVEL`, en `wet_test.ts` zoekt zelf een natte en een droge
  tegel op.
- **Een telling of id op één byte zetten zonder grens.** De vuurtelling en het
  vuur-id waren `u8`; met 256 brandende vuren liep de telling om naar 0 en at de
  lezer de vuur-bytes als terrein op. Geen fout, een wereld die verkeerd
  terugkwam - en datzelfde gold voor de save. Sinds v4 zijn het twee bytes, met
  een test die 300 vuren door state én snapshot haalt.
- **Een ingedrukte toets is geen klik.** De sim ziet elke stap hetzelfde frame,
  dus een actie die hout kost moet een drempel of een randdetectie hebben. Het
  vuur aanwakkeren heeft daarom `FIRE_STOKE_BELOW_MS`; zonder dat kostte één
  seconde vasthouden de hele houthoop.

### Vuur onderhouden (#33)

Een vuur is geen schakelaar meer. `USE` binnen `FIRE_WARMTH_CM` dooft het, en
`FIRE` op een laag vuur kost één hout en zet het terug op de volle vijf minuten.
De HUD leest `fireExplanation` en `canStoke`, dezelfde functies als de sim, dus
hij belooft "wakkert aan" alleen als de knop echt iets doet.

De drempel (`FIRE_STOKE_BELOW_MS`, twee minuten) is geen sfeerkeuze: de besturing
herhaalt een ingedrukte toets elke stap, dus zonder drempel kostte één seconde
vasthouden de hele houthoop. Met de drempel kost vasthouden hoogstens één bundel
per drie minuten - precies wat vuur onderhouden is.

`USE` bij een vuur dooft en eet niet, ook al is `USE` ook de eet- en drinktoets:
een vuur binnen bereik is wat de speler voor zich heeft, en de enige knop die het
kan doven zou anders onbereikbaar zijn terwijl je warm staat. Wie wil eten doet
een stap achteruit.

### Warmte is een getal (#34)

`warms()` beantwoordt "is dat vuur in bereik"; `fireWarmthAt(afstand, weer)`
beantwoordt "hoeveel warmte komt er aan": lineair naar 0 op `FIRE_WARMTH_CM`,
verzwakt door regen (tot 40%) en door een koude winternacht (25%). Drie dingen
hangen aan dat ene getal: de droogsnelheid (`round(FIRE_DRY_UNITS * warmte)` per
stap), de kou die overblijft (`1 + (chillFactor - 1) * (1 - warmte)`) en de
HUD-tekst ("je kleren drogen" of "maar zwak").

Waarom: een vuur was een schakelaar met een cirkel eromheen. Nu is dichtbij beter
dan verderop en helpt een vuur in de regen minder, zonder dat er een getal over
de lijn gaat: de afstand kent elke client uit de vuurpositie, het weer uit
`(seed, tick)`. Onder de twee meter droogt het vuur nog maar half, en op de rand
valt de warmte weg - de test meet dat als 60 vs 20 eenheden per twee seconden.

Eén ding om niet opnieuw te doen: de warmte uit de lampen halen. Het vuurlicht is
presentatie (ADR 0008); de warmte hoort bij de regel die honger en natheid
verandert, en die moet voor host en gast identiek zijn.

### Gereedschap: de bijl (#38)

Van twee hout maak je met `C` een bijl; daarna levert een kale struik drie hout
in plaats van één. De bijl is **spelerstoestand** (`PlayerState.tool`, één byte),
dus hij reist mee in de snapshot en de save en een gast ziet en gebruikt zijn
eigen bijl. `STATE_VERSION`/`SAVE_VERSION` 6 met migratie, `PROTO_VERSION` 6
(ADR 0009); een v5-save leest als "geen gereedschap".

- De tiende knop (`Input.CRAFT = 512`) reist in dezelfde staartbyte als `FIRE`:
  het inputframe wordt niet langer, en een oudere gast leest de bit als 0.
- `game/tools.ts` is de ene regel: `canCraftAxe`, `woodPerPickup` en
  `toolExplanation`; de sim en de HUD lezen hem.
- Pariteit: `C`, RB op de gamepad en een `Bijl`-knop op touch; hij staat in de
  herbindlijst.
- De bijl blijft na de dood (gereedschap); hout en natheid niet
  (verbruiksmateriaal).
- Geen slijtage en geen inventory: ADR 0011 legt uit waarom dat een eigen issue
  is en geen bijproduct van dit werkitem.

### Nieuwe dieren (#35)

De natuur had drie soorten die hetzelfde deden met andere getallen. Er zijn er
twee bij, met eigen gedrag en een eigen lichaam:

| soort | gedrag | waar |
|---|---|---|
| everzwijn | wroet waar het staat als er geen struik in de buurt is (`WROET`): trager dan grazen, maar het hoeft niet te lopen | `nature.ts` (`root`), `sim.ts` |
| reiger | wacht bij het water als niets dringt (`WAK`), met een groot alert-bereik en een snelle vlucht | `nature.ts` (`wade`), `sim.ts` |

`SPECIES` blijft de ene bron: de staat is een species-index in één byte, dus dit
is **geen** formaatwijziging. `world-game.ts` leest dezelfde lijst voor kleur én
lichaamsmaat, en `world-game_test.ts` eist dat elke soort een eigen kleur en maat
heeft - anders is "een nieuwe soort" alleen een kleurtje op hetzelfde blok.

Waarom geen vliegende reiger: `AnimalState` heeft geen hoogte, dus echt opstijgen
vraagt een stateveld en daarmee een versiebump. Hij wacht en vlucht over de
grond; vliegen staat in #35 als buiten scope.

### Seizoensplanten (#36)

Een struik draagt nu per seizoen: lente en zomer drie bessen, herfst twee, winter
niets. Paddenstoelen bestaan alleen in de herfst (twee per plek) en zijn dan
eetbaar; de rest van het jaar staan ze niet in de wereld.

- `BushState.kind` (één byte) maakt van de plantenlijst één lijst met twee
  soorten. `STATE_VERSION` en `SAVE_VERSION` gaan naar 5 met een migratie, en
  `PROTO_VERSION` mee (ADR 0009). Een v4-save leest als "alles struiken", wat
  voor die wereld waar was.
- De seizoensregel staat puur in `game/plants.ts` (`plantCapacity`), zodat de sim
  en de HUD hetzelfde antwoord hebben; de HUD noemt wat er te eten is, en de
  capaciteit is dezelfde waarde die het eten gebruikt.
- De tekening volgt de staat: `world-game.ts` tekent paddenstoelen alleen in de
  herfst (het seizoen komt uit `(seed, tick)`, dus een gast verbergt dezelfde
  exemplaren zonder dat er iets over de lijn gaat). Een kale struik is de
  bestaande `bush-bare`-vorm.
- Hout sprokkelen werkt alleen bij struiken; een paddenstoel geeft geen takken.

Waarom geen tweede plantenlijst, en waarom geen paddenstoel-als-kleurvariant:
ADR 0010. Kort: één lijst is één telling, één delta en één plek in de save; en
een paddenstoel die aan een struik groeit en in de zomer bestaat, leert de speler
een verkeerde regel.

### Bouwen: blokken (#39)

Een blok is wereldstaat (`WorldState.blocks` en `Snapshot.blocks`) en staat op
het bestaande terrein-raster: celindex `bx`/`bz` (0..95) en een niveau `by` boven
de grond. `STATE_VERSION`/`SAVE_VERSION` 7 met een migratie, `PROTO_VERSION` 7
(ADR 0009); een v6-save leest als "niets gebouwd".

- Plaatsen: `Z` kost één hout en zet een blok in de cel 1,5 m voor de speler, op
  de stapel daar (max 8). Breken: `X` haalt de bovenste weg, zonder teruggave.
- `Input.PLACE` (1024) en `Input.BREAK` (2048) zijn de elfde en twaalfde bit, in
  dezelfde staartbyte als `FIRE` en `CRAFT`: het inputframe is nog steeds zes
  bytes.
- `game/build.ts` is de ene regel (cel-rekenkunde, kosten, stapellimiet); sim en
  HUD lezen hem. De HUD zet de bouw-hint naast de vuurhint, want het is dezelfde
  besteding van hetzelfde hout.
- De stapel is grond: `groundHeightAt` is de terreinhoogte plus de blokken in de
  cel, dus de speler staat op zijn bouwwerk en zakt er niet doorheen. Zijwaartse
  botsing is bewust niet gedaan (ADR 0012); traplopen is "de grond is hoger".
- Tekenen: één kubus van 1 m per blok, met dezelfde id-groep als de andere
  wereldobjecten; de gast ziet ze via de delta.

### Beschutting (#40)

Beschutting is afgeleid, geen toestand: `game/shelter.ts` kijkt naar de
blokhoogte van de vier buren van de speler. Eén muur van twee blokken hoog is
half, twee muren is vol. Vol beschut betekent niet nat worden in de regen (en dus
gewoon doorgaan met drogen); half beschut verdubbelt de tijd tussen twee
eenheden natheid. `shelterAt` is de ene bron voor sim, HUD en test, en er gaat
niets over de lijn: de gast kent de blokken uit de delta.

Waarom muren en geen dak: door het blokmodel (#39) stapelen blokken vanaf de
grond, dus er is geen zwevend dak om onder te staan. Een echt dak vraagt plaatsen
op een niveau boven de stapel (een blokmodel met gaten) en dat is een eigen
werkitem. Deze regel is de eerlijke versie die bij het huidige model past.

De HUD zegt "beschut: je blijft droog" of "half beschut: één muur houdt de regen
niet helemaal tegen", uit dezelfde functie als de sim gebruikt.

### Een dak boven je hoofd (#51)

Beschutting kon alleen een muur zijn, omdat blokken vanaf de grond stapelen. Nu
plaats je ook een dak: kijk omhoog (pitch >= 40 centiradialen) en druk `Z`; het
blok komt in je eigen cel, twee niveaus boven je voeten. De grondregel telt
alleen de aaneengesloten stapel vanaf de grond, dus een dak tilt je niet op. De
shelter-regel kent nu twee soorten beschutting: een dak (vol) of twee muren
(vol); één muur is half. `hasRoofAt` en `shelterFactor` in `game/shelter.ts` zijn
de ene bron voor sim, HUD en test.

Waarom omhoog kijken: zonder die voorwaarde zou `Z` op dezelfde plek twee dingen
doen (vooruit bouwen of boven je bouwen) zonder dat de speler het verschil ziet.
Waarom twee niveaus: één niveau is een blok waar je hoofd in zit.

De HUD zet de beschutting vóór de bouw- en vuurhints, want "je bent beschut" is
een toestand van je lichaam en geen advies over hout.

### Muren die tegenhouden (#52)

Bewegen stuit op een muur: de sim kijkt per as of de grond in de volgende cel
meer dan één blok hoger is (`canStepUp`, marge 1,05 m). Eén blok opstappen mag,
twee niet; langs de muur schuiven blijft mogelijk doordat de x- en z-as apart
worden getoetst. De regel is afgeleid van de blokken, dus een gast heeft dezelfde
muur en dezelfde blokkade zonder extra bytes.

Waarom per as: één check op de hele beweging laat de speler aan de muur plakken;
twee checks geven het "schuiven langs de muur" dat elke first-person game heeft.
Waarom niet over de muur springen: spronghoogte en plafonds zijn een eigen
werkitem, en de sprong is nu een vaste boog.

### Prestatie meten (#54)

`__womStats().perf` geeft `frameMs` (een exponentieel gemiddelde, gemeten in de
present-hook, dus ook zonder `?dev`) en het aantal renderables. Het is een
**meting, geen poort**: een trage machine hoort niet rood te worden van een
getal.

Gemeten op 2026-11-05, headless Chromium (SwiftShader, software-WebGL), 1280×800,
via `node scripts/browser-check.mjs`:

| scenario | frame-tijd | renderables |
|---|---|---|
| regen, `?perf`, 3600 deeltjes | 44,8 ms | 25 |
| 100 blokken, droog | 28,9 ms | 125 |

Wat dat zegt: honderd extra blokken kosten honderd renderables en geen merkbare
sprong in frame-tijd; de twee scenario's verschillen vooral in weer en deeltjes.
Wat het niet zegt: hoe dit op een echte GPU voelt. SwiftShader is een
software-renderer (de browsercontrole draait er bewust op), de getallen zijn een
meting op deze machine en geen belofte. De grootste kostenposten zijn de
deeltjes (3600 per frame) en het terrein (één mesh); blokken zijn losse kubussen.

### HUD, menu en touch (#55)

- De hint onder het menu noemt nu alle toetsen die het spel heeft: Q (vuur),
  C (bijl), Z (blok, met "kijk omhoog voor een dak") en X (breken).
- De herbindlijst noemt dezelfde acties (Bijl maken, Blok plaatsen, Blok breken);
  de browsercontrole leest zowel de hint als de lijst.
- De touch-indeling heeft tien knoppen met Nederlandse labels (Spring, Gebruik,
  Vuur, Bijl, Bouw, Breek, Vak, Muur, Omhoog, Omlaag); de controle meet dat ze
  elkaar niet raken en dat elk label bestaat.
- De `#why`-regel toont hoogstens twee redenen: de kou/uitleg en de sim-regel
  (vuur, bijl, beschutting). De volledige tekst staat in `title` en `aria-label`,
  en de controle eist dat de regel binnen zijn vak blijft. De gladheid valt af
  als de kou al een reden geeft - de HUD is geen logboek.

### Hotbar en materiaalsoorten (#70, #66)

De speler kiest wat hij in de hand heeft: vier vaste vakken (hout, steen, klei,
bijl). Cijfertoetsen 1-4 kiezen, de Vak-knop (gamepad d-pad omhoog, touch)
fietst. Het gekozen vak is spelerstoestand (`PlayerState.hotbar`, één byte) en
reist mee in snapshot en save; de inhoud van de vakken is een ontwerpconstante in
`game/items.ts`, zodat de gast geen inventaris hoeft te synchroniseren die hij
toch niet kan veranderen.

Plaatsen leest het vak: hout kost 1, steen 2, klei 1, en een gereedschap in de
hand plaatst niets. Elke soort heeft een eigen kleur en material key
(`block-0/1/2`), dus de gast ziet dezelfde steen als de host.

Het invoerframe kreeg een zevende byte voor het vak; een ouder frame leest als
vak 0. `STATE_VERSION`, `SAVE_VERSION` en `PROTO_VERSION` gingen van 7 naar 8 met
een migratie voor de oude save.

### Bouwen over meerdere cellen (#67)

Shift+Z (of de Muur-knop op touch/gamepad) plaatst drie blokken breed in één
handeling, loodrecht op de kijkrichting. Elk blok staat op zijn eigen
aaneengesloten stapel, dus een muur volgt het terrein; het kost de prijs van het
gekozen materiaal maal drie, en als één cel niet kan (water, bezet, te weinig
hout) gebeurt er niets - geen halve muur.

Het muur-bit reist in dezelfde zevende invoerbyte als het hotbar-vak (bit 3), dus
de draad blijft zeven bytes en een ouder frame leest "geen muur". Kijken omhoog
blijft één dakblok: een rij dakblokken is een eigen ontwerpvraag.

### Slijtage en meerdere gereedschappen (#69)

Gereedschap gaat nu stuk. Een verse bijl of pikhouweel heeft 24 gebruiken
(`TOOL_USES`); een bijl slijt per geoogst hout, een pikhouweel per gebroken
steenblok. Op nul breekt het gereedschap en staat de speler met lege handen - de
HUD waarschuwt vanaf vier gebruiken.

De pikhouweel is het tweede gereedschap en de enige manier om steen te breken:
C maakt eerst een bijl (twee hout) en daarna een pikhouweel (twee hout). Craften
is een rand, geen hold: één druk maakt één gereedschap, ook als de toets drie
frames ingedrukt blijft.

`PlayerState.toolWear` is één byte; `STATE_VERSION`, `SAVE_VERSION` en
`PROTO_VERSION` gingen van 8 naar 9, en een oude save met gereedschap leest als
"vers" (24 gebruiken).

### Springen en plafonds (#68)

Een sprong landt op een blok in plaats van ertegen: in de lucht mag de
horizontale beweging door als de voeten al boven de grond van de doelcel staan.
Een blok boven het hoofd is een plafond: de sprong stopt met het hoofd onder het
blok (12 cm boven de ogen), dus onder een dak spring je niet door het dak heen.
Over een muur van twee blokken kom je nog steeds niet, ook niet springend: de
sprong is een vaste boog van ongeveer 0,6 m.

De regels staan in `stepPlayer` (`canWalkTo` en `ceilingAt`); de hoogte van het
hoofd is `HEAD_CM` en het plafond komt uit de blokstapel in de eigen cel.

### Vliegende dieren met hoogte (#71)

De dierenlijst heeft er een vogel bij: de zesde soort vliegt boven de grond in
plaats van te lopen. `AnimalState.y` is de hoogte boven de grond in cm (één
u16); de vogel klimt naar zijn kruishoogte (6 m), cirkelt daar en zakt naar de
grond om te drinken, te grazen of te rusten. De utility-AI kiest FLY als
standaardactie voor een uitgeruste vogel; honger en dorst laten hem landen.

De hoogte reist mee in snapshot en save (`STATE_VERSION`, `SAVE_VERSION` en
`PROTO_VERSION` van 9 naar 10), de interpolatie blendt hem mee en de gast ziet
dezelfde vogel op dezelfde hoogte. Alleen soorten met `canFly` kunnen y > 0
krijgen; alle andere dieren blijven op de grond.

### Jagen en vlees (#72)

De zevende soort is de wolf: een roofdier dat binnen zijn jachtbereik op de
dichtstbijzijnde prooi jaagt (sneller dan een vluchtend konijn, zodat de jacht
ook echt eindigt). Prooien zien een roofdier als gevaar en vluchten; dat is
dezelfde FLEE-actie die al voor spelers bestond.

Een geslaagde jacht laat de prooi uit de wereld verdwijnen en geeft de speler
binnen 25 m één vlees (`PlayerState.meat`); USE eet het en stilt 300
honger-eenheden, eerder dan bessen. De HUD zegt "vlees: E eet het op" zolang de
speler het draagt.

`STATE_VERSION`, `SAVE_VERSION` en `PROTO_VERSION` gingen van 10 naar 11; een
oude save leest als "geen vlees". De wolf en de vogel hebben een eigen look.

### Agressieve soorten (#73)

De wolf is niet alleen jager maar ook gevaar: binnen zijn jachtbereik kiest hij
de speler als doel als die dichterbij is dan een prooi, jaagt erop af en bijt
binnen 2,2 m. Elke beet kost 8 health en er zit 2 s tussen twee beten
(`BITE_EVERY_STEPS`), dus het is geen schade per frame. Een beet kan dodelijk
zijn; de speler komt met sprong terug, net als bij honger.

Terugvechten kan met de bijl of pikhouweel: USE slaat een roofdier binnen 2 m
weg (het kost één gebruik van het gereedschap en levert vlees), zonder
gereedschap moet de speler vluchten. De HUD waarschuwt zolang een roofdier in de
buurt is: "wolf: hij jaagt op je - sla met E" of "wolf: vlucht, of maak eerst een
bijl". Geen nieuwe staat: dit is gedrag en gezondheid die al in de snapshot zat.

### Bomen en planten (#74)

De plantenlijst heeft er twee soorten bij: een boom en een zaailing. Een boom is
wereldstaat met hout (drie per boom); USE hakt hem om als de speler een bijl of
pikhouweel heeft, het gereedschap slijt en de boom verdwijnt. Zonder gereedschap
zegt de HUD dat je een bijl nodig hebt.

Een zaailing plant je met USE op droge, lege grond voor je, voor één hout; na
60 s (sneller in nat weer, via dezelfde groeifactor als de bessen) wordt hij een
boom. De wereld spawnt zelf ook bomen (elke vijfde plant) en de gast ziet
dezelfde bomen en dezelfde groei, want het is wereldstaat.

Geen versienummerwijziging: `PlantKind` is een bestaande byte en de nieuwe
waarden (2 en 3) lezen in een oude save als een plant die niets draagt.

### Textures (#76)

Elke materiaalsoort die dichtbij komt krijgt een procedurele korrel: een 16×16
grijswaarden-textuur uit een deterministische hash van de material key, als
`THREE.DataTexture` met repeat-wrapping. Geen bestanden en geen CDN; dezelfde
key geeft altijd dezelfde bytes, dus de generator is puur en getest zonder GPU.

Terrein en water houden hun eigen look (vertexkleuren en een vlak); blokken,
planten, bomen, dieren en vuur krijgen de korrel. De korrel vermenigvuldigt met
de paletkleur, dus een steenblok blijft steen en een hert blijft bruin.
`__womStats().textures` telt hoeveel textures de renderer heeft gemaakt (9 in de
standaardwereld).

### Een grotere wereld (#75)

De wereld is van 96 naar 192 cellen gegaan: vier keer zoveel oppervlak. De
hoogtekaart en de mesh groeien mee. Een oude save wordt gemigreerd: zijn
heightmap komt in de linkerbovenhoek van de nieuwe wereld te staan en de rest
wordt uit de seed gegenereerd, dus oude gebouwen en planten blijven op hun plek
en er komt nieuwe grond bij.

De draad veranderde mee: een blokcel en een terrein-delta-knooppunt zijn nu u16
in plaats van u8 (192 past niet in een byte). `STATE_VERSION`, `SAVE_VERSION` en
`PROTO_VERSION` gingen van 11 naar 12, met een migratie voor de oude save.

**Streaming en LOD.** Het terrein is nu opgedeeld in 4×4 chunks van 48 cellen.
Elke chunk is een eigen renderable met een eigen LOD-niveau: binnen 72 m vol
detail, daar buiten elke tweede rij/kolom (step 2), met hysteresis tussen 56 en
72 m zodat een speler op de grens niet elke frame wisselt. De renderer culled
elke chunk apart in plaats van de hele wereld in één mesh.

Gemeten in de browsercontrole (headless Chromium op SwiftShader): met de speler
in de buurt van een hoek zijn 3 van de 16 chunks fijn en 13 grof, samen 28.800
driehoeken in plaats van 73.728 voor de volle wereld (61% minder), met 40
renderables in plaats van 41 (16 chunk-meshes + water + objecten). Frametijd op
die renderer: 56,0 ms in de regen met 3.600 deeltjes en 69,8 ms met honderd
blokken — een meting op software, geen belofte voor een GPU. Een echte A/B op
hardware staat nog open (zie #78).

### Hardware en de laatste notities (#78)

Elke "nog niet bekeken"-noot uit de gesloten issues heeft nu een stand.

| noot | stand |
|---|---|
| vuurlicht op een echte GPU | wacht op eigenaar (plan A) |
| prestaties op een zwakke laptop | wacht op eigenaar (plan B) |
| gamepad in de hand | wacht op eigenaar (plan C); de mapping is met een synthetische pad getest |
| P2P tussen twee machines | wacht op eigenaar (plan D); twee tabs op één machine zijn getest |
| tien touch-knoppen op een telefoon | wacht op eigenaar (plan E); de indeling is op 1280×800 gemeten |
| een oude save in de browser | meetbaar; de migratie is getest, een v4-fixture in de browser staat op de lijst |
| het menu in een P2P-gastsessie vóór join | gemeten in de browsercontrole |
| frametijd per scène | gemeten via `__womStats().perf`; de cijfers staan in de perf-sectie |
| blijft de bijl na de dood | beslist: ja, uitrusting blijft; hout vervalt (staat in `respawn()`) |
| eten dieren van paddenstoelen | beslist: nee; paddenstoelen zijn spelersvoedsel |
| `chillFor` een eigen HUD-regel geven | beslist: nee; de kou staat al in de weersregel en de natheidsbalk |

#### Verificatiestappenplannen (wacht op eigenaar)

**A. Vuurlicht op een echte GPU.** Open `?mode=solo&weer=regen&dev`, maak een
vuur (Q met twee hout) en kijk of de omgeving warm kleurt en de lamp flikkert.
Noteer fps. Verwacht: `__womFireLights` telt lampen en het licht is zichtbaar.

**B. Prestaties op een zwakke laptop.** Open `?perf`, loop 60 s en noteer fps en
ms; herhaal met de deeltjes op "uit". Doel: vastleggen of het speelbaar is
(minder dan 33 ms per frame).

**C. Gamepad.** Sluit een controller aan, open het spel en test A/E/Q/C/Z/X en de
d-pad (Vak/Muur); herhaal met de herbindlijst.

**D. P2P tussen twee machines.** Host op machine 1
(`?mode=host&p2p&room=test`), gast op machine 2
(`?mode=join&p2p&room=test`), wissel de codes uit, speel twee minuten en kijk of
de wereld gelijk blijft.

**E. Telefoon.** Open `?mode=solo&touch` op een telefoon, controleer of de tien
knoppen elkaar niet raken en of de duim ze haalt; test ook de HUD-regel op een
smal scherm.

Die vijf vragen een toestel; ze staan bewust niet als "klaar".

### Dedicated server (#77)

Een dedicated server is een deployment, geen andere kern: `net/dedicated-server.ts`
start een HTTP- en WebSocket-server, laat dezelfde `Sim` en `HostSession` draaien
en geeft elke WebSocket als `Transport` aan de host. De browser joint met
`?mode=join&ws=ws://127.0.0.1:8124/ws`; de gast gebruikt dezelfde `GuestSession`
als bij P2P, dus slots, snapshots, late join en kick gelden ongewijzigd.

De wereld gaat periodiek naar schijf (`--save=`, atomaar via een tmp-bestand) en
wordt bij de start geladen: een herstart zet dezelfde wereld neer. Geen accounts
en geen matchmaking; één wereld per proces. Starten:

```
node scripts/dedicated.ts --port=8124 --save=saves/dedicated-world.bin
```

De WebSocket-framing is zelf geschreven (geen dependency): `net/ws-frames.ts`
voor de frames, `net/ws-server.ts` voor de Node-kant en `net/ws-client.ts` voor
de browser én de tests. Bewijs: `net/dedicated_test.ts` joint via diezelfde
client, laat de gast bewegen en herstart de server uit hetzelfde bestand; de
browsercontrole start een echt dedicated proces en laat een pagina meespelen
(join, lichaam, beweging).

### Windows-build (#105)

`desktop/` is een Electron-omhulsel rond dezelfde web-build: geen tweede
implementatie, alleen een andere runner (zoals de dedicated server). De app
serveert `dist/` via een eigen `app://`-protocol in plaats van `file://`, zodat
ES-modules, workers en localStorage werken en de save per app bewaard blijft.

Dev: `npm start` in `desktop/` (bouwt eerst de web-build). Portable exe:
`npm run dist:win` → `desktop/dist/World-of-Macedonia-1.0.0-portable.exe`.
De app heeft een `--probe`-modus (serveert dist op `WOM_PROBE_PORT` en print de
URL, zonder venster), zodat een check de packaged bestanden kan controleren op
een machine zonder scherm.

Bewust niet: code signing, auto-update en Steam-integratie.

**Op GitHub** (zoals GDE): de workflow **"Windows-exe en web-zip"**
(`.github/workflows/windows-release.yml`) bouwt op een Windows-runner de portable
exe én de web-zip en zet die als bijlagen bij een bestaande release. Alleen met de
hand te starten (`workflow_dispatch`) met een `tag` (de release) en een `ref` (wat
je bouwt, standaard `main`); de workflow maakt zelf geen tag of release aan — dat
blijft een beslissing van de eigenaar.

### Eén toestemmingsscherm (#97)

Eén vraag dekt alle online routes (STUN voor P2P, host en gast). De speler leest
dezelfde uitleg, met een vinkje **"Niet meer vragen op dit apparaat"** dat
standaard aan staat. Zonder vinkje geldt het akkoord alleen voor deze
pagina-load; met vinkje wordt het per apparaat onthouden. In het menu
(**Samen spelen**) staat dezelfde vraag als schakelaar: uitzetten wist de
toestemming en de volgende poging vraagt weer.

De oude losse net-consent-dialoog is nu deze ene vraag. De host-toelating van een
gast blijft een eigen, andere vraag: die gaat over jouw wereld, niet over je
adres.

Getest: `web/net-consent_test.ts` (geven en vergeten), en de browsercontrole:
vinkje aan/uit, onthouden, herroepen in het menu en daarna opnieuw vragen.

### Eerste-startvraag (#98)

Bij de eerste start vraagt het spel één keer **"Meedoen met andere spelers?"**
met eerlijke uitleg: je openbare adres gaat naar je medespeler en naar een
openbare STUN-server, er is geen account en er wordt niets opgeslagen. **Meedoen**
zet de Samen-spelen-knoppen aan; **Alleen spelen** zet ze uit met een hint erbij.
De keuze staat in `wom-online-choice-v1` en is later in het menu te wijzigen met
de schakelaar "Meedoen met andere spelers".

Dit is een andere vraag dan de toestemming (#97): eerst *of* je meedoet, en pas
bij het verbinden *wat* er naar buiten gaat. Een directe `?mode=...`-link slaat
de vraag over, want dan heb je zelf al gekozen.

Getest: `web/online-choice_test.ts` en de browsercontrole (tien checks: de vraag,
alleen, onthouden, de schakelaar, herladen en meedoen).

### Adaptieve zichtafstand (#99)

De chunk-LOD schuift mee met de gemeten frame-tijd: eerst afstand, dan pas
resolutie. `game/view-distance.ts` is de pure regel met drie niveaus (vol, ver,
kort) en hysteresis: één langzame frame doet niets, een seconde boven 32 ms zakt
één niveau, en pas na drie seconden onder 20 ms stijgt hij weer. Sinds #155 telt
die hysteresis milliseconden in plaats van frames, zodat een machine van
40 ms/frame niet opeens 2,4 s nodig heeft voor dezelfde duik. Niveau 0 tekent
alle chunks met vol detail tot 72 m; niveau 2 begint het volle detail op 34 m,
zakt daarna naar step 2 en tekent alleen chunks binnen 105 m.

De dev-hook `__womViewDistance()` leest de stand; `__womViewDistance(2)` forceert
een niveau en `__womViewDistance(null)` geeft de automaat terug.
`__womStats().perf.view` toont niveau, naam, of het geforceerd is en hoeveel
chunks er getekend worden.

Meting in de browsercontrole (SwiftShader): vol = 16 chunks / 28.800 driehoeken;
geforceerd kort = 8 chunks / 12.672 driehoeken. Dat is de bedoelde besparing, geen
fps-belofte.

Getest: `game/view-distance_test.ts` (grenzen en hysteresis) en de
browsercontrole: forcering, minder chunks en driehoeken, en terug naar vol.

### Gespreid meshen (#100)

De mesher levert per chunk een resultaat (32 stuks: 16 chunks × 2 LOD-niveaus).
Die komen niet allemaal in het frame waarin de worker klaar is, maar in een
wachtrij die de update-lus met een budget van vier per frame leegmaakt. De oude
mesh blijft zichtbaar tot een chunk aan de beurt is, dus de wereld knippert niet
grijs. Een nieuwe terraform maakt oud wachtend werk waardeloos: de wachtrij wordt
geleegd en de nieuwste hoogtemap wint.

`world.terrainQueueLength` en `__womStats().meshQueue` tonen de wachtrij. Meting
in de browsercontrole: één R-druk levert een wachtrij op (de check zag er
minstens 24 van de 32) die over de volgende frames leegloopt. Dat bewijst dat het
werk verdeeld wordt; een fps-winst is hier niet gemeten en wordt ook niet beloofd.

Getest: `game/world-game_test.ts` (wachtrij, budget en leegloop) en de
browsercontrole (wachtrij na een terraform en daarna leeg).

### Hostwissel (#101)

De host is de enige die de sim draait. Valt zijn tab weg, dan houdt elke gast de
laatste volledige wereldstaat al binnen (de gast-sim is met de snapshots
bijgewerkt). Na twee seconden zonder snapshot neemt het **laagste gastslot** over;
die verkiezing komt op elke gast hetzelfde uit omdat de slots uit de gedeelde
wereldstaat komen (`electHost`). De nieuwe host verwijdert het lichaam van de oude
host, start een `HostSession`, zet de interpolatie uit en kondigt de overname aan
op de kamer.

De andere gasten verbinden opnieuw **met hun oude slot**: de HELLO heeft daarvoor
een optioneel `slot` (`PROTO_VERSION` 12 → 13; de staat blijft 12, dus de
invariant `PROTO_VERSION >= STATE_VERSION` houdt). De nieuwe host hergebruikt het
lichaam dat al in de wereldstaat staat, zodat positie, hout en gereedschap
blijven. Mist een gast de aankondiging, dan verbindt hij na de time-out zelf
opnieuw; de nieuwe host luistert op dezelfde kamer.

Bewijs: `web/host-migration_test.ts` (verkiezing en aankondiging),
`net/protocol_test.ts` en `net/session_test.ts` (gewenst slot in de HELLO en
toegekend), en de browsercontrole met drie tabs: host + twee gasten, de host
sluit, het laagste gastslot wordt host, de andere gast houdt zijn slot en hout en
de wereld tikt door.

Bewust niet: hostwissel over P2P (handmatige codes) en als de dedicated server
wegvalt is er niets om over te nemen.

### Besturing (#168)

De muis had een vaste gevoeligheid en de pagina zei nergens dat je eerst moet
klikken om rond te kijken; zonder pointer-lock doet de muis niets, wat als
"kapotte controls" voelt. Nu:

- **Muisgevoeligheid** 0,5–2,5× (standaard 1,0) en **Y omkeren** in het menu
  onder Besturing, onthouden per apparaat (`web/look-settings.ts`, puur getest).
  De pointer-lock-handler gebruikt precies die functie, dus de grenzen en de
  richting staan op één plek.
- **Kijkhint** zolang de muis niet vergrendeld is: "Klik om rond te kijken ·
  WASD lopen · Esc voor het menu"; hij verdwijnt zodra de muis écht gepakt is en
  komt terug als je Esc gebruikt. Een context die pointer-lock weigert (iframe,
  niet-actief document) geeft geen paginafout meer.
- Dev-hook `__womLookSettings()` voor de browsercontrole.

Getest: `web/look_settings_test.ts` en de browsercontrole (menuvelden, standaard,
slider, Y-omkeren en de kijkhint).

### Schaal (#164, ADR 0014)

De wereld was een maquette: cellen van 1 m en een speler van 1,70 m, maar het
terrein had een **maximum van 8 m** en golflengtes van 4,5–26 m. Eén schaaltabel
in `game/scale.ts` legt nu alles vast: 1 unit = 1 m, speler 1,8 m (oog 1,70),
bouwblok 1 m³, terreinresolutie 1 m, zeeniveau 1,6 m, reliëf **0–48 m** met
golflengtes 120/40/11/4,5 m, bewerkingsstap 1 m, bereik 2,2 m / plaatsen 1,5 m,
draf 4,6 m/s, sprong 0,75 m, opstap 1,05 m. De dieren (#165) en de decoratie
volgen dezelfde maten.

Meting op de nieuwe wereld (seed 1337, 600 × 600 m proefvlak): gemiddelde hoogte
**7,6 m**, **36,7% onder water**, toppen tot **~40 m**; de decoratie komt op
**2,0 props per landcel**. De boomgrens en rotsgrens zijn fracties van het
reliëf in plaats van vaste meters, en de scatterdichtheid is op het wildere
terrein afgesteld.

Oude saves verliezen hun wereld niet: het wereldstaat-formaat draagt een
**legacy-eiland** (de oude 192 × 192 m regio met de oude 0–8 m regel), zodat
ongewijzigde grond op dezelfde hoogte blijft. `STATE_VERSION` en
`SAVE_VERSION` gingen 13 → 14, `PROTO_VERSION` 14 → 15; de v12-fixture in
`web/save-game_test.ts` migreert nog steeds naar een sparse delta.

Getest: `game/scale_test.ts` (samenhang van de tabel), de aangepaste
terrein-/sim-/scatter-/save-tests (64 testbestanden) en de browsercontrole
(327 controles) op de grotere wereld.

### Dieren (#165)

Elk dier is opgebouwd uit poten, een lijf, een kop met oren/hoorns/gewei en een
staart, in plaats van één doos die met zijn midden op de grondhoogte stond (de
helft zakte in het terrein). De poten staan op `y = 0`, de neus wijst naar +Z,
dus dezelfde matrix als de spelers en de vogels plaatsen het hele dier op de
grond. De maten volgen ADR 0014: hert ~1,77 m (met gewei), reiger 1,27 m, geit
1,18 m, wolf 0,92 m, everzwijn 0,62 m, konijn 0,56 m, vogel 0,14 m.

De geometry wordt één keer per soort gebouwd (`buildAnimalGeometry` in
`game/scatter-mesh.ts`) en gedeeld door alle dieren van die soort; de
palette-kleur blijft per soort. `game/world-game_test.ts` bewaakt dat de poten
op de grond staan, dat elk dier uit meerdere blokken bestaat, dat de zeven
soorten elk hun eigen lichaam hebben en dat de verhoudingen kloppen (hert groter
dan konijn, reiger langer dan wolf, vogel klein).

### Wereldvulling (#117)

De wereld is gevuld met deterministische decoratie: rotsen (drie maten),
graspollen, twee bloemkleuren, riet aan de oever, dode takken,
paddenstoelenclusters, kiezels, drie boomvormen en twee struikvormen, plus vijf
ambient-vogels die presentatie-only cirkelen. Alles komt uit een hash van
celcoördinaten en seed (`game/scatter.ts`, cellen van 4 m) en volgt de grond bij
een terraform; er gaat geen byte over de lijn en er is geen `Math.random` of klok
in de pure laag.

`game/scatter-mesh.ts` bouwt per terrein-chunk één samengevoegde mesh met
vertexkleuren, met een detail- en een grove LOD. `game/world-game.ts` hangt die
renderables aan dezelfde culling en hetzelfde LOD-niveau als het terrein, zodat
"kort" minder decoratie tekent. Meting (seed 1337): **3029 props**; bij spawn
**1315 getekend in 16 chunk-meshes / 32.192 driehoeken**; op zichtniveau "kort"
**482 / 8 / 12.628**. Host en gast rekenen byte-identieke geometrie uit dezelfde
seed.

Dev-hook `__womScatter()` geeft `total`, `perKind`, `drawn`, `drawnMeshes`,
`triangles` en de eerste `ambient`-vogel.

Getest: `game/scatter_test.ts` (determinisme, dichtheid, water-/hellingregels,
LOD-subset, terraform-herbouw, identieke geometrie tussen twee clients) en de
browsercontrole: aantallen, variatie, LOD, bewegende vogels, stabiele
driehoektelling en dezelfde vulling bij host en gast.

### Terrein-look (#37)

Het terrein had al een palet per hoogte (gras, strand, zeebodem, aarde op
hellingen, rots op de toppen). Dat schilderwerk is nu een pure functie
`groundColour(ix, iz, hoogte, normal.y, seed)` in `game/terrain-data.ts`, zodat
een test de banden kan vastleggen zonder een mesh te bouwen. Verder:

- Warmere strandband (1,2 m) en een diepere grasspriet-laag, zodat strand en
  weiland elkaar niet meer op dezelfde kleur ontmoeten.
- Twee schalen variatie: een sun-bleached patch per zes cellen plus de fijne
  grain, zodat grote vlaktes geen effen blok zijn.
- De browsercontrole leest `__womStats().terrain`: twee driehoeken per cel
  (begrensd) en een kleurbereik dat echt varieert - het bewijs dat het palet de
  pagina haalt zonder screenshot.

Wat **niet** is aangeraakt: `CELL_SIZE`, `TERRAIN_SAMPLES` en de
hoogtekwantisatie. Die hoogtes zijn staat (ze reizen in de save en de snapshot);
een andere resolutie zou elke bestaande save en elke gast scheef trekken.
"Vlakgrootte" is hier dus een eigenschap van de heightmap, geen
renderer-instelling - en de eigenaar kijkt het beeld zelf, want een test ziet
geen scherm.

### Licht van het vuur (#30)

Een vuur geeft licht, en dat licht is presentatie: de sim weet al waar het vuur
staat en hoe lang het nog brandt, dus er komt geen nieuwe toestand en geen nieuwe
byte bij. `web/fire-light.ts` is de rekenkant (hoe fel, welke vuren, hoeveel
overdag), `web/render-three.ts` zet de lampen. De afweging staat in ADR 0008.

| wat | waar | hoe het getest is |
|---|---|---|
| de felheid | `fireLightFor(remainingMs)`: vol, en de laatste minuut lineair naar 0 | `fire-light_test.ts`: doven is een ramp, geen sprong; een gedoofd vuur geeft 0 |
| de flikkering | `fireFlicker(seconds)`, twee frequenties die elkaar niet delen | `fire-light_test.ts` meet de band (0,8..1,2) en de browsercontrole ziet twee metingen verschillen |
| welke vuren | `planFireLights`: dichtstbij eerst, laagste id wint bij gelijke afstand | `fire-light_test.ts`: de tie-break hangt niet van de invoervolgorde af |
| het daglicht | `fireLightVisibility(daylight)`: 1 's nachts, 0,25 overdag | `fire-light_test.ts`: de zon houdt overdag de scène |
| de lampen | een vaste pool van `MAX_FIRE_LIGHTS` zichtbare `PointLight`s, vanaf mount() op intensiteit 0 | de browsercontrole: een vuur in de sim is een lamp met helderheid, `lit <= fires`, en de pool telt zes *zichtbare* lampen |

Vier dingen om niet opnieuw te doen:

- **Een lamp per frame aanmaken.** Dat lekt een object per frame en laat de
  shader opnieuw compileren zodra het aantal lampen verandert. De pool bestaat
  vanaf `mount()` en blijft donker; een vuur zet hem aan.
- **Een lamp verbergen om hem uit te zetten.** Three slaat onzichtbare lampen
  over, dus `visible = false` verandert `NUM_POINT_LIGHTS` en dwingt alsnog de
  recompile af die de pool moest voorkomen. Uit is intensiteit 0, nooit
  zichtbaarheid. De browsercontrole telt daarom de zichtbare lampen en niet de
  arraylengte; dat had de eerste versie niet gepakt.
- **Het licht uit de natte-grond- of weerstand halen.** Het vuur staat al in
  `fireStates`; een tweede bron zou bij een gast kunnen afwijken van wat de host
  ziet.
- **Onbeperkt lampen.** Elke lamp kost elke materiaal in de scène. Zes is de
  grens; het twintigste vuur is nooit het vuur waar je staat.

### Weer dat je voelt (epic #13)

De effecten leven in de renderlaag, achter `setSky(SkyState)` (ADR 0005). De
wereld levert de getallen, de renderer tekent ze:

| wat | waar | hoe het getest is |
|---|---|---|
| regen en sneeuw | `web/precipitation.ts` | `precipitation_test.ts`: recycling, camera-volgen, en een import-grens die `game/` verbiedt |
| natte grond (#16) | `web/wet-ground.ts` + Phong-terrein | `wet-ground_test.ts`: nat in ~1 s, droog in ~6 s, en droog is pixelgelijk aan het oude Lambert |
| zon en hemelkleur (#17) | `game/sun.ts` (puur) | `sun_test.ts`: de zon draait oost → west, de kleur blijft in bereik, weer maakt de hemel nooit lichter |
| kou in de sim (#18) | `game/weather.ts` + HUD | `weather_test.ts` (determinisme) |
| menu (#19) en kwaliteitsknop (#20) | `web/menu-weather.ts`, `web/particles-setting.ts` | eigen tests + browsercontrole |

Twee dingen om niet opnieuw te doen:

- **`wet` als vlag.** Een vlag kan niet drogen, dus de grond sprong en regen was
  alleen in de lucht te zien. `wetness` is een waarde met een geheugen; hij wordt
  nooit opgeslagen of verzonden, want het is presentatie.
- **Een vaste zon.** `sun.position.set(60, 100, 40)` naast de dagelijkse
  `dayFraction` betekende dat de schaduwen stil stonden terwijl de HUD een uur
  noemde. De richting komt nu uit `game/sun.ts`, genormaliseerd, zodat de hoek
  met het uur meebeweegt.

Schaduwen staan alleen aan op een echte GPU: `render-three.ts` leest de
renderer-naam en laat `shadowMap` uit op SwiftShader/llvmpipe, want daar kost een
schaduwmap meer dan hij oplevert. Dat is geen kwaliteitsknop voor de speler maar
een noodrem, en de browsercontrole draait dus zonder schaduwen.

**Samen spelen.** De regel die AGENTS.md eist, als test in
`game/weather-multiplayer_test.ts`: hemel, zon en seizoen zijn van de wereld en
worden per client uit `(seed, tick)` afgeleid, dus een gast ziet exact hetzelfde
zonder dat er iets over de lijn gaat (240 stappen lang bit-identiek, en een
andere seed geeft een andere hemel). Natte grond is presentatie met een eigen
klok: een gast die later binnenkomt begint droog en ziet de bui boven zich. Dat
mag verschillen en wordt dus niet vergeleken. In de browser vergelijkt
`browser-check.mjs` host en gast in twee tabs, en wacht tot hun klokken binnen 3
ticks liggen - anders meet je het verschil in tick en niet het weer.

Drie fouten die hier duur waren, staan in de commits en in PR #21 (gemerged als `17573bb`):

- `lightDirection` klemde y en normaliseerde daarna, dus y zakte onder zijn eigen
  bodem en de renderer klemde nog eens. De hoogte wordt nu direct gezet.
- `setSky` bewaarde het object van de caller; `setWetness` schreef er later in.
  Kopiëren, niet aliassen, over een ruggrens.
- De zonscontrole was een tautologie (`y >= 0.08` is sinds de klem altijd waar).
  Nu matcht hij de live richting tegen de pure functie.

### UI-fundament (#115)

HUD, menu en wereldprompts delen één ontworpen systeem. Alle kleuren,
lettertypen, radii, schaduwen en ruimtes staan als CSS-variabele in
`web/index.html` (`--wom-sand`, `--wom-terracotta`, `--wom-moss`,
`--wom-warm-white`, `--wom-font-display`, `--wom-font-text`, `--wom-radius-*`,
`--wom-shadow-*`, `--wom-space-*`, `--wom-accent-*`). De HUD-, menu- en
promptregels lezen die tokens; er is geen tweede kleurentabel in JavaScript.

| wat | waar | hoe het getest is |
|---|---|---|
| tokens en één stijl | `web/index.html` (CSS-variabelen) | `window.__womUi()` + browsercontrole |
| HUD: meters met icoon/kleur, rustige kolom | `web/index.html` + `web/main.ts` | ids en teksten uit `browser-check.mjs` blijven werken |
| hotbar als echte vakken | `web/hud.ts` (`paintHotbar`) | `#hotbar.textContent` houdt `[steen]` (verborgen regel) |
| menu als kaarten met koppen en focus | `web/index.html` | `web/menu-html_test.ts` + browsercontrole |
| promptweergave | `web/hud.ts` (`paintPrompt`) | eigen browsercontrole-run |

- **`__womUi()`** werkt ook in het menu (vóór er een wereld is) en geeft
  `scale`, `tokens.{colour,typography,radius,shadow,space,accent}`, `a11y`,
  `probe.{hud,menu,chip,primary,focus}`, `oneSystem`, `menu.{open,cards}` en
  `hotbar.{slots,activeIndex,activeLabel}`. `oneSystem` vergelijkt de
  lettertypestack van HUD, menu en chip.
- **Verborgen hotbarregel.** De zichtbare vakken zijn `aria-hidden`; een
  `sr-only`-span in `#hotbar` houdt de oude regel (`[steen] …`) voor
  schermlezers en voor de browsercontrole. Zo blijft de machinaal leesbare tekst
  gelijk terwijl de HUD echte vakken toont.
- **Toegankelijkheid blijft.** De kleurenblind-paletten zetten nu `--meter` per
  meter (vulling én icoon volgen mee), reduce-motion dooft de promptentree, en
  de subtitelschaal is één variabele (`--wom-sub-scale`) die HUD, hint en chips
  samen schaalt.
- **Focus.** `:focus-visible` houdt de toetsenbordring; het menu tekent hem ook
  op `:focus`, zodat elke inputsoort hem ziet. Een browsercontrole moet in
  headless Chrome `Emulation.setFocusEmulationEnabled` aanzetten, anders matcht
  `:focus` daar nooit.
- **Telefoons.** Op een smal scherm met touch schuiven de HUD-kaarten en de
  hotbar boven de duimknoppen (250 px) en wordt de hotbar een kolom rechts; op
  een desktop verandert er niets.

**Samen spelen.** Puur presentatie: elke client schildert zijn eigen HUD, menu en
prompts uit de staat die hij al heeft. Er gaat niets extra over de lijn en de
wereldstaat verandert niet.

### Wereldprompts (#116)

`web/prompts.ts` is puur (geen DOM, geen THREE, geen klok) en doet drie dingen:
candidates verzamelen uit de simstaat, er één kiezen, en een wereldpunt naar
dot → lijn → chip rekenen. `web/main.ts` leest per frame de sim, `web/hud.ts`
schildert; `web/prompts_test.ts` dekt de selectie, de toetsnamen en de plaatsing.

- **Candidates** (`collectInteractions`): drinken, bessen/paddenstoelen eten,
  hout sprokkelen, boom omhakken (met of zonder bijl), vuur maken, aanwakkeren en
  doven, blok plaatsen/breken en een zaailing planten. Elke candidate heeft een
  wereldanker, afstand, bereik en prioriteit.
- **Selectie** (`nearestInteraction`): binnen bereik wint prioriteit boven
  afstand (dezelfde volgorde als de sim zijn USE-bundel afhandelt), bij gelijke
  prioriteit de dichtstbijzijnde. Zonder uitvoerbare candidate blijft de
  dichtstbijzijnde binnen 12 m als **gedimde hint** staan (`actionable: false`),
  zodat weglopen fading toont in plaats van een pop.
- **Weergave:** `projectToScreen` gebruikt dezelfde pinhole-projectie als de
  renderer (Euler YXZ), `placePrompt` zet de chip rechtsboven de punt, klapt om
  bij de schermrand en verbindt de lijn met de dichtstbijzijnde chip-rand. Het
  accent per soort staat in `ACCENT` en in de CSS (`--wom-accent-*`).
- **Toetsen:** de chip leest de echte bindingen (`displayKey`): keyboard (E, Q,
  Z, X, of wat de speler herbond), gamepad (X, LB, LT, RT) of "tik" op aanraking.
- **Dev-hooks:** `window.__womPrompt()` geeft `{ id, label, key, secondaries,
  actionable, distance, opacity, visible }`; `?dev` zet de gekozen actie achter
  de dev-regel (`· prompt eat`). De ids zijn `drink`, `eat`, `wood`, `chop`,
  `fire`, `stoke`, `douse`, `place`, `break`, `plant`.
- **Wat bewust niet:** de plaats-/plant-/breekvoorwaarden herhalen een klein
  stukje simregels (droge cel, lege stapel, aanwezig blok). Verandert de sim die
  regels, dan moet `collectInteractions` mee; de prompt belooft nooit een actie
  die de sim weigert, maar de twee plekken staan wel los.

**Samen spelen.** Elke client rekent de prompt uit zijn eigen snapshot uit; er
gaat niets over de lijn en de wereldstaat verandert niet. Een gast ziet dus
dezelfde chip bij hetzelfde bosje, zonder extra protocol.

## Lessen die geld kosten om opnieuw te leren

- **Een test die nooit draait is geen test.** `scripts/test-all.mjs` liep alleen
  de bovenste laag van elke map langs, dus een test in een submap werd
  stil overgeslagen. Nu recursief.
- **Een wachttijd op framenummers is geen haal.** De gast-check wachtte op 30
  frames; op een drukke machine met software-WebGL haalt de gast er 19 en faalt
  de check terwijl het samenspelen prima werkt. Wacht op de toestand die je
  bedoelt (`joined`), niet op een snelheid.

- **`send()` en dan `close()` is geen aflevering.** De memtransport had één
  gedeelde `open`-vlag: `close()` zette die uit en de wachtrij werd bij het
  afspelen overgeslagen, dus de `BYE` van een kick kwam nooit aan en de gast
  bleef als 'lost' wachten. Een echt kanaal sluit per richting: wat al op de
  lijn staat komt aan, en de ontvanger die dicht is gooit weg. Zo doet
  `net/memtransport.ts` het nu.
- **Een geweigerd dialoogvenster mag het paneel niet slopen.** De eerste versie
  van de toestemmingsvraag deed `return` na "nee": de knop Verder deed daarna
  niets meer en de geplakte code was weg. Elke "nee" is een antwoord, dus de
  flow is een lus en de speler staat met één klik weer waar hij was.
- **Twee keer dezelfde afspraak is één afspraak te veel.** De engine was
  wereld-agnostisch *gemaakt* maar de framevolgorde bleef in `web/main.ts` staan.
  Een grens die je niet in een test vastlegt, schuift terug zodra iemand haast
  heeft; `engine/agnostic_test.ts` en `engine/host_test.ts` zijn die grens.
- **Een groene suite bewijst geen speelbaar spel.** Alle 25 tests waren groen
  terwijl een sprong 84 m hoog was, het menu onbereikbaar was en een gast geen
  lichaam had. Speel het na in een browser voor je een epic afvinkt.
- **"De host tikt door" is een te zwakke check.** Die bleef groen terwijl er
  geen enkele invoer aankwam. Toets het effect, niet de activiteit.
- **`requestAnimationFrame` bevriest in een achtergrondtab.** Elke host die
  daarop leunt, legt de kamer stil zodra hij van tab wisselt. `web/main.ts` heeft
  daarom een watchdog naast de rAF-lus.
- **Een nieuwe methode op de naad hoort een ADR.** `ensurePlayer` raakte
  `contracts/sim.ts`; zonder ADR 0004 wijkt de spec af van de code en vervalt
  epic #1's eis dat ze hetzelfde zeggen.
- **Een versienummer dat niemand ophoogt is decoratie.** Drie state-bumps, één
  protocolversie: de handshake zei "welkom" tegen een build die de wereld niet
  kon lezen, en die speelde daarna rustig zijn eigen spel. Sinds ADR 0009 is
  `PROTO_VERSION >= STATE_VERSION` een test, en een weigering krijgt een reden
  mee in plaats van een dichte verbinding.
- **Een controle die af en toe rood is, is geen controle.** De browsercontrole
  faalde soms op drie plaatsen, en alle drie waren het echte oorzaken: (1) een
  klik op "Verder" die tussen twee iteraties van de P2P-wachtlus viel en dus
  verloren ging, en een pagina die nog niet liep toen er geklikt werd; (2) een
  bes die tussen twee `USE`-drukken teruggroeide, waarna het spel at in plaats
  van hout sprokkelde; (3) een Chrome-profiel dat per run dezelfde naam had
  (`/tmp/wom-chrome-<pid>`), zodat een run met een hergebruikt PID een oude
  localStorage-save en een oude HTTP-cache van een vorige run erfde. De
  oplossing is de oorzaak, geen langere slaap: `__wom.p2pArmed` zegt wanneer het
  paneel luistert, de check wacht op frames en op die vlag, de bijlsave staat op
  een wintertick, het profiel is per run uniek en wordt opgeruimd, en de
  statische server stuurt `cache-control: no-store`. Drie runs achter elkaar
  groen zijn het bewijs, niet één.

## Release

**v1.0.0** is uitgebracht op 2026-11-06: tag `v1.0.0` en een GitHub-release met
`wom-1.0.0-web.zip` (dist + `scripts/serve.mjs` + README + LICENSE) en
`World-of-Macedonia-1.0.0-portable.exe`. Die twee zijn gebouwd door de workflow
**"Windows-exe en web-zip"** op een Windows-runner (zie #105), niet met de hand.
De release is privé, net als de repo; dit is een testversie voor de eigenaar,
geen publieke publicatie. Uitpakken, `node scripts/serve.mjs`,
http://localhost:8123; of de exe dubbelklikken.

De release-notes staan in de GitHub-release zelf; de inhoud is gelijk aan wat
hierboven staat (M1–M4, 55 testbestanden, 258 browsercontroles, drie groene runs).
De wijzigingen per versie staan in **`CHANGELOG.md`**; dat is de bron voor de
release-notes.

## Releasechecklist

Een release is een vaste procedure, niet iets wat iemand toevallig doet:

1. **Bord**: alle werkitems voor de versie zijn gemerged en gesloten, `main` is
   schoon en gelijk aan `origin`, en er staat niets meer in de kolom "bezig".
2. **Versie**: `package.json`, `package-lock.json` en `desktop/package.json`
   hebben dezelfde versie; die volgt SemVer (`0.x` tot 1.0.0, daarna `x.y.z`).
3. **Changelog**: `CHANGELOG.md` heeft een sectie met de datum en alles wat er
   sinds de vorige versie veranderd is; Samen-spelen-wijzigingen staan er
   expliciet in.
4. **Checks**: `npm run check`, `npm run test`, `npm run build:web` en de
   browsercontrole zijn groen — drie opeenvolgende browserruns, niet één.
   HANDOFF-tellers (testbestanden, controles) kloppen met de output.
5. **Akkoord**: tag en GitHub-release gebeuren pas na expliciet akkoord van de
   eigenaar. Geen publicatie, geen zichtbaarheidswijziging.
6. **Tag en release**: geannoteerde tag op de release-commit, release met de
   notes uit `CHANGELOG.md`, en daarna de workflow **"Windows-exe en web-zip"**
   met die tag draaien; controleer dat de web-zip en de portable exe op de
   release staan.
7. **Na de release**: de sectie **Release** hierboven bijwerken met de tag, de
   datum en de assetnamen; `CHANGELOG.md` van `[Unreleased]` naar de versie
   verplaatsen.

## Definition of done (v1)

Een sessie is klaar met v1 als:

- `npm run check`, `npm run test` (64 testbestanden) en `npm run build:web` groen
  zijn.
- `node scripts/browser-check.mjs` **drie keer achter elkaar** groen eindigt
  (313 controles).
- Elke wijziging aan `Sim` of `contracts/sim.ts` een determinisme-test heeft;
  elke wijziging aan de staat `STATE_VERSION` én `PROTO_VERSION` omhoog doet
  (ADR 0009) met een migratie en een lezer voor de oude vorm.
- De handeling die een speler doet in een echte browser bewezen is, niet alleen
  in een unit-test.
- HANDOFF, README en de ADR-lijst kloppen met de code.
- Nieuwe wensen als issue op het bord staan; geen roadmap-markdown in git.

Bewust open: dit vraagt een toestel, geen code.

| wat | waarom het open blijft |
|---|---|
| vuurlicht op een echte GPU | de controle meet lamp-objecten, geen pixels |
| prestaties op een zwakke laptop | gemeten op SwiftShader, niet op een echte GPU |
| gamepad in de hand | de mapping is getest, niet de hardware |
| P2P tussen twee machines | de browsercontrole doet twee tabs op één machine |
| acht touch-knoppen op een telefoon | gemeten op 1280×800 headless, geen duim |

Bewust niet in v1 (met de reden in het bijbehorende issue of de ADR): een dak van
meerdere blokken in één handeling, over een muur springen, materiaalsoorten,
slijtage, een inventory-UI en een echte dedicated server.

## Checks voor je begint

`npm run check` + `npm run test` moeten groen zijn (64 testbestanden), en
`node scripts/browser-check.mjs` hoort te eindigen met "ALLE BROWSERCONTROLES OK"
(313 controles; het script print het aantal zelf, dus de docs kunnen niet
stilletjes achterlopen). Het script zoekt `chromium` op de `PATH`; staat die er
niet, zet dan `CHROME` naar je browser, bijvoorbeeld
`CHROME="C:\Program Files\Google\Chrome\Application\chrome.exe"` op Windows.
Draai die controle met een schone `/tmp` en zonder andere
Chromium: achtergebleven `/tmp/wom-chrome-*`-profielen en een bezette
poort 9333 laten de controle "Chromium startte niet" melden, wat op een codefout
lijkt maar het niet is. Hetzelfde geldt voor een machine die krap bij geheugen
zit: dan start Chromium wel, maar vallen de audio- en springcontroles om. Kijk
eerst naar `free -m` en `ps aux | grep chrom` voor je code gaat zoeken. De controle gebruikt bewust `127.0.0.1` en niet
`localhost` (zie `scripts/browser-check.mjs`).





































