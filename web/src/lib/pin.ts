// Local app PIN. Gates the pickup code on this device. PBKDF2 hash only, never the PIN.
const KEY = "lsc.pin.v1";
const LOCK_MS = 2 * 60 * 1000;   // re-lock after 2 min in background
let unlockedAt = 0;

async function derive(pin: string, salt: Uint8Array): Promise<string> {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: salt as BufferSource, iterations: 150_000, hash: "SHA-256" }, base, 256);
  return btoa(String.fromCharCode(...new Uint8Array(bits)));
}

export function hasPin(userId: string): boolean {
  return !!localStorage.getItem(`${KEY}.${userId}`);
}

export async function setPin(userId: string, pin: string): Promise<void> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(pin, salt);
  localStorage.setItem(`${KEY}.${userId}`, JSON.stringify({ s: btoa(String.fromCharCode(...salt)), h: hash, f: 0 }));
  unlockedAt = Date.now();
}

/** Returns "ok" | "bad" | "wiped" (after 5 wrong tries the PIN is wiped and the user must sign in again). */
export async function checkPin(userId: string, pin: string): Promise<"ok" | "bad" | "wiped"> {
  const raw = localStorage.getItem(`${KEY}.${userId}`);
  if (!raw) return "wiped";
  const rec = JSON.parse(raw) as { s: string; h: string; f: number };
  const salt = Uint8Array.from(atob(rec.s), (c) => c.charCodeAt(0));
  if ((await derive(pin, salt)) === rec.h) {
    rec.f = 0; localStorage.setItem(`${KEY}.${userId}`, JSON.stringify(rec));
    unlockedAt = Date.now();
    return "ok";
  }
  rec.f += 1;
  if (rec.f >= 5) { localStorage.removeItem(`${KEY}.${userId}`); return "wiped"; }
  localStorage.setItem(`${KEY}.${userId}`, JSON.stringify(rec));
  return "bad";
}

export function isUnlocked(): boolean {
  return unlockedAt > 0 && Date.now() - unlockedAt < LOCK_MS;
}
export function touch(): void { if (unlockedAt) unlockedAt = Date.now(); }
export function lock(): void { unlockedAt = 0; }
export function clearPin(userId: string): void { localStorage.removeItem(`${KEY}.${userId}`); lock(); }

if (typeof document !== "undefined") {
  let hiddenAt = 0;
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) hiddenAt = Date.now();
    else if (hiddenAt && Date.now() - hiddenAt > LOCK_MS) lock();
  });
}
