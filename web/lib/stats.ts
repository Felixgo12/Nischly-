import "server-only";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { yt } from "@/lib/youtube";

/*
 * „Stats für Unternehmen“: Kennzahlen, die Marken bei Mikro-Influencern interessieren.
 *
 * Quota-Kosten (YouTube, 10.000 Einheiten/Tag gratis):
 *   - Kanal-Details:      1 Einheit pro 50 Kanäle
 *   - Liste der Uploads:  1 Einheit pro Kanal
 *   - Video-Statistiken:  1 Einheit pro 50 Videos
 *   => etwa 2 Einheiten pro Creator, 50 Creator ≈ 100 Einheiten (so viel wie eine Suchseite).
 */

/** So viele der neuesten Videos werden ausgewertet. */
export const VIDEOS_ANALYZED = 12;
/** Videos, die jünger sind, haben noch nicht „fertig“ Aufrufe gesammelt und zählen nicht mit. */
const MIN_AGE_DAYS = 3;
const DAY = 24 * 60 * 60 * 1000;
/** Höchstzahl Creator pro Anfrage (der Browser schickt größere Listen in Paketen). */
export const MAX_PER_REQUEST = 50;

type ChannelInfo = {
  id: string;
  statistics: { subscriberCount?: string; viewCount?: string; videoCount?: string };
  contentDetails?: { relatedPlaylists?: { uploads?: string } };
};
type Upload = { videoId: string; publishedAt: string };
type VideoStats = { viewCount?: string; likeCount?: string; commentCount?: string };

/** Läuft fn für alle Einträge, aber höchstens `limit` gleichzeitig. */
async function pool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** Die letzten (bis zu 50) Uploads eines Kanals, neueste zuerst. */
async function recentUploads(playlistId: string): Promise<Upload[]> {
  try {
    const data = await yt("playlistItems", { part: "contentDetails", playlistId, maxResults: "50" });
    return (data.items ?? [])
      .map((it: { contentDetails: { videoId: string; videoPublishedAt?: string } }) => ({
        videoId: it.contentDetails.videoId,
        publishedAt: it.contentDetails.videoPublishedAt ?? "",
      }))
      .filter((u: Upload) => u.publishedAt) // geplante/private Videos haben kein Datum
      .sort((a: Upload, b: Upload) => b.publishedAt.localeCompare(a.publishedAt));
  } catch (e) {
    // Kanal ohne Videos: YouTube meldet dann 404 für die Upload-Liste
    if (/\(404\)/.test((e as Error).message)) return [];
    throw e;
  }
}

/** Statistiken für beliebig viele Videos, 50 pro Anfrage. */
async function videoStats(ids: string[]): Promise<Map<string, VideoStats>> {
  const out = new Map<string, VideoStats>();
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += 50) chunks.push(ids.slice(i, i + 50));
  await pool(chunks, 4, async (chunk) => {
    const data = await yt("videos", { part: "statistics", id: chunk.join(",") });
    for (const v of data.items ?? []) out.set(v.id, v.statistics ?? {});
  });
  return out;
}

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};
const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);

/** Heutiges Datum in deutscher Zeit, z.B. "2026-12-02". */
function todayBerlin() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(new Date());
}

export type StatsResult = { updated: number; failed: { name: string; reason: string }[]; quota: number };

