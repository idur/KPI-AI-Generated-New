import React, { useEffect, useMemo, useState } from 'react';
import { getTokenHistory, TokenTransaction } from '../services/tokenServiceCloud';
import { getGenerationJobs, getGenerationResult, GenerationJob } from '../services/generationHistory';
import { KPI } from '../types';
import {
    Calendar, Coins, ArrowDownLeft, RefreshCw, Loader2, ChevronDown, ChevronRight,
    Sparkles, ExternalLink, Cpu, AlertCircle,
} from 'lucide-react';

type Filter = 'all' | 'generate' | 'topup';

type LoadedResult =
    | { state: 'loading' }
    | { state: 'ready'; kpis: KPI[]; title: string; partial: boolean }
    | { state: 'error'; message: string };

interface TokenHistoryProps {
    /** Opens a past generation in the KPI dashboard (to view, edit, export or save to My Library). */
    onOpenResult?: (kpis: KPI[], title: string) => void;
}

const perspectiveColor = (p: string) => {
    const lower = (p || '').toLowerCase();
    if (lower.includes('financial')) return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    if (lower.includes('customer')) return 'bg-blue-50 text-blue-700 border-blue-200';
    if (lower.includes('internal') || lower.includes('process')) return 'bg-purple-50 text-purple-700 border-purple-200';
    if (lower.includes('learning') || lower.includes('growth')) return 'bg-amber-50 text-amber-700 border-amber-200';
    return 'bg-slate-50 text-slate-700 border-slate-200';
};

const generateLabel = (description: string) => description.replace(/^Generated KPIs:?\s*/i, '').trim();

