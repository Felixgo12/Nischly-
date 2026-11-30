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
};

export type Hit = {
  id: string;
  title: string;
  handle: string | null;
  country: string | null;
  subscribers: number;
  views: number;
  videos: number;
  url: string;
};

export type Filters = {
  niche?: string;
  status?: string;
  country?: string; // "DE", "AT", … oder "none" für "ohne Angabe"
  minSubs?: number;
  maxSubs?: number;
  q?: string;
};
