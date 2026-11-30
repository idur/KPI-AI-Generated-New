import type { Config } from "@netlify/functions";
import { getCaller, getRouterKey, getServiceClient, json, startWorker } from "../lib/server.ts";

// Admin-only: runs the real KPI pipeline (same prompt, JSON handling and
// validation as a user request) against ONE model, without charging a token.
// It runs as a kpi_jobs row in the background worker, so slow models don't hit
// the synchronous time limit; the admin page polls the job like a user would.

const SAMPLE_JOB_DESCRIPTION =
  "Customer Service Officer di perusahaan e-commerce. Tugas: menangani keluhan pelanggan melalui chat, " +
  "email dan telepon; memproses permintaan retur dan refund; mencatat setiap tiket di sistem helpdesk; " +
  "berkoordinasi dengan tim gudang dan logistik untuk masalah pengiriman; menyusun laporan mingguan " +
  "tentang jenis keluhan dan waktu penyelesaian; memberi masukan perbaikan proses kepada atasan.";

export default async (req: Request) => {
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  const admin = getServiceClient();
  if (!getRouterKey() || !admin) return json(500, { error: "Server is not configured." });

  const caller = await getCaller(req);
  if (caller.ok === false) return caller.res;

  const { data: isAdmin, error: adminError } = await caller.userClient.rpc("is_admin");
  if (adminError || isAdmin !== true) return json(403, { error: "Khusus admin." });

  let model: unknown;
  try {
    model = (await req.json())?.model;
  } catch {
    /* ignore */
  }
  if (typeof model !== "string" || !model.trim() || model.length > 200) {
    return json(400, { error: "Model tidak valid." });
  }

  const { data: job, error } = await admin
    .from("kpi_jobs")
    .insert({
      user_id: caller.user.id,
      model: model.trim(),
      spend_tx: null,
      request: {
        jobDescription: SAMPLE_JOB_DESCRIPTION,
        documentText: null,
        isTaskBasedMode: false,
        limit: 10,
        language: "id",
        models: [model.trim()],
        test: true,
      },
    })
    .select("id")
    .single();
  if (error || !job) {
    console.error("admin-test-model: could not create job", error);
    return json(500, { error: "Gagal membuat job tes." });
  }

  try {
    await startWorker(req.url, job.id);
  } catch (err) {
    console.error("admin-test-model: could not start worker", err);
    await admin.from("kpi_jobs").update({ status: "error", error: "Worker tidak dapat dijalankan." }).eq("id", job.id);
    return json(502, { error: "Gagal memulai tes." });
  }

  return json(202, { jobId: job.id });
};

export const config: Config = {
  path: "/api/admin/test-model",
  method: "POST",
};
