import type { Config } from "@netlify/functions";
import { getRouterKey, getServiceClient } from "../lib/server.ts";
import { buildPrompt, generateWithFallback, minItemsFor, targetItemsFor, type Attempt, type Body } from "../lib/kpi.ts";

// Background function (Netlify runs it for up to 15 minutes and answers the
// caller with 202 immediately). Picks up one kpi_jobs row created by
// /api/generate-kpis (or an admin model test), tries the configured models in
// order (primary, then fallbacks) and stores the result. If every model fails,
// the token spent for the job is refunded.
//
// The endpoint is reachable from outside, but it only ever processes a job
// that is still 'pending' (claimed atomically), so replaying it does nothing.

const TOTAL_BUDGET_MS = 13 * 60_000;  // stale-job sweep refunds after 16 min
const FIRST_MODEL_SHARE_MS = 6 * 60_000;
const PARTIAL_WRITE_EVERY_MS = 2_000;

type JobRequest = Body & { models?: string[]; test?: boolean };

export default async (req: Request) => {
  const admin = getServiceClient();
  const routerKey = getRouterKey();
  if (!admin || !routerKey) {
    console.error("generate-kpis-worker: missing ROUTER_API_KEY or SUPABASE_SERVICE_ROLE_KEY");
    return;
  }

  let jobId: string | undefined;
  try {
    jobId = (await req.json())?.jobId;
  } catch {
    /* ignore */
  }
  if (typeof jobId !== "string" || !/^[0-9a-f-]{36}$/i.test(jobId)) return;

  const { data: claimed } = await admin
    .from("kpi_jobs")
    .update({ status: "running" })
    .eq("id", jobId)
    .eq("status", "pending")
    .select("id, request, model, spend_tx")
    .maybeSingle();
  if (!claimed) return; // unknown, or already picked up

  const request = (claimed.request || {}) as JobRequest;
  const models = Array.isArray(request.models) && request.models.length ? request.models : [claimed.model];

  const fail = async (message: string, attempts: Attempt[]) => {
    const { data: marked } = await admin
      .from("kpi_jobs")
      .update({ status: "error", error: message, result: { attempts } })
      .eq("id", jobId)
      .eq("status", "running")
      .select("id");
    if (marked?.length && claimed.spend_tx) {
      const { error } = await admin.rpc("refund_spend", { p_transaction_id: claimed.spend_tx });
      if (error) console.error("generate-kpis-worker: REFUND FAILED for tx", claimed.spend_tx, error);
    }
  };

  // Partial results: the KPIs completed so far are written to the job row
  // (status stays 'running') so the browser can show them while the model
  // is still writing. Writes are throttled and chained so the final 'done'
  // update can never be overwritten by a late partial one.
  let writes: Promise<unknown> = Promise.resolve();
  let lastWrite = 0;
  let pending: any[] | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    timer = null;
    const items = pending;
    pending = null;
    if (!items) return;
    lastWrite = Date.now();
    writes = writes
      .then(() => admin.from("kpi_jobs").update({ result: { items, partial: true } }).eq("id", jobId).eq("status", "running"))
      .catch(err => console.warn("generate-kpis-worker: partial write failed", err));
  };
  const onPartial = (items: any[]) => {
    pending = items;
    if (timer) return;
    timer = setTimeout(flush, Math.max(0, PARTIAL_WRITE_EVERY_MS - (Date.now() - lastWrite)));
  };
  const settlePartials = async () => {
    if (timer) clearTimeout(timer);
    timer = null;
    pending = null;
    await writes;
  };

  try {
    const { items, model, attempts } = await generateWithFallback(routerKey, models, buildPrompt(request), {
      totalMs: TOTAL_BUDGET_MS,
      firstShareMs: FIRST_MODEL_SHARE_MS,
      minItems: minItemsFor(request.limit),
      targetItems: targetItemsFor(request.limit),
      onPartial: request.test ? undefined : onPartial,
    });
    await settlePartials();
    await admin
      .from("kpi_jobs")
      .update({ status: "done", model, result: { items, model, attempts } })
      .eq("id", jobId)
      .eq("status", "running");
  } catch (err: any) {
    await settlePartials();
    console.error("generate-kpis-worker: all models failed", err);
    const attempts: Attempt[] = Array.isArray(err?.attempts) ? err.attempts : [];
    const suffix = claimed.spend_tx ? " Token tidak dipotong." : "";
    await fail(`${err?.message || "Gagal menghubungi layanan AI."}${suffix}`, attempts);
  }
};

export const config: Config = {
  path: "/api/generate-kpis-worker",
  method: "POST",
  background: true,
};
