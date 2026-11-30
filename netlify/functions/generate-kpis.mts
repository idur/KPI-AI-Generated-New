import type { Config } from "@netlify/functions";
import { getCaller, getRouterKey, getServiceClient, json, readModelList, startWorker } from "../lib/server.ts";
import { MAX_DOC_CHARS, MAX_JOB_CHARS, type Body } from "../lib/kpi.ts";
import { buildOrgContext } from "../lib/org.ts";

// Starts a KPI generation job. Flow:
//   1. verify the caller's Supabase session
//   2. refund any of this caller's jobs that got stuck (worker died)
//   3. deduct 1 token server-side (spend_tokens RPC, service_role only)
//   4. store the job in kpi_jobs and hand it to the background worker
//      (/api/generate-kpis-worker, up to 15 min) which calls the model
// The browser then polls its kpi_jobs row. A synchronous model call is not an
// option: Netlify cuts synchronous functions off before slow models finish.

const STALE_JOB_MINUTES = 16; // worker gives up after ~13 min

export default async (req: Request) => {
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  const admin = getServiceClient();
  if (!getRouterKey() || !admin) {
    console.error("generate-kpis: missing ROUTER_API_KEY or SUPABASE_SERVICE_ROLE_KEY");
    return json(500, { error: "Server is not configured." });
  }

  const caller = await getCaller(req);
  if (caller.ok === false) return caller.res;
  const { user } = caller;

  let body: Body;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "Invalid JSON body" });
  }

  const jobDescription = typeof body.jobDescription === "string" ? body.jobDescription.slice(0, MAX_JOB_CHARS) : "";
  const documentText = typeof body.documentText === "string" && body.documentText.trim()
    ? body.documentText.slice(0, MAX_DOC_CHARS)
    : null;
  if (!jobDescription.trim() && !documentText) return json(400, { error: "Input kosong." });

  const limit = typeof body.limit === "number" && Number.isFinite(body.limit)
    ? Math.max(1, Math.min(Math.floor(body.limit), 50))
    : undefined;
  const request: Body = {
    jobDescription,
    documentText,
    isTaskBasedMode: Boolean(body.isTaskBasedMode),
    limit,
    language: body.language === "en" ? "en" : "id",
    framework: body.framework === "general" ? "general" : "bsc",
  };

  // Company / unit context, built from the caller's own data (ids from other users are ignored).
  const org = await buildOrgContext(admin, user.id, (body as any).companyId, (body as any).unitId);
  if ((body as any).companyId && !org) return json(400, { error: "Perusahaan tidak ditemukan." });

  await refundStaleJobs(admin, user.id);

  // 1 token per request, charged before the model call.
  const label = (body.documentName || jobDescription.split("\n")[0] || "").trim().slice(0, 80);
  const { data: spend, error: spendError } = await admin.rpc("spend_tokens", {
    p_user_id: user.id,
    p_amount: 1,
    p_description: label ? `Generated KPIs: ${label}` : "Generated KPIs",
  });
  if (spendError) {
    console.error("generate-kpis: spend_tokens failed", spendError);
    return json(500, { error: "Gagal memproses token. Coba lagi." });
  }
  if (!spend?.ok) {
    return json(402, { error: "Token Anda tidak cukup. Silakan isi ulang token.", code: "INSUFFICIENT_TOKENS", balance: spend?.balance ?? 0 });
  }

  const refund = async () => {
    const { error } = await admin.rpc("refund_spend", { p_transaction_id: spend.transaction_id });
    if (error) console.error("generate-kpis: REFUND FAILED for tx", spend.transaction_id, error);
  };

  // Ordered list (primary + fallbacks) as configured by the admin.
  const models = await readModelList(admin);
  const { data: job, error: jobError } = await admin
    .from("kpi_jobs")
    .insert({
      user_id: user.id,
      model: models[0],
      spend_tx: spend.transaction_id,
      request: {
        ...request,
        models,
        orgContext: org?.text ?? null,
        companyId: org?.companyId ?? null,
        companyName: org?.companyName ?? null,
        unitId: org?.unitId ?? null,
        unitPath: org?.unitPath ?? null,
      },
    })
    .select("id")
    .single();
  if (jobError || !job) {
    console.error("generate-kpis: could not create job", jobError);
    await refund();
    return json(500, { error: "Gagal membuat job. Token tidak dipotong." });
  }

  // Hand off to the background worker. It answers 202 right away.
  try {
    await startWorker(req.url, job.id);
  } catch (err: any) {
    console.error("generate-kpis: could not start worker", err);
    await refund();
    await admin.from("kpi_jobs").update({ status: "error", error: "Worker tidak dapat dijalankan." }).eq("id", job.id);
    return json(502, { error: "Gagal memulai proses AI. Token tidak dipotong." });
  }

  return json(202, {
    jobId: job.id,
    status: "pending",
    models,
    balance: spend.balance,
    org: org ? { companyId: org.companyId, companyName: org.companyName, unitId: org.unitId, unitPath: org.unitPath } : null,
  });
};

// A job whose worker died (crash, platform kill) would otherwise keep the token.
async function refundStaleJobs(admin: NonNullable<ReturnType<typeof getServiceClient>>, userId: string) {
  const cutoff = new Date(Date.now() - STALE_JOB_MINUTES * 60_000).toISOString();
  const { data: stale } = await admin
    .from("kpi_jobs")
    .select("id, spend_tx")
    .eq("user_id", userId)
    .in("status", ["pending", "running"])
    .lt("created_at", cutoff);
  for (const j of stale || []) {
    const { data: claimed } = await admin
      .from("kpi_jobs")
      .update({ status: "error", error: "Waktu proses habis. Token dikembalikan." })
      .eq("id", j.id)
      .in("status", ["pending", "running"])
      .select("id");
    if (claimed?.length && j.spend_tx) await admin.rpc("refund_spend", { p_transaction_id: j.spend_tx });
  }
}

export const config: Config = {
  path: "/api/generate-kpis",
  method: "POST",
};
