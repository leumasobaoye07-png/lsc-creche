import { useEffect, useState } from "react";

export interface Hold { confirmed_at: string; hold_until: string; approved_at: string | null; stopped_at: string | null; now?: string }

/** Seconds left on a pickup hold, corrected for phone clock drift using the server's `now`. */
export function useHoldLeft(hold: Hold | null | undefined): number {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (!hold) { setLeft(0); return; }
    const skew = hold.now ? new Date(hold.now).getTime() - Date.now() : 0;
    const until = new Date(hold.hold_until).getTime();
    const tick = () => setLeft(Math.max(0, Math.ceil((until - (Date.now() + skew)) / 1000)));
    tick();
    const t = setInterval(tick, 500);
    return () => clearInterval(t);
  }, [hold?.hold_until, hold?.now]);
  return left;
}

export const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
