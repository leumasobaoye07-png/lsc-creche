import { supabase } from "./supabase";

/** Downscale to max 900px JPEG before upload (2G/3G friendly). */
export async function compress(file: File, max = 900): Promise<Blob> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("image encode failed"))), "image/jpeg", 0.82));
}

/** Upload into photos/<familyId>/<kind>-<uuid>.jpg. Returns storage path. */
export async function uploadPhoto(familyId: string, kind: string, file: File): Promise<string> {
  const path = `${familyId}/${kind}-${crypto.randomUUID()}.jpg`;
  const blob = await compress(file);
  const { error } = await supabase.storage.from("photos").upload(path, blob, { contentType: "image/jpeg", upsert: false });
  if (error) throw error;
  return path;
}

const cache = new Map<string, { url: string; exp: number }>();
export async function signedUrl(path: string | null | undefined): Promise<string | null> {
  if (!path) return null;
  const hit = cache.get(path);
  if (hit && hit.exp > Date.now()) return hit.url;
  const { data, error } = await supabase.storage.from("photos").createSignedUrl(path, 600);
  if (error || !data) return null;
  cache.set(path, { url: data.signedUrl, exp: Date.now() + 540_000 });
  return data.signedUrl;
}
