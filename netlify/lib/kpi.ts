import { ROUTER_BASE_URL } from "./server.ts";

// KPI prompt, JSON schema and LLM-router call, shared by the generate-kpis
// request handler and the generate-kpis-worker background function.

export type Body = {
  jobDescription?: string;
  documentText?: string | null; // text extracted in the browser from PDF/TXT
  documentName?: string | null;
  isTaskBasedMode?: boolean;
  limit?: number;
  language?: "id" | "en";
};

export const MAX_JOB_CHARS = 20_000;
export const MAX_DOC_CHARS = 120_000;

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

export function buildPrompt({ jobDescription = "", documentText, isTaskBasedMode, limit, language }: Body): string {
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


export class ModelError extends Error {
  status: number;
  /** true when trying another model cannot help (bad/missing router key). */
  fatal: boolean;
  constructor(message: string, status = 502, fatal = false) {
    super(message);
    this.status = status;
    this.fatal = fatal;
  }
}

export async function callRouter(apiKey: string, model: string, prompt: string, timeoutMs: number): Promise<any[]> {
  const formats: Array<Record<string, unknown> | null> = [
    { type: "json_schema", json_schema: { name: "kpi_list", schema: responseSchema, strict: false } },
    { type: "json_object" },
    null, // last resort: plain text, parsed below
  ];
  const signal = AbortSignal.timeout(timeoutMs);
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
      throw new ModelError(`Layanan AI menolak permintaan (${lastError})`, 502, res.status === 401 || res.status === 403);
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

// ---------------------------------------------------------------------------
// Result validation + ordered model fallback

const REQUIRED_TEXT_FIELDS = ["kpiName", "perspective", "definition", "formula", "unit"] as const;

const isFilled = (v: unknown) => typeof v === "string" ? v.trim().length > 0 : typeof v === "number";

/** Keeps only KPIs with the essential fields filled in. */
export function cleanItems(items: any[]): any[] {
  return items.filter(it => it && typeof it === "object" && REQUIRED_TEXT_FIELDS.every(k => isFilled(it[k])));
}

/** Smallest acceptable KPI count for a request (the prompt asks for at least 10). */
export function minItemsFor(limit?: number): number {
  return Math.max(1, Math.min(5, limit ?? 5));
}

export type Attempt = { model: string; ok: boolean; ms: number; items?: number; error?: string };

/**
 * Tries each model in order until one returns enough valid KPIs.
 * The time budget is shared: the first model gets up to `firstShareMs`,
 * later ones split what is left. A bad router key (401/403) stops at once.
 */
export async function generateWithFallback(
  apiKey: string,
  models: string[],
  prompt: string,
  opts: { totalMs: number; firstShareMs: number; minItems: number },
): Promise<{ items: any[]; model: string; attempts: Attempt[] }> {
  const attempts: Attempt[] = [];
  const deadline = Date.now() + opts.totalMs;

  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    const remaining = deadline - Date.now();
    if (remaining < 15_000) break;
    const left = models.length - i;
    const budget = i === 0 && left > 1 ? Math.min(opts.firstShareMs, remaining) : Math.floor(remaining / left);

    const started = Date.now();
    try {
      const raw = await callRouter(apiKey, model, prompt, budget);
      const items = cleanItems(raw);
      if (items.length >= opts.minItems) {
        attempts.push({ model, ok: true, ms: Date.now() - started, items: items.length });
        return { items, model, attempts };
      }
      attempts.push({
        model, ok: false, ms: Date.now() - started, items: items.length,
        error: `Hasil tidak lengkap: ${items.length} KPI valid dari ${raw.length} (minimal ${opts.minItems}).`,
      });
    } catch (err: any) {
      attempts.push({ model, ok: false, ms: Date.now() - started, error: String(err?.message || err).slice(0, 400) });
      if (err instanceof ModelError && err.fatal) break;
    }
    console.warn(`kpi: model ${model} failed, ${models.length - i - 1} fallback(s) left`, attempts[attempts.length - 1]);
  }

  const last = attempts[attempts.length - 1];
  const tried = attempts.map(a => a.model).join(" → ") || "(tidak ada)";
  const err = new ModelError(`Semua model gagal (${tried}). ${last?.error || ""}`.trim());
  (err as any).attempts = attempts;
  throw err;
}

