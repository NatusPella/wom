# Changelog

Alle noemenswaardige wijzigingen in World of Macedonia, per versie. Nieuwste
bovenaan. Versies volgen SemVer: `0.x` tot de eerste echte release (`1.0.0`),
`x` voor nieuwe functies, `y` voor alleen fixes. Zie de releasechecklist in
`HANDOFF.md` voor de stappen rond een release.

## [Unreleased]

Nog geen versienummer of tag: deze wijzigingen staan op `main` en wachten op een
releasebeslissing van de eigenaar.

### Toegevoegd

- **Eén toestemmingsscherm voor alle online routes (#97).** P2P-host en -gast
  krijgen dezelfde vraag, met een vinkje "Niet meer vragen op dit apparaat" dat
  standaard aan staat. Zonder vinkje geldt het akkoord voor deze pagina-load; met
  vinkje per apparaat. In het menu (**Samen spelen**) staat dezelfde stand als
  schakelaar en kan de toestemming vergeten worden.
- **Eerste-startvraag (#98).** Bij de eerste start vraagt het spel één keer
  "Meedoen met andere spelers?" met eerlijke uitleg over het openbare adres en
  STUN. Meedoen zet de Samen-spelen-knoppen aan; Alleen spelen zet ze uit. De
  keuze wordt onthouden en is in het menu te wijzigen.
- **Adaptieve zichtafstand (#99).** De chunk-LOD schuift mee met de gemeten
  frame-tijd: eerst afstand, dan resolutie. Drie niveaus (vol, ver, kort) met
  hysteresis; dev-hook `__womViewDistance` en `__womStats().perf.view`.
- **Gespreid meshen (#100).** Mesh-resultaten van een terraform gaan in een
  wachtrij die per frame met een budget wordt toegepast; de oude mesh blijft
  zichtbaar tot een chunk aan de beurt is.
- **Hostwissel (#101).** Valt de host weg, dan neemt het laagste gastslot de
  wereld over; de andere gasten verbinden opnieuw met hun oude slot, zodat
  positie, hout en gereedschap blijven. `PROTO_VERSION` 12 → 13 (de staat blijft
  12). Twee gasten in één kamer kunnen nu echt door een eigen kanaal-id.
- **Windows-build en GitHub-builds (#105).** `desktop/` is een Electron-omhulsel
  rond dezelfde web-build (portable exe). De workflow "Windows-exe en web-zip"
  bouwt op een Windows-runner de exe en de web-zip en zet ze bij een bestaande
  release; hij maakt zelf geen tag of release.

### Opgelost

- Een kamer met twee gasten in dezelfde browser: elke gast-tab heeft nu een
  eigen kanaal-id in plaats van een vaste id.

### Besturing (#168)

- Muisgevoeligheid (0,5–2,5×) en Y omkeren in het menu, onthouden per apparaat.
- Kijkhint "Klik om rond te kijken" zolang de muis niet vergrendeld is; geen paginafout meer als pointer-lock geweigerd wordt.

### Schaal en wereld (#164, ADR 0014)

- Eén metrische schaal: speler 1,8 m, bouwblok 1 m³, terreinresolutie 1 m, zeeniveau 1,6 m.
- Nieuw reliëf tot 48 m met golflengtes 120/40/11/4,5 m; gemiddeld 7,6 m en 36,7% water op het proefvlak; boom- en rotsgrens als fracties van het reliëf.
- Oude saves houden hun 192 × 192 m grond via een legacy-eiland; STATE/SAVE 14, PROTO 15.
- Dieren zijn echte lichamen met poten, kop en maat per soort (#165).

### Documentatie

- `CHANGELOG.md` (dit bestand) en een releasechecklist in `HANDOFF.md`.
- HANDOFF bijgewerkt met #97-#101, #105 en de metingen van de prestatie-items.

## [1.0.0] - 2026-11-06

Eerste release: de afgebouwde v1 uit epic #79, als web-zip en portable
Windows-exe op de GitHub-release.

- **Wereld**: 192 × 192 m met chunk-LOD, seizoenen, weer, dag en nacht,
  terrein verven en terraformen.
- **Survival**: dorst, honger, kou, natheid, vuur maken en aanwakkeren, drogen
  bij het vuur, beschutting achter muren of onder een dak.
- **Natuur**: hert, konijn, geit, everzwijn, reiger, wolf en vogel; jagen, vlees,
  agressieve wolven, bomen omhakken en zaailingen laten groeien.
- **Bouwen**: hout, steen en klei, blokken stapelen, muren van drie breed in één
  handeling, een dak, gereedschap met slijtage en een hotbar.
- **Samen spelen**: twee tabs (BroadcastChannel), P2P met codes en een dedicated
  server met echte persistentie.
- **Kwaliteit**: 55 testbestanden en 258 browsercontroles, drie opeenvolgende
  runs groen; GPL-3.0-only.

