import "server-only";
import { env } from "@/lib/env";
import type { Hit } from "@/lib/types";

/*
 * Gleiche Logik wie scripts/youtube_finder.py, nur in TypeScript.
 * Kosten (YouTube-Quota, 10.000 Einheiten/Tag gratis):
 *   1 Suchseite (50 Treffer) = 100 Einheiten, 50 Kanal-Details = 1 Einheit.
 */
const YT_API = "https://www.googleapis.com/youtube/v3";
export const MIN_SUBS = 1_000;
export const MAX_SUBS = 10_000;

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
};

async function yt(path: string, params: Record<string, string>) {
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

/** Schritt 1: Suche -> Channel-IDs (100 Einheiten pro Seite). */
async function searchChannelIds(query: string, pages: number, region: string, language: string) {
  const ids: string[] = [];
  let token: string | undefined;
  for (let i = 0; i < pages; i++) {
    const params: Record<string, string> = {
      part: "snippet", type: "channel", q: query, maxResults: "50",
      regionCode: region, relevanceLanguage: language,
    };
    if (token) params.pageToken = token;
    const data = await yt("search", params);
    for (const item of data.items ?? []) ids.push(item.snippet.channelId);
    token = data.nextPageToken;
    if (!token) break;
  }
  return [...new Set(ids)];
}

/** Schritt 2: Details + Statistiken, 50 Kanäle pro Anfrage (1 Einheit). */
async function channelDetails(ids: string[]): Promise<Channel[]> {
  const out: Channel[] = [];
  for (let i = 0; i < ids.length; i += 50) {
    const data = await yt("channels", { part: "snippet,statistics", id: ids.slice(i, i + 50).join(",") });
    out.push(...(data.items ?? []));
  }
  return out;
}

function inRange(ch: Channel) {
  if (ch.statistics.hiddenSubscriberCount) return false;
  const subs = Number(ch.statistics.subscriberCount ?? 0);
  return subs >= MIN_SUBS && subs <= MAX_SUBS;
}

/** Ohne Länder-Angabe: bleibt drin, außer "strict" ist an. */
function countryOk(ch: Channel, country: string, strict: boolean) {
  const c = ch.snippet.country;
  if (!c) return !strict;
  return c.toUpperCase() === country.toUpperCase();
}

export type SearchOptions = {
  query: string;
  pages: number;
  region: string;
  language: string;
  strictCountry: boolean;
};

export async function findChannels(o: SearchOptions) {
  const ids = await searchChannelIds(o.query, o.pages, o.region, o.language);
  const details = await channelDetails(ids);
  const hits = details.filter((c) => inRange(c) && countryOk(c, o.region, o.strictCountry));
  return { found: ids.length, channels: hits };
}

/** Für "Vorschau speichern": nur die Details der schon gefundenen Kanäle neu laden (billig). */
export async function channelsByIds(ids: string[]) {
  const clean = [...new Set(ids.filter((id) => /^UC[\w-]{22}$/.test(id)))].slice(0, 250);
  return (await channelDetails(clean)).filter(inRange);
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
