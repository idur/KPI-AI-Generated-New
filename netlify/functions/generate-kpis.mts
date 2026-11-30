import type { Config } from "@netlify/functions";
import { getCaller, getServiceClient, json, readModelSetting, ROUTER_BASE_URL } from "../lib/server.ts";

// KPI generation via the LLM router (OpenAI-compatible). Flow:
//   1. verify the caller's Supabase session
//   2. deduct 1 token server-side (spend_tokens RPC, service_role only)
//   3. call the model chosen by the admin (app_settings.ai_model)
//   4. refund the token if the model call fails
// ROUTER_API_KEY and SUPABASE_SERVICE_ROLE_KEY live only in Netlify env vars.

type Body = {
  jobDescription?: string;
  documentText?: string | null; // text extracted in the browser from PDF/TXT
  documentName?: string | null;
  isTaskBasedMode?: boolean;
  limit?: number;
  language?: "id" | "en";
};

const MAX_JOB_CHARS = 20_000;
const MAX_DOC_CHARS = 120_000;
const MODEL_TIMEOUT_MS = 55_000; // Netlify sync functions stop at 60s

const kpiItemSchema = {
  type: "object",
  properties: {
    roleName: { type: "string", description: "Nama Role/Jabatan spesifik pemilik KPI ini" },
    perspective: { type: "string", description: "Perspektif BSC (Financial, Customer, Internal Process, Learning & Growth)" },
    kpiName: { type: "string", description: "Nama Indikator Kinerja Utama" },
    type: { type: "string", description: "Jenis KPI (Outcome, Output, atau Activity)" },
    detail: { type: "string", description: "Penjelasan detail singkat tentang KPI ini" },
    task: { type: "string", description: "Teks asli tugas dan tanggung jawab yang mendasari KPI ini (Copy dari input)" },
    polarity: { type: "string", description: "Polaritas (Maximize/Minimize)" },
    unit: { type: "string", description: "Satuan pengukuran" },
    definition: { type: "string", description: "Definisi operasional KPI" },
    dataSource: { type: "string", description: "Sumber data" },
    formula: { type: "string", description: "Rumus perhitungan" },
    measurement: { type: "string", description: "Frekuensi pengukuran" },
    targetAudience: { type: "string", description: "Stakeholder utama" },
    measurementChallenges: { type: "string", description: "Potensi hambatan pengukuran" },
    scoringSystem: { type: "string", description: "Rekomendasi skema skoring lengkap dengan tabel/kriteria" },
  },
  required: ["perspective", "kpiName", "type", "detail", "polarity", "unit", "definition", "dataSource", "formula", "measurement"],
};

// json_schema needs an object at the top level, so the array is wrapped in { items }.
const responseSchema = {
  type: "object",
  properties: { items: { type: "array", items: kpiItemSchema } },
  required: ["items"],
};

const SYSTEM_PROMPT =
  "You are an expert HR consultant. Respond ONLY with a JSON object of the form " +
  '{"items": [ ...KPI objects... ]}. Each KPI object has these string fields: ' +
  Object.keys(kpiItemSchema.properties).join(", ") +
  ". Required fields: " + kpiItemSchema.required.join(", ") +
  ". No markdown fences, no commentary.";

