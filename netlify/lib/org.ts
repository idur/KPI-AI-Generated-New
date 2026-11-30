import type { SupabaseClient } from "@supabase/supabase-js";

// Company / org-unit context for KPI generation. Server-side only.
// Strategy documents are text pasted by the user and are used as is.

export const MAX_CONTEXT_CHARS = 60_000; // what one generate request may add to the prompt

export type OrgContext = {
  companyId: string;
  companyName: string;
  unitId: string | null;
  unitPath: string | null; // "Direktorat Keuangan › Divisi Akuntansi"
  text: string;            // block injected into the prompt
};

const KIND_LABEL: Record<string, string> = { rjpp: "RJPP", rkap: "RKAP", strategy: "Strategi", other: "Dokumen" };

/**
 * Builds the context block for a company (and optionally one of its units).
 * Ownership is checked here (service client): another user's ids return null.
 */
export async function buildOrgContext(
  admin: SupabaseClient,
  userId: string,
  companyId: unknown,
  unitId: unknown,
): Promise<OrgContext | null> {
  if (typeof companyId !== "string" || !companyId) return null;

  const { data: company } = await admin
    .from("companies")
    .select("id, name, industry, vision, mission")
    .eq("id", companyId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!company) return null;

  const [{ data: units }, { data: docs }] = await Promise.all([
    admin.from("org_units").select("id, parent_id, name, level, description").eq("company_id", company.id),
    admin
      .from("company_documents")
      .select("kind, title, content")
      .eq("company_id", company.id)
      .order("created_at", { ascending: true }),
  ]);

  // Path from the top of the tree down to the chosen unit.
  const byId = new Map((units || []).map((u: any) => [u.id, u]));
  const chain: any[] = [];
  let cur = typeof unitId === "string" ? byId.get(unitId) : undefined;
  for (let guard = 0; cur && guard < 20; guard++) {
    chain.unshift(cur);
    cur = cur.parent_id ? byId.get(cur.parent_id) : undefined;
  }
  const unit = chain[chain.length - 1];
  const unitPath = chain.length ? chain.map(u => u.name).join(" › ") : null;

  const lines: string[] = [];
  lines.push(`Perusahaan: ${company.name}${company.industry ? ` (Industri: ${company.industry})` : ""}`);
  if (chain.length) {
    lines.push(`Unit organisasi: ${chain.map(u => `${u.name} (${u.level})`).join(" › ")}`);
    const described = chain.filter(u => u.description?.trim());
    if (described.length) {
      lines.push("Fungsi unit:");
      for (const u of described) lines.push(`- ${u.name}: ${u.description.trim()}`);
    }
  }
  if (company.vision?.trim()) lines.push(`Visi: ${company.vision.trim()}`);
  if (company.mission?.trim()) lines.push(`Misi:\n${company.mission.trim()}`);
  for (const d of docs || []) {
    if (!d.content?.trim()) continue;
    lines.push(`\n${KIND_LABEL[d.kind] || "Dokumen"} – ${d.title}:\n${d.content.trim()}`);
  }

  let text = lines.join("\n");
  if (text.length > MAX_CONTEXT_CHARS) text = text.slice(0, MAX_CONTEXT_CHARS) + "\n[...konteks dipotong]";

  return { companyId: company.id, companyName: company.name, unitId: unit?.id ?? null, unitPath, text };
}
