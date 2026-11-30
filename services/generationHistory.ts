import { supabase } from './supabaseClient';
import { KPI } from '../types';
import { mapRawKPIs } from './geminiService';

// Every KPI generation is stored server-side as a kpi_jobs row (RLS: users read
// only their own). kpi_jobs.spend_tx points at the SPEND row in
// token_transactions, which is how the history page links a token use to the
// KPIs it produced, even when they were never saved to My Library.

export interface GenerationJob {
    id: string;
    spendTx: string | null;
    status: 'pending' | 'running' | 'done' | 'error';
    model: string | null;
    framework: 'bsc' | 'general';
    language: 'id' | 'en';
    createdAt: string;
    isTest: boolean;
}

export const getGenerationJobs = async (): Promise<GenerationJob[]> => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return [];

    const { data, error } = await supabase
        .from('kpi_jobs')
        .select('id, spend_tx, status, model, created_at, framework:request->>framework, language:request->>language, test:request->>test')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(500);

    if (error) {
        console.warn('[History] Could not load generation jobs:', error.message);
        return [];
    }

    return (data || []).map((r: any) => ({
        id: r.id,
        spendTx: r.spend_tx,
        status: r.status,
        model: r.model,
        framework: r.framework === 'general' ? 'general' : 'bsc',
        language: r.language === 'en' ? 'en' : 'id',
        createdAt: r.created_at,
        isTest: r.test === 'true',
    }));
};

/** Role label for CSV jobs, whose prompt starts with "Role: <name>". */
const csvRole = (jobDescription: string): string | undefined => {
    const first = jobDescription.split('\n')[0] || '';
    return first.startsWith('Role: ') ? first.slice(6).trim() || undefined : undefined;
};

export const getGenerationResult = async (jobId: string): Promise<{ kpis: KPI[]; title: string; partial: boolean }> => {
    const { data, error } = await supabase
        .from('kpi_jobs')
        .select('status, result, jobDescription:request->>jobDescription, companyId:request->>companyId, companyName:request->>companyName, unitId:request->>unitId, unitPath:request->>unitPath')
        .eq('id', jobId)
        .maybeSingle();

    if (error) throw new Error(error.message);
    if (!data) throw new Error('Hasil generate tidak ditemukan.');

    const items: any[] = Array.isArray(data.result?.items) ? data.result.items : [];
    const jobDescription: string = data.jobDescription || '';
    const role = csvRole(jobDescription);
    const kpis = mapRawKPIs(items, { jobDescription, forcedJobLabel: role }).map(k => ({
        ...k,
        companyId: data.companyId || null,
        companyName: data.companyName || null,
        orgUnitId: data.unitId || null,
        orgUnit: data.unitPath || null,
    }));
    const title = role || kpis[0]?.jobDescription || jobDescription.split('\n')[0].slice(0, 80) || 'Hasil Generate';
    return { kpis, title, partial: data.status !== 'done' };
};
