# Intent: rijke wereld en UI

> Epic: #119 · Werkitems: #115 UI-fundament, #116 wereldprompts, #117 wereldvulling,
> #118 eindeloze wereld · Vertakt van `main` na v1.0.0 + epic #103.

## Doel

wom ziet er nu uit als een prototype: een platte HUD, één hintregel en een kale
wereld. Deze mijlpaal maakt er een spel van om naar te kijken en in te verdwalen,
met drie sporen die zoveel mogelijk parallel lopen:

1. **UI/UX-fundament** (#115) — warm-geschilderd ontworpen systeem voor HUD, menu
   en typografie, met de bestaande toegankelijkheid intact.
2. **Wereldprompts** (#116) — Watch-Dogs-2-achtige chips bij interactables, in de
   wereld verankerd, met primary/secondary en toetsenbord/gamepad/touch.
3. **Wereldvulling** (#117) — deterministische scatter (rotsen, gras, bloemen,
   riet, takken, paddenstoelen, bomenvariatie) en ambient leven.
4. **Eindeloze wereld** (#118) — procedurele chunks uit een seed met streaming,
   LOD en deltas, in plaats van één vaste heightmap van 192 × 192.

Wensen van de eigenaar: **warm en geschilderd**, **theoretisch eindeloos**, en de
drie sporen **in subagents**.

## Wat we van GDE Groningen overnemen

- `prompts.js`/`prompts.css`: world-anchored `dot → lijn → chip`, een accentkleur
  per soort, `dim` bij afstand, `flip` bij de schermrand, een gestaffelde entree en
  "leer door gebruik" (een hint die na een paar keer niet meer komt).
- `cityprops.js`: de wereld in **cellen** streamen en alle props van een cel in
  één statische mesh mergen, met een buil- en drop-radius; marktkramen alleen
  overdag. Dat is dezelfde vorm als onze chunk-streaming.
- `hud_panel`/`hudcards`/`uiscale`: HUD als panelen met CSS-variabelen en een
  schaalbaar UI-rooster.

Bewust niet overgenomen: GDE's OSM-wereld, auto's en missies. wom blijft een
survival-sandbox.

## Architectuur: eindeloze wereld (ADR 0013)

De wereld is straks `heightAt(ix, iz)` uit een seed, zonder globale hoogtemap.
Chunks worden rond de spelers gegenereerd en weer vrijgegeven; bewerkingen leven
als sparse deltas per cel. Save en Samen spelen dragen **seed + deltas + spelers**
in plaats van de hele kaart. Daarmee blijft de sim deterministisch en dezelfde op
host, gast en dedicated server, en is de wereld theoretisch eindeloos.

## Volgorde en afhankelijkheden

1. **#115 UI-fundament** eerst: prompts (#116) leven in hetzelfde systeem.
2. **#116 wereldprompts** daarna; raakt `web/` en de sim-leesfuncties.
3. **#117 wereldvulling** parallel aan #115/#116: puur nieuw bestand plus
   renderables in `game/world-game.ts`; geen sim-state.
4. **#118 eindeloze wereld** als laatste en grootste: raakt terrein, sim, save,
   net en de chunk-streaming; merge na #117 zodat er één conflict-ronde is.

Subagents werken op eigen werkbomen en branches; de Lead merget in deze volgorde,
lost conflicten op en draait de volledige suite en de browsercontrole.

## Succescriteria

- Per werkitem een eigen branch, tests, docs, stand-comment en merge na groene CI.
- `npm run check`, `npm run test`, `npm run build:web` en de browsercontrole
  groen; drie opeenvolgende browserruns als eindverificatie.
- De speelbare versie (8123) en de dedicated server (8124) blijven werken.
- Zichtbaar effect: de UI is één ontworpen geheel, de wereld heeft prompts en is
  gevuld, en de wereld is eindeloos met deltas die save en Samen spelen overleven.
- Geen tag, release of publicatie zonder akkoord van de eigenaar.

## Buiten scope

- Nieuwe spelmechanieken of verhaallijnen; dit is presentatie, wereld en terrein.
- GDE's stadsleven, voertuigen en missies.
- Publicatie of een nieuwe release.
