import type { Config } from "@netlify/functions";
import { getCaller, getRouterKey, getServiceClient, json, startWorker } from "../lib/server.ts";

// Starts (or restarts) the AI summary of one of the caller's company documents.
// The summary runs in company-doc-summarize-worker (background, up to 15 min).

export default async (req: Request) => {
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  const admin = getServiceClient();
  if (!getRouterKey() || !admin) return json(500, { error: "Server is not configured." });

  const caller = await getCaller(req);
  if (caller.ok === false) return caller.res;

  let documentId: unknown;
  try {
    documentId = (await req.json())?.documentId;
  } catch {
    /* ignore */
  }
  if (typeof documentId !== "string" || !/^[0-9a-f-]{36}$/i.test(documentId)) {
    return json(400, { error: "Dokumen tidak valid." });
  }

  // RLS on the user's own client proves ownership.
  const { data: doc } = await caller.userClient
    .from("company_documents")
    .select("id, summary_status")
    .eq("id", documentId)
    .maybeSingle();
  if (!doc) return json(404, { error: "Dokumen tidak ditemukan." });

  await admin
    .from("company_documents")
    .update({ summary_status: "pending", summary_error: null })
    .eq("id", documentId);

  try {
    await startWorker(req.url, documentId, "/api/company-doc-summarize-worker");
  } catch (err) {
    console.error("company-doc-summarize: could not start worker", err);
    await admin
      .from("company_documents")
      .update({ summary_status: "error", summary_error: "Worker tidak dapat dijalankan." })
      .eq("id", documentId);
    return json(502, { error: "Gagal memulai ringkasan." });
  }

  return json(202, { documentId, status: "pending" });
};

export const config: Config = {
  path: "/api/company-doc-summarize",
  method: "POST",
};
