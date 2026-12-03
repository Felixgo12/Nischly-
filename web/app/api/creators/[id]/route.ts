import { NextResponse } from "next/server";
import { guard } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { STATUSES } from "@/lib/types";
import { setCreatorNiche } from "@/lib/review";

/** Status (z.B. gefunden -> informiert) oder Nische eines Creators ändern. */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const denied = await guard();
  if (denied) return denied;
  const { id } = await ctx.params;
  const body = await req.json().catch(() => ({}));
  if (typeof body.niche === "string") {
    if (!/^[a-z0-9_-]+$/.test(body.niche)) return NextResponse.json({ error: "Ungültige Nische." }, { status: 400 });
    try {
      await setCreatorNiche(id, body.niche);
      return NextResponse.json({ ok: true });
    } catch (e) {
      return NextResponse.json({ error: (e as Error).message }, { status: 500 });
    }
  }
  if (!STATUSES.includes(body.status)) {
    return NextResponse.json({ error: "Ungültiger Status." }, { status: 400 });
  }
  const { error } = await supabaseAdmin().from("creators").update({ status: body.status }).eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
