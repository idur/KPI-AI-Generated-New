import React, { useEffect, useMemo, useState } from 'react';
import {
    Building2, Plus, Trash2, Save, Loader2, FileText, Upload, RefreshCw, ChevronDown, ChevronRight,
    Network, Pencil, X, Check, AlertTriangle, CheckCircle2,
} from 'lucide-react';
import { useToast } from '../../contexts/ToastContext';
import { extractDocumentText } from '../../services/documentText';
import {
    Company, CompanyDocument, DocumentKind, DOCUMENT_KIND_LABEL, OrgUnit, UNIT_LEVELS,
    addDocument, createCompany, createUnit, deleteCompany, deleteDocument, deleteUnit, flattenUnits,
    listCompanies, listDocuments, listUnits, saveDocumentSummary, startDocumentSummary, updateCompany, updateUnit,
} from '../../services/orgService';

const MAX_DOC_CHARS = 600_000;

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

const statusChip = (d: CompanyDocument) => {
    if (d.summaryStatus === 'done') return <span className="inline-flex items-center gap-1 text-xs text-green-700"><CheckCircle2 className="w-3.5 h-3.5" /> Ringkasan siap</span>;
    if (d.summaryStatus === 'error') return <span className="inline-flex items-center gap-1 text-xs text-red-700"><AlertTriangle className="w-3.5 h-3.5" /> Ringkasan gagal</span>;
    return <span className="inline-flex items-center gap-1 text-xs text-amber-700"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Sedang diringkas AI…</span>;
};

