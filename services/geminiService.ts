
import { supabase } from "./supabaseClient";
import { KPI } from "../types";

// Helper to create a unique ID
const generateId = () => Math.random().toString(36).substr(2, 9);

export class GenerateError extends Error {
  constructor(message: string, public status: number, public code?: string) {
    super(message);
  }
}

export const generateKPIsFromJobDescription = async (
  jobDescription: string,
  doc?: { text: string; name?: string } | null,
  isTaskBasedMode: boolean = false,
  limit?: number,
  language: 'id' | 'en' = 'id',
  onProgress?: (kpis: KPI[]) => void,
  forcedJobLabel?: string // New optional parameter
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
      }),
    });

    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new GenerateError(payload?.error || `Gagal menghasilkan KPI (HTTP ${res.status}).`, res.status, payload?.code);
    }

    const rawData: any[] = Array.isArray(payload?.items) ? payload.items : [];

    // Transform into internal KPI interface
    const finalKPIs = rawData.map((item: any) => {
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
        id: generateId(),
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

    // Call onProgress with final result if provided
    if (onProgress) onProgress(finalKPIs);

    return finalKPIs;

  } catch (error) {
    console.error("KPI generation error:", error);
    throw error;
  }
};
