import type { Config } from "@netlify/functions";
import { DEFAULT_MODEL, getCaller, getRouterKey, json, MAX_MODELS, readModelList, ROUTER_BASE_URL } from "../lib/server.ts";

// Admin-only: lists the chat models the router exposes FOR ROUTER_API_KEY
// (so the key's own model filter in the router decides what appears here),
// plus the model currently selected in app_settings.

export default async (req: Request) => {
  if (req.method !== "GET") return json(405, { error: "Method not allowed" });

  const routerKey = getRouterKey();
  if (!routerKey) return json(500, { error: "ROUTER_API_KEY belum di-set di server." });

  const caller = await getCaller(req);
  if (caller.ok === false) return caller.res;

  const { data: isAdmin, error: adminError } = await caller.userClient.rpc("is_admin");
  if (adminError || isAdmin !== true) return json(403, { error: "Khusus admin." });

  let res: Response;
  try {
    res = await fetch(`${ROUTER_BASE_URL}/models`, {
      headers: { Authorization: `Bearer ${routerKey}` },
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err: any) {
    return json(502, { error: `Gagal menghubungi router: ${err?.message || err}` });
  }
  if (!res.ok) {
    return json(502, { error: `Router error HTTP ${res.status}: ${(await res.text()).slice(0, 300)}` });
  }

  const payload: any = await res.json().catch(() => ({}));
  const perMillion = (v: unknown) => {
    const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
    return Number.isFinite(n) ? Math.round(n * 1_000_000 * 10000) / 10000 : null;
  };

  const models = (Array.isArray(payload?.data) ? payload.data : [])
    .filter((m: any) => m?.mode === "chat" && typeof m?.id === "string")
    .map((m: any) => ({
      id: m.id as string,
      name: (m.name as string) || m.id,
      ownedBy: (m.owned_by as string) || null,
      contextLength: typeof m.context_length === "number" ? m.context_length : null,
      supportsVision: Boolean(m.supports_vision),
      supportsReasoning: Boolean(m.supports_reasoning),
      inputPerMillion: perMillion(m.pricing?.prompt),
      outputPerMillion: perMillion(m.pricing?.completion),
    }))
    .sort((a: any, b: any) => a.id.localeCompare(b.id));

  // Ordered list: [primary, fallback 1, fallback 2]
  const current = await readModelList(caller.userClient);
  return json(200, { models, current, defaultModel: DEFAULT_MODEL, maxModels: MAX_MODELS });
};

export const config: Config = {
  path: "/api/admin/models",
  method: "GET",
};
