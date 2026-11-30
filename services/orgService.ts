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
    content: string;
    createdAt: string;
}

/** Limits, mirrored from the database / server. */
export const MAX_DOCUMENT_CHARS = 20_000;
export const MAX_DOCUMENTS = 10;
export const MAX_CONTEXT_CHARS = 60_000;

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

/** All units of all the user's companies (RLS limits it to their own). */
export const listAllUnits = async (): Promise<OrgUnit[]> => {
    const { data, error } = await supabase
        .from('org_units')
        .select('id, company_id, parent_id, name, level, description, sort_order')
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
// Plain text pasted by the user; generation reads it as is (no AI processing).

const toDoc = (r: any): CompanyDocument => ({
    id: r.id, companyId: r.company_id, kind: r.kind, title: r.title, content: r.content, createdAt: r.created_at,
});

export const listDocuments = async (companyId: string): Promise<CompanyDocument[]> => {
    const { data, error } = await supabase
        .from('company_documents')
        .select('id, company_id, kind, title, content, created_at')
        .eq('company_id', companyId)
        .order('created_at');
    fail(error);
    return (data || []).map(toDoc);
};

export const addDocument = async (d: { companyId: string; kind: DocumentKind; title: string; content: string }): Promise<CompanyDocument> => {
    const { data, error } = await supabase
        .from('company_documents')
        .insert({ company_id: d.companyId, kind: d.kind, title: d.title.trim(), content: d.content.trim() })
        .select('id, company_id, kind, title, content, created_at')
        .single();
    fail(error);
    return toDoc(data);
};

export const updateDocument = async (id: string, patch: { kind?: DocumentKind; title?: string; content?: string }): Promise<void> => {
    const { error } = await supabase.from('company_documents').update(patch).eq('id', id);
    fail(error);
};

export const deleteDocument = async (id: string): Promise<void> => {
    const { error } = await supabase.from('company_documents').delete().eq('id', id);
    fail(error);
};
