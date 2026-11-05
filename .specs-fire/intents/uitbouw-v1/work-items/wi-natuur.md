# Work item: natuur uitbouwen (#71–#74)

> Epic #79 · mode: confirm · raakt `STATE_VERSION`/`PROTO_VERSION`

## Doel

De natuur krijgt hoogte, een voedselketen en gevaar: vliegende dieren, jagen,
aanvallen en bomen die groeien.

## Acceptatie

- **#71 vliegende dieren**: `AnimalState.y` (nieuw veld) en een vogel die opstijgt,
  cirkelt en landt; y reist mee in delta en save; gast ziet dezelfde hoogte.
- **#72 jagen en vlees**: roofdier jaagt op prooien; een prooi verdwijnt en levert
  vlees (`PlayerState.meat`) dat de speler eet; determinisme; gast ziet het.
- **#73 agressieve soorten**: een dier valt de speler aan binnen een straal, doet
  schade en stopt als de speler vlucht of buiten bereik komt; de speler kan
  terugvechten met de bijl; HUD waarschuwt.
- **#74 bomen en planten**: bomen als wereldstaat met houtopbrengst; een zaailing
  planten en laten groeien; gast ziet hetzelfde.

Elke state-uitbreiding: `STATE_VERSION` + `PROTO_VERSION` omhoog met migratie.

## Buiten scope

- Vleugel-animatie, formaties, koken/bederf, soorten bomen, bladeren-animatie,
  een gevechtssysteem met blokkeren en combo's.

## Notities

- De utility-AI blijft dezelfde vorm: scoren per actie, deterministisch, met een
  test per nieuwe actie.
- #71 eerst: #72/#73 kunnen een dier met hoogte nodig hebben.