function buildPrompt({ jobDescription = "", documentText, isTaskBasedMode, limit, language }: Body): string {
  const langInstruction = language === "en"
    ? "IMPORTANT: Output ALL content strictly in ENGLISH. Do not mix with Indonesian. Use professional business English."
    : "Gunakan Bahasa Indonesia yang profesional.";

  if (isTaskBasedMode) {
    return `
      Bertindaklah sebagai konsultan HR expert.
      Saya akan memberikan daftar "Tugas dan Tanggung Jawab" untuk Role/Jabatan berikut:

      ${jobDescription}

      INSTRUKSI KHUSUS (WAJIB DIKUTI):
      1. Untuk SETIAP item "Tugas" yang tercantum dalam data di atas, Anda WAJIB merumuskan TEPAT 2 (DUA) KPI yang berbeda.
      ${limit ? `2. PENTING: Total KPI yang dihasilkan HARUS ANTARA 10 sampai ${limit} item secara keseluruhan. Jika tugas sedikit, satu tugas bisa memiliki lebih dari 2 KPI untuk mencapai minimal 10.` : "2. Jangan meringkas tugas. Minimal 10 KPI."}
      3. Petakan setiap KPI ke dalam perspektif Balanced Scorecard yang paling relevan.
      4. PENTING: Sertakan teks asli "Tugas" yang menjadi dasar KPI tersebut di field 'task' pada output JSON.
      5. Identifikasi nama Role/Jabatan yang spesifik dari input dan masukkan ke field 'roleName'.
      6. Sertakan Rekomendasi Skema Skoring yang detail dan aplikatif.

      Untuk setiap KPI, berikan analisis lengkap (Definisi, Rumus, Target Audiens, Scoring System, dll).
      Buat deskripsi yang PADAT dan RINGKAS (Concise) untuk menghemat token output.

      ${langInstruction}
    `;
  }

  if (documentText) {
    return `
        Bertindaklah sebagai konsultan HR expert.
        Analisis dokumen Job Description berikut (teks hasil ekstraksi dari file yang diunggah):

        <<<DOKUMEN
        ${documentText}
        DOKUMEN>>>

        ${jobDescription ? `Konteks tambahan atau Judul Posisi: "${jobDescription}".` : ""}

        TUGAS UTAMA:
        1. Identifikasi secara spesifik Nama Role / Jabatan yang paling sesuai dengan konten dokumen. Jika tidak tertulis eksplisit, LAKUKAN ANALISIS dan PREDIKSI nama role yang paling akurat berdasarkan tugas-tugas yang disebutkan. Masukkan ini ke field 'roleName'.
        2. Berdasarkan role tersebut, buatlah daftar Key Performance Indicators (KPI) yang komprehensif dan relevan.
        ${limit ? `BATASAN PENTING: Buatlah MINIMAL 10 KPI dan MAKSIMAL ${limit} KPI.` : "Buatlah minimal 10 KPI."}

        Pastikan KPI mencakup 4 perspektif Balanced Scorecard.
        Sertakan analisis mengenai Target Audiens, Tantangan Pengukuran, dan Rekomendasi Skema Skoring.
        ${langInstruction}
      `;
  }

  return `
    Bertindaklah sebagai konsultan HR expert. Buatlah daftar Key Performance Indicators (KPI) yang komprehensif untuk Job Description / Role berikut: "${jobDescription}".
    ${limit ? `BATASAN PENTING: Buatlah MINIMAL 10 KPI dan MAKSIMAL ${limit} KPI. Jangan kurang dari 10.` : "Buatlah minimal 10 KPI."}

    Pastikan KPI mencakup 4 perspektif Balanced Scorecard (Financial, Customer, Internal Process, Learning & Growth).

    Untuk setiap KPI, berikan analisis mendalam mencakup:
    1. Detail KPI standar (definisi, rumus, sumber data).
    2. Target Audiens: Siapa stakeholder utama yang berkepentingan dengan metrik ini?
    3. Tantangan Pengukuran: Apa kesulitan potensial, bias, atau hambatan teknis dalam mengukur KPI ini secara akurat?
    4. Rekomendasi Skema Skoring: Berikan panduan lengkap cara memberikan nilai/skor untuk KPI ini.
       FORMAT KELUARAN YANG WAJIB DIGUNAKAN (Rich Text / HTML-like):
       Gunakan <ul> dan <li> untuk membuat bullet points.
       Gunakan <b> atau <strong> untuk menebalkan kata "Score".
       Contoh Format:
       <ul>
         <li><b>Score 5</b>: >= 110% dari target.</li>
         <li><b>Score 4</b>: 100% - 109% dari target.</li>
         <li><b>Score 3</b>: 90% - 99% dari target.</li>
         <li><b>Score 2</b>: 80% - 89% dari target.</li>
         <li><b>Score 1</b>: < 80% dari target.</li>
       </ul>
       Jangan gunakan markdown (**) di dalam string ini, gunakan tag HTML standar agar mudah dirender di frontend.

    ${langInstruction}
  `;
}


class ModelError extends Error {
  constructor(message: string, public status = 502) {
    super(message);
  }
}