export const TokenHistory: React.FC<TokenHistoryProps> = ({ onOpenResult }) => {
    const [history, setHistory] = useState<TokenTransaction[]>([]);
    const [jobs, setJobs] = useState<GenerationJob[]>([]);
    const [loading, setLoading] = useState(true);
    const [filter, setFilter] = useState<Filter>('all');
    const [expanded, setExpanded] = useState<string | null>(null);
    const [results, setResults] = useState<Record<string, LoadedResult>>({});

    const loadHistory = async () => {
        setLoading(true);
        const [tx, jb] = await Promise.all([getTokenHistory(), getGenerationJobs()]);
        setHistory(tx);
        setJobs(jb);
        setLoading(false);
    };

    useEffect(() => {
        loadHistory();

        const onVisibility = () => {
            if (document.visibilityState === 'visible') loadHistory();
        };

        window.addEventListener('tokens-updated', loadHistory);
        window.addEventListener('focus', loadHistory);
        document.addEventListener('visibilitychange', onVisibility);

        return () => {
            window.removeEventListener('tokens-updated', loadHistory);
            window.removeEventListener('focus', loadHistory);
            document.removeEventListener('visibilitychange', onVisibility);
        };
    }, []);

    const jobBySpend = useMemo(() => {
        const map = new Map<string, GenerationJob>();
        for (const j of jobs) if (j.spendTx && !j.isTest) map.set(j.spendTx, j);
        return map;
    }, [jobs]);

    const visible = history.filter(item =>
        filter === 'all' ? true : filter === 'generate' ? item.type === 'SPEND' : item.type !== 'SPEND',
    );
    const generateCount = history.filter(i => i.type === 'SPEND').length;

    const loadResult = async (jobId: string, force = false) => {
        if (!force && results[jobId]?.state === 'ready' && !(results[jobId] as any).partial) return;
        setResults(prev => ({ ...prev, [jobId]: { state: 'loading' } }));
        try {
            const r = await getGenerationResult(jobId);
            setResults(prev => ({ ...prev, [jobId]: { state: 'ready', ...r } }));
        } catch (e: any) {
            setResults(prev => ({ ...prev, [jobId]: { state: 'error', message: e?.message || String(e) } }));
        }
    };

    const toggle = (item: TokenTransaction) => {
        if (item.type !== 'SPEND') return;
        if (expanded === item.id) {
            setExpanded(null);
            return;
        }
        setExpanded(item.id);
        const job = jobBySpend.get(item.id);
        if (job) loadResult(job.id);
    };

    const formatDate = (dateString: string) => {
        return new Date(dateString).toLocaleDateString('id-ID', {
            day: 'numeric',
            month: 'long',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        });
    };

    const renderDetail = (item: TokenTransaction) => {
        const job = jobBySpend.get(item.id);
        if (!job) {
            return (
                <div className="text-sm text-slate-500 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4" />
                    Hasil generate ini tidak tersimpan (dibuat sebelum fitur riwayat generate tersedia).
                </div>
            );
        }
        const r = results[job.id];
        if (!r || r.state === 'loading') {
            return (
                <div className="text-sm text-slate-500 flex items-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin" /> Memuat hasil...
                </div>
            );
        }
        if (r.state === 'error') {
            return <div className="text-sm text-red-600">Gagal memuat hasil: {r.message}</div>;
        }
        return (
            <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span className="font-semibold text-slate-700">{r.kpis.length} KPI</span>
                    <span>·</span>
                    <span>{job.framework === 'general' ? 'Umum (tanpa BSC)' : 'Balanced Scorecard'}</span>
                    <span>·</span>
                    <span>{job.language === 'en' ? 'English' : 'Indonesia'}</span>
                    {job.model && (
                        <>
                            <span>·</span>
                            <span className="inline-flex items-center gap-1 font-mono"><Cpu className="w-3 h-3" />{job.model}</span>
                        </>
                    )}
                    {r.partial && (
                        <span className="text-amber-700 inline-flex items-center gap-1">
                            <Loader2 className="w-3 h-3 animate-spin" /> masih diproses
                            <button type="button" className="underline" onClick={() => loadResult(job.id, true)}>muat ulang</button>
                        </span>
                    )}
                </div>
                {r.kpis.length === 0 ? (
                    <div className="text-sm text-slate-500">Belum ada KPI.</div>
                ) : (
                    <ol className="space-y-1.5">
                        {r.kpis.map((k, i) => (
                            <li key={k.id} className="flex items-start gap-2 text-sm">
                                <span className="text-slate-400 tabular-nums w-5 text-right shrink-0">{i + 1}.</span>
                                <span className="text-slate-800 flex-1">{k.kpiName}</span>
                                <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium border shrink-0 ${perspectiveColor(k.perspective)}`}>
                                    {k.perspective}
                                </span>
                            </li>
                        ))}
                    </ol>
                )}
                {onOpenResult && r.kpis.length > 0 && (
                    <button
                        type="button"
                        onClick={() => onOpenResult(r.kpis, r.title)}
                        className="inline-flex items-center gap-2 px-3 py-2 text-sm font-semibold text-white bg-brand-600 rounded-lg hover:bg-brand-700"
                    >
                        <ExternalLink className="w-4 h-4" /> Buka di Dashboard
                    </button>
                )}
                {onOpenResult && r.kpis.length > 0 && (
                    <p className="text-xs text-slate-400">Di dashboard Anda bisa melihat detail, mengedit, export, atau menyimpan ke My Library.</p>
                )}
            </div>
        );
    };

    const tabs: Array<{ key: Filter; label: string }> = [
        { key: 'all', label: 'Semua' },
        { key: 'generate', label: `Generate KPI (${generateCount})` },
        { key: 'topup', label: 'Top Up' },
    ];

    return (
        <div className="max-w-4xl mx-auto px-4 py-8">
            <div className="flex items-center justify-between mb-6">
                <div>
                    <h2 className="text-2xl font-bold text-slate-900">Riwayat</h2>
                    <p className="text-slate-500">Penggunaan token, pembelian token, dan hasil setiap generate KPI.</p>
                </div>
                <button
                    onClick={loadHistory}
                    className="p-2 text-slate-500 hover:text-brand-600 hover:bg-slate-100 rounded-lg transition-colors"
                    title="Refresh"
                >
                    <RefreshCw className={`w-5 h-5 ${loading ? 'animate-spin' : ''}`} />
                </button>
            </div>

            <div className="flex items-center gap-2 mb-4">
                {tabs.map(t => (
                    <button
                        key={t.key}
                        type="button"
                        onClick={() => setFilter(t.key)}
                        className={`px-3 py-1.5 text-sm rounded-lg font-medium transition-colors ${filter === t.key ? 'bg-brand-600 text-white' : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'}`}
                    >
                        {t.label}
                    </button>
                ))}
            </div>

            <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
                {loading && history.length === 0 ? (
                    <div className="p-12 text-center">
                        <Loader2 className="w-8 h-8 text-brand-600 animate-spin mx-auto mb-3" />
                        <p className="text-slate-500">Memuat riwayat...</p>
                    </div>
                ) : visible.length === 0 ? (
                    <div className="p-12 text-center">
                        <div className="w-16 h-16 bg-slate-100 rounded-full flex items-center justify-center mx-auto mb-4">
                            <Coins className="w-8 h-8 text-slate-400" />
                        </div>
                        <h3 className="text-lg font-medium text-slate-900">Belum ada riwayat</h3>
                        <p className="text-slate-500">Penggunaan token dan hasil generate Anda akan muncul di sini.</p>
                    </div>
                ) : (
                    <div className="divide-y divide-slate-100">
                        {visible.map((item) => {
                            const isSpend = item.type === 'SPEND';
                            const job = isSpend ? jobBySpend.get(item.id) : undefined;
                            const isOpen = expanded === item.id;
                            return (
                                <div key={item.id}>
                                    <div
                                        role={isSpend ? 'button' : undefined}
                                        tabIndex={isSpend ? 0 : undefined}
                                        onClick={() => toggle(item)}
                                        onKeyDown={e => { if (isSpend && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggle(item); } }}
                                        className={`p-4 sm:p-6 flex items-center justify-between transition-colors ${isSpend ? 'cursor-pointer hover:bg-slate-50' : ''} ${isOpen ? 'bg-slate-50' : ''}`}
                                    >
                                        <div className="flex items-center gap-4 min-w-0">
                                            <div className={`w-10 h-10 shrink-0 rounded-full flex items-center justify-center ${item.type === 'PURCHASE' ? 'bg-green-100 text-green-600' :
                                                item.type === 'DAILY_RESET' ? 'bg-blue-100 text-blue-600' :
                                                    'bg-amber-100 text-amber-600'
                                                }`}>
                                                {item.type === 'PURCHASE' ? <ArrowDownLeft className="w-5 h-5" /> :
                                                    item.type === 'DAILY_RESET' ? <RefreshCw className="w-5 h-5" /> :
                                                        <Sparkles className="w-5 h-5" />}
                                            </div>
                                            <div className="min-w-0">
                                                <h4 className="font-medium text-slate-900 flex items-center gap-2">
                                                    {item.type === 'PURCHASE' ? 'Top Up Token' :
                                                        item.type === 'DAILY_RESET' ? 'Reset Harian' :
                                                            'Generate KPI'}
                                                    {isSpend && job?.status === 'running' && (
                                                        <span className="text-[11px] font-normal text-amber-700 bg-amber-50 border border-amber-200 rounded px-1.5">diproses</span>
                                                    )}
                                                </h4>
                                                <p className="text-sm text-slate-500 truncate">
                                                    {isSpend ? generateLabel(item.description) || 'Tanpa judul' : item.description}
                                                </p>
                                                <div className="flex items-center gap-1.5 mt-1 text-xs text-slate-400">
                                                    <Calendar className="w-3 h-3" />
                                                    <span>{formatDate(item.created_at)}</span>
                                                    {isSpend && (
                                                        <span className="ml-2 text-brand-600">{job ? (isOpen ? 'Tutup hasil' : 'Lihat hasil') : ''}</span>
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                        <div className="flex items-center gap-3 shrink-0">
                                            <div className={`text-right font-bold ${item.amount > 0 ? 'text-green-600' : 'text-slate-900'}`}>
                                                {item.amount > 0 ? '+' : ''}{item.amount} Token
                                            </div>
                                            {isSpend && (isOpen
                                                ? <ChevronDown className="w-4 h-4 text-slate-400" />
                                                : <ChevronRight className="w-4 h-4 text-slate-400" />)}
                                        </div>
                                    </div>
                                    {isOpen && (
                                        <div className="px-4 sm:px-6 pb-5 pt-1 sm:pl-20 bg-slate-50 border-t border-slate-100">
                                            {renderDetail(item)}
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
        </div>
    );
};
