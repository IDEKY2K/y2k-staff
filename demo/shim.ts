// Stands in for the parts of Deno the staff-app server uses, so the same code runs in a browser tab.
const env = new Map<string, string>([["SUPABASE_URL", "https://example.invalid"], ["SUPABASE_SERVICE_ROLE_KEY", "demo"]]);
let h: ((r: Request) => Promise<Response>) | null = null;
(globalThis as any).Deno = {
  env: { get: (k: string) => env.get(k), set: (k: string, v: string) => { env.set(k, v); } },
  serve: (fn: (r: Request) => Promise<Response>) => { h = fn; return {}; },
};
export const handler = () => h!;
