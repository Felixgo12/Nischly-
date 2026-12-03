import { NextResponse } from "next/server";
import { guard } from "@/lib/auth";
import { countOpen, decide, listReview, REVIEW_STATUSES, setReviewNiche, type ReviewStatus } from "@/lib/review";

/** Prüfliste laden: ?status=offen|freigegeben|abgelehnt, oder ?count=1 für die Anzahl offener. */
export async function GET(req: Request) {
  const denied = await guard();
  if (denied) return denied;
  const url = new URL(req.url);
  try {
    if (url.searchParams.get("count")) return NextResponse.json({ open: await countOpen() });
    const s = url.searchParams.get("status") ?? "offen";
    const status = (REVIEW_STATUSES as readonly string[]).includes(s) ? (s as ReviewStatus) : "offen";
    return NextResponse.json(await listReview(status));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}

/** { ids: string[], action: "approve" | "reject" | "reopen" } oder { ids, action: "niche", niche: slug } */
export async function POST(req: Request) {
  const denied = await guard();
  if (denied) return denied;
  const body = await req.json().catch(() => ({}));
  if (body.action === "niche") {
    if (!Array.isArray(body.ids) || typeof body.niche !== "string" || !/^[a-z0-9_-]+$/.test(body.niche)) {
      return NextResponse.json({ error: "Ungültige Anfrage." }, { status: 400 });
    }
    try {
      return NextResponse.json({ done: await setReviewNiche(body.ids, body.niche) });
    } catch (e) {
      return NextResponse.json({ error: (e as Error).message }, { status: 500 });
    }
  }
  const map = { approve: "freigegeben", reject: "abgelehnt", reopen: "offen" } as const;
  const status = map[body.action as keyof typeof map];
  if (!status || !Array.isArray(body.ids)) {
    return NextResponse.json({ error: "Ungültige Anfrage." }, { status: 400 });
  }
  try {
    return NextResponse.json({ done: await decide(body.ids, status) });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
