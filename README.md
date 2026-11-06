# World of Macedonia (reborn)

Voxel survival-sandbox met utility-AI-natuur, browser-first, herbouwd als drie
losse repo's die samen één spel vormen. De kern is een **wereld-agnostische
runtime** die later ook GDE Groningen draagt, en een **sync-kernel** voor
"Samen spelen" (P2P, maximaal 16 spelers).

## Wat dit is

- **World of Macedonia** — de game: voxel-chunks, survival en utility-AI-natuur.
- **engine** — de wereld-agnostische runtime (lus, scene, camera, input,
  save/migratie, audio, quality, spatial grid, workers, a11y, dev-tools).
- **net** — de sync-kernel (transport, protocol, interp, klok, session).

Deze repo (`wom`) is de **contract-repo / bron van waarheid voor de naad**: hier
liggen de TypeScript-contracten en de canonieke spec, niet de implementaties.

## Drie-repo-splitsing

| Repo | Verantwoordelijkheid | Definieert |
| --- | --- | --- |
| `engine` | wereld-agnostische runtime | `WorldProvider` |
| `net` | sync-kernel: transport, protocol, interp, klok, session | `Transport`, `Sim` |
| `world-of-macedonia` | game: voxel-chunks, survival, utility-AI-natuur | implementeert `Sim` én `WorldProvider` |
| `gde-groningen` (later) | game: OSM-stad, voertuigen, verhaal | implementeert `Sim` én `WorldProvider` |

De afhankelijkheid loopt maar één kant op: de game hangt af van `engine` en
`net`; `engine` en `net` weten niets van een specifieke game.

## De naad

Drie contracten leggen de grens vast (zie `contracts/`):

1. `Transport` (`net`) — één onbetrouwbare, ongeordende verbinding (`send`,
   `onmessage`, `isOpen`, `close`, `onstate`), plus `TransportListener` voor de
   host-kant; de enige netwerkafhankelijkheid van de kernel.
2. `Sim` (`net` definieert, game implementeert) — de deterministische wereld
   als bytes (`applyInput`, `step`, `snapshot`, `serialize`, `deserialize`).
3. `WorldProvider` (`engine` definieert, game implementeert) — de wereld als
   renderbare bron (`load`, `update`, `renderables`, `raycast`, `dispose`).

Eén sim, drie modi: solo, Samen spelen (host + gasten, max 16) en dedicated
server. Dat is een deployment-modus, geen keuze in de kernel.

## Methode

We werken met **specsmd en de FIRE-methode: bord eerst**. Elk werk hoort bij een
GitHub-issue; één work item = één run = één branch/worktree. De spec-bestanden
zijn het *hoe*, de GitHub-issues het *wat*.

## Spelen

```bash
npm install
npm run build:web
node scripts/serve.mjs   # http://localhost:8123
```

Het startmenu biedt **Alleen spelen**, **Host** en **Meedoen**. Samen spelen
tussen twee tabs van dezelfde browser gaat via dezelfde kamercode
(BroadcastChannel). Over het netwerk speel je met `?p2p`: de gast maakt een
uitnodigingscode, de host plakt die erin, geeft toestemming en geeft de
antwoordcode terug. Die codes gaan met de hand (kopiëren/plakken) — er is geen
signaleringsserver, dus er gaat niets naar buiten. Toetsen: WASD lopen, muis
kijken, spatie springen, E drinken/bessen eten/hout sprokkelen, Q vuur maken,
C een bijl maken van twee hout, Z een blok plaatsen (kijk omhoog voor een dak) en X het breken,
R/F grond omhoog/omlaag,
M geluid aan/uit. Volume en dempen staan ook in het menu en worden onthouden.
Het startmenu noemt het weer van de wereld die je binnengaat (seizoen, weer en
temperatuur), en onder **Beeld** zet je de neerslag op vol, minder of uit: dat is
presentatie, het weer en de kou blijven hetzelfde.

## Waar het staat

- **Constitution / werkwijze**: `AGENTS.md` (wint bij twijfel boven alle specs).
- **Naad-spec**: `.specs-fire/standards/system-architecture.md`.
- **Besluit over de grens runtime vs wereld**:
  `.specs-fire/standards/adr/0001-de-naad-runtime-vs-wereld.md`.
- **Besluit over delta-snapshots**: `.specs-fire/standards/adr/0002-snapshots-als-delta.md`.
- **Besluit over weer als pure functie**:
  `.specs-fire/standards/adr/0003-weer-als-pure-functie.md`.
