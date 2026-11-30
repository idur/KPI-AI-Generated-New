import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";

// Shared helpers for Netlify Functions. Everything here runs server-side only;
// none of these env vars may use a VITE_ prefix (Vite inlines those into the bundle).

export const ROUTER_BASE_URL = (process.env.ROUTER_BASE_URL || "https://router.ariaseta.com/v1").replace(/\/+$/, "");
export const DEFAULT_MODEL = "gemini/gemini-3.5-flash-lite";

export const json = (status: number, data: unknown) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

// Trim whitespace and stray quotes that often sneak in when pasting into the Netlify UI.
const clean = (v: string | undefined) => v?.trim().replace(/^["']|["']$/g, "").trim() || undefined;

/** ROUTER_API_KEY without stray quotes, whitespace/newlines or a pasted "Bearer " prefix. */
export const getRouterKey = (): string | undefined =>
  clean(process.env.ROUTER_API_KEY)?.replace(/^bearer\s+/i, "").replace(/\s+/g, "") || undefined;

const env = () => {
  const url = clean(process.env.SUPABASE_URL) || clean(process.env.VITE_SUPABASE_URL);
  if (url && !/^https?:\/\/[^\s]+$/i.test(url)) {
    console.error("SUPABASE_URL is not a valid http(s) URL (expected https://<ref>.supabase.co)");
    return { url: undefined, anonKey: undefined, serviceKey: undefined };
  }
  return {
    url: url?.replace(/\/+$/, ""),
    anonKey: clean(process.env.SUPABASE_ANON_KEY) || clean(process.env.VITE_SUPABASE_ANON_KEY),
    serviceKey: clean(process.env.SUPABASE_SERVICE_ROLE_KEY),
  };
};

/** Verifies the caller's Supabase session. Returns a client acting as that user. */
export async function getCaller(req: Request): Promise<
  { ok: true; user: User; userClient: SupabaseClient } | { ok: false; res: Response }
> {
  const { url, anonKey } = env();
  if (!url || !anonKey) {
    console.error("Missing SUPABASE_URL / SUPABASE_ANON_KEY");
    return { ok: false, res: json(500, { error: "Server is not configured." }) };
  }
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return { ok: false, res: json(401, { error: "Silakan login terlebih dahulu." }) };

  const userClient = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data, error } = await userClient.auth.getUser(token);
  if (error || !data?.user) {
    return { ok: false, res: json(401, { error: "Sesi tidak valid. Silakan login ulang." }) };
  }
  return { ok: true, user: data.user, userClient };
}

export function getServiceClient(): SupabaseClient | null {
  const { url, serviceKey } = env();
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

export async function readModelSetting(client: SupabaseClient): Promise<string> {
  const { data, error } = await client.from("app_settings").select("value").eq("key", "ai_model").maybeSingle();
  if (error) console.warn("app_settings read failed, using default model:", error.message);
  const v = data?.value;
  return typeof v === "string" && v.trim() ? v.trim() : DEFAULT_MODEL;
}
