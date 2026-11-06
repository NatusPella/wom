# Intent: GDE-praktijken overnemen

> Epic: #103 · Werkitems: #97–#102 · Vertakt van `main` na v1.0.0.

## Doel

Vijf praktijken uit GDE Groningen overnemen die daar bewezen zijn: één
toestemmingsscherm, een eerste-startvraag, adaptieve zichtafstand, gespreid
meshen, hostwissel en release-discipline. Zonder broker, accounts of publicatie;
wom blijft host-authoritative met kamercodes.

## Waarom

GDE Groningen is verder in Samen spelen en releasehygiëne. De eigenaar koos deze
vijf uit een voorstel; de rest (openbare sessielijst, broker, automatisch
zoeken) valt bewust af omdat het wom's privacy-uitgangspunten zou raken.

## Volgorde en afhankelijkheden

1. **#97 toestemming eerst**: de eerste-startvraag (#98) deelt dezelfde uitleg
   en mag niet twee keer vragen.
2. **#98 eerste start** daarna: één vraag bij de eerste start, onthouden en
   wijzigbaar in het menu.
3. **#99 adaptieve zichtafstand** en **#100 gespreid meshen** zijn onafhankelijk
   van elkaar en van #97/#98; wel na elkaar doen zodat de metingen vergelijkbaar
   zijn (eerst afstand, dan meshen).
4. **#101 hostwissel** is het grootste item en raakt de kernel: na de
   prestatie-items, zodat de wereld niet intussen verandert.
5. **#102 changelog en releasechecklist** sluit af: het vangt alle wijzigingen
   van deze epic in één versie.

## Succescriteria

- Per werkitem een eigen branch, tests, docs, stand-comment en merge na groene CI.
- `npm run check`, `npm run test`, `npm run build:web` en de browsercontrole
  groen; drie opeenvolgende browserruns als eindverificatie.
- De speelbare testversie (8123) en de dedicated server (8124) blijven werken.
- Geen tag, release of publicatie zonder expliciet akkoord van de eigenaar.

## Samen spelen per functie

| functie | van de wereld? | gast | voortgang | test |
|---|---|---|---|---|
| toestemming (#97) | nee | dezelfde vraag | n.v.t. | browser |
| eerste start (#98) | nee | dezelfde uitleg | n.v.t. | browser |
| zichtafstand (#99) | nee | eigen beeld | n.v.t. | meting + browser |
| gespreid meshen (#100) | nee | eigen beeld | n.v.t. | meting + browser |
| hostwissel (#101) | ja | neemt over | nieuwe host | end-to-end + browser |
| changelog (#102) | nee | noemt het | n.v.t. | docs |

## Buiten scope

- Broker, openbare sessielijst, automatisch sessies zoeken.
- Accounts, matchmaking, publicatie.
- Hostwissel over handmatige P2P-codes in deze ronde.
