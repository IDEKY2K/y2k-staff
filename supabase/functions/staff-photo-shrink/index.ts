// Shrinks staff photos in the employee-photos bucket to 400px JPEGs, so People loads fast and storage stays small.
// Each photo is rewritten in place (same path), so nothing else needs to change.
// Called with an x-hook header (checked against restock_hook_token). Body: {limit?: number, dry?: boolean}.
// A pg_cron job calls it regularly, so photos copied in full size from Zite get shrunk by themselves.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { Image } from "https://deno.land/x/imagescript@1.3.0/mod.ts";

const env = (k: string) => Deno.env.get(k) || "";
const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
const BUCKET = "employee-photos";
const MAX = 400;          // longest side, px
const SMALL = 120_000;    // bytes: anything at or under this is left alone

async function shrink(path: string) {
  // Supabase's own image resizing first (cheap); if the plan doesn't include it, resize here.
  let out: Uint8Array | null = null;
  const t = await db.storage.from(BUCKET).download(path, { transform: { width: MAX, height: MAX, resize: "contain", quality: 80 } });
  if (!t.error && t.data && t.data.size < SMALL * 4) out = new Uint8Array(await t.data.arrayBuffer());
  if (!out) {
    const d = await db.storage.from(BUCKET).download(path);
    if (d.error || !d.data) throw new Error(d.error?.message || "download failed");
    const img = await Image.decode(new Uint8Array(await d.data.arrayBuffer()));
    const k = Math.min(1, MAX / Math.max(img.width, img.height));
    if (k < 1) img.resize(Math.round(img.width * k), Math.round(img.height * k));
    out = await img.encodeJPEG(82);
  }
  const up = await db.storage.from(BUCKET).upload(path, out, { contentType: "image/jpeg", upsert: true });
  if (up.error) throw new Error(up.error.message);
  return out.length;
}

Deno.serve(async (req) => {
  const ok = await db.rpc("restock_hook_ok", { p_token: req.headers.get("x-hook") || "" });
  if (ok.error || ok.data !== true) return new Response("forbidden", { status: 403 });
  const body = await req.json().catch(() => ({}));
  const limit = Math.max(1, Math.min(10, Number(body.limit) || 3));
  const { data, error } = await db.rpc("staff_photos_to_shrink", { p_min: SMALL, p_limit: limit });
  if (error) return Response.json({ ok: false, error: error.message }, { status: 500 });
  const done: any[] = [];
  for (const r of data || []) {
    if (body.dry) { done.push({ path: r.name, before: r.size }); continue; }
    try { done.push({ path: r.name, before: r.size, after: await shrink(r.name) }); }
    catch (e) { done.push({ path: r.name, before: r.size, error: String(e instanceof Error ? e.message : e) }); }
  }
  return Response.json({ ok: !done.some((x) => x.error), done });
});
