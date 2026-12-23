const APP = "https://lsc-creche.vercel.app";

/** WhatsApp link that sends a sign-in code. The app link decides parent or staff sign-up, so it must match the person. */
export function signinLink(phone: string, code: string, to: "parent" | "staff"): string {
  const url = to === "staff" ? `${APP}/staff` : APP;
  return `https://wa.me/${phone}?text=${encodeURIComponent(
    `Your Emerging Seed Creche sign-in code is ${code}. It works once and expires in 10 minutes. Open ${url} and enter it with this number. Never share it.`)}`;
}
