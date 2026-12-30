// ADR-0010 offline oracle. No socket, bearer or authority issuance. Integer
// milliseconds on a simulated primary timeline, never an application clock.
export type Proof = Readonly<{
  binding: string;
  sequence: number;
  validated: number;
  until: number;
}>;
type Clock = { now: number; uncertainty: number; continuous: boolean };
type Packet = { at: number; bytes: number; kind: "audio" | "video" | "repair" };
const natural = (n: number) => Number.isSafeInteger(n) && n >= 0;

// Synthetic single-use rendezvous. Callers supply labels, never credentials.
export function invitation(binding: string, issued: number, limit: number) {
  let used = false;
  return (peer: string, opened: number, now: number, consent: boolean) => {
    if (
      used ||
      !binding ||
      binding !== peer ||
      !consent ||
      ![issued, limit, opened, now].every(natural) ||
      opened < issued ||
      now < opened ||
      now >= Math.min(issued + 30000, opened + 3000, limit)
    )
      return false;
    used = true;
    return true;
  };
}

// One direction of an already bound route. Retire the generation if the
// trusted clock fails. A renewal cannot revive a stopped or expired path.
export class ShadowPath {
  private last = 0;
  private sequence = 0;
  private deadline = 0;
  private validated = 0;
  private stopped = false;
  private readonly binding: string;
  private readonly queue: Packet[] = [];
  private bytes = 0;

  constructor(proof: Proof, clock: Clock) {
    this.binding = proof.binding;
    if (!this.renew(proof, clock)) this.stop();
  }

  get pending() {
    return this.queue.length;
  }
  stop() {
    this.stopped = true;
    this.bytes = 0;
    this.queue.length = 0;
    return false;
  }

  private current(c: Clock) {
    if (
      this.stopped ||
      !c.continuous ||
      !natural(c.now) ||
      !natural(c.uncertainty) ||
      c.uncertainty > 250 ||
      c.now < this.last ||
      (this.sequence > 0 && c.now + c.uncertainty >= this.deadline)
    )
      return this.stop();
    this.last = c.now;
    return true;
  }

  renew(p: Proof, c: Clock) {
    if (
      !this.current(c) ||
      !p.binding ||
      p.binding !== this.binding ||
      !natural(p.sequence) ||
      p.sequence <= this.sequence ||
      !natural(p.validated) ||
      p.validated < this.validated ||
      p.validated > c.now + c.uncertainty ||
      !natural(p.until)
    )
      return false;
    this.deadline = Math.min(p.validated + 10000, p.until);
    this.sequence = p.sequence;
    this.validated = p.validated;
    return this.current(c);
  }

  private fits(c: Clock, tail: number) {
    if (!this.current(c) || !natural(tail)) return this.stop();
    return c.now + c.uncertainty + tail < this.deadline || this.stop();
  }

  enqueue(kind: Packet["kind"], bytes: number, c: Clock, tail: number) {
    if (
      !this.fits(c, tail) ||
      !natural(bytes) ||
      !bytes ||
      bytes + this.bytes > 256 * 1024 ||
      this.queue.length >= 64
    )
      return false;
    this.queue.push({ at: c.now, kind, bytes });
    this.bytes += bytes;
    return true;
  }

  dequeue(c: Clock, tail: number) {
    if (!this.fits(c, tail)) return false;
    const item = this.queue.shift();
    if (!item) return false;
    this.bytes -= item.bytes;
    return c.now - item.at <= (item.kind === "audio" ? 120 : 80);
  }
}
