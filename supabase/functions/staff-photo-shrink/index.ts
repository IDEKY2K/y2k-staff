// Shrinks staff photos in the employee-photos bucket to 400px JPEGs, so People loads fast and storage stays small.
// Each photo is rewritten in place (same path), so nothing else needs to change.
// Called with an x-hook header (checked against restock_hook_token). Body: {limit?: number, dry?: boolean}.
// A pg_cron job calls it regularly, so photos copied in full size from Zite get shrunk by themselves.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { Image } from "https://deno.land/x/imagescript@1.3.0/mod.ts";
import jpegDecode, { init as initDec } from "https://esm.sh/@jsquash/jpeg@1.4.0/decode.js";
import jpegEncode, { init as initEnc } from "https://esm.sh/@jsquash/jpeg@1.4.0/encode.js";

// JPEGs (most phone photos) go through mozjpeg, which is fast enough for the function's time limit.
let ready: Promise<unknown> | null = null;
const wasm = (f: string) => fetch(`https://esm.sh/@jsquash/jpeg@1.4.0/codec/${f}`).then((r) => r.arrayBuffer()).then((b) => WebAssembly.compile(b));
function codecs() {
  return ready ??= Promise.all([wasm("dec/mozjpeg_dec.wasm").then((m) => initDec(m)), wasm("enc/mozjpeg_enc.wasm").then((m) => initEnc(m))]);
}
// Box-average downscale of RGBA pixels to fit MAX, done in plain loops (one pass over the big image).
function downscale(src: { data: Uint8ClampedArray; width: number; height: number }) {
  const k = Math.min(1, MAX / Math.max(src.width, src.height));
  const w = Math.max(1, Math.round(src.width * k)), h = Math.max(1, Math.round(src.height * k));
  const acc = new Float64Array(w * h * 3), n = new Uint32Array(w * h);
  const sx = w / src.width, sy = h / src.height, d = src.data;
  for (let y = 0; y < src.height; y++) {
    const row = Math.min(h - 1, (y * sy) | 0) * w;
    for (let x = 0, i = y * src.width * 4; x < src.width; x++, i += 4) {
      const o = row + Math.min(w - 1, (x * sx) | 0);
      acc[o * 3] += d[i]; acc[o * 3 + 1] += d[i + 1]; acc[o * 3 + 2] += d[i + 2]; n[o]++;
    }
  }
  const out = new Uint8ClampedArray(w * h * 4);
  for (let o = 0; o < w * h; o++) { const c = n[o] || 1; out[o * 4] = acc[o * 3] / c; out[o * 4 + 1] = acc[o * 3 + 1] / c; out[o * 4 + 2] = acc[o * 3 + 2] / c; out[o * 4 + 3] = 255; }
  return { data: out, width: w, height: h, colorSpace: "srgb" } as unknown as ImageData;
}

// Phones save photos sideways with an EXIF "orientation" note; browsers turn them, the decoder doesn't.
function orientation(b: Uint8Array): number {
  let i = 2;
  while (i + 4 < b.length && b[i] === 0xff) {
    const m = b[i + 1], len = (b[i + 2] << 8) | b[i + 3];
    if (m === 0xe1 && b[i + 4] === 0x45 && b[i + 5] === 0x78 && b[i + 6] === 0x69 && b[i + 7] === 0x66) {
      const t = i + 10, le = b[t] === 0x49;
      const u16 = (o: number) => le ? b[t + o] | (b[t + o + 1] << 8) : (b[t + o] << 8) | b[t + o + 1];
      const u32 = (o: number) => le ? (b[t + o] | (b[t + o + 1] << 8) | (b[t + o + 2] << 16)) + b[t + o + 3] * 16777216 : b[t + o] * 16777216 + ((b[t + o + 1] << 16) | (b[t + o + 2] << 8) | b[t + o + 3]);
      const ifd = u32(4), n = u16(ifd);
      for (let k = 0; k < n; k++) { const e = ifd + 2 + k * 12; if (u16(e) === 0x0112) return u16(e + 8); }
      return 1;
    }
    if (m === 0xda) break;
    i += 2 + len;
  }
  return 1;
}
function orient(img: ImageData, o: number): ImageData {
  if (o < 2 || o > 8) return img;
  const { width: w, height: h, data: d } = img, swap = o >= 5;
  const W = swap ? h : w, H = swap ? w : h, out = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let X = x, Y = y;
    switch (o) {
      case 2: X = w - 1 - x; break; case 3: X = w - 1 - x; Y = h - 1 - y; break; case 4: Y = h - 1 - y; break;
      case 5: X = y; Y = x; break; case 6: X = h - 1 - y; Y = x; break; case 7: X = h - 1 - y; Y = w - 1 - x; break; case 8: X = y; Y = w - 1 - x; break;
    }
    const a = (y * w + x) * 4, b2 = (Y * W + X) * 4;
    out[b2] = d[a]; out[b2 + 1] = d[a + 1]; out[b2 + 2] = d[a + 2]; out[b2 + 3] = 255;
  }
  return { data: out, width: W, height: H, colorSpace: "srgb" } as unknown as ImageData;
}

const env = (k: string) => Deno.env.get(k) || "";
const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
const BUCKET = "employee-photos";
const MAX = 400;          // longest side, px
const SMALL = 120_000;    // bytes: anything at or under this is left alone

async function shrink(path: string) {
  // Supabase's own image resizing isn't on this project's plan, so photos are resized here.
  let out: Uint8Array | null = null;
  if (!out) {
    const d = await db.storage.from(BUCKET).download(path);
    if (d.error || !d.data) throw new Error(d.error?.message || "download failed");
    const bytes = new Uint8Array(await d.data.arrayBuffer());
    if (bytes[0] === 0xff && bytes[1] === 0xd8) {
      await codecs();
      const px = await jpegDecode(bytes.buffer);
      out = new Uint8Array(await jpegEncode(orient(downscale(px as any), orientation(bytes)), { quality: 82 }));
    } else {
      const img = await Image.decode(bytes);
      const k = Math.min(1, MAX / Math.max(img.width, img.height));
      if (k < 1) img.resize(Math.round(img.width * k), Math.round(img.height * k));
      out = await img.encodeJPEG(82);
    }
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
