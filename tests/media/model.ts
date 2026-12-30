// Development worksheet only. Never used for admission or claims about measured media.
export function cohort(rooms: 1 | 2 | 3) {
  const attendees = 100 * rooms;
  return {
    attendees,
    waitExcess: Math.max(0, attendees - 160),
    watches: attendees / 6,
    quietReads: attendees / 3,
    leases: attendees / 4,
    batched: attendees / 20,
    moderation: 5 * (1 + 2 * 100) * rooms,
    oneWake: (5 + 2 * 100) * rooms,
    stormWithResume: (attendees / 5) * 6,
  };
}

// Typical continuous layers. Decimal units. Provider rates must be supplied
// separately. Count each billed interface once, even on relayed calls.
export function typical(n: number) {
  if (!Number.isInteger(n) || n < 2 || n > 100) throw new RangeError("participants");
  const copies = 2 * (n - 1),
    video = 1200 + 150 * (Math.min(4, n - 1) - 1);
  const pi = 100 + (n * 1750) / 8,
    po = 50 * copies + (n * video) / 8;
  const input = (1.15 * (48 + n * 1750 + 0.8 * pi)) / 1000;
  const output = (1.15 * (24 * copies + n * video + 0.8 * po)) / 1000;
  const events = 1.15 * (pi + po);
  return {
    n,
    input,
    output,
    events,
    sfuGB: output * 0.3,
    relayGB: ((1.06 * Math.ceil(n / 5)) / n) * (input + output) * 0.3,
    mbPerMinute: (output * 60) / 8 / n,
  };
}

export const cells = {
  A: [12000, 25000],
  B: [3000, 5000],
  C: [320, 550],
  D: [64, 96],
  Eup: [180, 6000],
  Edown: [6000, 250],
  F: [2000, 3000],
} as const;
