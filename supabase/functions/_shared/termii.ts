export async function sendTermiiSms(to: string, text: string): Promise<void> {
  const key = Deno.env.get("TERMII_API_KEY");
  const base = Deno.env.get("TERMII_BASE_URL");
  const from = Deno.env.get("TERMII_SENDER_ID");
  if (!key || !base || !from) throw new Error("Termii env not configured");
  const res = await fetch(`${base.replace(/\/$/, "")}/api/sms/send`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ api_key: key, to, from, sms: text, type: "plain", channel: "dnd" }),
    signal: AbortSignal.timeout(10_000),
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`termii ${res.status}: ${body.slice(0, 200)}`);
}
