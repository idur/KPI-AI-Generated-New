import React, { useEffect, useMemo, useState } from 'react';
import { Building2 } from 'lucide-react';
import { Company, FlatUnit, flattenUnits, listCompanies, listUnits } from '../../services/orgService';

export interface OrgSelection {
    companyId: string | null;
    companyName: string | null;
    unitId: string | null;
    unitPath: string | null;
}

export const EMPTY_ORG: OrgSelection = { companyId: null, companyName: null, unitId: null, unitPath: null };

interface Props {
    value: OrgSelection;
    onChange: (v: OrgSelection) => void;
    onManage?: () => void;
    disabled?: boolean;
    /** Section label; defaults to the generator wording. */
    label?: string;
    /** Show the "AI will read ..." explanation (generator only). */
    showHint?: boolean;
    className?: string;
}

/** Company + unit selector for the generator. The server reads that company's context. */
export const OrgContextPicker: React.FC<Props> = ({ value, onChange, onManage, disabled, label = 'Konteks organisasi (opsional)', showHint = true, className = 'p-4 bg-white' }) => {
    const [companies, setCompanies] = useState<Company[]>([]);
    const [units, setUnits] = useState<FlatUnit[]>([]);

    useEffect(() => {
        listCompanies().then(setCompanies).catch(() => setCompanies([]));
    }, []);

    useEffect(() => {
        if (!value.companyId) {
            setUnits([]);
            return;
        }
        listUnits(value.companyId).then(u => setUnits(flattenUnits(u))).catch(() => setUnits([]));
    }, [value.companyId]);

    // Drop a selection whose company was deleted elsewhere.
    useEffect(() => {
        if (value.companyId && companies.length && !companies.some(c => c.id === value.companyId)) onChange(EMPTY_ORG);
    }, [companies]);

    const selectCls = 'text-sm bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-slate-700 focus:outline-none focus:ring-2 focus:ring-brand-500/20 disabled:opacity-60 w-full';
    const companyHasContext = useMemo(() => {
        const c = companies.find(x => x.id === value.companyId);
        return Boolean(c && (c.vision || c.mission));
    }, [companies, value.companyId]);

    return (
        <div className={className}>
            <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold uppercase text-slate-500 flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5" /> {label}
                </span>
                {onManage && (
                    <button type="button" onClick={onManage} className="text-xs text-brand-600 hover:underline">
                        {companies.length ? 'Kelola' : 'Buat perusahaan'}
                    </button>
                )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <select
                    className={selectCls}
                    disabled={disabled}
                    value={value.companyId || ''}
                    onChange={e => {
                        const c = companies.find(x => x.id === e.target.value);
                        onChange(c ? { companyId: c.id, companyName: c.name, unitId: null, unitPath: null } : EMPTY_ORG);
                    }}
                >
                    <option value="">— Tanpa perusahaan —</option>
                    {companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
                <select
                    className={selectCls}
                    disabled={disabled || !value.companyId}
                    value={value.unitId || ''}
                    onChange={e => {
                        const u = units.find(x => x.id === e.target.value);
                        onChange({ ...value, unitId: u?.id ?? null, unitPath: u?.path ?? null });
                    }}
                >
                    <option value="">{value.companyId ? '— Level perusahaan —' : '— Pilih perusahaan dulu —'}</option>
                    {units.map(u => (
                        <option key={u.id} value={u.id}>
                            {'  '.repeat(u.depth)}{u.depth ? '└ ' : ''}{u.name} ({u.level})
                        </option>
                    ))}
                </select>
            </div>
            {showHint && value.companyId && (
                <p className="text-xs text-slate-500 mt-2">
                    AI akan membaca {companyHasContext ? 'visi, misi, ' : ''}dokumen strategi{value.unitId ? ' dan fungsi unit' : ''} perusahaan ini,
                    lalu KPI di-tag ke <span className="font-medium text-slate-700">{value.unitPath || value.companyName}</span>.
                </p>
            )}
        </div>
    );
};
