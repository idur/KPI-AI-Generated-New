import { supabase } from './supabaseClient';

// Companies, their org-unit tree and strategy documents (per user, RLS).

export interface Company {
    id: string;
    name: string;
    industry: string | null;
    vision: string | null;
    mission: string | null;
}

export interface OrgUnit {
    id: string;
    companyId: string;
    parentId: string | null;
    name: string;
    level: string;
    description: string | null;
    sortOrder: number;
}

export type DocumentKind = 'rjpp' | 'rkap' | 'strategy' | 'other';

export interface CompanyDocument {
    id: string;
    companyId: string;
    kind: DocumentKind;
    title: string;
    fileName: string | null;
    contentChars: number;
    summary: string | null;
    summaryStatus: 'pending' | 'running' | 'done' | 'error';
    summaryError: string | null;
    summaryModel: string | null;
    createdAt: string;
}

export const DOCUMENT_KIND_LABEL: Record<DocumentKind, string> = {
    rjpp: 'RJPP',
    rkap: 'RKAP',
    strategy: 'Strategi',
    other: 'Lainnya',
};

/** Common level names, used as suggestions and to recognise levels in CSV paths. */
export const UNIT_LEVELS = ['Direktorat', 'Departemen', 'Divisi', 'Bagian', 'Seksi', 'Unit', 'Tim'];

const fail = (error: { message: string } | null) => {
    if (error) throw new Error(error.message);
};

// ------------------------------------------------------------------ companies

const toCompany = (r: any): Company => ({
    id: r.id, name: r.name, industry: r.industry, vision: r.vision, mission: r.mission,
});

export const listCompanies = async (): Promise<Company[]> => {
    const { data, error } = await supabase.from('companies').select('id, name, industry, vision, mission').order('name');
    fail(error);
    return (data || []).map(toCompany);
};

export const createCompany = async (name: string): Promise<Company> => {
    const { data, error } = await supabase.from('companies').insert({ name: name.trim() }).select().single();
    fail(error);
    return toCompany(data);
};

export const updateCompany = async (id: string, patch: Partial<Omit<Company, 'id'>>): Promise<void> => {
    const { error } = await supabase.from('companies').update(patch).eq('id', id);
    fail(error);
};

export const deleteCompany = async (id: string): Promise<void> => {
    const { error } = await supabase.from('companies').delete().eq('id', id);
    fail(error);
};

// ------------------------------------------------------------------ org units

const toUnit = (r: any): OrgUnit => ({
    id: r.id, companyId: r.company_id, parentId: r.parent_id, name: r.name,
    level: r.level, description: r.description, sortOrder: r.sort_order,
});

export const listUnits = async (companyId: string): Promise<OrgUnit[]> => {
    const { data, error } = await supabase
        .from('org_units')
        .select('id, company_id, parent_id, name, level, description, sort_order')
        .eq('company_id', companyId)
        .order('sort_order')
        .order('name');
    fail(error);
    return (data || []).map(toUnit);
};

export const createUnit = async (u: { companyId: string; parentId: string | null; name: string; level: string; description?: string | null }): Promise<OrgUnit> => {
    const { data, error } = await supabase
        .from('org_units')
        .insert({
            company_id: u.companyId,
            parent_id: u.parentId,
            name: u.name.trim(),
            level: u.level.trim() || 'Unit',
            description: u.description?.trim() || null,
        })
        .select()
        .single();
    fail(error);
    return toUnit(data);
};

export const updateUnit = async (id: string, patch: { name?: string; level?: string; description?: string | null }): Promise<void> => {
    const { error } = await supabase.from('org_units').update(patch).eq('id', id);
    fail(error);
};

export const deleteUnit = async (id: string): Promise<void> => {
    const { error } = await supabase.from('org_units').delete().eq('id', id);
    fail(error);
};

export interface FlatUnit extends OrgUnit {
    depth: number;
    path: string; // "Direktorat Keuangan › Divisi Akuntansi"
}

