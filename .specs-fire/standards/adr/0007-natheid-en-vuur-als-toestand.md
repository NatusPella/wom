# ADR 0007 - Natheid en vuur zijn toestand, en de input krijgt een staartbyte

Status: voorgesteld - Datum: 2026-11-01

## Context

Issues #27 (natte kleren) en #28 (vuur maken) voegen twee dingen toe die een
speler voelt: je wordt nat in de regen en droogt op aan een vuur. Allebei raken
ze de bytevorm van de wereld, en dat is een beslissing die je maar één keer
goed kunt nemen: een save of een snapshot die een oudere build niet meer leest,
is een wereld die iemand kwijt is.

Drie vragen kwamen tegelijk op:

1. Is natheid toestand of presentatie? Natte *grond* is presentatie (ADR 0005),
   dus de verleiding is om natte kleren dezelfde behandeling te geven.
2. Waar woont een vuur? Het is duidelijk iets in de wereld, maar het is ook
   "maar een effect" en de renderlaag heeft er al een plek voor.
3. De `FIRE`-toets is de negende knop. Het inputframe was vijf bytes: één
   buttons-byte, yaw en pitch. Er is geen bit meer vrij.

## Besluit

**1. Natheid is toestand (`PlayerState.wetness`, 0..1000).** Niet omdat het
mooi is, maar omdat de host hem simuleert: een gast moet even nat zijn als de
host zegt, anders wordt dezelfde regen twee verschillende spellen. Natte grond
mag lokaal afwijken (die droogt op de klok van de renderer); natte kleren niet,
want daar hangen honger en uiteindelijk leven aan.

**2. Een vuur is toestand (`FireState`: id, x, z, resterende brandduur).** Het
staat ergens en brandt een tijdje; een gast moet hetzelfde vuur op dezelfde plek
met dezelfde resttijd zien. De renderlaag tekent het en weet verder niets: geen
seizoen, geen warmte, geen regel. Dat is dezelfde grens als bij dieren en
struiken, en dezelfde als in ADR 0005 - alleen valt het vuur aan de
toestand-kant omdat het de wereld verandert (het droogt een speler).

**3. `STATE_VERSION` en `SAVE_VERSION` gaan naar 3, en daarna naar 4.** De lezer
is "aanwezig sinds versie N" per veld, niet één tak per versie: `readPlayer`
leest `wetness` en `wood` alleen vanaf v3, en een v1- of v2-save krijgt "droog,
geen hout, geen vuren" - wat voor die wereld de waarheid is. Vuren staan achter
dezelfde poort, want een ouder bestand heeft ze niet. De sprong naar v4 komt uit
#29: de telling en het id van een vuur waren één byte, en 256 brandende vuren
liepen om naar 0, waarna de lezer de vuur-bytes als terrein opat. Beide zijn
sinds v4 twee bytes; v1, v2 en v3 blijven leesbaar.

**4. Het inputframe krijgt één byte erbij, aan het eind.** De eerste vijf bytes
blijven exact waar ze waren (`buttons & 0xff`, yaw, pitch); de `FIRE`-bit reist
in een zesde byte. `decodeInput` leest die byte als hij er is en anders 0.

## Waarom

- **Aan het eind toevoegen, niet invoegen.** Een oudere gast stuurt vijf bytes;
  die leest dezelfde knoppen en kijkrichting als altijd en zet de vuur-bit nooit.
  Een nieuwere host begrijpt hem dus zonder protocolversie. Zou de bit in het
  midden staan, dan verschoof yaw en liep elke oude gast scheef.
- **De bitwaarde 256, niet een hergebruikte bestaande bit.** `RAISE` en `LOWER`
  zijn al bezet door de grond-gereedschappen; een knop stelen om een vuur aan te
  steken zou een bestaande handeling breken.
- **Drogen aan een vuur is een sim-regel, geen renderertruc.** De speler wordt
  niet sneller droog omdat er iets oranje in beeld staat, maar omdat
  `nearestBurning` hem binnen `FIRE_WARMTH_CM` vindt. Daarmee is "droog worden"
  deterministisch en kan een gast hetzelfde meemaken.
- **Een vuur dooft in de sim.** `remainingMs` telt af per stap en een gedoofd
  vuur verdwijnt uit de lijst. De renderer hoeft dus nooit "is dit nog een
  vuur?" te vragen, en er kan geen rook zonder oorzaak blijven staan.

## Afgewezen alternatieven

- **Natheid als presentatie, zoals natte grond.** Dan zou de gast zijn eigen natheid
  berekenen en de host de zijne; bij een late join of een gemiste snapshot lopen
  ze uiteen, en de honger van de gast zou van zijn eigen plassen afhangen.
- **Het vuur alleen in de renderlaag.** Dan bestaat het niet in de snapshot, ziet
  een gast het niet, en is "droog worden" niet meer dan een lokaal beeld.
- **Een nieuwe `MsgType` voor vuur of natheid.** Nergens voor nodig: ze passen in
  de bestaande snapshot en save. Een extra berichtsoort is een tweede pad dat
  uit de pas kan lopen.
- **De negende knop in de buttons-byte proppen door `USE` te hergebruiken.**
  Hout sprokkelen en een vuur aansteken zijn twee handelingen met verschillende
  gevolgen; één knop zou "eet de struik" en "verbrand je hout" door elkaar halen.
