import "server-only";
import { randomUUID } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Channel } from "@/lib/youtube";

function check<T>(res: { data: T; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`Supabase-Fehler bei ${what}: ${res.error.message}`);
  return res.data;
}

/** Heutiges Datum in deutscher Zeit, z.B. "2026-11-30". */
function todayBerlin() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(new Date());
}

/**
 * Speichert Kanäle in Supabase – wie save() im Python-Skript,
 * aber gebündelt (5 Anfragen statt 4 pro Kanal), damit es schnell geht.
 */
export async function saveChannels(channels: Channel[], nicheSlug: string) {
  if (channels.length === 0) return { created: 0, updated: 0, creatorIds: [] as string[] };
  const sb = supabaseAdmin();
  const now = new Date().toISOString();

  const niche = check(
    await sb.from("niches").select("id").eq("slug", nicheSlug).maybeSingle(),
    "niches",
  );
  if (!niche) throw new Error(`Nische '${nicheSlug}' gibt es nicht.`);

  // 1. Welche Kanäle kennen wir schon?
  const existing = check(
    await sb
      .from("accounts")
      .select("platform_id, creator_id")
      .eq("platform", "youtube")
      .in("platform_id", channels.map((c) => c.id)),
    "accounts (lesen)",
  ) ?? [];
  const known = new Map(existing.map((a) => [a.platform_id as string, a.creator_id as string]));

  // 2. Für neue Kanäle zuerst einen Creator anlegen
  const newCreators = channels
    .filter((c) => !known.has(c.id))
    .map((c) => {
      const id = randomUUID();
      known.set(c.id, id);
      return { id, name: c.snippet.title, language: (c.snippet.defaultLanguage ?? "de").slice(0, 2) };
    });
  if (newCreators.length) {
    check(await sb.from("creators").insert(newCreators), "creators");
  }

  // 3. Accounts anlegen oder aktualisieren (eindeutig über platform + platform_id)
  const accounts = check(
    await sb
      .from("accounts")
      .upsert(
        channels.map((c) => ({
          creator_id: known.get(c.id)!,
          platform: "youtube",
          platform_id: c.id,
          handle: c.snippet.customUrl ?? null,
          url: `https://www.youtube.com/channel/${c.id}`,
          description: (c.snippet.description ?? "").slice(0, 2000),
          country: c.snippet.country ?? null,
          followers_current: Number(c.statistics.subscriberCount ?? 0),
          last_checked_at: now,
        })),
        { onConflict: "platform,platform_id" },
      )
      .select("id, platform_id, creator_id"),
    "accounts (speichern)",
  ) ?? [];

  // 4. Nische verknüpfen (doppelt wird ignoriert)
  const links = [...new Set(accounts.map((a) => a.creator_id as string))].map((creator_id) => ({
    creator_id,
    niche_id: niche.id,
  }));
  check(
    await sb.from("creator_niches").upsert(links, { onConflict: "creator_id,niche_id", ignoreDuplicates: true }),
    "creator_niches",
  );

  // 5. Tages-Snapshot in stats (am selben Tag wird überschrieben)
  const byId = new Map(channels.map((c) => [c.id, c]));
  const day = todayBerlin();
  check(
    await sb.from("stats").upsert(
      accounts.map((a) => {
        const st = byId.get(a.platform_id as string)!.statistics;
        return {
          account_id: a.id,
          captured_on: day,
          followers: Number(st.subscriberCount ?? 0),
          total_views: Number(st.viewCount ?? 0),
          video_count: Number(st.videoCount ?? 0),
        };
      }),
      { onConflict: "account_id,captured_on" },
    ),
    "stats",
  );

  return {
    created: newCreators.length,
    updated: channels.length - newCreators.length,
    creatorIds: links.map((l) => l.creator_id),
  };
}
