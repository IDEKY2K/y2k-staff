// Runs the real staff-app function on 127.0.0.1:8787 against an in-memory database of a made-up company,
// for screenshots (tests/app-shots.mjs). Every person here is invented. Nothing leaves this machine.
//   deno run --allow-env --allow-read --allow-net=127.0.0.1 --import-map=tests/api/import_map.json tests/api/serve.ts
// Sign-in tokens for each level are fixed (see TOKENS) so the screenshot script can use them.
import { tables } from "./fake_supabase.ts";
import { seed } from "./seed.ts";

Deno.env.set("SUPABASE_URL", "https://example.invalid");
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "test");
const realServe = Deno.serve.bind(Deno);
let handler: (r: Request) => Promise<Response> = async () => new Response("");
(Deno as any).serve = (h: any) => { handler = h; return {} as any; };
await import("../../supabase/functions/staff-app/index.ts");

const { TOKENS, P, G } = await seed();

await Deno.writeTextFile(Deno.env.get("TOKENS_FILE") || "/tmp/y2k-tokens.json", JSON.stringify({ ...TOKENS, ids: P, groups: G }));
console.log("ready on http://127.0.0.1:8787 ·", tables.employees.length, "people ·", tables.rota_shifts.length, "shifts ·", tables.clock_events.length, "clock-ins");
realServe({ hostname: "127.0.0.1", port: 8787, onListen: () => {} }, (req) => handler(req));
