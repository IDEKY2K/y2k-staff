// The preview's demo mode: the real staff-app server code running inside the browser tab, on the made-up
// company in tests/api/seed.ts. Nothing is sent anywhere and nothing is kept: reloading starts it again.
// Build: deno bundle --platform browser --minify --import-map tests/api/import_map.json demo/entry.ts -o demo/demo-api.js
import { handler } from "./shim.ts";
import "../supabase/functions/staff-app/index.ts";
import { seed } from "../tests/api/seed.ts";

const ready = seed();
(globalThis as any).Y2K_DEMO = {
  ready,
  fetch: async (url: string, init: RequestInit) => { await ready; return handler()(new Request(url, init)); },
};
