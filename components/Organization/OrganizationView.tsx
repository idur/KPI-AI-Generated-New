import React, { useEffect, useMemo, useState } from 'react';
import { Building2, Plus, Trash2, Save, Loader2, FileText, Network, Pencil, X, Check, Upload, Download, AlertTriangle } from 'lucide-react';
import { ImportPlan, downloadOrgTemplate, parseOrgFile, planImport, runImport } from '../../services/orgImport';
import { useToast } from '../../contexts/ToastContext';
import {
    Company, CompanyDocument, DocumentKind, DOCUMENT_KIND_LABEL, OrgUnit, UNIT_LEVELS,
    MAX_CONTEXT_CHARS, MAX_DOCUMENT_CHARS, MAX_DOCUMENTS,
    addDocument, createCompany, createUnit, deleteCompany, deleteDocument, deleteUnit, flattenUnits,
    listCompanies, listDocuments, listUnits, updateCompany, updateDocument, updateUnit,
} from '../../services/orgService';

const inputCls = 'w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-400';
const btnCls = 'inline-flex items-center gap-1.5 px-3 py-2 text-sm rounded-lg font-medium transition-colors disabled:opacity-50';

const Section: React.FC<{ title: string; icon: React.ReactNode; hint?: string; children: React.ReactNode; action?: React.ReactNode }> = ({ title, icon, hint, children, action }) => (
    <section className="bg-white border border-slate-200 rounded-xl shadow-sm">
        <div className="px-5 py-4 border-b border-slate-100 flex items-start justify-between gap-3">
            <div>
                <h3 className="font-semibold text-slate-900 flex items-center gap-2">{icon}{title}</h3>
                {hint && <p className="text-xs text-slate-500 mt-0.5">{hint}</p>}
            </div>
            {action}
        </div>
        <div className="p-5">{children}</div>
    </section>
);

// ------------------------------------------------------------------ profile