/** Holt die Detail-Stats für die angegebenen Accounts und speichert sie. */
export async function refreshStats(accountIds: string[]): Promise<StatsResult> {
  const sb = supabaseAdmin();
  const failed: StatsResult["failed"] = [];
  let quota = 0;

  const { data: accounts, error } = await sb
    .from("accounts")
    .select("id, creator_id, platform, platform_id, creators(name)")
    .in("id", accountIds)
    .eq("platform", "youtube");
  if (error) throw new Error(`Supabase-Fehler: ${error.message}`);
  if (!accounts?.length) return { updated: 0, failed, quota };
  const nameOf = (a: (typeof accounts)[number]) =>
    ((a.creators as unknown as { name: string } | null)?.name ?? a.platform_id) as string;

  // 1. Kanal-Details (Abos, Gesamtaufrufe, Upload-Liste)
  const channels = new Map<string, ChannelInfo>();
  for (let i = 0; i < accounts.length; i += 50) {
    const data = await yt("channels", {
      part: "statistics,contentDetails",
      id: accounts
        .slice(i, i + 50)
        .map((a) => a.platform_id)
        .join(","),
    });
    quota += 1;
    for (const c of data.items ?? []) channels.set(c.id, c);
  }

  // 2. Die neuesten Uploads je Kanal
  const uploads = new Map<string, Upload[]>();
  await pool(accounts, 6, async (a) => {
    const ch = channels.get(a.platform_id);
    const playlist = ch?.contentDetails?.relatedPlaylists?.uploads;
    if (!ch) {
      failed.push({ name: nameOf(a), reason: "Kanal nicht mehr gefunden (gelöscht oder gesperrt?)" });
      return;
    }
    if (!playlist) {
      uploads.set(a.platform_id, []);
      return;
    }
    try {
      quota += 1;
      uploads.set(a.platform_id, await recentUploads(playlist));
    } catch (e) {
      failed.push({ name: nameOf(a), reason: (e as Error).message });
    }
  });

  // 3. Welche Videos auswerten? Die neuesten 12, die mindestens 3 Tage alt sind.
  const now = Date.now();
  const picked = new Map<string, string[]>();
  for (const [channelId, list] of uploads) {
    const settled = list.filter((u) => now - Date.parse(u.publishedAt) >= MIN_AGE_DAYS * DAY);
    picked.set(
      channelId,
      (settled.length ? settled : list).slice(0, VIDEOS_ANALYZED).map((u) => u.videoId),
    );
  }
  const allIds = [...picked.values()].flat();
  quota += Math.ceil(allIds.length / 50);
  const vstats = await videoStats(allIds);

  // 4. Kennzahlen berechnen
  const day = todayBerlin();
  const fetchedAt = new Date().toISOString();
  const statRows = [];
  const accountRows = [];
  for (const a of accounts) {
    const ch = channels.get(a.platform_id);
    const list = uploads.get(a.platform_id);
    if (!ch || !list) continue;
    const subs = Number(ch.statistics.subscriberCount ?? 0);
    const vids = (picked.get(a.platform_id) ?? []).map((id) => vstats.get(id)).filter(Boolean) as VideoStats[];
    const views = vids.map((v) => Number(v.viewCount ?? 0));
    const likes = vids.filter((v) => v.likeCount !== undefined).map((v) => Number(v.likeCount));
    const comments = vids.filter((v) => v.commentCount !== undefined).map((v) => Number(v.commentCount));
    const totalViews = views.reduce((x, y) => x + y, 0);
    const interactions = likes.reduce((x, y) => x + y, 0) + comments.reduce((x, y) => x + y, 0);
    const last90 = list.filter((u) => now - Date.parse(u.publishedAt) <= 90 * DAY).length;

    statRows.push({
      account_id: a.id,
      captured_on: day,
      followers: subs,
      total_views: Number(ch.statistics.viewCount ?? 0),
      video_count: Number(ch.statistics.videoCount ?? 0),
      avg_views_recent: avg(views),
      median_views_recent: median(views),
      avg_likes_recent: avg(likes),
      avg_comments_recent: avg(comments),
      // (Likes + Kommentare) / Aufrufe, z.B. 0.0450 = 4,5 %
      engagement_rate: totalViews > 0 ? Math.min(Number((interactions / totalViews).toFixed(4)), 99) : null,
      uploads_per_month: Number((last90 / 3).toFixed(2)),
      last_upload_at: list[0]?.publishedAt ?? null,
      videos_analyzed: vids.length,
      fetched_at: fetchedAt,
    });
    accountRows.push({
      id: a.id,
      creator_id: a.creator_id,
      platform: a.platform,
      platform_id: a.platform_id,
      followers_current: subs,
      last_checked_at: fetchedAt,
    });
  }

  // 5. Speichern (Tages-Snapshot: am selben Tag wird überschrieben, ältere Tage bleiben als Verlauf)
  if (statRows.length) {
    const s = await sb.from("stats").upsert(statRows, { onConflict: "account_id,captured_on" });
    if (s.error) throw new Error(`Supabase-Fehler bei stats: ${s.error.message}`);
    const acc = await sb.from("accounts").upsert(accountRows, { onConflict: "id" });
    if (acc.error) throw new Error(`Supabase-Fehler bei accounts: ${acc.error.message}`);
  }

  return { updated: statRows.length, failed, quota };
}