async function callRouter(apiKey: string, model: string, prompt: string): Promise<any[]> {
  const formats: Array<Record<string, unknown> | null> = [
    { type: "json_schema", json_schema: { name: "kpi_list", schema: responseSchema, strict: false } },
    { type: "json_object" },
    null, // last resort: plain text, parsed below
  ];
  const signal = AbortSignal.timeout(MODEL_TIMEOUT_MS);
  let lastError = "";

  for (const response_format of formats) {
    const payload: Record<string, unknown> = {
      model,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: prompt },
      ],
    };
    if (response_format) payload.response_format = response_format;

    let res: Response;
    try {
      res = await fetch(`${ROUTER_BASE_URL}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(payload),
        signal,
      });
    } catch (err: any) {
      if (err?.name === "TimeoutError" || err?.name === "AbortError") {
        throw new ModelError("Model AI terlalu lama merespons. Coba lagi atau pilih model yang lebih cepat.", 504);
      }
      throw new ModelError(`Gagal menghubungi layanan AI: ${err?.message || err}`);
    }

    const text = await res.text();
    if (!res.ok) {
      lastError = `HTTP ${res.status}: ${text.slice(0, 500)}`;
      // A model/provider that rejects structured output -> try the next, looser format.
      if (response_format && (res.status === 400 || res.status === 422) && /response_format|json_schema|json_object|schema|structured/i.test(text)) {
        console.warn(`generate-kpis: ${model} rejected ${(response_format as any).type}, falling back`);
        continue;
      }
      throw new ModelError(`Layanan AI menolak permintaan (${lastError})`);
    }

    let data: any;
    try {
      data = JSON.parse(text);
    } catch {
      throw new ModelError("Respons layanan AI tidak valid.");
    }
    const choice = data?.choices?.[0];
    const content: string = typeof choice?.message?.content === "string" ? choice.message.content : "";
    const items = parseItems(content);
    if (items) return items;
    if (choice?.finish_reason === "length") {
      throw new ModelError("Jawaban model terpotong (batas token). Coba model lain atau kurangi input.");
    }
    lastError = `unparseable content: ${content.slice(0, 200)}`;
    console.warn("generate-kpis: could not parse model output", lastError);
  }
  throw new ModelError(`Model tidak mengembalikan JSON yang valid. ${lastError}`.trim());
}

function parseItems(content: string): any[] | null {
  const cleaned = content.replace(/```(?:json)?/gi, "").trim();
  const candidates = [cleaned];
  const firstObj = cleaned.indexOf("{"), lastObj = cleaned.lastIndexOf("}");
  if (firstObj !== -1 && lastObj > firstObj) candidates.push(cleaned.slice(firstObj, lastObj + 1));
  const firstArr = cleaned.indexOf("["), lastArr = cleaned.lastIndexOf("]");
  if (firstArr !== -1 && lastArr > firstArr) candidates.push(cleaned.slice(firstArr, lastArr + 1));

  for (const c of candidates) {
    try {
      const parsed = JSON.parse(c);
      if (Array.isArray(parsed)) return parsed;
      if (parsed && typeof parsed === "object") {
        for (const k of ["items", "kpis", "KPIs", "data", "results"]) {
          if (Array.isArray(parsed[k])) return parsed[k];
        }
      }
    } catch {
      /* try next candidate */
    }
  }
  return null;
}

export default async (req: Request) => {
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  const routerKey = process.env.ROUTER_API_KEY?.trim();
  const admin = getServiceClient();
  if (!routerKey || !admin) {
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
  const prompt = buildPrompt({
    jobDescription,
    documentText,
    isTaskBasedMode: Boolean(body.isTaskBasedMode),
    limit,
    language: body.language === "en" ? "en" : "id",
  });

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

  try {
    const model = await readModelSetting(admin);
    const items = await callRouter(routerKey, model, prompt);
    if (!items.length) {
      await refund();
      return json(502, { error: "Model tidak menghasilkan KPI. Token tidak dipotong, silakan coba lagi." });
    }
    return json(200, { items, model, balance: spend.balance });
  } catch (err: any) {
    await refund();
    console.error("generate-kpis: model error", err);
    const status = err instanceof ModelError ? err.status : 502;
    return json(status, { error: `${err?.message || "Gagal menghubungi layanan AI."} Token tidak dipotong.` });
  }
};

export const config: Config = {
  path: "/api/generate-kpis",
  method: "POST",
};