const CompanyProfile: React.FC<{ company: Company; onSaved: (c: Company) => void; onDeleted: () => void }> = ({ company, onSaved, onDeleted }) => {
    const { success, error: toastError } = useToast();
    const [form, setForm] = useState(company);
    const [saving, setSaving] = useState(false);
    useEffect(() => setForm(company), [company.id]);

    const dirty = JSON.stringify(form) !== JSON.stringify(company);

    const save = async () => {
        if (!form.name.trim()) return toastError('Nama perusahaan wajib diisi.');
        setSaving(true);
        try {
            const patch = {
                name: form.name.trim(),
                industry: form.industry?.trim() || null,
                vision: form.vision?.trim() || null,
                mission: form.mission?.trim() || null,
            };
            await updateCompany(company.id, patch);
            onSaved({ ...company, ...patch });
            success('Profil perusahaan disimpan.');
        } catch (e: any) {
            toastError(`Gagal menyimpan: ${e.message}`);
        } finally {
            setSaving(false);
        }
    };

    const remove = async () => {
        if (!window.confirm(`Hapus "${company.name}" beserta seluruh unit dan dokumennya? KPI di My Library tidak ikut terhapus, hanya label perusahaannya yang hilang.`)) return;
        try {
            await deleteCompany(company.id);
            onDeleted();
        } catch (e: any) {
            toastError(`Gagal menghapus: ${e.message}`);
        }
    };

    return (
        <Section
            title="Profil, Visi & Misi"
            icon={<Building2 className="w-4 h-4 text-brand-600" />}
            hint="Dibaca AI saat generate KPI untuk perusahaan ini."
            action={<button onClick={remove} className={`${btnCls} text-red-600 hover:bg-red-50`}><Trash2 className="w-4 h-4" /> Hapus</button>}
        >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <label className="block">
                    <span className="text-xs font-medium text-slate-600">Nama perusahaan</span>
                    <input className={inputCls} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
                </label>
                <label className="block">
                    <span className="text-xs font-medium text-slate-600">Industri (opsional)</span>
                    <input className={inputCls} value={form.industry || ''} placeholder="mis. Perbankan, Energi, Ritel" onChange={e => setForm({ ...form, industry: e.target.value })} />
                </label>
                <label className="block md:col-span-2">
                    <span className="text-xs font-medium text-slate-600">Visi</span>
                    <textarea className={`${inputCls} h-20 resize-y`} value={form.vision || ''} onChange={e => setForm({ ...form, vision: e.target.value })} />
                </label>
                <label className="block md:col-span-2">
                    <span className="text-xs font-medium text-slate-600">Misi</span>
                    <textarea className={`${inputCls} h-28 resize-y`} value={form.mission || ''} onChange={e => setForm({ ...form, mission: e.target.value })} />
                </label>
            </div>
            <div className="mt-4 flex justify-end">
                <button onClick={save} disabled={!dirty || saving} className={`${btnCls} text-white bg-brand-600 hover:bg-brand-700`}>
                    {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Simpan profil
                </button>
            </div>
        </Section>
    );
};

// ---------------------------------------------------------------- documents
// Strategy text pasted by the user (RJPP, RKAP, ...). Saved as is and read
// directly by the AI at generate time, so nothing extra is consumed here.

type DocDraft = { kind: DocumentKind; title: string; content: string };

const DocumentEditor: React.FC<{
    draft: DocDraft;
    onChange: (d: DocDraft) => void;
    onCancel: () => void;
    onSave: () => void;
    saving: boolean;
    saveLabel: string;
}> = ({ draft, onChange, onCancel, onSave, saving, saveLabel }) => {
    const over = draft.content.length > MAX_DOCUMENT_CHARS;
    return (
        <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-[160px_1fr] gap-3">
                <select className={inputCls} value={draft.kind} onChange={e => onChange({ ...draft, kind: e.target.value as DocumentKind })}>
                    {(Object.keys(DOCUMENT_KIND_LABEL) as DocumentKind[]).map(k => <option key={k} value={k}>{DOCUMENT_KIND_LABEL[k]}</option>)}
                </select>
                <input className={inputCls} placeholder="Judul, mis. Sasaran Strategis RJPP 2025–2029" value={draft.title} onChange={e => onChange({ ...draft, title: e.target.value })} />
            </div>
            <textarea
                className={`${inputCls} h-56 resize-y`}
                placeholder="Tempel bagian dokumen yang relevan untuk KPI: sasaran strategis, target (angka & tahun), inisiatif/program per fungsi, KPI korporat..."
                value={draft.content}
                onChange={e => onChange({ ...draft, content: e.target.value })}
            />
            <div className="flex items-center justify-between gap-2">
                <span className={`text-xs ${over ? 'text-red-600 font-medium' : 'text-slate-500'}`}>
                    {draft.content.length.toLocaleString('id-ID')} / {MAX_DOCUMENT_CHARS.toLocaleString('id-ID')} karakter
                    {over && ' – terlalu panjang, ringkas atau ambil bagian yang paling relevan'}
                </span>
                <div className="flex gap-2">
                    <button onClick={onCancel} className={`${btnCls} border border-slate-300 hover:bg-white`}>Batal</button>
                    <button
                        onClick={onSave}
                        disabled={saving || over || !draft.title.trim() || !draft.content.trim()}
                        className={`${btnCls} text-white bg-brand-600 hover:bg-brand-700`}
                    >
                        {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} {saveLabel}
                    </button>
                </div>
            </div>
        </div>
    );
};

const DocumentRow: React.FC<{ doc: CompanyDocument; onChanged: () => void }> = ({ doc, onChanged }) => {
    const { success, error: toastError } = useToast();
    const [draft, setDraft] = useState<DocDraft | null>(null);
    const [saving, setSaving] = useState(false);

    const save = async () => {
        if (!draft) return;
        setSaving(true);
        try {
            await updateDocument(doc.id, { kind: draft.kind, title: draft.title.trim(), content: draft.content.trim() });
            success('Dokumen disimpan.');
            setDraft(null);
            onChanged();
        } catch (e: any) {
            toastError(e.message);
        } finally {
            setSaving(false);
        }
    };
    const remove = async () => {
        if (!window.confirm(`Hapus dokumen "${doc.title}"?`)) return;
        try {
            await deleteDocument(doc.id);
            onChanged();
        } catch (e: any) {
            toastError(e.message);
        }
    };

    if (draft) {
        return <DocumentEditor draft={draft} onChange={setDraft} onCancel={() => setDraft(null)} onSave={save} saving={saving} saveLabel="Simpan" />;
    }

    return (
        <div className="border border-slate-200 rounded-lg px-4 py-3 flex items-start justify-between gap-3">
            <div className="min-w-0">
                <div className="flex items-center gap-2">
                    <span className="text-[11px] font-semibold uppercase bg-slate-100 text-slate-700 rounded px-1.5 py-0.5 shrink-0">{DOCUMENT_KIND_LABEL[doc.kind]}</span>
                    <span className="text-sm font-medium text-slate-900 truncate">{doc.title}</span>
                </div>
                <p className="text-xs text-slate-500 mt-1 line-clamp-2 whitespace-pre-line">{doc.content}</p>
                <p className="text-[11px] text-slate-400 mt-1">{doc.content.length.toLocaleString('id-ID')} karakter</p>
            </div>
            <div className="flex items-center gap-1 shrink-0">
                <button title="Edit" onClick={() => setDraft({ kind: doc.kind, title: doc.title, content: doc.content })} className="p-1.5 text-slate-500 hover:text-brand-600"><Pencil className="w-4 h-4" /></button>
                <button title="Hapus" onClick={remove} className="p-1.5 text-slate-500 hover:text-red-600"><Trash2 className="w-4 h-4" /></button>
            </div>
        </div>
    );
};

const CompanyDocuments: React.FC<{ companyId: string }> = ({ companyId }) => {
    const { success, error: toastError } = useToast();
    const [docs, setDocs] = useState<CompanyDocument[]>([]);
    const [draft, setDraft] = useState<DocDraft | null>(null);
    const [saving, setSaving] = useState(false);

    const load = async () => {
        try {
            setDocs(await listDocuments(companyId));
        } catch (e: any) {
            toastError(e.message);
        }
    };
    useEffect(() => { load(); setDraft(null); }, [companyId]);

    const total = docs.reduce((n, d) => n + d.content.length, 0);

    const add = async () => {
        if (!draft) return;
        setSaving(true);
        try {
            await addDocument({ companyId, ...draft });
            success('Dokumen disimpan.');
            setDraft(null);
            load();
        } catch (e: any) {
            toastError(e.message);
        } finally {
            setSaving(false);
        }
    };

    return (
        <Section
            title="Dokumen Strategi"
            icon={<FileText className="w-4 h-4 text-brand-600" />}
            hint="Tempel teks dari RJPP, RKAP atau rencana strategis. Teks disimpan apa adanya dan dibaca AI setiap kali generate KPI untuk perusahaan ini."
            action={!draft && (
                <button onClick={() => setDraft({ kind: 'rjpp', title: '', content: '' })} disabled={docs.length >= MAX_DOCUMENTS} className={`${btnCls} text-brand-700 bg-brand-50 hover:bg-brand-100`}>
                    <Plus className="w-4 h-4" /> Tambah teks
                </button>
            )}
        >
            {draft && (
                <div className="mb-4">
                    <DocumentEditor draft={draft} onChange={setDraft} onCancel={() => setDraft(null)} onSave={add} saving={saving} saveLabel="Simpan dokumen" />
                </div>
            )}
            {docs.length === 0 && !draft ? (
                <p className="text-sm text-slate-500">Belum ada dokumen. Visi & misi saja sudah membantu; teks sasaran dan target strategis membuat KPI lebih selaras dengan perusahaan.</p>
            ) : (
                <div className="space-y-2">
                    {docs.map(d => <DocumentRow key={d.id} doc={d} onChanged={load} />)}
                </div>
            )}
            {docs.length > 0 && (
                <p className={`text-xs mt-3 ${total > MAX_CONTEXT_CHARS ? 'text-amber-700' : 'text-slate-500'}`}>
                    Total {total.toLocaleString('id-ID')} karakter dari {docs.length}/{MAX_DOCUMENTS} dokumen.
                    {total > MAX_CONTEXT_CHARS
                        ? ` AI hanya membaca sekitar ${MAX_CONTEXT_CHARS.toLocaleString('id-ID')} karakter konteks pertama per generate; ringkas atau hapus bagian yang kurang relevan.`
                        : ' Makin ringkas dan relevan, makin fokus KPI yang dihasilkan.'}
                </p>
            )}
        </Section>
    );
};

// -------------------------------------------------------------------- units

type UnitDraft = { id?: string; parentId: string | null; name: string; level: string; description: string };

const UnitForm: React.FC<{ draft: UnitDraft; onChange: (d: UnitDraft) => void; onCancel: () => void; onSave: () => void; saving: boolean }> = ({ draft, onChange, onCancel, onSave, saving }) => (
    <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
        <div className="grid grid-cols-1 md:grid-cols-[1fr_180px] gap-2">
            <input className={inputCls} autoFocus placeholder="Nama unit, mis. Divisi Akuntansi" value={draft.name} onChange={e => onChange({ ...draft, name: e.target.value })} />
            <input className={inputCls} list="org-unit-levels" placeholder="Level" value={draft.level} onChange={e => onChange({ ...draft, level: e.target.value })} />
        </div>
        <textarea className={`${inputCls} h-16 resize-y`} placeholder="Fungsi / tanggung jawab unit (opsional, dibaca AI)" value={draft.description} onChange={e => onChange({ ...draft, description: e.target.value })} />
        <div className="flex justify-end gap-2">
            <button onClick={onCancel} className={`${btnCls} border border-slate-300 hover:bg-white`}><X className="w-4 h-4" /> Batal</button>
            <button onClick={onSave} disabled={saving || !draft.name.trim()} className={`${btnCls} text-white bg-brand-600 hover:bg-brand-700`}>
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} Simpan
            </button>
        </div>
    </div>
);

