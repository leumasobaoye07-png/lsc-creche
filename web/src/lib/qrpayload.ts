// QR content shown by a guardian and scanned at the door.
// Holds no secret beyond the 30-second code itself.
export interface PickupQr { a: string; c: string; k: string }

const PREFIX = "LSC1:";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function encodeQr(p: PickupQr): string {
  return `${PREFIX}${p.a}:${p.c}:${p.k}`;
}

export function decodeQr(s: string): PickupQr | null {
  if (!s.startsWith(PREFIX)) return null;
  const [a, c, k] = s.slice(PREFIX.length).split(":");
  if (!UUID.test(a ?? "") || !UUID.test(c ?? "") || !/^\d{6}$/.test(k ?? "")) return null;
  return { a: a.toLowerCase(), c: c.toLowerCase(), k };
}
