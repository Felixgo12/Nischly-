import "server-only";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { CreatorRow, Filters } from "@/lib/types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function filtersFromParams(p: URLSearchParams): Filters {
  const num = (k: string) => {
    const v = p.get(k);
    return v && !Number.isNaN(Number(v)) ? Number(v) : undefined;
  };
  return {
    niche: p.get("niche") || undefined,
    folder: p.get("folder") || undefined,
    status: p.get("status") || undefined,
    country: p.get("country") || undefined,
    minSubs: num("minSubs"),
    maxSubs: num("maxSubs"),
    q: p.get("q")?.trim() || undefined,
  };
}

/** Holt Creator aus der View creator_overview, gefiltert. */
export async function listCreators(f: Filters, limit = 500): Promise<CreatorRow[]> {
  const sb = supabaseAdmin();
  const rows: CreatorRow[] = [];
  const page = 1000; // Supabase liefert max. 1000 Zeilen pro Anfrage
  for (let from = 0; from < limit; from += page) {
    let q = sb
      .from("creator_overview")
      .select("*")
      .order("followers_current", { ascending: false, nullsFirst: false })
      .order("account_id")
      .range(from, Math.min(from + page, limit) - 1);
    if (f.niche) q = q.contains("niche_slugs", [f.niche]);
    if (f.folder && UUID.test(f.folder)) q = q.contains("folder_ids", [f.folder]);
    if (f.status) q = q.eq("status", f.status);
    if (f.country === "none") q = q.is("country", null);
    else if (f.country) q = q.eq("country", f.country);
    if (f.minSubs !== undefined) q = q.gte("followers_current", f.minSubs);
    if (f.maxSubs !== undefined) q = q.lte("followers_current", f.maxSubs);
    if (f.q) {
      // Sonderzeichen raus, die die Filter-Syntax von Supabase stören würden
      const term = f.q.replace(/[%,()*"\\]/g, " ").trim();
      if (term) q = q.or(`name.ilike."*${term}*",handle.ilike."*${term}*"`);
    }
    const { data, error } = await q;
    if (error) throw new Error(`Supabase-Fehler: ${error.message}`);
    rows.push(...((data ?? []) as CreatorRow[]));
    if (!data || data.length < page) break;
  }
  return rows;
}
