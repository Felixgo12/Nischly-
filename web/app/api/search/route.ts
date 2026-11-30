import { NextResponse } from "next/server";
import { guard } from "@/lib/auth";
import { channelsByIds, findChannels, toHit } from "@/lib/youtube";
import { saveChannels } from "@/lib/save";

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
  const channelIds: string[] = Array.isArray(body.channelIds) ? body.channelIds.map(String) : [];

  // Variante A: Treffer aus der Vorschau speichern, ohne neu zu suchen (kostet kaum Quota)
  if (channelIds.length) {
    if (!niche) return NextResponse.json({ error: "Bitte eine Nische auswählen." }, { status: 400 });
    try {
      const channels = await channelsByIds(channelIds);
      const saved = await saveChannels(channels, niche);
      const hits = channels.map(toHit).sort((a, b) => b.subscribers - a.subscribers);
      return NextResponse.json({ found: channelIds.length, hits, saved, quota: Math.ceil(channelIds.length / 50) });
    } catch (e) {
      return NextResponse.json({ error: (e as Error).message }, { status: 500 });
    }
  }

  // Variante B: neu suchen (und speichern, außer bei Vorschau)

  if (!query) return NextResponse.json({ error: "Bitte einen Suchbegriff eingeben." }, { status: 400 });
  if (!niche && !dryRun) {
    return NextResponse.json({ error: "Bitte eine Nische auswählen." }, { status: 400 });
  }

  try {
    const { found, channels } = await findChannels({ query, pages, region, language, strictCountry });
    const hits = channels.map(toHit).sort((a, b) => b.subscribers - a.subscribers);
    const saved = dryRun ? null : await saveChannels(channels, niche);
    return NextResponse.json({ found, hits, saved, quota: pages * 100 + Math.ceil(found / 50) });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
