import React, { useEffect, useMemo, useState } from 'react';
import { Check, Cpu, Eye, Loader2, RefreshCw, Search } from 'lucide-react';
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

const formatPrice = (v: number | null) => (v === null ? '-' : `$${v.toFixed(v < 1 ? 3 : 2)}`);
const formatContext = (n: number | null) =>
    n === null ? '-' : n >= 1_000_000 ? `${(n / 1_000_000).toFixed(n % 1_000_000 ? 1 : 0)}M` : `${Math.round(n / 1000)}K`;

export const AiModelSettings: React.FC = () => {
    const { success, error: toastError } = useToast();
    const [models, setModels] = useState<RouterModel[]>([]);
    const [current, setCurrent] = useState<string>('');
    const [selected, setSelected] = useState<string>('');
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [search, setSearch] = useState('');

    const load = async () => {
        setLoading(true);
        setLoadError(null);
        try {
            const { data: { session } } = await supabase.auth.getSession();
            if (!session?.access_token) throw new Error('Sesi tidak ditemukan. Silakan login ulang.');
            const res = await fetch('/api/admin/models', {
                headers: { Authorization: `Bearer ${session.access_token}` },
            });
            const payload = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(payload?.error || `HTTP ${res.status}`);
            setModels(payload.models || []);
            setCurrent(payload.current || '');
            setSelected(payload.current || '');
        } catch (e: any) {
            setLoadError(e?.message || String(e));
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        load();
    }, []);

    const filtered = useMemo(() => {
        const q = search.trim().toLowerCase();
        if (!q) return models;
        return models.filter(m => m.id.toLowerCase().includes(q) || (m.ownedBy || '').toLowerCase().includes(q));
    }, [models, search]);

    const currentListed = !current || models.some(m => m.id === current);

    const save = async () => {
        if (!selected || selected === current) return;
        setSaving(true);
        try {
            const { error } = await supabase
                .from('app_settings')
                .upsert({ key: 'ai_model', value: selected }, { onConflict: 'key' });
            if (error) throw error;
            setCurrent(selected);
            success(`Model AI diganti ke ${selected}`);
        } catch (e: any) {
            toastError(`Gagal menyimpan model: ${e?.message || e}`);
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
            <div className="border-b border-slate-200 bg-slate-50 px-6 py-4 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-3">
                <div>
                    <div className="font-semibold text-slate-900 flex items-center gap-2">
                        <Cpu className="w-4 h-4 text-brand-600" /> Model AI untuk Generate KPI
                    </div>
                    <div className="text-xs text-slate-500">
                        Aktif: <span className="font-mono text-slate-700">{current || '-'}</span>
                        {!currentListed && (
                            <span className="ml-2 text-amber-700">(tidak ada di daftar API key router — generate bisa gagal)</span>
                        )}
                    </div>
                </div>
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full lg:w-auto">
                    <div className="relative">
                        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                            value={search}
                            onChange={e => setSearch(e.target.value)}
                            placeholder="Cari model..."
                            className="pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg w-full sm:w-56 focus:outline-none focus:ring-2 focus:ring-brand-500"
                        />
                    </div>
                    <button
                        type="button"
                        onClick={load}
                        disabled={loading}
                        className="inline-flex items-center justify-center gap-2 px-3 py-2 text-sm border border-slate-300 rounded-lg hover:bg-slate-100 disabled:opacity-50"
                    >
                        <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
                    </button>
                    <button
                        type="button"
                        onClick={save}
                        disabled={saving || !selected || selected === current}
                        className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-brand-600 rounded-lg hover:bg-brand-700 disabled:opacity-50"
                    >
                        {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} Simpan
                    </button>
                </div>
            </div>

            {loadError ? (
                <div className="p-6 text-sm text-red-700 bg-red-50">Gagal memuat daftar model: {loadError}</div>
            ) : loading && models.length === 0 ? (
                <div className="p-10 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-brand-600" /></div>
            ) : (
                <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                        <thead className="bg-slate-50 text-slate-600 text-xs uppercase">
                            <tr>
                                <th className="px-6 py-3 text-left w-10"></th>
                                <th className="px-3 py-3 text-left">Model</th>
                                <th className="px-3 py-3 text-left">Provider</th>
                                <th className="px-3 py-3 text-right">Context</th>
                                <th className="px-3 py-3 text-right">Input / 1M</th>
                                <th className="px-3 py-3 text-right">Output / 1M</th>
                                <th className="px-6 py-3 text-left">Fitur</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                            {filtered.map(m => (
                                <tr
                                    key={m.id}
                                    onClick={() => setSelected(m.id)}
                                    className={`cursor-pointer ${selected === m.id ? 'bg-brand-50' : 'hover:bg-slate-50'}`}
                                >
                                    <td className="px-6 py-3">
                                        <input
                                            type="radio"
                                            name="ai_model"
                                            checked={selected === m.id}
                                            onChange={() => setSelected(m.id)}
                                            aria-label={m.id}
                                        />
                                    </td>
                                    <td className="px-3 py-3 font-mono text-slate-800">
                                        {m.id}
                                        {current === m.id && (
                                            <span className="ml-2 text-[10px] font-sans font-semibold uppercase text-green-700 bg-green-100 px-1.5 py-0.5 rounded">aktif</span>
                                        )}
                                    </td>
                                    <td className="px-3 py-3 text-slate-600">{m.ownedBy || '-'}</td>
                                    <td className="px-3 py-3 text-right text-slate-600 tabular-nums">{formatContext(m.contextLength)}</td>
                                    <td className="px-3 py-3 text-right text-slate-700 tabular-nums">{formatPrice(m.inputPerMillion)}</td>
                                    <td className="px-3 py-3 text-right text-slate-700 tabular-nums">{formatPrice(m.outputPerMillion)}</td>
                                    <td className="px-6 py-3 text-slate-500 text-xs">
                                        <span className="inline-flex items-center gap-2">
                                            {m.supportsVision && <span className="inline-flex items-center gap-1"><Eye className="w-3 h-3" /> vision</span>}
                                            {m.supportsReasoning && <span>reasoning</span>}
                                        </span>
                                    </td>
                                </tr>
                            ))}
                            {filtered.length === 0 && (
                                <tr><td colSpan={7} className="px-6 py-8 text-center text-slate-500">Tidak ada model chat.</td></tr>
                            )}
                        </tbody>
                    </table>
                </div>
            )}
            <div className="px-6 py-3 text-xs text-slate-500 border-t border-slate-100">
                Daftar ini mengikuti filter model pada API key router. Harga dalam USD per 1 juta token.
            </div>
        </div>
    );
};