/** Depth-first flattening of the unit tree, for indented lists and selects. */
export const flattenUnits = (units: OrgUnit[]): FlatUnit[] => {
    const children = new Map<string | null, OrgUnit[]>();
    for (const u of units) {
        const key = u.parentId && units.some(p => p.id === u.parentId) ? u.parentId : null;
        children.set(key, [...(children.get(key) || []), u]);
    }
    const out: FlatUnit[] = [];
    const walk = (parent: string | null, depth: number, prefix: string) => {
        for (const u of children.get(parent) || []) {
            const path = prefix ? `${prefix} › ${u.name}` : u.name;
            out.push({ ...u, depth, path });
            if (depth < 20) walk(u.id, depth + 1, path);
        }
    };
    walk(null, 0, '');
    return out;
};

/** "Divisi Akuntansi" -> "Divisi"; anything else -> "Unit". */
export const guessLevel = (name: string): string => {
    const first = name.trim().split(/\s+/)[0]?.toLowerCase() || '';
    return UNIT_LEVELS.find(l => l.toLowerCase() === first) || 'Unit';
};

/**
 * Finds the unit for a path like ["Direktorat Keuangan", "Divisi Akuntansi"]
 * (names compared case-insensitively), creating any missing units.
 * `units` is updated in place with what was created.
 */
export const resolveUnitPath = async (companyId: string, path: string[], units: OrgUnit[]): Promise<OrgUnit | null> => {
    let parent: OrgUnit | null = null;
    for (const raw of path) {
        const name = raw.trim();
        if (!name) continue;
        const parentId: string | null = parent ? parent.id : null;
        let found = units.find(u => u.parentId === parentId && u.name.trim().toLowerCase() === name.toLowerCase());
        if (!found) {
            found = await createUnit({ companyId, parentId, name, level: guessLevel(name) });
            units.push(found);
        }
        parent = found;
    }
    return parent;
};

// ----------------------------------------------------------------- documents

const DOC_COLUMNS = 'id, company_id, kind, title, file_name, content_chars, summary, summary_status, summary_error, summary_model, created_at';

const toDoc = (r: any): CompanyDocument => ({
    id: r.id, companyId: r.company_id, kind: r.kind, title: r.title, fileName: r.file_name,
    contentChars: r.content_chars ?? 0, summary: r.summary, summaryStatus: r.summary_status,
    summaryError: r.summary_error, summaryModel: r.summary_model, createdAt: r.created_at,
});

export const listDocuments = async (companyId: string): Promise<CompanyDocument[]> => {
    const { data, error } = await supabase
        .from('company_documents')
        .select(DOC_COLUMNS)
        .eq('company_id', companyId)
        .order('created_at');
    fail(error);
    return (data || []).map(toDoc);
};

export const startDocumentSummary = async (documentId: string): Promise<void> => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) throw new Error('Sesi tidak ditemukan. Silakan login ulang.');
    const res = await fetch('/api/company-doc-summarize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ documentId }),
    });
    if (!res.ok) {
        const payload = await res.json().catch(() => ({}));
        throw new Error(payload?.error || `Gagal memulai ringkasan (HTTP ${res.status}).`);
    }
};

export const addDocument = async (d: { companyId: string; kind: DocumentKind; title: string; fileName?: string | null; content: string }): Promise<CompanyDocument> => {
    const { data, error } = await supabase
        .from('company_documents')
        .insert({
            company_id: d.companyId,
            kind: d.kind,
            title: d.title.trim(),
            file_name: d.fileName || null,
            content: d.content,
        })
        .select(DOC_COLUMNS)
        .single();
    fail(error);
    const doc = toDoc(data);
    await startDocumentSummary(doc.id);
    return doc;
};

/** Saves a user-edited summary; that text is what generation reads. */
export const saveDocumentSummary = async (id: string, summary: string): Promise<void> => {
    const { error } = await supabase
        .from('company_documents')
        .update({ summary: summary.trim(), summary_status: 'done', summary_error: null })
        .eq('id', id);
    fail(error);
};

export const deleteDocument = async (id: string): Promise<void> => {
    const { error } = await supabase.from('company_documents').delete().eq('id', id);
    fail(error);
};
