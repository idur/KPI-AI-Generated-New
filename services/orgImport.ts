import * as XLSX from 'xlsx';
import { OrgUnit, createUnit, guessLevel, updateUnit } from './orgService';

// Bulk import of an org structure from CSV or Excel.
// Columns (header names are case-insensitive):
//   Unit       required. Path from the top, separated by ">", e.g.
//              "Direktorat Keuangan > Divisi Akuntansi > Bagian Pajak"
//   Level      optional. Level of the LAST unit in the path (Direktorat, Divisi, ...)
//   Deskripsi  optional. Function / responsibility of the last unit
// Units in the path that don't exist yet are created (level guessed from the
// first word for intermediate units); existing ones are matched by name.

export interface ImportRow {
    line: number;          // spreadsheet row number (header = 1)
    path: string[];
    level: string | null;
    description: string | null;
}

export interface ImportPlan {
    rows: ImportRow[];
    errors: string[];
    toCreate: number;      // distinct units that will be created
    toUpdate: number;      // existing units whose level/description will change
}

const MAX_ROWS = 1000;

const pick = (row: Record<string, unknown>, names: string[]) => {
    for (const key of Object.keys(row)) {
        if (names.includes(key.trim().toLowerCase())) {
            const v = row[key];
            return v === null || v === undefined ? '' : String(v).trim();
        }
    }
    return '';
};

export const splitPath = (raw: string) => raw.split(/\s*[>›]\s*/).map(p => p.trim()).filter(Boolean);

export const parseOrgFile = async (file: File): Promise<{ rows: ImportRow[]; errors: string[] }> => {
    // CSV is read as UTF-8 text (byte-array CSV may be decoded with the wrong codepage).
    const isCsv = /\.csv$/i.test(file.name) || file.type === 'text/csv';
    const wb = isCsv
        ? XLSX.read((await file.text()).replace(/^\uFEFF/, ''), { type: 'string' })
        : XLSX.read(await file.arrayBuffer(), { type: 'array' });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    if (!sheet) return { rows: [], errors: ['File tidak berisi sheet.'] };
    const records = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '', raw: false });

    const rows: ImportRow[] = [];
    const errors: string[] = [];
    if (records.length && !Object.keys(records[0]).some(k => ['unit', 'path', 'jalur unit'].includes(k.trim().toLowerCase()))) {
        return { rows, errors: ['Kolom "Unit" tidak ditemukan. Baris pertama harus berisi judul kolom: Unit, Level, Deskripsi.'] };
    }

    records.slice(0, MAX_ROWS).forEach((r, i) => {
        const line = i + 2;
        const unit = pick(r, ['unit', 'path', 'jalur unit']);
        if (!unit) return; // blank row
        const path = splitPath(unit);
        const level = pick(r, ['level', 'tingkat']) || null;
        const description = pick(r, ['deskripsi', 'description', 'fungsi']) || null;
        if (path.some(p => p.length > 200)) errors.push(`Baris ${line}: nama unit lebih dari 200 karakter.`);
        else if (level && level.length > 60) errors.push(`Baris ${line}: level lebih dari 60 karakter.`);
        else if (description && description.length > 5000) errors.push(`Baris ${line}: deskripsi lebih dari 5000 karakter.`);
        else rows.push({ line, path, level, description });
    });
    if (records.length > MAX_ROWS) errors.push(`Hanya ${MAX_ROWS} baris pertama yang dibaca.`);
    return { rows, errors };
};

const keyOf = (path: string[]) => path.map(p => p.toLowerCase()).join(' > ');

/** Maps every existing unit to its lower-cased path key. */
const existingKeys = (units: OrgUnit[]) => {
    const byId = new Map(units.map(u => [u.id, u]));
    const pathOf = (u: OrgUnit): string[] => {
        const out: string[] = [];
        let cur: OrgUnit | undefined = u;
        for (let g = 0; cur && g < 20; g++) {
            out.unshift(cur.name);
            cur = cur.parentId ? byId.get(cur.parentId) : undefined;
        }
        return out;
    };
    return new Map(units.map(u => [keyOf(pathOf(u)), u]));
};

