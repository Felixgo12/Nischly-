export const STATUSES = ["gefunden", "informiert", "verifiziert", "widerspruch"] as const;
export type Status = (typeof STATUSES)[number];

export type Niche = { id: number; slug: string; name: string };

/** Eine Zeile aus der View creator_overview. */
export type CreatorRow = {
  account_id: string;
  creator_id: string;
  name: string;
  status: Status;
  gender: string;
  region_code: string | null;
  language: string;
  notes: string | null;
  platform: string;
  handle: string | null;
  url: string | null;
  country: string | null;
  followers_current: number | null;
  last_checked_at: string | null;
  created_at: string;
  niche_slugs: string[];
  niche_names: string;
  folder_ids: string[];
  // „Stats für Unternehmen“ (leer, solange sie nie geladen wurden)
  stats_fetched_at: string | null;
  total_views: number | null;
  video_count: number | null;
  avg_views_recent: number | null;
  median_views_recent: number | null;
  avg_likes_recent: number | null;
  avg_comments_recent: number | null;
  engagement_rate: number | null; // 0.045 = 4,5 %
  uploads_per_month: number | null;
  last_upload_at: string | null;
  videos_analyzed: number | null;
};

export type Folder = { id: string; name: string; created_at: string; count: number };

export type Hit = {
  id: string;
  title: string;
  handle: string | null;
  country: string | null;
  subscribers: number;
  views: number;
  videos: number;
  url: string;
  known?: boolean; // schon in der Datenbank
};

/** Kanal, den die Suche gefunden, aber aussortiert hat – mit Grund. */
export type Rejected = Hit & { reason: string };

export type Filters = {
  niche?: string;
  folder?: string; // Ordner-ID
  status?: string;
  country?: string; // "DE", "AT", … oder "none" für "ohne Angabe"
  minSubs?: number;
  maxSubs?: number;
  q?: string;
};