const UnitImport: React.FC<{ companyId: string; units: OrgUnit[]; onDone: () => void; onClose: () => void }> = ({ companyId, units, onDone, onClose }) => {
    const { success, error: toastError } = useToast();
    const [fileName, setFileName] = useState('');
    const [plan, setPlan] = useState<ImportPlan | null>(null);
    const [parsing, setParsing] = useState(false);
    const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

    const onFile = async (file: File | undefined) => {
        if (!file) return;
        setFileName(file.name);
        setParsing(true);
        setPlan(null);
        try {
            const { rows, errors } = await parseOrgFile(file);
            setPlan(planImport(rows, errors, units));
        } catch (e: any) {
            toastError(`File tidak dapat dibaca: ${e.message}`);
        } finally {
            setParsing(false);
        }
    };

    const doImport = async () => {
        if (!plan?.rows.length) return;
        setProgress({ done: 0, total: plan.rows.length });
        try {
            const res = await runImport(companyId, plan.rows, [...units], (done, total) => setProgress({ done, total }));
            success(`Import selesai: ${res.created} unit dibuat, ${res.updated} unit diperbarui.`);
            onDone();
            onClose();
        } catch (e: any) {
            toastError(`Import berhenti: ${e.message}. Unit yang sudah dibuat tetap tersimpan; jalankan ulang untuk melanjutkan.`);
            onDone();
        } finally {
            setProgress(null);
        }
    };

    return (
        <div className="mb-4 p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
            <div className="flex items-start justify-between gap-3">
                <div>
                    <div className="text-sm font-semibold text-slate-900">Import struktur dari CSV / Excel</div>
                    <p className="text-xs text-slate-500 mt-0.5">
                        Kolom: <span className="font-mono">Unit</span> (jalur dari atas, dipisah <span className="font-mono">&gt;</span>),
                        <span className="font-mono"> Level</span> dan <span className="font-mono">Deskripsi</span> (opsional, untuk unit terakhir di jalur).
                        Unit yang sudah ada dicocokkan berdasarkan nama; yang belum ada dibuat otomatis.
                    </p>
                </div>
                <button onClick={onClose} className="p-1 text-slate-400 hover:text-slate-600" title="Tutup"><X className="w-4 h-4" /></button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={() => downloadOrgTemplate('xlsx')} className={`${btnCls} border border-slate-300 bg-white hover:bg-slate-50`}><Download className="w-4 h-4" /> Template Excel</button>
                <button type="button" onClick={() => downloadOrgTemplate('csv')} className={`${btnCls} border border-slate-300 bg-white hover:bg-slate-50`}><Download className="w-4 h-4" /> Template CSV</button>
                <label className={`${btnCls} text-white bg-brand-600 hover:bg-brand-700 cursor-pointer`}>
                    <Upload className="w-4 h-4" /> Pilih file
                    <input type="file" accept=".csv,.xlsx,.xls,text/csv" className="hidden" onChange={e => { onFile(e.target.files?.[0]); e.target.value = ''; }} />
                </label>
                {fileName && <span className="text-xs text-slate-500 truncate max-w-[220px]">{fileName}</span>}
                {parsing && <Loader2 className="w-4 h-4 animate-spin text-brand-600" />}
            </div>

            {plan && (
                <div className="space-y-2">
                    {plan.errors.length > 0 && (
                        <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded p-2 space-y-0.5">
                            {plan.errors.slice(0, 8).map((e, i) => <div key={i} className="flex gap-1"><AlertTriangle className="w-3.5 h-3.5 shrink-0" />{e}</div>)}
                            {plan.errors.length > 8 && <div>…dan {plan.errors.length - 8} lainnya</div>}
                        </div>
                    )}
                    <div className="text-sm text-slate-700">
                        {plan.rows.length} baris terbaca · <span className="font-semibold text-green-700">{plan.toCreate} unit baru</span> · <span className="font-semibold text-slate-800">{plan.toUpdate} unit diperbarui</span>
                    </div>
                    {plan.rows.length > 0 && (
                        <div className="max-h-56 overflow-auto border border-slate-200 rounded bg-white">
                            <table className="w-full text-xs">
                                <thead className="bg-slate-50 text-slate-500 sticky top-0">
                                    <tr><th className="text-left px-2 py-1">Unit</th><th className="text-left px-2 py-1">Level</th><th className="text-left px-2 py-1">Deskripsi</th></tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                    {plan.rows.slice(0, 50).map(r => (
                                        <tr key={r.line}>
                                            <td className="px-2 py-1 text-slate-800">{r.path.join(' › ')}</td>
                                            <td className="px-2 py-1 text-slate-600">{r.level || <span className="text-slate-400">otomatis</span>}</td>
                                            <td className="px-2 py-1 text-slate-500 line-clamp-1">{r.description || '-'}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                            {plan.rows.length > 50 && <div className="text-xs text-slate-400 px-2 py-1">…{plan.rows.length - 50} baris lainnya</div>}
                        </div>
                    )}
                    <div className="flex justify-end gap-2">
                        <button onClick={onClose} disabled={!!progress} className={`${btnCls} border border-slate-300 hover:bg-white`}>Batal</button>
                        <button
                            onClick={doImport}
                            disabled={!!progress || (plan.toCreate === 0 && plan.toUpdate === 0)}
                            className={`${btnCls} text-white bg-brand-600 hover:bg-brand-700`}
                        >
                            {progress ? <><Loader2 className="w-4 h-4 animate-spin" /> {progress.done}/{progress.total}</> : <><Check className="w-4 h-4" /> Import</>}
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};

const UnitTree: React.FC<{ companyId: string }> = ({ companyId }) => {
    const { error: toastError } = useToast();
    const [units, setUnits] = useState<OrgUnit[]>([]);
    const [draft, setDraft] = useState<UnitDraft | null>(null);
    const [saving, setSaving] = useState(false);
    const [importing, setImporting] = useState(false);

    const load = async () => {
        try {
            setUnits(await listUnits(companyId));
        } catch (e: any) {
            toastError(e.message);
        }
    };
    useEffect(() => { load(); setDraft(null); setImporting(false); }, [companyId]);

    const flat = useMemo(() => flattenUnits(units), [units]);

    const childLevel = (parentId: string | null) => {
        const parent = units.find(u => u.id === parentId);
        if (!parent) return 'Direktorat';
        const i = UNIT_LEVELS.indexOf(parent.level);
        return i >= 0 && i < UNIT_LEVELS.length - 1 ? UNIT_LEVELS[i + 1] : 'Unit';
    };

    const save = async () => {
        if (!draft) return;
        setSaving(true);
        try {
            if (draft.id) {
                await updateUnit(draft.id, { name: draft.name.trim(), level: draft.level.trim() || 'Unit', description: draft.description.trim() || null });
            } else {
                await createUnit({ companyId, parentId: draft.parentId, name: draft.name, level: draft.level, description: draft.description });
            }
            setDraft(null);
            load();
        } catch (e: any) {
            toastError(e.message);
        } finally {
            setSaving(false);
        }
    };

    const remove = async (u: OrgUnit) => {
        const children = units.filter(x => x.parentId === u.id).length;
        if (!window.confirm(`Hapus "${u.name}"${children ? ` beserta ${children} sub-unit di bawahnya` : ''}?`)) return;
        try {
            await deleteUnit(u.id);
            load();
        } catch (e: any) {
            toastError(e.message);
        }
    };

    const formFor = (parentId: string | null, id?: string) =>
        draft && draft.parentId === parentId && draft.id === id ? (
            <UnitForm draft={draft} onChange={setDraft} onCancel={() => setDraft(null)} onSave={save} saving={saving} />
        ) : null;

    return (
        <Section
            title="Struktur Organisasi"
            icon={<Network className="w-4 h-4 text-brand-600" />}
            hint="Susun unit bertingkat sesuai perusahaan Anda (Direktorat, Departemen, Divisi, Bagian, ...). KPI bisa di-tag ke unit mana pun."
            action={!draft && !importing && (
                <div className="flex gap-2">
                    <button onClick={() => setImporting(true)} className={`${btnCls} border border-slate-300 hover:bg-slate-50`}>
                        <Upload className="w-4 h-4" /> Import CSV/Excel
                    </button>
                    <button onClick={() => setDraft({ parentId: null, name: '', level: 'Direktorat', description: '' })} className={`${btnCls} text-brand-700 bg-brand-50 hover:bg-brand-100`}>
                        <Plus className="w-4 h-4" /> Unit tingkat atas
                    </button>
                </div>
            )}
        >
            <datalist id="org-unit-levels">{UNIT_LEVELS.map(l => <option key={l} value={l} />)}</datalist>
            {importing && <UnitImport companyId={companyId} units={units} onDone={load} onClose={() => setImporting(false)} />}
            {formFor(null)}
            {flat.length === 0 && !draft ? (
                <p className="text-sm text-slate-500">Belum ada unit. Anda tetap bisa generate KPI di level perusahaan.</p>
            ) : (
                <ul className="space-y-1 mt-2">
                    {flat.map(u => (
                        <li key={u.id} style={{ paddingLeft: u.depth * 20 }}>
                            {draft?.id === u.id ? formFor(u.parentId, u.id) : (
                                <div className="group flex items-start justify-between gap-2 px-3 py-2 rounded-lg hover:bg-slate-50">
                                    <div className="min-w-0">
                                        <div className="flex items-center gap-2">
                                            {u.depth > 0 && <span className="text-slate-300">└</span>}
                                            <span className="text-sm font-medium text-slate-900">{u.name}</span>
                                            <span className="text-[11px] bg-slate-100 text-slate-600 rounded px-1.5 py-0.5">{u.level}</span>
                                        </div>
                                        {u.description && <p className="text-xs text-slate-500 mt-0.5 line-clamp-2">{u.description}</p>}
                                    </div>
                                    <div className="flex items-center gap-1 opacity-60 group-hover:opacity-100 shrink-0">
                                        <button title="Tambah sub-unit" onClick={() => setDraft({ parentId: u.id, name: '', level: childLevel(u.id), description: '' })} className="p-1.5 text-slate-500 hover:text-brand-600"><Plus className="w-4 h-4" /></button>
                                        <button title="Edit" onClick={() => setDraft({ id: u.id, parentId: u.parentId, name: u.name, level: u.level, description: u.description || '' })} className="p-1.5 text-slate-500 hover:text-brand-600"><Pencil className="w-4 h-4" /></button>
                                        <button title="Hapus" onClick={() => remove(u)} className="p-1.5 text-slate-500 hover:text-red-600"><Trash2 className="w-4 h-4" /></button>
                                    </div>
                                </div>
                            )}
                            {draft && !draft.id && draft.parentId === u.id && (
                                <div style={{ paddingLeft: 20 }} className="mt-1">{formFor(u.id)}</div>
                            )}
                        </li>
                    ))}
                </ul>
            )}
        </Section>
    );
};

// --------------------------------------------------------------------- page

export const OrganizationView: React.FC = () => {
    const { error: toastError } = useToast();
    const [companies, setCompanies] = useState<Company[]>([]);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const [newName, setNewName] = useState('');
    const [creating, setCreating] = useState(false);

    const load = async (selectId?: string | null) => {
        setLoading(true);
        try {
            const list = await listCompanies();
            setCompanies(list);
            setSelectedId(prev => {
                const want = selectId !== undefined ? selectId : prev;
                return want && list.some(c => c.id === want) ? want : list[0]?.id ?? null;
            });
        } catch (e: any) {
            toastError(e.message);
        } finally {
            setLoading(false);
        }
    };
    useEffect(() => { load(); }, []);

    const create = async () => {
        if (!newName.trim()) return;
        setCreating(true);
        try {
            const c = await createCompany(newName);
            setNewName('');
            await load(c.id);
        } catch (e: any) {
            toastError(e.message);
        } finally {
            setCreating(false);
        }
    };

    const selected = companies.find(c => c.id === selectedId) || null;

    return (
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
            <div className="mb-6">
                <h2 className="text-2xl font-bold text-slate-900">Organisasi</h2>
                <p className="text-slate-500">Kelola perusahaan, struktur unit, serta visi, misi dan dokumen strategi yang dibaca AI saat generate KPI.</p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-[280px_1fr] gap-6 items-start">
                <aside className="bg-white border border-slate-200 rounded-xl shadow-sm p-4 space-y-3">
                    <div className="text-xs font-semibold uppercase text-slate-500">Perusahaan</div>
                    {loading && companies.length === 0 ? (
                        <Loader2 className="w-5 h-5 animate-spin text-brand-600" />
                    ) : (
                        <ul className="space-y-1">
                            {companies.map(c => (
                                <li key={c.id}>
                                    <button
                                        onClick={() => setSelectedId(c.id)}
                                        className={`w-full text-left px-3 py-2 rounded-lg text-sm flex items-center gap-2 ${c.id === selectedId ? 'bg-brand-50 text-brand-800 font-semibold' : 'text-slate-700 hover:bg-slate-50'}`}
                                    >
                                        <Building2 className="w-4 h-4 shrink-0" />
                                        <span className="truncate">{c.name}</span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                    <div className="flex gap-2 pt-2 border-t border-slate-100">
                        <input
                            className={inputCls}
                            placeholder="Nama perusahaan baru"
                            value={newName}
                            onChange={e => setNewName(e.target.value)}
                            onKeyDown={e => { if (e.key === 'Enter') create(); }}
                        />
                        <button onClick={create} disabled={creating || !newName.trim()} className={`${btnCls} text-white bg-brand-600 hover:bg-brand-700 shrink-0`} title="Tambah perusahaan">
                            {creating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                        </button>
                    </div>
                </aside>

                {selected ? (
                    <div className="space-y-6">
                        <CompanyProfile
                            key={selected.id}
                            company={selected}
                            onSaved={c => setCompanies(prev => prev.map(x => (x.id === c.id ? c : x)))}
                            onDeleted={() => load(null)}
                        />
                        <UnitTree companyId={selected.id} />
                        <CompanyDocuments companyId={selected.id} />
                    </div>
                ) : (
                    !loading && (
                        <div className="bg-white border border-dashed border-slate-300 rounded-xl p-12 text-center text-slate-500">
                            <Building2 className="w-10 h-10 mx-auto mb-3 text-slate-300" />
                            Tambahkan perusahaan pertama Anda di panel kiri.
                        </div>
                    )
                )}
            </div>
        </div>
    );
};
