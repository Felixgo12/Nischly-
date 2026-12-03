import "server-only";
import { env } from "@/lib/env";
import type { Hit, Rejected } from "@/lib/types";

/*
 * Gleiche Logik wie scripts/youtube_finder.py, nur in TypeScript.
 * Den Abo-Bereich (im Skript fest 1.000–10.000) stellt man hier am Schieberegler ein.
 * Kosten (YouTube-Quota, 10.000 Einheiten/Tag gratis):
 *   1 Suchseite (50 Treffer) = 100 Einheiten, 50 Kanal-Details = 1 Einheit,
 *   Aktivitätsprüfung (letztes Video) = 1 Einheit pro Kanal im Abo-Bereich.
 */
const YT_API = "https://www.googleapis.com/youtube/v3";

type Channel = {
  id: string;
  snippet: {
    title: string;
    description?: string;
    customUrl?: string;
    country?: string;
    defaultLanguage?: string;
  };
  statistics: {
    subscriberCount?: string;
    hiddenSubscriberCount?: boolean;
    viewCount?: string;
    videoCount?: string;
  };
  contentDetails?: { relatedPlaylists?: { uploads?: string } };
};

export async function yt(path: string, params: Record<string, string>) {
  const url = new URL(`${YT_API}/${path}`);
  for (const [k, v] of Object.entries({ ...params, key: env("YOUTUBE_API_KEY") })) {
    url.searchParams.set(k, v);
  }
  const r = await fetch(url, { cache: "no-store" });
  const data = await r.json();
  if (!r.ok) {
    const msg = data?.error?.message ?? r.statusText;
    throw new Error(`YouTube-Fehler (${r.status}): ${msg}`);
  }
  return data;
}

/**
 * Suchart:
 *  - "channel": sucht Kanäle direkt (Name, Beschreibung, Stichwörter des Kanals).
 *  - "video":   sucht passende Videos und sammelt deren Kanäle ein. Findet oft mehr
 *               kleine Kanäle, weil gute Videos auch von kleinen Kanälen weit oben landen.
 */
export type SearchMode = "channel" | "video";

/** Schritt 1: Suche -> Channel-IDs (100 Einheiten pro Seite). */
/**
 * Sortierung bei YouTube:
 *  - "relevance": Standard, große Kanäle stehen oft oben
 *  - "date":      neueste zuerst (bei Kanälen: zuletzt erstellt) – bringt viele kleine nach oben
 *  - "viewCount": meiste Aufrufe zuerst
 */
export type SearchOrder = "relevance" | "date" | "viewCount";

async function searchChannelIds(
  query: string,
  pages: number,
  region: string,
  language: string,
  mode: SearchMode,
  order: SearchOrder,
  startToken?: string,
) {
  const ids: string[] = [];
  // Mit startToken macht die Suche dort weiter, wo die letzte aufgehört hat ("Weitersuchen")
  let token: string | undefined = startToken;
  for (let i = 0; i < pages; i++) {
    const params: Record<string, string> = {
      part: "snippet",
      type: mode,
      q: query,
      maxResults: "50",
      regionCode: region,
      relevanceLanguage: language,
      order,
    };
    if (token) params.pageToken = token;
    const data = await yt("search", params);
    for (const item of data.items ?? []) ids.push(item.snippet.channelId);
    token = data.nextPageToken;
    if (!token) break;
  }
  return { ids: [...new Set(ids)], nextPageToken: token ?? null };
}

/** Schritt 2: Details + Statistiken, 50 Kanäle pro Anfrage (1 Einheit). */
async function channelDetails(ids: string[]): Promise<Channel[]> {
  const out: Channel[] = [];
  for (let i = 0; i < ids.length; i += 50) {
    const data = await yt("channels", { part: "snippet,statistics,contentDetails", id: ids.slice(i, i + 50).join(",") });
    out.push(...(data.items ?? []));
  }
  return out;
}

/** Abo-Bereich vom Schieberegler. max = null heißt "unbegrenzt". */
export type SubRange = { min: number; max: number | null };

export function subRange(min: unknown, max: unknown): SubRange {
  const num = (v: unknown) => {
    if (v === "" || v === null || v === undefined) return null;
    const n = Math.round(Number(v));
    return Number.isFinite(n) && n >= 0 ? n : null;
  };
  const lo = num(min) ?? 0;
  const hi = num(max);
  if (hi !== null && hi < lo) return { min: hi, max: lo };
  return { min: lo, max: hi };
}

const fmt = new Intl.NumberFormat("de-DE");

/** Grund, warum ein Kanal nicht in den Abo-Bereich passt – oder null, wenn er passt. */
function rangeProblem(ch: Channel, r: SubRange): string | null {
  if (ch.statistics.hiddenSubscriberCount) return "Abozahl versteckt";
  const subs = Number(ch.statistics.subscriberCount ?? 0);
  if (subs < r.min) return `zu wenige Abos (${fmt.format(subs)})`;
  if (r.max !== null && subs > r.max) return `zu viele Abos (${fmt.format(subs)})`;
  return null;
}