/** Counts what an import would do, without writing anything. */
export const planImport = (rows: ImportRow[], errors: string[], units: OrgUnit[]): ImportPlan => {
    const existing = existingKeys(units);
    const created = new Set<string>();
    let toUpdate = 0;
    for (const r of rows) {
        for (let i = 1; i <= r.path.length; i++) {
            const k = keyOf(r.path.slice(0, i));
            if (!existing.has(k)) created.add(k);
        }
        const last = existing.get(keyOf(r.path));
        if (last && ((r.level && r.level !== last.level) || (r.description && r.description !== (last.description || '')))) toUpdate++;
    }
    return { rows, errors, toCreate: created.size, toUpdate };
};

/** Applies the import. `units` is the company's current list and is updated in place. */
export const runImport = async (
    companyId: string,
    rows: ImportRow[],
    units: OrgUnit[],
    onProgress?: (done: number, total: number) => void,
): Promise<{ created: number; updated: number }> => {
    let created = 0;
    let updated = 0;
    const existing = existingKeys(units);

    for (let n = 0; n < rows.length; n++) {
        const r = rows[n];
        let parent: OrgUnit | null = null;
        for (let i = 0; i < r.path.length; i++) {
            const k = keyOf(r.path.slice(0, i + 1));
            let unit = existing.get(k);
            const isLast = i === r.path.length - 1;
            if (!unit) {
                unit = await createUnit({
                    companyId,
                    parentId: parent ? parent.id : null,
                    name: r.path[i],
                    level: (isLast && r.level) || guessLevel(r.path[i]),
                    description: isLast ? r.description : null,
                });
                units.push(unit);
                existing.set(k, unit);
                created++;
            } else if (isLast) {
                const patch: { level?: string; description?: string } = {};
                if (r.level && r.level !== unit.level) patch.level = r.level;
                if (r.description && r.description !== (unit.description || '')) patch.description = r.description;
                if (Object.keys(patch).length) {
                    await updateUnit(unit.id, patch);
                    Object.assign(unit, patch);
                    updated++;
                }
            }
            parent = unit;
        }
        onProgress?.(n + 1, rows.length);
    }
    return { created, updated };
};

const TEMPLATE_ROWS = [
    { Unit: 'Direktorat Keuangan', Level: 'Direktorat', Deskripsi: 'Mengelola keuangan, akuntansi dan pendanaan perusahaan' },
    { Unit: 'Direktorat Keuangan > Divisi Akuntansi', Level: 'Divisi', Deskripsi: 'Pencatatan dan pelaporan keuangan sesuai standar akuntansi' },
    { Unit: 'Direktorat Keuangan > Divisi Akuntansi > Bagian Pajak', Level: 'Bagian', Deskripsi: 'Kepatuhan, perhitungan dan pelaporan pajak' },
    { Unit: 'Direktorat Keuangan > Divisi Treasury', Level: 'Divisi', Deskripsi: 'Pengelolaan kas, likuiditas dan pendanaan' },
    { Unit: 'Direktorat SDM & Umum', Level: 'Direktorat', Deskripsi: '' },
    { Unit: 'Direktorat SDM & Umum > Divisi Human Capital', Level: 'Divisi', Deskripsi: 'Rekrutmen, pengembangan dan manajemen kinerja karyawan' },
    { Unit: 'Direktorat SDM & Umum > Divisi Umum', Level: 'Divisi', Deskripsi: 'Pengadaan, aset dan layanan umum' },
];

export const downloadOrgTemplate = (format: 'csv' | 'xlsx') => {
    const ws = XLSX.utils.json_to_sheet(TEMPLATE_ROWS, { header: ['Unit', 'Level', 'Deskripsi'] });
    ws['!cols'] = [{ wch: 55 }, { wch: 14 }, { wch: 60 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Struktur Organisasi');
    XLSX.writeFile(wb, `template_struktur_organisasi.${format}`, { bookType: format });
};
