import type { Config } from "@netlify/functions";
import { getRouterKey, getServiceClient, readModelList } from "../lib/server.ts";
import { summarizeDocument } from "../lib/org.ts";

// Background function: summarizes one company document with the admin's model
// list (primary, then fallbacks). Only a document still 'pending' is claimed,
// so replaying the request does nothing.

const TOTAL_BUDGET_MS = 13 * 60_000;

export default async (req: Request) => {
  const admin = getServiceClient();
  const routerKey = getRouterKey();
  if (!admin || !routerKey) {
    console.error("company-doc-summarize-worker: missing ROUTER_API_KEY or SUPABASE_SERVICE_ROLE_KEY");
    return;
  }

  let docId: string | undefined;
  try {
    docId = (await req.json())?.jobId;
  } catch {
    /* ignore */
  }
  if (typeof docId !== "string" || !/^[0-9a-f-]{36}$/i.test(docId)) return;

  const { data: doc } = await admin
    .from("company_documents")
    .update({ summary_status: "running" })
    .eq("id", docId)
    .eq("summary_status", "pending")
    .select("id, title, content")
    .maybeSingle();
  if (!doc) return;

  try {
    const models = await readModelList(admin);
    const { summary, model } = await summarizeDocument(routerKey, models, doc.title, doc.content, TOTAL_BUDGET_MS);
    await admin
      .from("company_documents")
      .update({ summary, summary_status: "done", summary_error: null, summary_model: model })
      .eq("id", docId)
      .eq("summary_status", "running");
  } catch (err: any) {
    console.error("company-doc-summarize-worker: failed", err);
    await admin
      .from("company_documents")
      .update({ summary_status: "error", summary_error: String(err?.message || err).slice(0, 1000) })
      .eq("id", docId)
      .eq("summary_status", "running");
  }
};

export const config: Config = {
  path: "/api/company-doc-summarize-worker",
  method: "POST",
  background: true,
};
