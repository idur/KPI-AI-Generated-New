import type { Config } from "@netlify/functions";
import { getRouterKey, getServiceClient } from "../lib/server.ts";
import { buildPrompt, callRouter, ModelError, type Body } from "../lib/kpi.ts";

// Background function (Netlify runs it for up to 15 minutes and answers the
// caller with 202 immediately). Picks up one kpi_jobs row created by
// /api/generate-kpis, calls the model and stores the result. On failure the
// token spent for the job is refunded.
//
// The endpoint is reachable from outside, but it only ever processes a job
// that is still 'pending' (claimed atomically), so replaying it does nothing.

const MODEL_TIMEOUT_MS = 13 * 60_000;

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

  const fail = async (message: string) => {
    const { data: marked } = await admin
      .from("kpi_jobs")
      .update({ status: "error", error: message })
      .eq("id", jobId)
      .eq("status", "running")
      .select("id");
    if (marked?.length && claimed.spend_tx) {
      const { error } = await admin.rpc("refund_spend", { p_transaction_id: claimed.spend_tx });
      if (error) console.error("generate-kpis-worker: REFUND FAILED for tx", claimed.spend_tx, error);
    }
  };

  try {
    const prompt = buildPrompt(claimed.request as Body);
    const items = await callRouter(routerKey, claimed.model, prompt, MODEL_TIMEOUT_MS);
    if (!items.length) {
      await fail("Model tidak menghasilkan KPI. Token tidak dipotong, silakan coba lagi.");
      return;
    }
    await admin
      .from("kpi_jobs")
      .update({ status: "done", result: { items } })
      .eq("id", jobId)
      .eq("status", "running");
  } catch (err: any) {
    console.error("generate-kpis-worker: model error", err);
    const msg = err instanceof ModelError ? err.message : (err?.message || "Gagal menghubungi layanan AI.");
    await fail(`${msg} Token tidak dipotong.`);
  }
};

export const config: Config = {
  path: "/api/generate-kpis-worker",
  method: "POST",
  background: true,
};
