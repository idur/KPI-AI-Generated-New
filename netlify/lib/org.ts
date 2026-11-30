import type { SupabaseClient } from "@supabase/supabase-js";
import { ROUTER_BASE_URL } from "./server.ts";

// Company / org-unit context for KPI generation, and the AI summary of
// strategy documents (RJPP, RKAP, ...). Server-side only.

const MAX_CONTEXT_CHARS = 40_000;   // what one generate request may add to the prompt
const SUMMARY_CHUNK_CHARS = 180_000; // fits comfortably in 256K-token models

export type OrgContext = {
  companyId: string;
  companyName: string;
  unitId: string | null;
  unitPath: string | null; // "Direktorat Keuangan › Divisi Akuntansi"
  text: string;            // block injected into the prompt
};

const KIND_LABEL: Record<string, string> = { rjpp: "RJPP", rkap: "RKAP", strategy: "Strategi", other: "Dokumen" };

/**
 * Builds the context block for a company (and optionally one of its units).
 * Ownership is checked here (service client): another user's ids return null.
 */
export async function buildOrgContext(
  admin: SupabaseClient,
  userId: string,
  companyId: unknown,
  unitId: unknown,
): Promise<OrgContext | null> {
  if (typeof companyId !== "string" || !companyId) return null;

  const { data: company } = await admin
    .from("companies")
    .select("id, name, industry, vision, mission")
    .eq("id", companyId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!company) return null;

  const [{ data: units }, { data: docs }] = await Promise.all([
    admin.from("org_units").select("id, parent_id, name, level, description").eq("company_id", company.id),
    admin
      .from("company_documents")
      .select("kind, title, summary")
      .eq("company_id", company.id)
      .eq("summary_status", "done")
      .order("created_at", { ascending: true }),
  ]);

  // Path from the top of the tree down to the chosen unit.
  const byId = new Map((units || []).map((u: any) => [u.id, u]));
  const chain: any[] = [];
  let cur = typeof unitId === "string" ? byId.get(unitId) : undefined;
  for (let guard = 0; cur && guard < 20; guard++) {
    chain.unshift(cur);
    cur = cur.parent_id ? byId.get(cur.parent_id) : undefined;
  }
  const unit = chain[chain.length - 1];
  const unitPath = chain.length ? chain.map(u => u.name).join(" › ") : null;

  const lines: string[] = [];
  lines.push(`Perusahaan: ${company.name}${company.industry ? ` (Industri: ${company.industry})` : ""}`);
  if (chain.length) {
    lines.push(`Unit organisasi: ${chain.map(u => `${u.name} (${u.level})`).join(" › ")}`);
    const described = chain.filter(u => u.description?.trim());
    if (described.length) {
      lines.push("Fungsi unit:");
      for (const u of described) lines.push(`- ${u.name}: ${u.description.trim()}`);
    }
  }
  if (company.vision?.trim()) lines.push(`Visi: ${company.vision.trim()}`);
  if (company.mission?.trim()) lines.push(`Misi:\n${company.mission.trim()}`);
  for (const d of docs || []) {
    if (!d.summary?.trim()) continue;
    lines.push(`\nRingkasan ${KIND_LABEL[d.kind] || "Dokumen"} – ${d.title}:\n${d.summary.trim()}`);
  }

  let text = lines.join("\n");
  if (text.length > MAX_CONTEXT_CHARS) text = text.slice(0, MAX_CONTEXT_CHARS) + "\n[...konteks dipotong]";

  return { companyId: company.id, companyName: company.name, unitId: unit?.id ?? null, unitPath, text };
}

// ---------------------------------------------------------------- summaries

class SummaryError extends Error {
  fatal: boolean;
  constructor(message: string, fatal = false) {
    super(message);
    this.fatal = fatal;
  }
}

