
export enum KPIType {
  OUTCOME = 'Outcome',
  OUTPUT = 'Output',
  ACTIVITY = 'Activity'
}

export enum Polarity {
  MAXIMIZE = 'Maximize',
  MINIMIZE = 'Minimize'
}

export interface KPI {
  id: string;
  jobDescription: string; // Maps to 'Jabatan'
  perspective: string; // BSC Perspective
  kpiName: string;
  type: string;
  detail: string;
  polarity: string;
  unit: string;
  definition: string;
  dataSource: string;
  formula: string;
  measurement: string;
  task?: string; // Original Task context
  targetAudience?: string;
  measurementChallenges?: string;
  scoringSystem?: string; // New field for Scoring System Recommendation
  // New fields for PID Library
  direktorat?: string;
  divisi?: string;
  // Organisation tag (company + any unit of its tree)
  companyId?: string | null;
  companyName?: string | null;
  orgUnitId?: string | null;
  orgUnit?: string | null; // unit path, e.g. "Direktorat Keuangan › Divisi Akuntansi"
}

export interface SheetConfig {
  url: string;
  columnMap?: Record<string, string>;
}

export interface LibraryEntry {
  id: string;
  jobTitle: string;
  originalJobTitle?: string; // For reverting changes
  createdAt: number;
  updatedAt: number;
  kpis: KPI[];
  companyId?: string | null;
  orgUnitId?: string | null;
}

export interface UserProfile {
  full_name?: string;
  company?: string;
  avatar_url?: string;
  bio?: string;
}
