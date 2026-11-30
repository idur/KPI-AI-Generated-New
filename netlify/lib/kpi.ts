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
  /** "bsc" = Balanced Scorecard (4 perspectives, default); "general" = no BSC, free performance categories. */
  framework?: "bsc" | "general";
  /** Company / unit context block, built server-side from the user's own company data. */
  orgContext?: string | null;
};

export const MAX_JOB_CHARS = 20_000;
export const MAX_DOC_CHARS = 120_000;

const kpiItemSchema = {
  type: "object",
  properties: {
    roleName: { type: "string", description: "Nama Role/Jabatan spesifik pemilik KPI ini" },
    perspective: { type: "string", description: "Perspektif BSC (Financial, Customer, Internal Process, Learning & Growth), atau kategori kinerja jika tidak memakai BSC" },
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

export function buildPrompt(body: Body): string {
  const base = buildBasePrompt(body);
  if (!body.orgContext?.trim()) return base;
  return `
    KONTEKS ORGANISASI (data perusahaan milik pengguna):
    <<<KONTEKS
    ${body.orgContext.trim()}
    KONTEKS>>>

    Gunakan konteks di atas untuk menyelaraskan KPI dengan visi, misi, sasaran strategis, dan target perusahaan
    serta fungsi unit organisasinya. Prioritaskan KPI yang mendukung sasaran strategis yang relevan untuk peran ini.
    Jika sebuah KPI mendukung sasaran atau target tertentu, sebutkan keterkaitannya secara singkat di field 'detail'.
    Jangan memaksakan target perusahaan yang tidak relevan dengan peran ini.
  ` + base;
}

function buildBasePrompt({ jobDescription = "", documentText, isTaskBasedMode, limit, language, framework }: Body): string {
  const langInstruction = language === "en"
    ? "IMPORTANT: Output ALL content strictly in ENGLISH. Do not mix with Indonesian. Use professional business English."
    : "Gunakan Bahasa Indonesia yang profesional.";

  const useBsc = framework !== "general";
  const frameworkInstruction = useBsc
    ? "Pastikan KPI mencakup 4 perspektif Balanced Scorecard (Financial, Customer, Internal Process, Learning & Growth). Isi field 'perspective' dengan salah satu dari 4 perspektif tersebut."
    : "JANGAN gunakan kerangka Balanced Scorecard. Kelompokkan setiap KPI ke dalam satu kategori/area kinerja yang paling relevan untuk peran ini " +
      "(misalnya Kualitas, Produktivitas, Ketepatan Waktu, Efisiensi Biaya, Kepuasan Pelanggan, Kepatuhan, Kolaborasi, Pengembangan Kompetensi) " +
      "dan isi field 'perspective' dengan nama kategori tersebut. Pilih kategori yang benar-benar sesuai dengan tugas peran, tidak harus semuanya dipakai.";

  if (isTaskBasedMode) {
    return `
      Bertindaklah sebagai konsultan HR expert.
      Saya akan memberikan daftar "Tugas dan Tanggung Jawab" untuk Role/Jabatan berikut:

      ${jobDescription}

      INSTRUKSI KHUSUS (WAJIB DIKUTI):
      1. Untuk SETIAP item "Tugas" yang tercantum dalam data di atas, Anda WAJIB merumuskan TEPAT 2 (DUA) KPI yang berbeda.
      ${limit ? `2. PENTING: Total KPI yang dihasilkan HARUS ANTARA 10 sampai ${limit} item secara keseluruhan. Jika tugas sedikit, satu tugas bisa memiliki lebih dari 2 KPI untuk mencapai minimal 10.` : "2. Jangan meringkas tugas. Minimal 10 KPI."}
      3. ${useBsc ? "Petakan setiap KPI ke dalam perspektif Balanced Scorecard yang paling relevan." : frameworkInstruction}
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

        ${frameworkInstruction}
        Sertakan analisis mengenai Target Audiens, Tantangan Pengukuran, dan Rekomendasi Skema Skoring.
        ${langInstruction}
      `;
  }

  return `
    Bertindaklah sebagai konsultan HR expert. Buatlah daftar Key Performance Indicators (KPI) yang komprehensif untuk Job Description / Role berikut: "${jobDescription}".
    ${limit ? `BATASAN PENTING: Buatlah MINIMAL 10 KPI dan MAKSIMAL ${limit} KPI. Jangan kurang dari 10.` : "Buatlah minimal 10 KPI."}

    ${frameworkInstruction}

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

const MAX_OUTPUT_TOKENS = 16_000;

export type RouterResult = { items: any[]; truncated: boolean };

/**
 * One model call. Asks for structured JSON (json_schema -> json_object -> plain
 * text, depending on what the model accepts) with an explicit max_tokens, which
 * is dropped if the model rejects it. If the answer is cut off at the token
 * limit, the complete KPIs are salvaged and `truncated` is set.
 */
export async function callRouter(
  apiKey: string,
  model: string,
  prompt: string,
  timeoutMs: number,
  onText?: (contentSoFar: string) => void,
): Promise<RouterResult> {
  const formats: Array<Record<string, unknown> | null> = [
    { type: "json_schema", json_schema: { name: "kpi_list", schema: responseSchema, strict: false } },
    { type: "json_object" },
    null, // last resort: plain text, parsed below
  ];
  const signal = AbortSignal.timeout(timeoutMs);
  let lastError = "";
  let formatIndex = 0;
  let sendMaxTokens = true;
  let useStream = Boolean(onText); // stream so partial KPIs can be shown while the model writes

  while (formatIndex < formats.length) {
    const response_format = formats[formatIndex];
    const payload: Record<string, unknown> = {
      model,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: prompt },
      ],
    };
    if (response_format) payload.response_format = response_format;
    if (sendMaxTokens) payload.max_tokens = MAX_OUTPUT_TOKENS;
    if (useStream) payload.stream = true;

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

    if (!res.ok) {
      const text = await res.text();
      lastError = `HTTP ${res.status}: ${text.slice(0, 500)}`;
      const badRequest = res.status === 400 || res.status === 422;
      if (useStream && badRequest && /\bstream/i.test(text)) {
        console.warn(`kpi: ${model} rejected stream=true, retrying without streaming`);
        useStream = false;
        continue;
      }
      // Model caps output lower than we asked -> retry with its own default.
      if (sendMaxTokens && badRequest && /max_tokens|max_completion_tokens|max_output_tokens|maximum.{0,40}tokens/i.test(text)) {
        console.warn(`kpi: ${model} rejected max_tokens=${MAX_OUTPUT_TOKENS}, retrying without it`);
        sendMaxTokens = false;
        continue;
      }
      // Model rejects this structured-output mode -> try the next, looser one.
      if (response_format && badRequest && /response_format|json_schema|json_object|schema|structured/i.test(text)) {
        console.warn(`kpi: ${model} rejected ${(response_format as any).type}, falling back`);
        formatIndex++;
        continue;
      }
      // Only a bad/missing router key (401) makes every other model fail too.
      // 403 "this API key is not allowed to use model X" is per model.
      throw new ModelError(`Layanan AI menolak permintaan (${lastError})`, 502, res.status === 401);
    }

    let content = "";
    let finishReason: string | null = null;
    try {
      const isSse = (res.headers.get("content-type") || "").includes("text/event-stream");
      if (isSse && res.body) {
        ({ content, finishReason } = await readSse(res.body, onText));
      } else {
        const data: any = JSON.parse(await res.text());
        const choice = data?.choices?.[0];
        content = typeof choice?.message?.content === "string" ? choice.message.content : "";
        finishReason = choice?.finish_reason ?? null;
        if (content) onText?.(content);
      }
    } catch (err: any) {
      if (err instanceof ModelError) throw err;
      if (err?.name === "TimeoutError" || err?.name === "AbortError") {
        throw new ModelError("Model AI terlalu lama merespons. Coba lagi atau pilih model yang lebih cepat.", 504);
      }
      throw new ModelError(`Respons layanan AI tidak valid: ${err?.message || err}`);
    }
    const truncated = finishReason === "length";
    const items = parseItems(content);
    if (items) return { items, truncated };
    if (truncated) {
      const salvaged = salvageItems(content);
      if (salvaged.length) return { items: salvaged, truncated: true };
      throw new ModelError("Jawaban model terpotong (batas token) sebelum ada KPI yang lengkap.");
    }
    lastError = `unparseable content: ${content.slice(0, 200)}`;
    console.warn("kpi: could not parse model output", lastError);
    formatIndex++;
  }
  throw new ModelError(`Model tidak mengembalikan JSON yang valid. ${lastError}`.trim());
}

/** Reads an OpenAI-style SSE stream, accumulating choices[0].delta.content. */
async function readSse(
  body: ReadableStream<Uint8Array>,
  onText?: (contentSoFar: string) => void,
): Promise<{ content: string; finishReason: string | null }> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let content = "";
  let finishReason: string | null = null;

  const handleLine = (raw: string) => {
    const line = raw.trim();
    if (!line.startsWith("data:")) return;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") return;
    let evt: any;
    try {
      evt = JSON.parse(data);
    } catch {
      return;
    }
    if (evt?.error) throw new ModelError(`Layanan AI error saat streaming: ${JSON.stringify(evt.error).slice(0, 300)}`);
    const choice = evt?.choices?.[0];
    const delta = choice?.delta?.content ?? choice?.message?.content;
    if (typeof delta === "string" && delta) {
      content += delta;
      onText?.(content);
    }
    if (choice?.finish_reason) finishReason = choice.finish_reason;
  };

  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buffer.indexOf("\n")) !== -1) {
      handleLine(buffer.slice(0, nl));
      buffer = buffer.slice(nl + 1);
    }
  }
  if (buffer) handleLine(buffer);
  return { content, finishReason };
}

/**
 * Pulls every complete {...} object out of the KPI array of a JSON answer that
 * was cut off mid-way, e.g. '{"items":[{...},{...},{"kpiName":"Tur' -> 2 items.
 */
export function salvageItems(content: string): any[] {
  const text = content.replace(/```(?:json)?/gi, "");
  const key = text.search(/"(items|kpis|KPIs|data|results)"\s*:\s*\[/);
  const start = key !== -1 ? text.indexOf("[", key) : text.indexOf("[");
  if (start === -1) return [];

  const out: any[] = [];
  let depth = 0, inString = false, escaped = false, objStart = -1;
  for (let i = start + 1; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") {
      if (depth === 0) objStart = i;
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0 && objStart !== -1) {
        try {
          out.push(JSON.parse(text.slice(objStart, i + 1)));
        } catch {
          /* skip malformed object */
        }
        objStart = -1;
      }
    } else if (ch === "]" && depth === 0) break;
  }
  return out;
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

/** Count we try to reach (with continuation calls) when an answer gets cut off. */
export function targetItemsFor(limit?: number): number {
  return Math.max(1, Math.min(10, limit ?? 10));
}

const MAX_CONTINUATIONS = 2;

const kpiKey = (it: any) => String(it?.kpiName || "").trim().toLowerCase();

function mergeItems(a: any[], b: any[]): any[] {
  const seen = new Set(a.map(kpiKey));
  return [...a, ...b.filter(it => !seen.has(kpiKey(it)) && seen.add(kpiKey(it)))];
}

function continuationPrompt(prompt: string, have: any[], missing: number): string {
  const names = have.map(it => `- ${it.kpiName}`).join("\n");
  return `${prompt}

LANJUTAN: Jawaban sebelumnya terpotong karena terlalu panjang. KPI berikut SUDAH dibuat, JANGAN diulang:
${names}

Buat HANYA ${missing} KPI tambahan yang berbeda dari daftar di atas, dengan format JSON {"items": [...]} yang sama.
Tulis setiap field secara ringkas agar jawaban tidak terpotong lagi.`;
}

export type Attempt = {
  model: string; ok: boolean; ms: number; items?: number; error?: string;
  truncated?: boolean; continuations?: number;
};

/**
 * Tries each model in order until one returns enough valid KPIs.
 * The time budget is shared: the first model gets up to `firstShareMs`,
 * later ones split what is left. If a model's answer is cut off at its token
 * limit, the complete KPIs are kept and up to MAX_CONTINUATIONS follow-up calls
 * ask the same model for the rest. A bad router key (401) stops at once.
 */
export async function generateWithFallback(
  apiKey: string,
  models: string[],
  prompt: string,
  opts: {
    totalMs: number;
    firstShareMs: number;
    minItems: number;
    targetItems: number;
    /** Called with the complete KPIs found so far while the model is still writing ([] = reset). */
    onPartial?: (items: any[]) => void;
  },
): Promise<{ items: any[]; model: string; attempts: Attempt[] }> {
  const attempts: Attempt[] = [];
  const deadline = Date.now() + opts.totalMs;
  let shown = 0; // how many partial KPIs the caller currently shows

  // Builds an onText handler that reports newly completed KPIs, on top of `base`.
  const partialReporter = (base: any[]) => {
    if (!opts.onPartial) return undefined;
    let lastScan = 0;
    return (content: string) => {
      const now = Date.now();
      if (now - lastScan < 700) return;
      lastScan = now;
      const partial = mergeItems(base, cleanItems(salvageItems(content)));
      if (partial.length > shown) {
        shown = partial.length;
        opts.onPartial!(partial);
      }
    };
  };

  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    const remaining = deadline - Date.now();
    if (remaining < 15_000) break;
    const left = models.length - i;
    const budget = i === 0 && left > 1 ? Math.min(opts.firstShareMs, remaining) : Math.floor(remaining / left);
    const started = Date.now();
    const modelDeadline = started + budget;
    if (shown > 0) {
      // A previous model showed partial KPIs and then failed: start over.
      shown = 0;
      opts.onPartial?.([]);
    }

    try {
      const first = await callRouter(apiKey, model, prompt, budget, partialReporter([]));
      let items = mergeItems([], cleanItems(first.items));
      let truncated = first.truncated;
      const wasTruncated = truncated;
      let continuations = 0;

      while (truncated && items.length < opts.targetItems && continuations < MAX_CONTINUATIONS) {
        const timeLeft = modelDeadline - Date.now();
        if (timeLeft < 15_000) break;
        continuations++;
        try {
          const more = await callRouter(
            apiKey, model, continuationPrompt(prompt, items, opts.targetItems - items.length), timeLeft, partialReporter(items),
          );
          items = mergeItems(items, cleanItems(more.items));
          truncated = more.truncated;
        } catch (err) {
          console.warn(`kpi: continuation ${continuations} for ${model} failed`, err);
          break; // keep what we already have
        }
      }

      const meta = { truncated: wasTruncated || undefined, continuations: continuations || undefined };
      if (items.length >= opts.minItems) {
        attempts.push({ model, ok: true, ms: Date.now() - started, items: items.length, ...meta });
        return { items, model, attempts };
      }
      attempts.push({
        model, ok: false, ms: Date.now() - started, items: items.length, ...meta,
        error: wasTruncated
          ? `Jawaban terpotong (batas token): hanya ${items.length} KPI lengkap (minimal ${opts.minItems}).`
          : `Hasil tidak lengkap: ${items.length} KPI valid (minimal ${opts.minItems}).`,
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
