import "server-only";
import { supabaseAdmin } from "@/lib/supabase/admin";

/*
 * Prüfliste: Kanäle, die die tägliche Suche gefunden hat, deren Score aber unter der
 * Grenze für direktes Speichern lag (siehe scripts/daily_discovery.py).
 * „Übernehmen“ setzt status = 'freigegeben' – ein Datenbank-Trigger legt dann Creator,
 * Account, Nische, Stats an und sortiert den Creator in seinen Nischen-Ordner.
 */

// Gleiche Ziele wie im Skript (scripts/daily_discovery.py)
export const SCORE_DIRECT = 75;
const TARGET_VIEWS_PER_SUB = 0.1;
const TARGET_ENGAGEMENT = 0.02;
const TARGET_UPLOADS_PER_MONTH = 1;

export const REVIEW_STATUSES = ["offen", "freigegeben", "abgelehnt"] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

type ScoreDetails = {
  aufrufe_pro_abo?: number;
  engagement?: number;
  regelmaessigkeit?: number;
  nische?: number;
  aufrufe_pro_abo_wert?: number;
  engagement_wert?: number;
  uploads_pro_monat?: number;
};

export type ReviewRow = {
  platform_id: string;
  name: string;
  url: string;
  handle: string | null;
  country: string | null;
  followers: number | null;
  niche_slug: string | null;
  niche_name: string | null;
  keyword: string | null;
  quality_score: number;
  has_contact: boolean | null;
  status: ReviewStatus;
  created_at: string;
  decided_at: string | null;
  avg_views_recent: number | null;
  engagement_rate: number | null;
  uploads_per_month: number | null;
  last_upload_at: string | null;
  reasons: string[];
};

const pct = (v: number) =>
  new Intl.NumberFormat("de-DE", { style: "percent", maximumFractionDigits: 1 }).format(v);
const dec = (v: number) => new Intl.NumberFormat("de-DE", { maximumFractionDigits: 1 }).format(v);

/** Warum der Kanal nicht direkt übernommen wurde: alle Score-Teile, die ihr Ziel verfehlt haben. */
export function reasonsFor(d: ScoreDetails | null, keyword: string | null): string[] {
  if (!d) return ["Score unter " + SCORE_DIRECT];
  const out: string[] = [];
  const vps = d.aufrufe_pro_abo_wert ?? 0;
  const eng = d.engagement_wert ?? 0;
  const upm = d.uploads_pro_monat ?? 0;
  if (vps < TARGET_VIEWS_PER_SUB) out.push(`Wenig Aufrufe: Ø ${pct(vps)} der Abos (Ziel ${pct(TARGET_VIEWS_PER_SUB)})`);
  if (eng < TARGET_ENGAGEMENT) out.push(`Wenig Engagement: ${pct(eng)} (Ziel ${pct(TARGET_ENGAGEMENT)})`);
  if (upm < TARGET_UPLOADS_PER_MONTH)
    out.push(`Selten Uploads: ${dec(upm)} pro Monat (Ziel ${TARGET_UPLOADS_PER_MONTH})`);
  if ((d.nische ?? 25) < 25)
    out.push(`Passt nur teilweise zur Nische: wenige Videotitel passen zu „${keyword ?? "Stichwort"}“`);
  if (!out.length) out.push(`Score knapp unter ${SCORE_DIRECT} (vor Änderung der Regeln gefunden)`);
  return out;
}

export async function listReview(status: ReviewStatus): Promise<ReviewRow[]> {
  const sb = supabaseAdmin();
  const [{ data, error }, niches] = await Promise.all([
    sb
      .from("channel_review")
      .select(
        "platform_id, name, url, handle, country, followers, niche_slug, keyword, quality_score, score_details, metrics, has_contact, status, created_at, decided_at",
      )
      .eq("status", status)
      .order(status === "offen" ? "quality_score" : "decided_at", { ascending: false })
      .limit(1000),
    sb.from("niches").select("slug, name"),
  ]);
  if (error) throw new Error(error.message);
  const nicheName = new Map((niches.data ?? []).map((n) => [n.slug, n.name]));
  return (data ?? []).map((r) => {
    const m = (r.metrics ?? {}) as Record<string, number | string | null>;
    return {
      platform_id: r.platform_id,
      name: r.name,
      url: r.url,
      handle: r.handle,
      country: r.country,
      followers: r.followers,
      niche_slug: r.niche_slug,
      niche_name: r.niche_slug ? (nicheName.get(r.niche_slug) ?? r.niche_slug) : null,
      keyword: r.keyword,
      quality_score: r.quality_score,
      has_contact: r.has_contact,
      status: r.status,
      created_at: r.created_at,
      decided_at: r.decided_at,
      avg_views_recent: (m.avg_views_recent as number) ?? null,
      engagement_rate: m.engagement_rate != null ? Number(m.engagement_rate) : null,
      uploads_per_month: m.uploads_per_month != null ? Number(m.uploads_per_month) : null,
      last_upload_at: (m.last_upload_at as string) ?? null,
      reasons: reasonsFor(r.score_details as ScoreDetails | null, r.keyword),
    };
  });
}

export async function countOpen(): Promise<number> {
  const { count, error } = await supabaseAdmin()
    .from("channel_review")
    .select("platform_id", { count: "exact", head: true })
    .eq("status", "offen");
  if (error) throw new Error(error.message);
  return count ?? 0;
}

/** Übernehmen oder ablehnen. Der Trigger in der Datenbank erledigt beim Übernehmen den Rest. */
export async function decide(ids: string[], status: "freigegeben" | "abgelehnt" | "offen") {
  const clean = [...new Set(ids.filter((id) => /^UC[\w-]{22}$/.test(id)))];
  if (!clean.length) return 0;
  // einzeln, damit der Trigger pro Kanal sauber läuft und ein Fehler nicht alles stoppt
  let done = 0;
  for (const id of clean) {
    const { error } = await supabaseAdmin().from("channel_review").update({ status }).eq("platform_id", id);
    if (error) throw new Error(error.message);
    done++;
  }
  return done;
}

/**
 * Nische in der Prüfliste ändern. Ist der Kanal schon übernommen, wird auch der
 * gespeicherte Creator umgestellt (inkl. Nischen-Ordner).
 */
export async function setReviewNiche(ids: string[], nicheSlug: string) {
  const sb = supabaseAdmin();
  const clean = [...new Set(ids.filter((id) => /^UC[\w-]{22}$/.test(id)))];
  if (!clean.length) return 0;
  const { error } = await sb.from("channel_review").update({ niche_slug: nicheSlug }).in("platform_id", clean);
  if (error) throw new Error(error.message);
  const { data: accounts, error: accErr } = await sb
    .from("accounts")
    .select("creator_id")
    .eq("platform", "youtube")
    .in("platform_id", clean);
  if (accErr) throw new Error(accErr.message);
  for (const a of accounts ?? []) await setCreatorNiche(a.creator_id, nicheSlug);
  return clean.length;
}

/** Nische eines gespeicherten Creators ersetzen und Nischen-Ordner anpassen (SQL-Funktion). */
export async function setCreatorNiche(creatorId: string, nicheSlug: string) {
  const { error } = await supabaseAdmin().rpc("set_creator_niche", {
    p_creator: creatorId,
    p_niche_slug: nicheSlug,
  });
  if (error) throw new Error(error.message);
}
