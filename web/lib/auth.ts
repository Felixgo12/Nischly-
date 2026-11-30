import "server-only";
import { NextResponse } from "next/server";
import { supabaseAuthClient } from "@/lib/supabase/server";
import { isAllowed } from "@/lib/env";

/**
 * Prüft in jeder API-Route: eingeloggt UND erlaubte E-Mail?
 * Gibt null zurück, wenn alles ok ist, sonst eine Fehler-Antwort.
 */
export async function guard(): Promise<NextResponse | null> {
  const sb = await supabaseAuthClient();
  const { data } = await sb.auth.getUser();
  if (!data.user) return NextResponse.json({ error: "Nicht eingeloggt." }, { status: 401 });
  if (!isAllowed(data.user.email)) {
    return NextResponse.json({ error: "Kein Zugriff für dieses Konto." }, { status: 403 });
  }
  return null;
}
