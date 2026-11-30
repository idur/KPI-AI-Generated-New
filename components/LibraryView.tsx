import React, { useState, useMemo, useEffect } from 'react';
import { LibraryEntry, KPI } from '../types';
import { Search, Grid, List, Filter, Trash2, ArrowRight, BookOpen, Calendar, Table as TableIcon, LayoutGrid, Download, Edit2, Check, X, RotateCcw, Loader2, Building2 } from 'lucide-react';
import * as XLSX from 'xlsx';
import { updateLibraryTitle, revertLibraryTitle, updateLibraryOrg } from '../services/libraryServiceCloud';
import { useToast } from '../contexts/ToastContext';
import { Company, OrgUnit, flattenUnits, listAllUnits, listCompanies } from '../services/orgService';
import { OrgTagDialog } from './Organization/OrgTagDialog';
import { EMPTY_ORG, OrgSelection } from './Organization/OrgContextPicker';

interface LibraryViewProps {
    items: LibraryEntry[];
    onLoad: (item: LibraryEntry) => void;
    onDelete: (e: React.MouseEvent, id: string) => void;
    onRefresh: () => void;
    onManageOrg?: () => void;
}

const NO_COMPANY = '__none__';

type ViewMode = 'roles' | 'kpis';

export const LibraryView: React.FC<LibraryViewProps> = ({ items: rawItems, onLoad, onDelete, onRefresh, onManageOrg }) => {
    const { success, error: toastError } = useToast();

    // Organisation data, so tags always show the CURRENT company / unit names.
    const [companies, setCompanies] = useState<Company[]>([]);
    const [allUnits, setAllUnits] = useState<OrgUnit[]>([]);
    const loadOrg = () => {
        listCompanies().then(setCompanies).catch(() => setCompanies([]));
        listAllUnits().then(setAllUnits).catch(() => setAllUnits([]));
    };
    useEffect(loadOrg, []);

    const companyById = useMemo(() => new Map(companies.map(c => [c.id, c])), [companies]);
    const unitPathById = useMemo(() => {
        const map = new Map<string, string>();
        const byCompany = new Map<string, OrgUnit[]>();
        for (const u of allUnits) byCompany.set(u.companyId, [...(byCompany.get(u.companyId) || []), u]);
        for (const list of byCompany.values()) for (const u of flattenUnits(list)) map.set(u.id, u.path);
        return map;
    }, [allUnits]);

    // Entries with their tag resolved: ids -> current names, else names stored on the KPIs.
    const items = useMemo(() => rawItems.map(item => {
        const company = item.companyId ? companyById.get(item.companyId) : undefined;
        const unitPath = item.orgUnitId ? unitPathById.get(item.orgUnitId) : undefined;
        const companyName = company?.name || item.kpis.find(k => k.companyName)?.companyName || null;
        const orgUnit = unitPath || item.kpis.find(k => k.orgUnit)?.orgUnit || null;
        if (!companyName && !orgUnit) return item;
        return {
            ...item,
            kpis: item.kpis.map(k => ({
                ...k,
                companyId: item.companyId ?? k.companyId ?? null,
                companyName,
                orgUnitId: item.orgUnitId ?? k.orgUnitId ?? null,
                orgUnit,
            })),
        };
    }), [rawItems, companyById, unitPathById]);

    // Selection for bulk tagging + the tag dialog
    const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
    const [tagTarget, setTagTarget] = useState<LibraryEntry[] | null>(null);
    useEffect(() => {
        setSelectedIds(prev => new Set([...prev].filter(id => rawItems.some(i => i.id === id))));
    }, [rawItems]);
    const toggleSelected = (id: string) => setSelectedIds(prev => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id); else next.add(id);
        return next;
    });
    const [viewMode, setViewMode] = useState<ViewMode>('roles');
    const [searchQuery, setSearchQuery] = useState('');
    const [filterRole, setFilterRole] = useState('');
    const [filterPerspective, setFilterPerspective] = useState('');
    const [filterType, setFilterType] = useState('');
    const [filterCompany, setFilterCompany] = useState('');
    const [filterUnit, setFilterUnit] = useState('');

    // Editing State
    const [editingId, setEditingId] = useState<string | null>(null);
    const [editTitle, setEditTitle] = useState('');
    const [isSaving, setIsSaving] = useState(false);

    // Organisation tag of an entry (resolved above)
    const entryCompany = (item: LibraryEntry) => item.kpis[0]?.companyName || '';
    const entryUnit = (item: LibraryEntry) => item.kpis[0]?.orgUnit || '';
    // Picking a unit also matches everything below it ("Direktorat X" matches "Direktorat X › Divisi Y").
    const unitMatches = (unit: string) => !filterUnit || unit === filterUnit || unit.startsWith(`${filterUnit} › `);
    const orgMatches = (item: LibraryEntry) => {
        const company = entryCompany(item);
        const companyOk = !filterCompany || (filterCompany === NO_COMPANY ? !company : company === filterCompany);
        return companyOk && unitMatches(entryUnit(item));
    };

    const uniqueCompanies = useMemo(() => {
        return Array.from(new Set([...companies.map(c => c.name), ...items.map(entryCompany).filter(Boolean)])).sort();
    }, [items, companies]);
    const hasUntagged = items.some(i => !entryCompany(i));

    // Unit paths (and their parents) for the unit filter: the chosen company's whole
    // tree plus any path used by an entry.
    const uniqueUnits = useMemo(() => {
        const paths = new Set<string>();
        const add = (path: string) => {
            const parts = path.split(' › ').filter(Boolean);
            for (let i = 1; i <= parts.length; i++) paths.add(parts.slice(0, i).join(' › '));
        };
        if (filterCompany && filterCompany !== NO_COMPANY) {
            const company = companies.find(c => c.name === filterCompany);
            if (company) for (const u of allUnits) if (u.companyId === company.id) add(unitPathById.get(u.id) || u.name);
        }
        for (const item of items) {
            if (filterCompany && entryCompany(item) !== filterCompany && !(filterCompany === NO_COMPANY && !entryCompany(item))) continue;
            add(entryUnit(item));
        }
        return Array.from(paths).sort();
    }, [items, filterCompany, companies, allUnits, unitPathById]);

    const saveTag = async (tag: OrgSelection) => {
        if (!tagTarget) return;
        try {
            await updateLibraryOrg(tagTarget, tag);
            success(tag.companyId
                ? `${tagTarget.length} role di-tag ke ${tag.unitPath || tag.companyName}.`
                : `Tag organisasi dihapus dari ${tagTarget.length} role.`);
            setSelectedIds(new Set());
            onRefresh();
        } catch (e: any) {
            toastError(`Gagal menyimpan tag: ${e.message}`);
            throw e;
        }
    };

    const initialTag = (entries: LibraryEntry[]): OrgSelection => {
        const first = entries[0];
        if (!first || !entries.every(e => (e.companyId || null) === (first.companyId || null) && (e.orgUnitId || null) === (first.orgUnitId || null))) {
            return EMPTY_ORG;
        }
        return first.companyId
            ? { companyId: first.companyId, companyName: entryCompany(first) || null, unitId: first.orgUnitId || null, unitPath: entryUnit(first) || null }
            : EMPTY_ORG;
    };

    // Extract unique options for filters
    const uniqueRoles = useMemo(() => {
        return Array.from(new Set(items.map(item => item.jobTitle))).sort();
    }, [items]);

    const uniquePerspectives = useMemo(() => {
        const allPerspectives = items.flatMap(item => item.kpis.map(k => k.perspective));
        return Array.from(new Set(allPerspectives.filter(Boolean))).sort();
    }, [items]);

    const uniqueTypes = useMemo(() => {
        const allTypes = items.flatMap(item => item.kpis.map(k => k.type));
        return Array.from(new Set(allTypes.filter(Boolean))).sort();
    }, [items]);

    // Flatten all KPIs for list view and advanced filtering
    const allKPIs = useMemo(() => {
        return items.flatMap(item =>
            item.kpis.map(kpi => ({
                ...kpi,
                parentJobTitle: item.jobTitle,
                parentId: item.id,
                parentOrgMatch: orgMatches(item),
                parentUpdatedAt: item.updatedAt
            }))
        );
    }, [items]);

    // Filter Logic
    const filteredData = useMemo(() => {
        const query = searchQuery.toLowerCase();

        if (viewMode === 'kpis') {
            return allKPIs.filter(kpi => {
                const matchesSearch =
                    kpi.kpiName.toLowerCase().includes(query) ||
                    kpi.definition.toLowerCase().includes(query) ||
                    kpi.parentJobTitle.toLowerCase().includes(query);

                const matchesRole = filterRole ? kpi.parentJobTitle === filterRole : true;
                const matchesPerspective = filterPerspective ? kpi.perspective === filterPerspective : true;
                const matchesType = filterType ? kpi.type === filterType : true;

                return matchesSearch && matchesRole && matchesPerspective && matchesType && kpi.parentOrgMatch;
            });
        } else {
            // Role View: Show roles that match the criteria (or contain KPIs that match)
            return items.filter(item => {
                // 1. Check if Role Title matches
                const roleTitleMatches = item.jobTitle.toLowerCase().includes(query);

                // 2. Check if ANY KPI inside matches the filters
                const hasMatchingKPI = item.kpis.some(kpi => {
                    const kpiMatchesSearch =
                        kpi.kpiName.toLowerCase().includes(query) ||
                        kpi.definition.toLowerCase().includes(query);

                    const matchesPerspective = filterPerspective ? kpi.perspective === filterPerspective : true;
                    const matchesType = filterType ? kpi.type === filterType : true;

                    return kpiMatchesSearch && matchesPerspective && matchesType;
                });

                const matchesRoleFilter = filterRole ? item.jobTitle === filterRole : true;

                // If search query is present, match either title OR content
                // If filters are present, content MUST match filters
                return matchesRoleFilter && orgMatches(item) && (roleTitleMatches || hasMatchingKPI);
            });
        }
    }, [items, allKPIs, viewMode, searchQuery, filterRole, filterPerspective, filterType, filterCompany, filterUnit]);

    const handleResetFilters = () => {
        setSearchQuery('');
        setFilterRole('');
        setFilterPerspective('');
        setFilterType('');
        setFilterCompany('');
        setFilterUnit('');
    };

    // Editing Handlers
    const handleEditClick = (e: React.MouseEvent, item: LibraryEntry) => {
        e.stopPropagation();
        setEditingId(item.id);
        // Clean title for editing if it has the "Role: ..." prefix
        const cleanTitle = item.jobTitle.length > 50 && item.jobTitle.includes('Role:')
            ? item.jobTitle.split('Role:')[1]?.split('Tugas')[0]?.trim() || item.jobTitle
            : item.jobTitle;
        setEditTitle(cleanTitle);
    };

    const handleCancelEdit = (e: React.MouseEvent) => {
        e.stopPropagation();
        setEditingId(null);
        setEditTitle('');
    };

    const handleSaveTitle = async (e: React.MouseEvent, id: string) => {
        e.stopPropagation();
        
        // Validation
        const trimmedTitle = editTitle.trim();
        if (!trimmedTitle) {
            toastError("Nama role tidak boleh kosong.");
            return;
        }
        
        if (trimmedTitle.length > 100) {
            toastError("Nama role terlalu panjang (maks 100 karakter).");
            return;
        }

        const validNameRegex = /^[a-zA-Z0-9\s\-_.,()&/]+$/;
        if (!validNameRegex.test(trimmedTitle)) {
            toastError("Nama mengandung karakter yang tidak diperbolehkan.");
            return;
        }

        setIsSaving(true);
        try {
            await updateLibraryTitle(id, trimmedTitle);
            success("Nama role berhasil diperbarui.");
            setEditingId(null);
            onRefresh();
        } catch (err: any) {
            toastError("Gagal memperbarui nama role.");
        } finally {
            setIsSaving(false);
        }
    };

    const handleRevertTitle = async (e: React.MouseEvent, id: string) => {
        e.stopPropagation();
        if (!window.confirm("Kembalikan ke nama asli (generate sistem)?")) return;

        setIsSaving(true);
        try {
            await revertLibraryTitle(id);
            success("Nama role dikembalikan ke awal.");
            onRefresh();
        } catch (err: any) {
            toastError("Gagal mengembalikan nama role.");
        } finally {
            setIsSaving(false);
        }
    };

    const handleExportAll = () => {
        // Determine what to export based on current view and filters
        let kpisToExport: any[] = [];

        if (viewMode === 'kpis') {
            kpisToExport = filteredData as any[];
        } else {
            // If in Role view, flatten the filtered roles into KPIs
            kpisToExport = (filteredData as LibraryEntry[]).flatMap(item =>
                item.kpis.map(kpi => ({
                    ...kpi,
                    parentJobTitle: item.jobTitle
                }))
            );
        }

        if (kpisToExport.length === 0) return;

        const worksheet = XLSX.utils.json_to_sheet(kpisToExport.map(k => ({
            "Role": k.parentJobTitle || k.jobDescription, // Fallback if parentJobTitle missing
            "Perusahaan": k.companyName || '-',
            "Unit Organisasi": k.orgUnit || '-',
            "Direktorat": k.direktorat || '-',
            "Divisi": k.divisi || '-',
            "Perspektif": k.perspective,
            "KPI Name": k.kpiName,
            "Type": k.type,
            "Tugas": k.task || '-',
            "Detail": k.detail,
            "Polarity": k.polarity,
            "Unit": k.unit,
            "Definition": k.definition,
            "Data Source": k.dataSource,
            "Formula": k.formula,
            "Measurement": k.measurement,
            "Target Audience": k.targetAudience || '-',
            "Challenges": k.measurementChallenges || '-'
        })));

        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, "My Library");
        XLSX.writeFile(workbook, `My_Library_Export_${new Date().toISOString().split('T')[0]}.xlsx`);
    };

    return (
        <div className="space-y-6">
            {/* Header & Controls */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                    <h2 className="text-2xl font-bold text-slate-900">My Library</h2>
                    <p className="text-slate-500 text-sm">
                        {viewMode === 'roles'
                            ? `${filteredData.length} Role ditemukan`
                            : `${filteredData.length} KPI ditemukan`}
                    </p>
                </div>

                <div className="flex items-center gap-3">
                    <button
                        onClick={handleExportAll}
                        disabled={filteredData.length === 0}
                        className="flex items-center gap-2 px-4 py-2 bg-white border border-slate-200 text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50 transition-colors shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                        <Download className="w-4 h-4" />
                        <span className="hidden sm:inline">Export Filtered</span>
                    </button>

                    <div className="flex items-center gap-2 bg-white p-1 rounded-lg border border-slate-200 shadow-sm">
                        <button
                            onClick={() => setViewMode('roles')}
                            className={`flex items-center gap-2 px-3 py-1.5 rounded-md text-sm font-medium transition-all ${viewMode === 'roles'
                                ? 'bg-brand-50 text-brand-700 shadow-sm'
                                : 'text-slate-500 hover:bg-slate-50'
                                }`}
                        >
                            <LayoutGrid className="w-4 h-4" />
                            <span className="hidden sm:inline">Roles</span>
                        </button>
                        <button
                            onClick={() => setViewMode('kpis')}
                            className={`flex items-center gap-2 px-3 py-1.5 rounded-md text-sm font-medium transition-all ${viewMode === 'kpis'
                                ? 'bg-brand-50 text-brand-700 shadow-sm'
                                : 'text-slate-500 hover:bg-slate-50'
                                }`}
                        >
                            <List className="w-4 h-4" />
                            <span className="hidden sm:inline">All KPIs</span>
                        </button>
                    </div>
                </div>
            </div>

            {/* Filter Bar */}
            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm space-y-4">
                <div className="flex flex-col md:flex-row gap-4">
                    {/* Search */}
                    <div className="flex-1 relative">
                        <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-slate-400 w-4 h-4" />
                        <input
                            type="text"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder={viewMode === 'roles' ? "Cari Role..." : "Cari KPI, Definisi..."}
                            className="w-full pl-10 pr-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500"
                        />
                    </div>

                    {/* Filters */}
                    <div className="flex flex-wrap gap-2">
                        <select
                            value={filterRole}
                            onChange={(e) => setFilterRole(e.target.value)}
                            className="px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500 bg-white"
                        >
                            <option value="">Semua Role</option>
                            {uniqueRoles.map(role => {
                                // Clean up role name for display in dropdown
                                const displayRole = role.length > 50 && role.includes('Role:')
                                    ? role.split('Role:')[1]?.split('Tugas')[0]?.trim() || role
                                    : role;
                                    
                                return (
                                    <option key={role} value={role}>{displayRole}</option>
                                );
                            })}
                        </select>

                        <select
                            value={filterPerspective}
                            onChange={(e) => setFilterPerspective(e.target.value)}
                            className="px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500 bg-white"
                        >
                            <option value="">Semua Perspective</option>
                            {uniquePerspectives.map(p => (
                                <option key={p} value={p}>{p}</option>
                            ))}
                        </select>

                        <select
                            value={filterType}
                            onChange={(e) => setFilterType(e.target.value)}
                            className="px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500 bg-white"
                        >
                            <option value="">Semua Tipe</option>
                            {uniqueTypes.map(t => (
                                <option key={t} value={t}>{t}</option>
                            ))}
                        </select>

                        {uniqueCompanies.length > 0 && (
                            <select
                                value={filterCompany}
                                onChange={(e) => { setFilterCompany(e.target.value); setFilterUnit(''); }}
                                className="px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500 bg-white"
                            >
                                <option value="">Semua Perusahaan</option>
                                {uniqueCompanies.map(c => (
                                    <option key={c} value={c}>{c}</option>
                                ))}
                                {hasUntagged && <option value={NO_COMPANY}>— Belum di-tag —</option>}
                            </select>
                        )}

                        {uniqueUnits.length > 0 && (
                            <select
                                value={filterUnit}
                                onChange={(e) => setFilterUnit(e.target.value)}
                                className="px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500 bg-white max-w-[260px]"
                            >
                                <option value="">Semua Divisi / Bagian</option>
                                {uniqueUnits.map(u => (
                                    <option key={u} value={u}>{'\u00A0\u00A0'.repeat(u.split(' › ').length - 1)}{u.split(' › ').pop()}</option>
                                ))}
                            </select>
                        )}

                        {(searchQuery || filterRole || filterPerspective || filterType || filterCompany || filterUnit) && (
                            <button
                                onClick={handleResetFilters}
                                className="px-3 py-2 text-sm text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                            >
                                Reset
                            </button>
                        )}
                    </div>
                </div>
            </div>

            {/* Content Area */}
            {filteredData.length === 0 ? (
                <div className="text-center py-20 bg-white rounded-xl border border-slate-200 border-dashed">
                    <Filter className="w-12 h-12 text-slate-300 mx-auto mb-4" />
                    <h3 className="text-lg font-medium text-slate-900 mb-2">Tidak ada hasil</h3>
                    <p className="text-slate-500">Coba sesuaikan filter atau kata kunci pencarian Anda.</p>
                </div>
            ) : (
                <>
                    {viewMode === 'roles' && (
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-4 text-sm">
                            {selectedIds.size > 0 ? (
                                <div className="flex flex-wrap items-center gap-2 bg-brand-50 border border-brand-200 text-brand-800 rounded-lg px-3 py-2 w-full">
                                    <span className="font-semibold">{selectedIds.size} role dipilih</span>
                                    <button
                                        onClick={() => setTagTarget(items.filter(i => selectedIds.has(i.id)))}
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-brand-600 text-white font-medium hover:bg-brand-700"
                                    >
                                        <Building2 className="w-4 h-4" /> Tag organisasi
                                    </button>
                                    <button
                                        onClick={() => setSelectedIds(new Set((filteredData as LibraryEntry[]).map(i => i.id)))}
                                        className="px-2 py-1.5 rounded-md hover:bg-brand-100"
                                    >
                                        Pilih semua yang tampil ({(filteredData as LibraryEntry[]).length})
                                    </button>
                                    <button onClick={() => setSelectedIds(new Set())} className="px-2 py-1.5 rounded-md hover:bg-brand-100 ml-auto">Batal</button>
                                </div>
                            ) : (
                                <span className="text-xs text-slate-500">
                                    Centang kartu untuk men-tag beberapa role sekaligus ke perusahaan / divisi / bagian.
                                </span>
                            )}
                        </div>
                    )}
                    {viewMode === 'roles' ? (
                        // ROLES GRID VIEW
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                            {(filteredData as LibraryEntry[]).map((item) => (
                                <div
                                    key={item.id}
                                    onClick={() => onLoad(item)}
                                    className={`bg-white border rounded-xl p-6 shadow-sm hover:shadow-md hover:border-brand-300 transition-all cursor-pointer group relative ${selectedIds.has(item.id) ? 'border-brand-500 ring-1 ring-brand-500' : 'border-slate-200'}`}
                                >
                                    <div className="flex justify-between items-start mb-4">
                                        <div className="flex items-center gap-3">
                                            <input
                                                type="checkbox"
                                                checked={selectedIds.has(item.id)}
                                                onClick={e => e.stopPropagation()}
                                                onChange={() => toggleSelected(item.id)}
                                                className="w-4 h-4 accent-brand-600 cursor-pointer"
                                                aria-label="Pilih role"
                                            />
                                            <div className="w-10 h-10 bg-amber-50 text-amber-600 rounded-lg flex items-center justify-center">
                                                <BookOpen className="w-5 h-5" />
                                            </div>
                                        </div>
                                        <div className="flex items-center gap-1">
                                            {editingId !== item.id && (
                                                <button
                                                    onClick={(e) => { e.stopPropagation(); setTagTarget([item]); }}
                                                    className="p-2 text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 rounded-lg transition-colors"
                                                    title="Tag perusahaan / divisi / bagian"
                                                >
                                                    <Building2 className="w-4 h-4" />
                                                </button>
                                            )}
                                            {item.originalJobTitle && item.originalJobTitle !== item.jobTitle && editingId !== item.id && (
                                                <button
                                                    onClick={(e) => handleRevertTitle(e, item.id)}
                                                    className="p-2 text-slate-400 hover:text-amber-600 hover:bg-amber-50 rounded-lg transition-colors"
                                                    title="Kembalikan ke nama asli"
                                                >
                                                    <RotateCcw className="w-4 h-4" />
                                                </button>
                                            )}
                                            {editingId !== item.id && (
                                                <button
                                                    onClick={(e) => handleEditClick(e, item)}
                                                    className="p-2 text-slate-400 hover:text-brand-600 hover:bg-brand-50 rounded-lg transition-colors"
                                                    title="Edit Nama"
                                                >
                                                    <Edit2 className="w-4 h-4" />
                                                </button>
                                            )}
                                            <button
                                                onClick={(e) => onDelete(e, item.id)}
                                                className="p-2 text-slate-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors"
                                                title="Delete"
                                            >
                                                <Trash2 className="w-4 h-4" />
                                            </button>
                                        </div>
                                    </div>

                                    {editingId === item.id ? (
                                        <div className="mb-2" onClick={e => e.stopPropagation()}>
                                            <input
                                                type="text"
                                                value={editTitle}
                                                onChange={e => setEditTitle(e.target.value)}
                                                className="w-full px-2 py-1 border border-brand-300 rounded focus:ring-2 focus:ring-brand-500 outline-none text-lg font-bold text-slate-900"
                                                autoFocus
                                            />
                                            <div className="flex gap-2 mt-2">
                                                <button
                                                    onClick={(e) => handleSaveTitle(e, item.id)}
                                                    disabled={isSaving}
                                                    className="flex items-center gap-1 px-2 py-1 bg-brand-600 text-white rounded text-xs font-medium hover:bg-brand-700"
                                                >
                                                    {isSaving ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
                                                    Simpan
                                                </button>
                                                <button
                                                    onClick={handleCancelEdit}
                                                    disabled={isSaving}
                                                    className="flex items-center gap-1 px-2 py-1 bg-slate-100 text-slate-600 rounded text-xs font-medium hover:bg-slate-200"
                                                >
                                                    <X className="w-3 h-3" />
                                                    Batal
                                                </button>
                                            </div>
                                        </div>
                                    ) : (
                                        <h3 className="text-lg font-bold text-slate-900 mb-2 line-clamp-2 group-hover:text-brand-600 transition-colors">
                                            {item.jobTitle.length > 50 && item.jobTitle.includes('Role:')
                                                ? item.jobTitle.split('Role:')[1]?.split('Tugas')[0]?.trim() || item.jobTitle
                                                : item.jobTitle}
                                        </h3>
                                    )}

                                    {(entryCompany(item) || entryUnit(item)) ? (
                                        <div className="flex items-start gap-1.5 text-xs text-emerald-700 mb-2">
                                            <Building2 className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                                            <span className="line-clamp-2">{[entryCompany(item), entryUnit(item)].filter(Boolean).join(' › ')}</span>
                                        </div>
                                    ) : (
                                        <button
                                            onClick={(e) => { e.stopPropagation(); setTagTarget([item]); }}
                                            className="flex items-center gap-1.5 text-xs text-slate-400 hover:text-emerald-700 mb-2"
                                        >
                                            <Building2 className="w-3.5 h-3.5" /> Belum di-tag · Tag organisasi
                                        </button>
                                    )}

                                    <div className="flex items-center gap-4 text-sm text-slate-500 mb-6">
                                        <div className="flex items-center gap-1.5">
                                            <TableIcon className="w-4 h-4" />
                                            <span>{item.kpis.length} KPI</span>
                                        </div>
                                        <div className="flex items-center gap-1.5">
                                            <Calendar className="w-4 h-4" />
                                            <span>{new Date(item.updatedAt).toLocaleDateString()}</span>
                                        </div>
                                    </div>

                                    <div className="flex items-center gap-2 text-sm font-medium text-brand-600">
                                        <span>Lihat Detail</span>
                                        <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
                                    </div>
                                </div>
                            ))}
                        </div>
                    ) : (
                        // KPI LIST VIEW
                        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
                            <div className="overflow-x-auto">
                                <table className="w-full text-left text-sm">
                                    <thead className="bg-slate-50 border-b border-slate-200">
                                        <tr>
                                            <th className="px-6 py-4 font-semibold text-slate-700">KPI Name</th>
                                            <th className="px-6 py-4 font-semibold text-slate-700">Role</th>
                                            <th className="px-6 py-4 font-semibold text-slate-700">Organisasi</th>
                                            <th className="px-6 py-4 font-semibold text-slate-700">Perspective</th>
                                            <th className="px-6 py-4 font-semibold text-slate-700">Type</th>
                                            <th className="px-6 py-4 font-semibold text-slate-700">Unit</th>
                                            <th className="px-6 py-4 font-semibold text-slate-700">Action</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                        {(filteredData as any[]).map((kpi, idx) => (
                                            <tr key={`${kpi.id}-${idx}`} className="hover:bg-slate-50 transition-colors">
                                                <td className="px-6 py-4">
                                                    <div className="font-medium text-slate-900">{kpi.kpiName}</div>
                                                    <div className="text-xs text-slate-500 mt-1 line-clamp-1">{kpi.definition}</div>
                                                </td>
                                                <td className="px-6 py-4 text-slate-600">
                                                    {kpi.parentJobTitle.length > 50 && kpi.parentJobTitle.includes('Role:') 
                                                        ? kpi.parentJobTitle.split('Role:')[1]?.split('Tugas')[0]?.trim() || kpi.parentJobTitle 
                                                        : kpi.parentJobTitle}
                                                </td>
                                                <td className="px-6 py-4 text-xs text-slate-600 max-w-[240px]">
                                                    {kpi.companyName || kpi.orgUnit ? (
                                                        <>
                                                            <div className="font-medium text-slate-700">{kpi.companyName || '-'}</div>
                                                            {kpi.orgUnit && <div className="text-slate-500 line-clamp-2">{kpi.orgUnit}</div>}
                                                        </>
                                                    ) : <span className="text-slate-400">-</span>}
                                                </td>
                                                <td className="px-6 py-4">
                                                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-blue-50 text-blue-700">
                                                        {kpi.perspective}
                                                    </span>
                                                </td>
                                                <td className="px-6 py-4 text-slate-600">{kpi.type}</td>
                                                <td className="px-6 py-4 text-slate-600">{kpi.unit}</td>
                                                <td className="px-6 py-4">
                                                    <button
                                                        onClick={() => {
                                                            // Find the original item to load
                                                            const originalItem = items.find(i => i.id === kpi.parentId);
                                                            if (originalItem) onLoad(originalItem);
                                                        }}
                                                        className="text-brand-600 hover:text-brand-700 font-medium text-xs flex items-center gap-1"
                                                    >
                                                        View Role <ArrowRight className="w-3 h-3" />
                                                    </button>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    )}
                </>
            )}

            {tagTarget && (
                <OrgTagDialog
                    subject={tagTarget.length === 1 ? tagTarget[0].jobTitle : `${tagTarget.length} role terpilih`}
                    initial={initialTag(tagTarget)}
                    onSave={saveTag}
                    onClose={() => { setTagTarget(null); loadOrg(); }}
                    onManage={onManageOrg}
                />
            )}
        </div>
    );
};
