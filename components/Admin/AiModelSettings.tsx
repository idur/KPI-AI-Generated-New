import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, CheckCircle2, Cpu, Eye, FlaskConical, Loader2, RefreshCw, Search, XCircle } from 'lucide-react';
import { supabase } from '../../services/supabaseClient';
import { useToast } from '../../contexts/ToastContext';

type RouterModel = {
    id: string;
    name: string;
    ownedBy: string | null;
    contextLength: number | null;
    supportsVision: boolean;
    supportsReasoning: boolean;
    inputPerMillion: number | null;
    outputPerMillion: number | null;
};

type TestResult =
    | { state: 'running'; startedAt: number }
    | { state: 'ok'; items: number; ms: number; continuations?: number }
    | { state: 'failed'; error: string; ms?: number };

const SLOT_LABELS = ['Utama', 'Cadangan 1', 'Cadangan 2'];
const SLOT_HINTS = [
    'Dipakai untuk setiap generate.',
    'Dicoba jika model utama gagal (error, timeout, JSON tidak valid, hasil tidak lengkap).',
    'Opsional. Dicoba jika cadangan 1 juga gagal.',
];

const formatPrice = (v: number | null) => (v === null ? '-' : `$${v.toFixed(v < 1 ? 3 : 2)}`);
const formatContext = (n: number | null) =>
    n === null ? '-' : n >= 1_000_000 ? `${(n / 1_000_000).toFixed(n % 1_000_000 ? 1 : 0)}M` : `${Math.round(n / 1000)}K`;
const formatSecs = (ms: number) => `${Math.round(ms / 1000)} dtk`;

const authHeader = async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) throw new Error('Sesi tidak ditemukan. Silakan login ulang.');
    return { Authorization: `Bearer ${session.access_token}` };
};

