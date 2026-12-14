import { niceName } from "./display";
/** Samuel's rule: children are always shown as "Baby <name>". Stored names stay plain. */
export function baby(full?: string | null): string {
  const n = niceName(full);
  if (!n) return "Baby";
  return /^baby\s/i.test(n) ? n : `Baby ${n}`;
}
/** "Darasimi Obaoye" → "Baby Darasimi". */
export function babyFirst(full?: string | null): string {
  const n = niceName(full).replace(/^baby\s+/i, "");
  return baby(n.split(/\s+/)[0]);
}
