import type { Config } from "@netlify/functions";
import { GoogleGenAI, Type } from "@google/genai";
import { createClient } from "@supabase/supabase-js";

// Server-side proxy for Gemini. The API key lives only in the Netlify
// environment (GEMINI_API_KEY, no VITE_ prefix) and never reaches the browser.
// Only signed-in Supabase users may call it.

type Body = {
  jobDescription?: string;
  fileData?: { base64: string; mimeType: string } | null;
  isTaskBasedMode?: boolean;
  limit?: number;
  language?: "id" | "en";
};

const json = (status: number, data: unknown) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const responseSchema = {
  type: Type.ARRAY,
  items: {
    type: Type.OBJECT,
    properties: {
      roleName: { type: Type.STRING, description: "Nama Role/Jabatan spesifik pemilik KPI ini" },
      perspective: { type: Type.STRING, description: "Perspektif BSC (Financial, Customer, Internal Process, Learning & Growth)" },
      kpiName: { type: Type.STRING, description: "Nama Indikator Kinerja Utama" },
      type: { type: Type.STRING, description: "Jenis KPI (Outcome, Output, atau Activity)" },
      detail: { type: Type.STRING, description: "Penjelasan detail singkat tentang KPI ini" },
      task: { type: Type.STRING, description: "Teks asli tugas dan tanggung jawab yang mendasari KPI ini (Copy dari input)" },
      polarity: { type: Type.STRING, description: "Polaritas (Maximize/Minimize)" },
      unit: { type: Type.STRING, description: "Satuan pengukuran" },
      definition: { type: Type.STRING, description: "Definisi operasional KPI" },
      dataSource: { type: Type.STRING, description: "Sumber data" },
      formula: { type: Type.STRING, description: "Rumus perhitungan" },
      measurement: { type: Type.STRING, description: "Frekuensi pengukuran" },
      targetAudience: { type: Type.STRING, description: "Stakeholder utama" },
      measurementChallenges: { type: Type.STRING, description: "Potensi hambatan pengukuran" },
      scoringSystem: { type: Type.STRING, description: "Rekomendasi skema skoring lengkap dengan tabel/kriteria" },
    },
    required: ["perspective", "kpiName", "type", "detail", "polarity", "unit", "definition", "dataSource", "formula", "measurement"],
  },
};

function buildPrompt({ jobDescription = "", fileData, isTaskBasedMode, limit, language }: Body): string {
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

  if (fileData) {
    return `
        Bertindaklah sebagai konsultan HR expert.
        Analisis dokumen Job Description yang dilampirkan ini.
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

export default async (req: Request) => {
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  const geminiKey = process.env.GEMINI_API_KEY;
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  if (!geminiKey || !supabaseUrl || !supabaseAnonKey) {
    console.error("generate-kpis: missing GEMINI_API_KEY or Supabase env vars");
    return json(500, { error: "Server is not configured." });
  }

  // Require a valid Supabase session so the endpoint can't be used anonymously.
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return json(401, { error: "Silakan login terlebih dahulu." });
  const supabase = createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false } });
  const { data: userData, error: userError } = await supabase.auth.getUser(token);
  if (userError || !userData?.user) return json(401, { error: "Sesi tidak valid. Silakan login ulang." });

  let body: Body;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "Invalid JSON body" });
  }

  const limit = typeof body.limit === "number" ? Math.max(1, Math.min(Math.floor(body.limit), 50)) : undefined;
  const parts: any[] = [];
  if (body.fileData?.base64 && body.fileData?.mimeType) {
    parts.push({ inlineData: { data: body.fileData.base64, mimeType: body.fileData.mimeType } });
  }
  parts.push({ text: buildPrompt({ ...body, limit }) });

  try {
    const ai = new GoogleGenAI({ apiKey: geminiKey });
    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: { parts },
      config: { responseMimeType: "application/json", responseSchema },
    });
    const text = (response.text || "").replace(/```json/g, "").replace(/```/g, "").trim();
    const items = text ? JSON.parse(text) : [];
    return json(200, { items });
  } catch (err: any) {
    console.error("generate-kpis: Gemini error", err);
    return json(502, { error: err?.message || "Gagal menghubungi layanan AI." });
  }
};

export const config: Config = {
  path: "/api/generate-kpis",
};
