/** Display-only helpers. Stored data is never changed. */

const EMPTY_NOTE = /^(none|nil|nill|no|non|nothing|n\/?a|not applicable|null|-+|\.+|0)\.?$/i;

/** Real allergy/medical text, or null for "None", "NIL", "N/A", "-", blank. */
export function note(t?: string | null): string | null {
  const s = (t ?? "").trim();
  return s && !EMPTY_NOTE.test(s) ? s : null;
}

/** "OBAOYE DARASIMI MENORAH" → "Obaoye Darasimi Menorah"; "THE OBAOYEs" → "The Obaoyes".
 *  Only names typed mostly in capitals change; normal-case names stay exactly as typed. */
export function niceName(t?: string | null): string {
  const s = (t ?? "").trim().replace(/\s+/g, " ");
  if (!s) return "";
  const letters = s.replace(/[^A-Za-z]/g, "");
  const upper = s.replace(/[^A-Z]/g, "").length;
  if (letters.length < 3 || upper / letters.length < 0.6) return s;
  return s.toLowerCase().replace(/(^|[\s\-'’])([a-z])/g, (_, p, c) => p + c.toUpperCase());
}
