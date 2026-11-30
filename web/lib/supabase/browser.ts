"use client";
import { createBrowserClient } from "@supabase/ssr";

/** Supabase-Client im Browser – nur für Login/Logout, nie für Daten. */
export function supabaseBrowser() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
  );
}
