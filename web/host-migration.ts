// Hostwissel (#101) voor dezelfde-browser-kamer.
//
// De host is de enige die de sim draait. Valt die tab weg, dan houdt elke gast
// zijn laatste volledige wereldstaat al binnen (de gast-sim is bijgewerkt met de
// snapshots). De laagste gast-slot neemt over en kondigt dat op de kamer aan;
// de andere gasten verbinden opnieuw met hun oude slot, zodat hun lichaam en
// voortgang in de wereldstaat blijven staan.
//
// De verkiezing moet op elke gast hetzelfde uitkomen: de lijst slots komt uit de
// gedeelde wereldstaat, dus sorteren en het laagste gastslot nemen is genoeg.
//
// Twee kanalen: de transporten praten via `wom:<kamer>` met enveloppen die een
// `to`-veld hebben; de besturing hier praat op hetzelfde kanaal met een `kind`,
// dat de transportluisteraars negeren. Zo is er geen tweede kanaalnaam nodig en
// kan een gast niet per ongeluk een transportframe als besturing lezen.

export const TAKEOVER_KIND = 'wom:hostwissel';
/** Hoe lang een gast zonder snapshot wacht voordat hij de host als weg ziet. */
export const HOST_LOST_MS = 2000;

interface TakeoverMessage {
  kind: string;
  room: string;
  from: number;
}

/**
 * De gast die de host wordt: het laagste gastslot (1 en hoger) in de wereld.
 * Slot 0 is de oude host; dat lichaam doet niet meer mee.
 */
export function electHost(slots: readonly number[], mySlot: number): boolean {
  const guests = slots.filter((slot) => slot >= 1).sort((a, b) => a - b);
  return guests.length > 0 && guests[0] === mySlot;
}

/** Luister op de kamer naar een overname. Geeft de opruimfunctie terug. */
export function watchTakeover(room: string, onTakeover: (from: number) => void): () => void {
  const channel = new BroadcastChannel(`wom:${room}`);
  const listener = (event: MessageEvent<Partial<TakeoverMessage> | null>): void => {
    const data = event.data;
    if (!data || data.kind !== TAKEOVER_KIND || data.room !== room) return;
    if (typeof data.from !== 'number') return;
    onTakeover(data.from);
  };
  channel.addEventListener('message', listener);
  return () => {
    channel.removeEventListener('message', listener);
    channel.close();
  };
}

/** Kondig als nieuwe host aan dat deze slot de kamer overneemt. */
export function announceTakeover(room: string, from: number): void {
  const channel = new BroadcastChannel(`wom:${room}`);
  const message: TakeoverMessage = { kind: TAKEOVER_KIND, room, from };
  channel.postMessage(message);
  // Niet meteen sluiten: Chrome kan een net geplaatst bericht dan weggooien.
  setTimeout(() => channel.close(), 200);
}

