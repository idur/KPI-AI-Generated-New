import React, { useState } from 'react';
import { Building2, Check, Loader2, X } from 'lucide-react';
import { OrgContextPicker, OrgSelection, EMPTY_ORG } from './OrgContextPicker';

interface Props {
    /** What is being tagged, e.g. 'Marketing Manager' or '5 role'. */
    subject: string;
    initial: OrgSelection;
    onSave: (tag: OrgSelection) => Promise<void>;
    onClose: () => void;
    onManage?: () => void;
}

/** Modal to set (or clear) the company / unit of library entries. */
export const OrgTagDialog: React.FC<Props> = ({ subject, initial, onSave, onClose, onManage }) => {
    const [value, setValue] = useState<OrgSelection>(initial);
    const [saving, setSaving] = useState(false);

    const save = async (tag: OrgSelection) => {
        setSaving(true);
        try {
            await onSave(tag);
            onClose();
        } finally {
            setSaving(false);
        }
    };

    return (
        <>
            <div className="fixed inset-0 bg-black/40 z-50" onClick={() => !saving && onClose()} />
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4 pointer-events-none">
                <div className="bg-white rounded-xl shadow-2xl w-full max-w-lg pointer-events-auto" onClick={e => e.stopPropagation()}>
                    <div className="px-5 py-4 border-b border-slate-100 flex items-start justify-between gap-3">
                        <div>
                            <h3 className="font-semibold text-slate-900 flex items-center gap-2"><Building2 className="w-4 h-4 text-brand-600" /> Tag organisasi</h3>
                            <p className="text-xs text-slate-500 mt-0.5 line-clamp-2">{subject}</p>
                        </div>
                        <button onClick={onClose} disabled={saving} className="p-1 text-slate-400 hover:text-slate-600"><X className="w-4 h-4" /></button>
                    </div>
                    <OrgContextPicker
                        value={value}
                        onChange={setValue}
                        onManage={onManage}
                        disabled={saving}
                        label="Perusahaan & unit"
                        showHint={false}
                        className="p-5"
                    />
                    <p className="px-5 -mt-2 text-xs text-slate-500">
                        Pilih "Level perusahaan" jika KPI berlaku untuk seluruh perusahaan, atau pilih direktorat / divisi / bagian.
                    </p>
                    <div className="px-5 py-4 mt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                        <button
                            onClick={() => save(EMPTY_ORG)}
                            disabled={saving || (!initial.companyId && !initial.unitPath)}
                            className="text-sm text-red-600 hover:underline disabled:opacity-40 disabled:no-underline"
                        >
                            Hapus tag
                        </button>
                        <div className="flex gap-2">
                            <button onClick={onClose} disabled={saving} className="px-3 py-2 text-sm rounded-lg border border-slate-300 hover:bg-slate-50">Batal</button>
                            <button
                                onClick={() => save(value)}
                                disabled={saving || !value.companyId}
                                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg text-white bg-brand-600 hover:bg-brand-700 disabled:opacity-50"
                            >
                                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} Simpan
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        </>
    );
};
