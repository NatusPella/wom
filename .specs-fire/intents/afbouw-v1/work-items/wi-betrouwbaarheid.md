# Work item: betrouwbaarheid (#53, #54)

> Epic #57 · mode: confirm · geen bytevormwijziging

## Doel

De checks moeten iets waard zijn: geen flakiness, en een gemeten prestatiecijfer
in plaats van een gevoel.

## Acceptatie

### #53 — de browsercontrole betrouwbaar

- Reproduceer de flakiness (meerdere runs), leg de falende check en de oorzaak
  vast, en repareer de oorzaak.
- Waar een vaste `sleep` op framerate leunt, komt een `waitFor` op de toestand.
- Bewijs: drie opeenvolgende runs "ALLE BROWSERCONTROLES OK".
- De controle blijft buiten `npm run test`.
- HANDOFF heeft de les en het juiste aantal controles.

### #54 — prestatie meten en vastleggen

- `__womStats().perf` met een rollend gemiddelde van de frame-tijd (ms) en het
  aantal renderables. Alleen meten, geen poort.
- De browsercontrole leest de meting op `?perf` en print de waarden.
- HANDOFF legt de gemeten waarden vast met datum en omstandigheid (headless
  Chromium, software-WebGL), plus de betekenis voor een echte GPU en de grootste
  kostenpost.
- Geen prestatieregressie in aantallen renderables.

## Buiten scope

- De browsercontrole in CI zetten (vraagt een browser op de runner).
- Profiler-UI, echte-GPU-meting, framerate als harde eis.

## Notities

- Een meting die op een trage machine rood wordt, is een slechtere check dan geen
  meting. Daarom rapporteren, niet oordelen.
- De flakiness is één keer gezien (1 van 198 rood); eerst reproduceren, dan pas
  aanpassen.
