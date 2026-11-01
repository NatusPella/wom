// Tests for session.ts (HostSession + GuestSession). Run: node net/session_test.ts
import { createLink } from './memtransport.ts';
import { HostSession, GuestSession } from './session.ts';
import type { Sim } from '../contracts/sim.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

// Stub Sim: count += 1 per step, += input[0] per input.
class CounterSim implements Sim {
  seed = 7;
  count = 0;
  applyInput(_slot: number, input: Uint8Array): void { this.count += input[0] || 0; }
  step(_dt: number): void { this.count += 1; }
  snapshot(): Uint8Array { return new Uint8Array([this.count & 0xff]); }
  serialize(): Uint8Array { return new Uint8Array([this.count & 0xff]); }
  deserialize(bytes: Uint8Array): void { this.count = bytes[0] || 0; }
}

function drive(host: HostSession, guest: GuestSession, link: ReturnType<typeof createLink>, seconds: number) {
  const steps = Math.round(seconds / 0.01);
  for (let i = 0; i < steps; i++) {
    host.tick(0.01);
    guest.tick(0.01);
    link.advance(0.01);
  }
}

// 1. handshake + slot
{
  const link = createLink();
  const host = new HostSession(new CounterSim());
  host.accept(link.a);
  const guest = new GuestSession(link.b);
  drive(host, guest, link, 1);
  check(guest.assignedSlot === 1, `slot 1 toegekend (${guest.assignedSlot})`);
  check(guest.status === 'active', 'guest is active na handshake');
}

// 2. input wordt toegepast + snapshot ontvangen
{
  const link = createLink();
  const sim = new CounterSim();
  const host = new HostSession(sim);
  host.accept(link.a);
  const guest = new GuestSession(link.b);
  guest.setInput(new Uint8Array([5]));
  drive(host, guest, link, 2);
  check(sim.count > 100, `input toegepast (sim.count = ${sim.count})`);
  check(guest.snapshot !== null, 'snapshot ontvangen');
}

// 3. rebind met token: drop + reconnect -> zelfde slot
{
  const link = createLink();
  const sim = new CounterSim();
  const host = new HostSession(sim);
  host.accept(link.a);
  const guest = new GuestSession(link.b);
  drive(host, guest, link, 1);
  const slot = guest.assignedSlot;
  check(slot === 1, 'initiële slot 1');

  // drop de verbinding
  link.cut();
  for (let i = 0; i < 600; i++) { host.tick(0.01); guest.tick(0.01); }
  check(guest.status === 'lost', 'guest lost na drop');
  check(host.guestCount === 1, 'host houdt slot gereserveerd na drop');

  // reconnect met een nieuwe link + zelfde token
  const link2 = createLink();
  host.accept(link2.a);
  const guest2 = new GuestSession(link2.b, Math.random, guest.sessionToken);
  drive(host, guest2, link2, 1);
  check(guest2.assignedSlot === slot, `rebind krijgt zelfde slot ${slot} (${guest2.assignedSlot})`);
  check(guest2.status === 'active', 'rebind is weer active');
  check(host.guestCount === 1, 'nog steeds één gast (geen duplicaat)');
}

// 4. kicken: de gast krijgt 'kicked' en blijft niet herverbinden
{
  const link = createLink();
  const host = new HostSession(new CounterSim());
  host.accept(link.a);
  const guest = new GuestSession(link.b);
  drive(host, guest, link, 1);
  const slot = guest.assignedSlot;
  check(slot === 1, 'gast zit op slot 1 voor de kick');
  check(host.guestSlots.join(',') === '1', `host ziet de gast (${host.guestSlots.join(',')})`);

  const ok = host.kick(slot);
  drive(host, guest, link, 0.5);

  check(ok, 'kick geeft true voor een bestaande gast');
  check(guest.status === 'kicked', `gast weet dat hij is verwijderd (${guest.status})`);
  check(!guest.ready, 'een gekickte gast rendert niet door');
  check(host.guestCount === 0, 'host heeft de gast kwijt');
  check(host.guestSlots.length === 0, 'host ziet geen gasten meer');
  check(!host.kick(slot), 'twee keer kicken van dezelfde slot doet niets');

  // De gekickte gast blijft niet hangen in HELLO-retries: er komt geen verkeer
  // meer aan, ook niet na ruim de retry-tijd.
  let frames = 0;
  const spy = link.b;
  const original = spy.send.bind(spy);
  spy.send = (b: Uint8Array) => { frames++; return original(b); };
  for (let i = 0; i < 300; i++) { host.tick(0.01); guest.tick(0.01); link.advance(0.01); }
  check(frames === 0, `gekickte gast stuurt niets meer (${frames} frames in 3 s)`);
  check(guest.status === 'kicked', 'kicked is een eindtoestand, ook na 3 s');
}

// 5. een gekickt token komt er niet meer in, ook niet met een nieuwe link
{
  const link = createLink();
  const host = new HostSession(new CounterSim());
  host.accept(link.a);
  const guest = new GuestSession(link.b);
  drive(host, guest, link, 1);
  const token = guest.sessionToken;
  host.kick(guest.assignedSlot);

  const link2 = createLink();
  host.accept(link2.a);
  const again = new GuestSession(link2.b, Math.random, token);
  for (let i = 0; i < 300; i++) { host.tick(0.01); again.tick(0.01); link2.advance(0.01); }
  check(again.assignedSlot < 0, `zelfde token na kick krijgt geen slot (${again.assignedSlot})`);
  check(host.guestCount === 0, 'de host heeft hem niet stiekem weer toegelaten');
  check(again.status !== 'active', `en is niet actief (${again.status})`);

  // Een andere gast komt er gewoon in: kicken is gericht, geen kamer-sluiting.
  const link3 = createLink();
  host.accept(link3.a);
  const other = new GuestSession(link3.b);
  for (let i = 0; i < 200; i++) { host.tick(0.01); other.tick(0.01); link3.advance(0.01); }
  check(other.status === 'active', `een andere gast komt er wel in (${other.status})`);
  check(host.guestCount === 1, 'de kamer speelt door na een kick');
}

// 6. de gast die gekickt wordt ziet geen valse 'lost'
{
  const link = createLink();
  const host = new HostSession(new CounterSim());
  host.accept(link.a);
  const guest = new GuestSession(link.b);
  drive(host, guest, link, 1);
  host.kick(guest.assignedSlot);
  drive(host, guest, link, 0.2);
  check(guest.status === 'kicked', 'de BYE komt aan als een verwijdering');
  // Daarna acht seconden stilte: 'lost' is voor wegvallen, niet voor weggestuurd.
  for (let i = 0; i < 800; i++) { guest.tick(0.01); }
  check(guest.status === 'kicked', 'na 8 s stilte nog steeds kicked, niet lost');
}

console.log(failures === 0 ? 'ALLE TESTS OK' : `${failures} TEST(S) GEFAALD`);
process.exit(failures === 0 ? 0 : 1);