/** Plain chat completion returning text, with max_tokens dropped if the model rejects it. */
async function chatText(apiKey: string, model: string, system: string, user: string, timeoutMs: number): Promise<string> {
  const signal = AbortSignal.timeout(timeoutMs);
  let sendMax = true;
  for (let i = 0; i < 2; i++) {
    const payload: Record<string, unknown> = {
      model,
      messages: [{ role: "system", content: system }, { role: "user", content: user }],
    };
    if (sendMax) payload.max_tokens = 8000;
    let res: Response;
    try {
      res = await fetch(`${ROUTER_BASE_URL}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(payload),
        signal,
      });
    } catch (err: any) {
      throw new SummaryError(err?.name === "TimeoutError" ? "Model terlalu lama merespons." : `Gagal menghubungi layanan AI: ${err?.message || err}`);
    }
    const text = await res.text();
    if (!res.ok) {
      if (sendMax && (res.status === 400 || res.status === 422) && /max_tokens|max_completion_tokens|maximum.{0,40}tokens/i.test(text)) {
        sendMax = false;
        continue;
      }
      throw new SummaryError(`Layanan AI menolak permintaan (HTTP ${res.status}: ${text.slice(0, 300)})`, res.status === 401);
    }
    const content = JSON.parse(text)?.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) throw new SummaryError("Model tidak mengembalikan ringkasan.");
    return content.trim();
  }
  throw new SummaryError("Model menolak parameter permintaan.");
}

const SUMMARY_SYSTEM =
  "Anda adalah analis strategi korporat. Tugas Anda meringkas dokumen perencanaan perusahaan " +
  "(RJPP, RKAP, rencana strategis) menjadi konteks yang dipakai untuk menyusun KPI karyawan. " +
  "Tulis dalam bahasa yang sama dengan dokumen. Gunakan teks biasa dengan judul bagian dan poin-poin, tanpa markdown tebal.";

const summaryInstruction = (title: string, part?: string) => `
Ringkas dokumen "${title}"${part ? ` (${part})` : ""} berikut. Fokus pada hal yang berguna untuk menyusun KPI:
1. Visi, misi, nilai (jika ada).
2. Tema / pilar strategis dan sasaran strategis.
3. Target kuantitatif beserta angka, satuan, dan tahun (pendapatan, laba, pangsa pasar, efisiensi, dll.).
4. Inisiatif / program kerja utama dan prioritas per fungsi atau unit (keuangan, operasi, SDM, pemasaran, TI, dst.).
5. KPI korporat atau indikator kinerja yang disebut secara eksplisit.
6. Risiko atau isu utama yang memengaruhi kinerja.
Jangan mengarang angka yang tidak ada di dokumen. Maksimal sekitar 1.500 kata.

<<<DOKUMEN
`;

/** Summarizes a (possibly very long) document, map-reduce style when it does not fit in one call. */
export async function summarizeDocument(
  apiKey: string,
  models: string[],
  title: string,
  content: string,
  totalMs: number,
): Promise<{ summary: string; model: string }> {
  const chunks: string[] = [];
  for (let i = 0; i < content.length; i += SUMMARY_CHUNK_CHARS) chunks.push(content.slice(i, i + SUMMARY_CHUNK_CHARS));

  const deadline = Date.now() + totalMs;
  const errors: string[] = [];
  for (const model of models) {
    const callsLeft = chunks.length > 1 ? chunks.length + 1 : 1;
    try {
      const partials: string[] = [];
      for (let i = 0; i < chunks.length; i++) {
        const part = chunks.length > 1 ? `bagian ${i + 1} dari ${chunks.length}` : undefined;
        const budget = Math.max(30_000, Math.floor((deadline - Date.now()) / Math.max(1, callsLeft - i)));
        partials.push(await chatText(apiKey, model, SUMMARY_SYSTEM, summaryInstruction(title, part) + chunks[i] + "\nDOKUMEN>>>", budget));
      }
      if (partials.length === 1) return { summary: partials[0].slice(0, 20_000), model };

      const merged = await chatText(
        apiKey, model, SUMMARY_SYSTEM,
        `Gabungkan ringkasan per bagian dari dokumen "${title}" berikut menjadi SATU ringkasan utuh dengan struktur yang sama ` +
        `(visi/misi, sasaran strategis, target kuantitatif, inisiatif per fungsi, KPI korporat, risiko). Hilangkan duplikasi. Maksimal sekitar 1.500 kata.\n\n` +
        partials.map((p, i) => `=== Bagian ${i + 1} ===\n${p}`).join("\n\n"),
        Math.max(30_000, deadline - Date.now()),
      );
      return { summary: merged.slice(0, 20_000), model };
    } catch (err: any) {
      errors.push(`${model}: ${err?.message || err}`);
      if (err instanceof SummaryError && err.fatal) break;
      if (deadline - Date.now() < 30_000) break;
    }
  }
  throw new Error(`Gagal meringkas dokumen. ${errors.join(" | ")}`.slice(0, 1000));
}
