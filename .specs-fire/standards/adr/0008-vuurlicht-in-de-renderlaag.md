# ADR 0008 - Het licht van een vuur woont in de renderlaag

Status: voorgesteld - Datum: 2026-11-01

## Context

Issue #30 maakt een vuur zichtbaar in het donker. Dat vuur bestaat al als
toestand (ADR 0007): `FireState` met een positie en een resterende brandduur,
in de snapshot en in de save. De vraag is alleen waar het *licht* woont.

Twee krachten trekken de andere kant op:

1. De sim is de baas over de wereld. Alles wat de speler voelt - warmte,
   drogen, honger - komt daar vandaan, dus "hoeveel licht" lijkt daar ook te
   horen.
2. De speler ziet het licht, en wat de speler ziet is per definitie presentatie.
   ADR 0005 zet weer-effecten al in de renderlaag, en dit is er zo een.

Er zit bovendien een praktisch punt aan: een lamp is duur. Elke `PointLight`
kost elke materiaal in de scène, en het aantal lampen bepaalt hoe vaak de shader
opnieuw compileert. Dat is geen wereldbeslissing, dat is een budget.

## Besluit

**Het licht is presentatie.** `web/fire-light.ts` rekent uit hoe fel een vuur
brandt, welke vuren een lamp krijgen en hoeveel van dat licht daglicht overleeft;
`web/render-three.ts` zet de lampen. De sim levert alleen `fireStates`, en dat
deed hij al.

Concreet:

- `fireLightFor(remainingMs)` is vol tot de laatste minuut en loopt dan lineair
  naar 0. Een gedoofd vuur geeft 0, een negatieve of NaN-resttijd ook.
- `planFireLights(fires, camera, max)` kiest de dichtstbijzijnde brandende vuren,
  met het laagste id als tie-break, en nooit meer dan `MAX_FIRE_LIGHTS` (zes).
- `fireLightVisibility(daylight)` geeft 1 's nachts en 0,25 overdag, zodat een
  vuur om twaalf uur 's middags geen wit gat in de wei slaat.
- `fireFlicker(seconds)` is een pure functie van de tijd. Twee clients zien een
  verschillende flikkering en dat mag: de flikkering verandert geen regel.
- De lampen zijn een vaste pool vanaf `mount()`, met intensiteit 0. Een vuur zet
  er een aan; het doven zet hem uit. Er wordt nooit een lamp per frame aangemaakt.
- De pool blijft **zichtbaar**. Three slaat onzichtbare lampen over bij het
  opbouwen van zijn lichtlijst, en het aantal point lights zit in de shader. Een
  lamp verbergen om hem uit te zetten verandert dat aantal en dwingt precies de
  recompile af die de pool moest voorkomen. "Uit" is intensiteit 0, nooit
  `visible = false`.

## Waarom

- **De regel "vuur droogt" en het licht "je ziet het vuur" zijn twee dingen.**
  Als het licht in de sim zat, zou `Sim` een helderheid moeten serialiseren die
  niemand nodig heeft en die per client mag verschillen - en dan is de sim niet
  meer deterministisch in wat hij uitzendt.
- **Een gast hoeft niets extra's te ontvangen.** Het vuur staat al in de
  snapshot; de lamp volgt daaruit. Er gaat geen enkel getal over de lijn dat niet
  al ging.
- **De grens is te testen.** `fire-light_test.ts` leest de bron van
  `fire-light.ts` en eist dat er geen `../game/` en geen THREE in staat, net als
  `precipitation_test.ts` voor de weerlaag doet. Een grens die niet in een test
  staat, schuift terug.
- **Een budget hoort bij de renderer.** Zes lampen is een grafische keuze, geen
  wereldwaarheid; de sim mag daar niets van weten.

## Afgewezen alternatieven

- **`light` als veld in `FireState`.** Dan reist er een getal mee dat de host
  berekent en de gast alleen maar kopieert, terwijl beide kanten het uit
  `remainingMs` kunnen afleiden. Extra bytes, extra kans op onenigheid, geen
  winst.
- **Een lamp per vuur, onbeperkt.** Elke lamp kost elke materiaal in de scène.
  Met twintig vuren zakt de framerate op een laptop, en het twintigste vuur is
  nooit het vuur waar de speler staat.
- **Lampen per frame aanmaken en weggooien.** Dat lekt een THREE-object per
  frame en dwingt een shader-recompile bij elke verandering in aantal. De pool
  bestaat vanaf de eerste frame.
- **Een ongebruikte lamp verbergen in plaats van dimmen.** Dat lijkt gratis, maar
  three laat onzichtbare lampen uit de lichtlijst en dan verandert
  `NUM_POINT_LIGHTS` alsnog: hetzelfde probleem, alleen per ongeluk. Daarom
  telt de browsercontrole de *zichtbare* lampen en niet de arraylengte.
- **Het licht in de shader van het vuur-blok bakken (emissive).** Dat is wat er
  al was: het blok licht op, de grond eromheen niet. Precies het probleem dat
  #30 beschrijft.
- **`setFires` laten bepalen door de klok van de renderer.** De positie en de
  resttijd komen uit de sim; alleen de flikkering is van de renderer. Anders
  zouden twee clients een vuur op een verschillende plek kunnen tekenen.