- **Besluit over `ensurePlayer`**: `.specs-fire/standards/adr/0004-ensure-player-in-de-naad.md`.
- **Besluit over weer-effecten in de renderlaag**:
  `.specs-fire/standards/adr/0005-weer-effecten-in-de-renderlaag.md`.
- **Besluit over gladheid als snelheid in de sim**:
  `.specs-fire/standards/adr/0006-gladheid-is-snelheid-in-de-sim.md`.
- **Besluit over natheid en vuur als toestand**:
  `.specs-fire/standards/adr/0007-natheid-en-vuur-als-toestand.md`.
- **Besluit over het licht van een vuur in de renderlaag**:
  `.specs-fire/standards/adr/0008-vuurlicht-in-de-renderlaag.md`.
- **Besluit over de wire-versie en een weigering met reden**:
  `.specs-fire/standards/adr/0009-wire-versie-dekt-de-stateversie.md`.
- **Besluit over planten als wereldstaat met een soort**:
  `.specs-fire/standards/adr/0010-planten-als-wereldstaat.md`.
- **Besluit over gereedschap als spelerstoestand**:
  `.specs-fire/standards/adr/0011-gereedschap-is-spelerstoestand.md`.
- **Besluit over blokken als wereldstaat**:
  `.specs-fire/standards/adr/0012-blokken-als-wereldstaat.md`.
- **De game**: `epics/04-de-game.md` (survival + utility-AI-natuur).
- **Inhoud**: `epics/05-inhoud.md` (vuur, levende wereld en bouwen).
- **Afbouw naar v1**: `epics/06-afbouw.md` (dak, muren, betrouwbare checks, polish).
- **Uitbouw**: `epics/07-uitbouw.md` (materiaal, natuur, grotere wereld, dedicated server).
- **GDE-praktijken**: `epics/08-gde-overnemen.md` (toestemming, onboarding, prestatie, hostwissel, release).
- **Rijke wereld en UI**: `epics/09-rijke-wereld.md` (warm-geschilderd UI, wereldprompts, vulling, eindeloze wereld).
- **Schaal en wereld**: **ADR 0014** (`.specs-fire/standards/adr/0014-schaal.md`) — 1 unit = 1 m, speler 1,8 m, reliëf 0–48 m, bouwgrid 1 m.
- **Uitvoerbare contracten**: `contracts/` (TypeScript; `npm run check` = `tsc --noEmit`).
- **Epics**: `epics/` — één GitHub-issue-body per epic.
- **Stand, definitie van klaar en wat nog op echte hardware moet**: `HANDOFF.md`.
- **Wijzigingen per versie en de releasechecklist**: `CHANGELOG.md` en de checklist in `HANDOFF.md`.

## Spelen en naspelen

```bash
node scripts/serve.mjs            # http://localhost:8123
node scripts/browser-check.mjs    # speelt het spel echt na in Chromium
```

Een dedicated server draait dezelfde wereld zonder host-tab:

```bash
node scripts/dedicated.ts --port=8124 --save=saves/dedicated-world.bin
# daarna in de browser: http://localhost:8123/?mode=join&ws=ws://127.0.0.1:8124/ws
```

De wereld wordt periodiek opgeslagen en bij de volgende start geladen.

Een **Windows-app** bouw je met Electron rond dezelfde web-build:

```bash
cd desktop
npm install        # eenmalig: electron + electron-builder
npm run dist:win   # portable exe in desktop/dist/
```

Dubbelklik daarna de exe. De app serveert de web-build lokaal (via het eigen
`app://`-protocol), dus je hebt geen browser en geen losse server nodig; opslaan
werkt per app. `npm start` in `desktop/` start de dev-versie.

Dezelfde exe en de web-zip komen ook op GitHub: start de workflow
**Windows-exe en web-zip** met een releasetag; hij zet de bijlagen bij die
release (geen tag of release aanmaken — dat blijft jouw beslissing).

De browsercontrole is de enige die "het werkt" mag zeggen: ze kiest het menu,
loopt, springt, terraformt, leest de HUD, en draait daarna host + gast in twee
tabs om te bewijzen dat de invoer van de gast het lichaam op de host beweegt.

## Licentie

GPL-3.0-only. De volledige tekst staat in [LICENSE](LICENSE).






