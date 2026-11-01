# ADR 0005 — Weer-effecten horen in de renderlaag, niet in de sim

Status: aangenomen · Datum: 2026-10-30

## Context

`game/weather.ts` (ADR 0003) levert het weer als een pure functie van
`(seed, tick)`: seizoen, temperatuur, licht, regen. Wat er niet is, is iets dat
een speler ziet. Tot nu toe bestaat "regen" uit een regel in de HUD en een
`wet`-vlag die een overlay aanzet.

Deeltjes zijn de eerste toevoeging aan dit spel die **niets verandert**. Ze
verplaatsen geen speler, kosten geen dorst, en geen enkele regel in de sim hangt
ervan af of ze er zijn. Toch is de verleiding groot om ze in `game/sim.ts` te
zetten: daar staat de tick, daar staan de dieren, en daar kan "regen" één lijst
met druppels zijn.

Drie bestaande regels staan dat in de weg:

1. `contracts/sim.ts` eist een **headless, deterministische** `Sim`: geen DOM,
   geen THREE, geen klok. Een deeltjessysteem heeft alle drie nodig.
2. `engine/agnostic_test.ts` verbiedt de engine elke kennis van deze wereld.
3. Elke byte in `serialize()`/`snapshot()` moet worden gerechtvaardigd: de
   determinisme-tests vergelijken bit voor bit. Duizenden druppelposities in de
   snapshot zouden de join duurder maken voor informatie die iedereen zelf kan
   uitrekenen.

## Besluit

Weer-effecten leven in de **renderlaag**, in `web/render-three.ts`, achter de
bestaande `setSky(sky: SkyState)`-poort.

`SkyState` wordt uitgebreid met wat de renderer nodig heeft om het *weer* te
tekenen zonder de sim te kennen:

```ts
export interface SkyState {
  light: number;
  gloom: number;
  /** 0 droog .. 1 kletsnat: een waarde, geen vlag, zodat de grond kan drogen. */
  wetness: number;
  /** What is falling: none, rain or snow. Presentation, not game state. */
  precipitation: 'geen' | 'regen' | 'sneeuw';
  /** 0..1, from the weather model; the renderer scales particle count by it. */
  intensity: number;
  /** Hemelkleur van dit moment, door de wereld berekend uit (seed, tick). */
  sky: [number, number, number];
  /** Eenheidsvector naar de zon; de wereld leidt hem uit het uur af. */
  sunDirection: { x: number; y: number; z: number };
  /** Kleur van het zonlicht op dit uur. */
  sunColour: [number, number, number];
  /** 0..1, hoe sterk de zonnelamp staat; nul in de nacht (#22). */
  sunStrength: number;
}
```

`wet` was een vlag en dat was een fout: een vlag kan niet drogen, dus de grond
sprong en niemand zag regen op de grond zelf. `wetness` is een presentatiewaarde
met een geheugen (`web/wet-ground.ts`, #16): hij loopt in ongeveer een seconde
vol en droogt in ongeveer zes seconden op. Hij wordt **nergens** opgeslagen of
verzonden; een gast die later binnenkomt begint gewoon droog en ziet de bui
boven zich.

Hetzelfde geldt voor de zon (#17): `sky`, `sunDirection` en `sunColour` komen
uit `game/sun.ts`, een pure functie van het weer dat de sim al afleidde. De
renderer rekent niets uit en kent geen seizoen, geen uur en geen `WeatherKind`;
hij plaatst de lamp waar de wereld zegt en kopieert de kleur. Dat is dezelfde
grens als bij de deeltjes, maar nu ook voor licht.

Ook de *sterkte* van de lamp komt van de wereld (#22). De renderer leidde die
eerst zelf af uit `light`, en dat ging mis: `light` heeft een bodem van 0.2 zodat
de nacht leesbaar blijft, dus de lamp stond op 62% op het moment dat de
zonsrichting van west naar oost klapte. Nu zegt `sunStrength` het, en is de lamp
uit voordat de richting die sprong maakt. De les is dezelfde als bij `wet`: een
waarde die de renderer zelf uit een andere waarde raadt, gaat vroeg of laat iets
anders beweren dan de wereld.

De renderer houdt zijn eigen deeltjesbuffer bij, advecteert die met een vaste
snelheid en laat hem met de camera meebewegen. De posities zijn *niet*
deterministisch bedoeld en worden nergens opgeslagen.

De enige brug van het weer naar de spelregels blijft wat hij al was: de
behoeftesnelheden in `game/sim.ts`, die uit `weatherAt` komen. Die zijn
spelregel, niet presentatie, en krijgen daarom een eigen determinisme-test
(werkitem #18) — niet een plek in de renderlaag.

## Waarom

- **De sim blijft headless en bit-identiek.** Er komt geen veld bij in
  `WorldState`, geen byte over de lijn, en de bestaande determinisme-tests
  blijven gelden zonder aanpassing.
- **De engine blijft wereld-agnostisch.** Deeltjes zijn niet "de wereld", dus ze
  horen niet in `engine/`. De renderer is de enige laag die mag weten dat regen
  uit streepjes bestaat.
- **Goedkoop en onschadelijk.** Een deeltje dat verkeerd staat, is een cosmetisch
  probleem; een spelregel die verkeerd staat, is een bug tussen host en gast.
  Die twee mogen niet in hetzelfde bestand wonen.
- **Eén bron van waarheid blijft over.** Of het regent komt nog steeds uit
  `weatherAt(seed, tick)`; de renderer rekent niets zelf uit en kan dus nooit
  iets anders beweren dan de HUD.

## Afgewezen alternatieven

- **Deeltjes in `game/sim.ts`, in `WorldState`**: dan moeten duizenden posities
  in `serialize` en in elke snapshot, en wordt de join duurder en de drift
  groter voor informatie die niemand kan beïnvloeden. Breekt bovendien de eis
  "geen THREE, geen DOM" uit `contracts/sim.ts`. Afgewezen.
- **Deeltjes in `engine/`**: de engine mag deze wereld niet kennen, en "regen"
  is wereld. Het zou `engine/agnostic_test.ts` moeten uitzonderen, en een
  uitzondering op die regel is het begin van het einde ervan. Afgewezen.
- **Een los `web/weather-effects.ts` dat zelf een `THREE.Scene` opbouwt**: een
  tweede plek die aan de renderer hangt, met een eigen levensduur en eigen
  opruiming, voor één effect. `render-three.ts` is al "de ene plek die de GPU
  aanraakt"; die eigenschap is meer waard dan de paar regels die dit scheelt.
  Afgewezen.
- **Deeltjes als post-processing-shader**: mooier, maar het vraagt een
  render-target en een tweede pass, en dat is een kwaliteitsbeslissing die pas
  past als de basis werkt. Uitgesteld, niet afgewezen.
