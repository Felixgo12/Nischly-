import { NextResponse } from "next/server";
import { guard } from "@/lib/auth";
import { channelsByIds, findChannels, subRange, toHit, type Channel } from "@/lib/youtube";
import { saveChannels } from "@/lib/save";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { UUID, addToFolder, createFolder } from "@/lib/folders";

/** IDs der Kanäle, die schon in der Datenbank liegen. */
async function knownChannelIds(ids: string[]) {
  if (!ids.length) return new Set<string>();
  const { data, error } = await supabaseAdmin()
    .from("accounts")
    .select("platform_id")
    .eq("platform", "youtube")
    .in("platform_id", ids);
  if (error) throw new Error(`Supabase-Fehler: ${error.message}`);
  return new Set((data ?? []).map((a) => a.platform_id as string));
}

export const maxDuration = 60; // Sekunden – genug für 5 Suchseiten + Speichern

export async function POST(req: Request) {
  const denied = await guard();
  if (denied) return denied;

  const body = await req.json().catch(() => ({}));
  const query = String(body.query ?? "").trim();
  const niche = String(body.niche ?? "").trim();
  const pages = Math.min(Math.max(Number(body.pages) || 1, 1), 5);
  const region = /^[A-Z]{2}$/.test(body.region) ? body.region : "DE";
  const language = /^[a-z]{2}$/.test(body.language) ? body.language : "de";
  const strictCountry = Boolean(body.strictCountry);
  const dryRun = Boolean(body.dryRun);
  const range = subRange(body.minSubs, body.maxSubs); // Abo-Bereich vom Schieberegler
  const mode = body.mode === "video" ? "video" : "channel";
  const order = body.order === "date" || body.order === "viewCount" ? body.order : "relevance";
  const pageToken =
    typeof body.pageToken === "string" && /^[\w-]{1,200}$/.test(body.pageToken) ? body.pageToken : undefined;
  const channelIds: string[] = Array.isArray(body.channelIds) ? body.channelIds.map(String) : [];
  // Ordner: entweder eine vorhandene ID oder ein Name für einen neuen Ordner (beides optional)
  const folderId = UUID.test(String(body.folderId ?? "")) ? String(body.folderId) : "";
  const newFolder = String(body.newFolder ?? "").trim();

  /** Speichert Kanäle und legt sie (falls gewählt) in den Ordner. */
  async function store(channels: Channel[]) {
    const saved = await saveChannels(channels, niche);
    let folder: { id: string; name: string } | null = null;
    if (newFolder) folder = await createFolder(newFolder);
    else if (folderId) folder = { id: folderId, name: "" };
    if (folder) await addToFolder(folder.id, saved.creatorIds);
    return { created: saved.created, updated: saved.updated, folderId: folder?.id ?? null };
  }

  if (!niche && (!dryRun || channelIds.length)) {
    return NextResponse.json({ error: "Bitte eine Nische auswählen." }, { status: 400 });
  }

  try {
    // Variante A: Treffer aus der Vorschau speichern, ohne neu zu suchen (kostet kaum Quota)
    if (channelIds.length) {
      const channels = await channelsByIds(channelIds, range);
      const saved = await store(channels);
      const hits = channels.map(toHit).sort((a, b) => b.subscribers - a.subscribers);
      return NextResponse.json({
        found: channelIds.length,
        hits,
        saved,
        range,
        quota: Math.ceil(channelIds.length / 50) + channels.length,
      });
    }

    // Variante B: neu suchen (und speichern, außer bei Vorschau)
    if (!query) return NextResponse.json({ error: "Bitte einen Suchbegriff eingeben." }, { status: 400 });
    const { found, channels, rejected, nextPageToken } = await findChannels({
      query,
      pages,
      region,
      language,
      strictCountry,
      range,
      mode,
      order,
      pageToken,
    });
    // Welche Treffer liegen schon in der Datenbank? (vor dem Speichern prüfen)
    const knownIds = await knownChannelIds(channels.map((c) => c.id));
    const hits = channels
      .map((c) => ({ ...toHit(c), known: knownIds.has(c.id) }))
      .sort((a, b) => Number(a.known) - Number(b.known) || b.subscribers - a.subscribers);
    const saved = dryRun ? null : await store(channels);
    rejected.sort((a, b) => b.subscribers - a.subscribers);
    return NextResponse.json({
      found,
      hits,
      rejected,
      saved,
      range,
      nextPageToken,
      // + 1 Einheit Aktivitätsprüfung pro Kanal im Abo-Bereich
      quota: pages * 100 + Math.ceil(found / 50) + channels.length + rejected.filter((r) => /Video/.test(r.reason)).length,
    });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