function inRange(ch: Channel, r: SubRange) {
  return rangeProblem(ch, r) === null;
}

/** Ohne Länder-Angabe: bleibt drin, außer "strict" ist an. */
function countryProblem(ch: Channel, country: string, strict: boolean): string | null {
  const c = ch.snippet.country;
  if (!c) return strict ? "kein Land angegeben" : null;
  return c.toUpperCase() === country.toUpperCase() ? null : `Land: ${c.toUpperCase()}`;
}

/** Kanäle ohne Video in den letzten so vielen Tagen werden aussortiert (wie im täglichen Job). */
export const MAX_DAYS_SINCE_UPLOAD = 60;
const DAY = 24 * 60 * 60 * 1000;

/** Datum des neuesten Uploads (1 Einheit pro Kanal) oder null, wenn es keine Videos gibt. */
async function lastUpload(ch: Channel): Promise<string | null> {
  const playlistId = ch.contentDetails?.relatedPlaylists?.uploads;
  if (!playlistId) return null;
  try {
    const data = await yt("playlistItems", { part: "contentDetails", playlistId, maxResults: "5" });
    const dates: string[] = (data.items ?? [])
      .map((it: { contentDetails: { videoPublishedAt?: string } }) => it.contentDetails.videoPublishedAt)
      .filter(Boolean);
    return dates.sort().at(-1) ?? null;
  } catch (e) {
    if (/\(404\)/.test((e as Error).message)) return null; // Kanal ohne Videos
    throw e;
  }
}

/** Prüft die Aktivität vieler Kanäle, höchstens 8 gleichzeitig. Gibt pro Kanal-ID den Ablehnungsgrund oder null. */
async function activityProblems(channels: Channel[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  let next = 0;
  async function worker() {
    while (next < channels.length) {
      const ch = channels[next++];
      const last = await lastUpload(ch);
      if (!last) {
        out.set(ch.id, "keine öffentlichen Videos");
        continue;
      }
      const days = Math.floor((Date.now() - Date.parse(last)) / DAY);
      out.set(ch.id, days > MAX_DAYS_SINCE_UPLOAD ? `letztes Video vor ${fmt.format(days)} Tagen` : null);
    }
  }
  await Promise.all(Array.from({ length: Math.min(8, channels.length) }, worker));
  return out;
}

export type SearchOptions = {
  query: string;
  pages: number;
  region: string;
  language: string;
  strictCountry: boolean;
  range: SubRange;
  mode: SearchMode;
  order: SearchOrder;
  pageToken?: string;
};

export async function findChannels(o: SearchOptions) {
  const { ids, nextPageToken } = await searchChannelIds(
    o.query,
    o.pages,
    o.region,
    o.language,
    o.mode,
    o.order,
    o.pageToken,
  );
  const details = await channelDetails(ids);
  const channels: Channel[] = [];
  const rejected: Rejected[] = [];
  const candidates: Channel[] = [];
  for (const c of details) {
    const reason = rangeProblem(c, o.range) ?? countryProblem(c, o.region, o.strictCountry);
    if (reason) rejected.push({ ...toHit(c), reason });
    else candidates.push(c);
  }
  // Erst nach den kostenlosen Filtern die Aktivität prüfen (1 Einheit pro Kanal)
  const activity = await activityProblems(candidates);
  for (const c of candidates) {
    const reason = activity.get(c.id);
    if (reason) rejected.push({ ...toHit(c), reason });
    else channels.push(c);
  }
  return { found: ids.length, channels, rejected, nextPageToken };
}

/** Für "Vorschau speichern": nur die Details der schon gefundenen Kanäle neu laden (billig). */
export async function channelsByIds(ids: string[], range: SubRange) {
  const clean = [...new Set(ids.filter((id) => /^UC[\w-]{22}$/.test(id)))].slice(0, 250);
  const inRangeChannels = (await channelDetails(clean)).filter((c) => inRange(c, range));
  const activity = await activityProblems(inRangeChannels);
  return inRangeChannels.filter((c) => !activity.get(c.id));
}

export function toHit(ch: Channel): Hit {
  return {
    id: ch.id,
    title: ch.snippet.title,
    handle: ch.snippet.customUrl ?? null,
    country: ch.snippet.country ?? null,
    subscribers: Number(ch.statistics.subscriberCount ?? 0),
    views: Number(ch.statistics.viewCount ?? 0),
    videos: Number(ch.statistics.videoCount ?? 0),
    url: `https://www.youtube.com/channel/${ch.id}`,
  };
}

export type { Channel };
