
import { supabase } from "./supabaseClient";
import { KPI } from "../types";

// Helper to create a unique ID
const generateId = () => Math.random().toString(36).substr(2, 9);

export class GenerateError extends Error {
  constructor(message: string, public status: number, public code?: string) {
    super(message);
  }
}

const POLL_INTERVAL_MS = 2000;
const POLL_TIMEOUT_MS = 15 * 60_000;

const waitForJob = async (jobId: unknown, onPartial?: (items: any[]) => void): Promise<any[]> => {
  if (typeof jobId !== 'string') throw new GenerateError('Respons server tidak valid.', 500);
  const started = Date.now();
  let shown = -1;
  while (Date.now() - started < POLL_TIMEOUT_MS) {
    await new Promise(r => setTimeout(r, POLL_INTERVAL_MS));
    const { data, error } = await supabase
      .from('kpi_jobs')
      .select('status, result, error')
      .eq('id', jobId)
      .maybeSingle();
    if (error) {
      console.warn('[KPI job] poll failed, retrying:', error.message);
      continue;
    }
    if (data?.status === 'done') {
      return Array.isArray(data.result?.items) ? data.result.items : [];
    }
    // While running, the worker stores the KPIs completed so far.
    if (data?.status === 'running' && onPartial && Array.isArray(data.result?.items) && data.result.items.length !== shown) {
      shown = data.result.items.length;
      onPartial(data.result.items);
    }
    if (data?.status === 'error') {
      throw new GenerateError(data.error || 'Gagal menghasilkan KPI. Token tidak dipotong.', 502);
    }
  }
  throw new GenerateError('Proses AI terlalu lama. Jika gagal, token akan dikembalikan otomatis saat Anda generate berikutnya.', 504);
};

/**
 * Converts raw model output into the app's KPI objects. Also used to reopen a
 * past generation from the history page. Partial results get ids derived from
 * their position so cards keep their identity between polls.
 */
export const mapRawKPIs = (
  rawData: any[],
  opts: { jobDescription: string; isTaskBasedMode?: boolean; forcedJobLabel?: string; partial?: boolean },
): KPI[] => {
  const { jobDescription, isTaskBasedMode = false, forcedJobLabel, partial = false } = opts;
  return rawData.map((item: any, index: number) => {
      // Determine Job Description Label
      let jobDescLabel = "Uploaded Document";

      if (forcedJobLabel) {
        jobDescLabel = forcedJobLabel;
      } else {
        // Priority 1: AI Extracted Role Name (from both CSV and Doc modes)
        if (item.roleName && item.roleName !== "Unknown" && item.roleName.length > 2) {
            jobDescLabel = item.roleName;
        } 
        // Priority 2: Fallback logic
        else if (isTaskBasedMode) {
            jobDescLabel = jobDescription.split('\n')[0].replace('Role: ', '').trim() || "CSV Import";
        } else {
            // For standard mode, if AI failed to identify, fallback to input or filename
            // We can try to be smarter here if jobDescription is just "Generated Result" or "Analisis..."
            if (jobDescription && !jobDescription.startsWith("Generated") && !jobDescription.startsWith("Analisis")) {
                jobDescLabel = jobDescription;
            } else {
                 jobDescLabel = "Untitled Role";
            }
        }
      }

      return {
        id: partial ? `partial-${index}` : generateId(),
        jobDescription: jobDescLabel,
        perspective: item.perspective,
        kpiName: item.kpiName,
        type: item.type,
        detail: item.detail,
        task: item.task || '-',
        polarity: item.polarity,
        unit: item.unit,
        definition: item.definition,
        dataSource: item.dataSource,
        formula: item.formula,
        measurement: item.measurement,
        targetAudience: item.targetAudience,
        measurementChallenges: item.measurementChallenges,
        scoringSystem: item.scoringSystem
      };
    });
};

export const generateKPIsFromJobDescription = async (
  jobDescription: string,
  doc?: { text: string; name?: string } | null,
  isTaskBasedMode: boolean = false,
  limit?: number,
  language: 'id' | 'en' = 'id',
  onProgress?: (kpis: KPI[]) => void,
  forcedJobLabel?: string, // New optional parameter
  framework: 'bsc' | 'general' = 'bsc',
  org?: { companyId: string | null; unitId: string | null } | null
): Promise<KPI[]> => {

  // The model is called server-side by the Netlify Function at /api/generate-kpis
  // (LLM router, model chosen by the admin). That function also deducts the
  // token, so the browser never touches balances or API keys.
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) {
    throw new Error("Silakan login terlebih dahulu untuk menghasilkan KPI.");
  }

  try {
    const res = await fetch('/api/generate-kpis', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({
        jobDescription,
        documentText: doc?.text || null,
        documentName: forcedJobLabel || doc?.name || null,
        isTaskBasedMode,
        limit,
        language,
        framework,
        companyId: org?.companyId || null,
        unitId: org?.unitId || null,
      }),
    });

    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new GenerateError(payload?.error || `Gagal menghasilkan KPI (HTTP ${res.status}).`, res.status, payload?.code);
    }

    const toKPIs = (rawData: any[], partial = false): KPI[] =>
      mapRawKPIs(rawData, { jobDescription, isTaskBasedMode, forcedJobLabel, partial });

    // The server answers 202 with a job id; the model runs in a background
    // function and we poll our own kpi_jobs row (RLS: own rows only),
    // showing the KPIs completed so far while the model is still writing.
    const rawData: any[] = Array.isArray(payload?.items)
      ? payload.items
      : await waitForJob(payload?.jobId, onProgress ? (items) => onProgress(toKPIs(items, true)) : undefined);

    const finalKPIs = toKPIs(rawData);

    // Call onProgress with final result if provided
    if (onProgress) onProgress(finalKPIs);

    return finalKPIs;

  } catch (error) {
    console.error("KPI generation error:", error);
    throw error;
  }
};