export const AiModelSettings: React.FC = () => {
    const { success, error: toastError } = useToast();
    const [models, setModels] = useState<RouterModel[]>([]);
    const [maxModels, setMaxModels] = useState(3);
    const [saved, setSaved] = useState<string[]>([]);
    const [slots, setSlots] = useState<string[]>(['', '', '']);
    const [tests, setTests] = useState<Record<string, TestResult>>({});
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [search, setSearch] = useState('');
    const [, setTick] = useState(0);
    const mounted = useRef(true);

    useEffect(() => () => { mounted.current = false; }, []);

    const load = async () => {
        setLoading(true);
        setLoadError(null);
        try {
            const res = await fetch('/api/admin/models', { headers: await authHeader() });
            const payload = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(payload?.error || `HTTP ${res.status}`);
            const current: string[] = Array.isArray(payload.current) ? payload.current : [];
            const max = typeof payload.maxModels === 'number' ? payload.maxModels : 3;
            setModels(payload.models || []);
            setMaxModels(max);
            setSaved(current);
            setSlots(Array.from({ length: max }, (_, i) => current[i] || ''));
        } catch (e: any) {
            setLoadError(e?.message || String(e));
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        load();
    }, []);

    // Re-render every second while a test runs, for the elapsed-time counter.
    const anyRunning = Object.values(tests).some(t => t.state === 'running');
    useEffect(() => {
        if (!anyRunning) return;
        const t = setInterval(() => setTick(x => x + 1), 1000);
        return () => clearInterval(t);
    }, [anyRunning]);

    const modelById = useMemo(() => new Map(models.map(m => [m.id, m])), [models]);
    const chosen = slots.map(s => s.trim()).filter(Boolean);
    const hasDuplicate = new Set(chosen).size !== chosen.length;
    const failedChosen = chosen.filter(m => tests[m]?.state === 'failed');
    const untestedChosen = chosen.filter(m => !tests[m]);
    const unchanged = chosen.join('|') === saved.join('|');

    const filtered = useMemo(() => {
        const q = search.trim().toLowerCase();
        if (!q) return models;
        return models.filter(m => m.id.toLowerCase().includes(q) || (m.ownedBy || '').toLowerCase().includes(q));
    }, [models, search]);

    const setSlot = (i: number, value: string) => setSlots(prev => prev.map((v, j) => (j === i ? value : v)));

    const runTest = async (model: string) => {
        if (!model) return;
        setTests(prev => ({ ...prev, [model]: { state: 'running', startedAt: Date.now() } }));
        try {
            const res = await fetch('/api/admin/test-model', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...(await authHeader()) },
                body: JSON.stringify({ model }),
            });
            const payload = await res.json().catch(() => ({}));
            if (!res.ok || !payload.jobId) throw new Error(payload?.error || `HTTP ${res.status}`);

            const started = Date.now();
            while (mounted.current && Date.now() - started < 15 * 60_000) {
                await new Promise(r => setTimeout(r, 3000));
                const { data } = await supabase
                    .from('kpi_jobs')
                    .select('status, result, error')
                    .eq('id', payload.jobId)
                    .maybeSingle();
                const attempt = Array.isArray(data?.result?.attempts) ? data.result.attempts[0] : undefined;
                if (data?.status === 'done') {
                    setTests(prev => ({
                        ...prev,
                        [model]: { state: 'ok', items: data.result?.items?.length ?? 0, ms: attempt?.ms ?? Date.now() - started, continuations: attempt?.continuations },
                    }));
                    return;
                }
                if (data?.status === 'error') {
                    setTests(prev => ({
                        ...prev,
                        [model]: { state: 'failed', error: attempt?.error || data.error || 'Gagal', ms: attempt?.ms },
                    }));
                    return;
                }
            }
            throw new Error('Tes terlalu lama.');
        } catch (e: any) {
            setTests(prev => ({ ...prev, [model]: { state: 'failed', error: e?.message || String(e) } }));
        }
    };

    const save = async () => {
        if (!chosen.length || hasDuplicate || failedChosen.length) return;
        setSaving(true);
        try {
            const { error } = await supabase
                .from('app_settings')
                .upsert({ key: 'ai_models', value: chosen }, { onConflict: 'key' });
            if (error) throw error;
            setSaved(chosen);
            success(`Urutan model disimpan: ${chosen.join(' → ')}`);
        } catch (e: any) {
            toastError(`Gagal menyimpan: ${e?.message || e}`);
        } finally {
            setSaving(false);
        }
    };

    const renderTest = (model: string) => {
        const t = tests[model];
        if (!model) return null;
        if (!t) return <span className="text-xs text-slate-400">Belum dites</span>;
        if (t.state === 'running') {
            return (
                <span className="inline-flex items-center gap-1 text-xs text-brand-700">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> Menguji… {formatSecs(Date.now() - t.startedAt)}
                </span>
            );
        }
        if (t.state === 'ok') {
            return (
                <span className="inline-flex items-center gap-1 text-xs text-green-700">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Lolos: {t.items} KPI, {formatSecs(t.ms)}
                    {t.continuations ? <span className="text-amber-700">(jawaban terpotong, dilanjutkan {t.continuations}×)</span> : null}
                </span>
            );
        }
        return (
            <span className="inline-flex items-start gap-1 text-xs text-red-700" title={t.error}>
                <XCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                <span className="line-clamp-2">Gagal{t.ms ? ` (${formatSecs(t.ms)})` : ''}: {t.error}</span>
            </span>
        );
    };

    return (
        <div className="space-y-6">
            <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
                <div className="border-b border-slate-200 bg-slate-50 px-6 py-4 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-3">
                    <div>
                        <div className="font-semibold text-slate-900 flex items-center gap-2">
                            <Cpu className="w-4 h-4 text-brand-600" /> Urutan Model AI untuk Generate KPI
                        </div>
                        <div className="text-xs text-slate-500">
                            Aktif: <span className="font-mono text-slate-700">{saved.join(' → ') || '-'}</span>
                        </div>
                    </div>
                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={load}
                            disabled={loading}
                            className="inline-flex items-center gap-2 px-3 py-2 text-sm border border-slate-300 rounded-lg hover:bg-slate-100 disabled:opacity-50"
                        >
                            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
                        </button>
                        <button
                            type="button"
                            onClick={save}
                            disabled={saving || unchanged || !chosen.length || hasDuplicate || failedChosen.length > 0}
                            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-brand-600 rounded-lg hover:bg-brand-700 disabled:opacity-50"
                        >
                            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} Simpan
                        </button>
                    </div>
                </div>

                {loadError ? (
                    <div className="p-6 text-sm text-red-700 bg-red-50">Gagal memuat daftar model: {loadError}</div>
                ) : (
                    <div className="divide-y divide-slate-100">
                        {slots.slice(0, maxModels).map((value, i) => {
                            const m = value ? modelById.get(value) : undefined;
                            return (
                                <div key={i} className="px-6 py-4 grid grid-cols-1 md:grid-cols-[140px_1fr_auto] gap-3 items-start">
                                    <div>
                                        <div className="text-sm font-semibold text-slate-800">{i + 1}. {SLOT_LABELS[i]}</div>
                                        <div className="text-xs text-slate-500">{SLOT_HINTS[i]}</div>
                                    </div>
                                    <div className="space-y-1">
                                        <select
                                            value={value}
                                            onChange={e => setSlot(i, e.target.value)}
                                            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white font-mono focus:outline-none focus:ring-2 focus:ring-brand-500"
                                        >
                                            <option value="">{i === 0 ? '— pilih model —' : '— tidak dipakai —'}</option>
                                            {value && !m && <option value={value}>{value} (tidak ada di daftar)</option>}
                                            {models.map(opt => (
                                                <option key={opt.id} value={opt.id}>
                                                    {opt.id} · in {formatPrice(opt.inputPerMillion)} / out {formatPrice(opt.outputPerMillion)}
                                                </option>
                                            ))}
                                        </select>
                                        <div className="min-h-[1.25rem]">{renderTest(value)}</div>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => runTest(value)}
                                        disabled={!value || tests[value]?.state === 'running'}
                                        className="inline-flex items-center justify-center gap-2 px-3 py-2 text-sm border border-slate-300 rounded-lg hover:bg-slate-100 disabled:opacity-50"
                                    >
                                        <FlaskConical className="w-4 h-4" /> Tes
                                    </button>
                                </div>
                            );
                        })}
                    </div>
                )}

                <div className="px-6 py-3 text-xs border-t border-slate-100 space-y-1">
                    {hasDuplicate && (
                        <div className="text-red-700">Model yang sama dipilih lebih dari sekali.</div>
                    )}
                    {failedChosen.length > 0 && (
                        <div className="text-red-700">Tidak bisa disimpan: {failedChosen.join(', ')} gagal dites. Ganti model atau tes ulang.</div>
                    )}
                    {!failedChosen.length && untestedChosen.length > 0 && !unchanged && (
                        <div className="text-amber-700 flex items-center gap-1">
                            <AlertTriangle className="w-3.5 h-3.5" /> Belum dites: {untestedChosen.join(', ')}. Disarankan tes dulu (±1 menit, tidak memotong token).
                        </div>
                    )}
                    <div className="text-slate-500">
                        Tes menjalankan prompt KPI sungguhan (contoh job description) dan memeriksa hasilnya valid. Jawaban yang terpotong karena batas
                        token dilanjutkan otomatis. Gagal karena API key router (401) tidak dicoba ke model cadangan, karena semua
                        model akan gagal sama; model yang tidak diizinkan key (403) dilewati ke cadangan.
                    </div>
                </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
                <div className="border-b border-slate-200 bg-slate-50 px-6 py-3 flex items-center justify-between gap-3">
                    <div className="text-sm font-semibold text-slate-800">Daftar model router ({models.length})</div>
                    <div className="relative">
                        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                            value={search}
                            onChange={e => setSearch(e.target.value)}
                            placeholder="Cari model..."
                            className="pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg w-56 focus:outline-none focus:ring-2 focus:ring-brand-500"
                        />
                    </div>
                </div>
                {loading && models.length === 0 ? (
                    <div className="p-10 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-brand-600" /></div>
                ) : (
                    <div className="overflow-x-auto max-h-[420px]">
                        <table className="w-full text-sm">
                            <thead className="bg-slate-50 text-slate-600 text-xs uppercase sticky top-0">
                                <tr>
                                    <th className="px-6 py-3 text-left">Model</th>
                                    <th className="px-3 py-3 text-left">Provider</th>
                                    <th className="px-3 py-3 text-right">Context</th>
                                    <th className="px-3 py-3 text-right">Input / 1M</th>
                                    <th className="px-3 py-3 text-right">Output / 1M</th>
                                    <th className="px-6 py-3 text-left">Fitur</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                                {filtered.map(m => {
                                    const slot = chosen.indexOf(m.id);
                                    return (
                                        <tr key={m.id} className={slot >= 0 ? 'bg-brand-50' : ''}>
                                            <td className="px-6 py-2 font-mono text-slate-800">
                                                {m.id}
                                                {slot >= 0 && (
                                                    <span className="ml-2 text-[10px] font-sans font-semibold uppercase text-brand-700 bg-brand-100 px-1.5 py-0.5 rounded">
                                                        {SLOT_LABELS[slot]}
                                                    </span>
                                                )}
                                            </td>
                                            <td className="px-3 py-2 text-slate-600">{m.ownedBy || '-'}</td>
                                            <td className="px-3 py-2 text-right text-slate-600 tabular-nums">{formatContext(m.contextLength)}</td>
                                            <td className="px-3 py-2 text-right text-slate-700 tabular-nums">{formatPrice(m.inputPerMillion)}</td>
                                            <td className="px-3 py-2 text-right text-slate-700 tabular-nums">{formatPrice(m.outputPerMillion)}</td>
                                            <td className="px-6 py-2 text-slate-500 text-xs">
                                                <span className="inline-flex items-center gap-2">
                                                    {m.supportsVision && <span className="inline-flex items-center gap-1"><Eye className="w-3 h-3" /> vision</span>}
                                                    {m.supportsReasoning && <span>reasoning</span>}
                                                </span>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}
                <div className="px-6 py-3 text-xs text-slate-500 border-t border-slate-100">Harga dalam USD per 1 juta token.</div>
            </div>
        </div>
    );
};