const DocumentRow: React.FC<{ doc: CompanyDocument; onChanged: () => void }> = ({ doc, onChanged }) => {
    const { success, error: toastError } = useToast();
    const [open, setOpen] = useState(false);
    const [draft, setDraft] = useState(doc.summary || '');
    const [busy, setBusy] = useState(false);
    useEffect(() => setDraft(doc.summary || ''), [doc.summary]);

    const resummarize = async () => {
        setBusy(true);
        try {
            await startDocumentSummary(doc.id);
            onChanged();
        } catch (e: any) {
            toastError(e.message);
        } finally {
            setBusy(false);
        }
    };
    const saveSummary = async () => {
        setBusy(true);
        try {
            await saveDocumentSummary(doc.id, draft);
            success('Ringkasan disimpan.');
            onChanged();
        } catch (e: any) {
            toastError(e.message);
        } finally {
            setBusy(false);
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

    return (
        <div className="border border-slate-200 rounded-lg">
            <div className="px-4 py-3 flex items-center justify-between gap-3">
                <button type="button" onClick={() => setOpen(!open)} className="flex items-center gap-3 min-w-0 text-left">
                    {open ? <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" /> : <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />}
                    <span className="text-[11px] font-semibold uppercase bg-slate-100 text-slate-700 rounded px-1.5 py-0.5 shrink-0">{DOCUMENT_KIND_LABEL[doc.kind]}</span>
                    <span className="min-w-0">
                        <span className="block text-sm font-medium text-slate-900 truncate">{doc.title}</span>
                        <span className="block text-xs text-slate-500">{doc.contentChars.toLocaleString('id-ID')} karakter{doc.fileName ? ` · ${doc.fileName}` : ''}</span>
                    </span>
                </button>
                <div className="flex items-center gap-3 shrink-0">
                    {statusChip(doc)}
                    <button onClick={remove} className="p-1.5 text-slate-400 hover:text-red-600" title="Hapus"><Trash2 className="w-4 h-4" /></button>
                </div>
            </div>
            {open && (
                <div className="px-4 pb-4 space-y-2 border-t border-slate-100 pt-3">
                    {doc.summaryStatus === 'error' && <p className="text-xs text-red-700">{doc.summaryError}</p>}
                    {(doc.summaryStatus === 'pending' || doc.summaryStatus === 'running') ? (
                        <p className="text-sm text-slate-500">AI sedang membaca dokumen. Biasanya 1–3 menit tergantung panjang dokumen.</p>
                    ) : (
                        <>
                            <p className="text-xs text-slate-500">
                                Ringkasan inilah yang dibaca AI saat generate KPI. Anda boleh mengeditnya (mis. menambah sasaran yang penting).
                                {doc.summaryModel && <> Dibuat oleh <span className="font-mono">{doc.summaryModel}</span>.</>}
                            </p>
                            <textarea className={`${inputCls} h-64 resize-y font-mono text-xs`} value={draft} onChange={e => setDraft(e.target.value)} />
                            <div className="flex justify-end gap-2">
                                <button onClick={resummarize} disabled={busy} className={`${btnCls} border border-slate-300 hover:bg-slate-50`}>
                                    <RefreshCw className="w-4 h-4" /> Ringkas ulang
                                </button>
                                <button onClick={saveSummary} disabled={busy || !draft.trim() || draft === (doc.summary || '')} className={`${btnCls} text-white bg-brand-600 hover:bg-brand-700`}>
                                    <Save className="w-4 h-4" /> Simpan ringkasan
                                </button>
                            </div>
                        </>
                    )}
                </div>
            )}
        </div>
    );
};

const CompanyDocuments: React.FC<{ companyId: string }> = ({ companyId }) => {
    const { success, error: toastError } = useToast();
    const [docs, setDocs] = useState<CompanyDocument[]>([]);
    const [adding, setAdding] = useState(false);
    const [kind, setKind] = useState<DocumentKind>('rjpp');
    const [title, setTitle] = useState('');
    const [mode, setMode] = useState<'file' | 'text'>('file');
    const [text, setText] = useState('');
    const [file, setFile] = useState<File | null>(null);
    const [saving, setSaving] = useState(false);

    const load = async () => {
        try {
            setDocs(await listDocuments(companyId));
        } catch (e: any) {
            toastError(e.message);
        }
    };
    useEffect(() => { load(); }, [companyId]);

    // Poll while a summary is being made.
    const busy = docs.some(d => d.summaryStatus === 'pending' || d.summaryStatus === 'running');
    useEffect(() => {
        if (!busy) return;
        const t = setInterval(load, 4000);
        return () => clearInterval(t);
    }, [busy, companyId]);

    const reset = () => {
        setAdding(false); setTitle(''); setText(''); setFile(null); setMode('file'); setKind('rjpp');
    };

    const submit = async () => {
        if (!title.trim()) return toastError('Judul dokumen wajib diisi.');
        setSaving(true);
        try {
            let content = text.trim();
            if (mode === 'file') {
                if (!file) throw new Error('Pilih file PDF atau TXT.');
                content = await extractDocumentText(file, MAX_DOC_CHARS);
                if (!content) {
                    throw new Error('Teks tidak dapat dibaca dari file ini. Kemungkinan PDF hasil scan/gambar. Gunakan PDF berisi teks, atau tempel teksnya.');
                }
            }
            if (!content) throw new Error('Isi dokumen kosong.');
            await addDocument({ companyId, kind, title, fileName: mode === 'file' ? file?.name : null, content: content.slice(0, MAX_DOC_CHARS) });
            success('Dokumen ditambahkan. AI sedang membuat ringkasannya.');
            reset();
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
            hint="RJPP, RKAP atau rencana strategis (teks atau PDF berisi teks, bukan hasil scan). AI membuat ringkasan yang dipakai saat generate."
            action={!adding && (
                <button onClick={() => setAdding(true)} disabled={docs.length >= 10} className={`${btnCls} text-brand-700 bg-brand-50 hover:bg-brand-100`}>
                    <Plus className="w-4 h-4" /> Tambah dokumen
                </button>
            )}
        >
            {adding && (
                <div className="mb-4 p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
                    <div className="grid grid-cols-1 md:grid-cols-[160px_1fr] gap-3">
                        <select className={inputCls} value={kind} onChange={e => setKind(e.target.value as DocumentKind)}>
                            {(Object.keys(DOCUMENT_KIND_LABEL) as DocumentKind[]).map(k => <option key={k} value={k}>{DOCUMENT_KIND_LABEL[k]}</option>)}
                        </select>
                        <input className={inputCls} placeholder="Judul, mis. RJPP 2025–2029" value={title} onChange={e => setTitle(e.target.value)} />
                    </div>
                    <div className="flex gap-2">
                        <button type="button" onClick={() => setMode('file')} className={`${btnCls} ${mode === 'file' ? 'bg-brand-600 text-white' : 'border border-slate-300'}`}><Upload className="w-4 h-4" /> Unggah PDF/TXT</button>
                        <button type="button" onClick={() => setMode('text')} className={`${btnCls} ${mode === 'text' ? 'bg-brand-600 text-white' : 'border border-slate-300'}`}><FileText className="w-4 h-4" /> Tempel teks</button>
                    </div>
                    {mode === 'file' ? (
                        <input type="file" accept=".pdf,.txt,application/pdf,text/plain" onChange={e => setFile(e.target.files?.[0] || null)} className="block text-sm" />
                    ) : (
                        <textarea className={`${inputCls} h-40 resize-y`} placeholder="Tempel isi dokumen di sini..." value={text} onChange={e => setText(e.target.value)} />
                    )}
                    <div className="flex justify-end gap-2">
                        <button onClick={reset} className={`${btnCls} border border-slate-300 hover:bg-white`}>Batal</button>
                        <button onClick={submit} disabled={saving} className={`${btnCls} text-white bg-brand-600 hover:bg-brand-700`}>
                            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} Simpan & ringkas
                        </button>
                    </div>
                </div>
            )}
            {docs.length === 0 && !adding ? (
                <p className="text-sm text-slate-500">Belum ada dokumen. Visi & misi saja sudah membantu; dokumen strategi membuat KPI lebih selaras dengan target perusahaan.</p>
            ) : (
                <div className="space-y-2">
                    {docs.map(d => <DocumentRow key={d.id} doc={d} onChanged={load} />)}
                </div>
            )}
            {docs.length >= 10 && <p className="text-xs text-slate-500 mt-2">Maksimal 10 dokumen per perusahaan.</p>}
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

const UnitTree: React.FC<{ companyId: string }> = ({ companyId }) => {
    const { error: toastError } = useToast();
    const [units, setUnits] = useState<OrgUnit[]>([]);
    const [draft, setDraft] = useState<UnitDraft | null>(null);
    const [saving, setSaving] = useState(false);

    const load = async () => {
        try {
            setUnits(await listUnits(companyId));
        } catch (e: any) {
            toastError(e.message);
        }
    };
    useEffect(() => { load(); setDraft(null); }, [companyId]);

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
            action={!draft && (
                <button onClick={() => setDraft({ parentId: null, name: '', level: 'Direktorat', description: '' })} className={`${btnCls} text-brand-700 bg-brand-50 hover:bg-brand-100`}>
                    <Plus className="w-4 h-4" /> Unit tingkat atas
                </button>
            )}
        >
            <datalist id="org-unit-levels">{UNIT_LEVELS.map(l => <option key={l} value={l} />)}</datalist>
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
