import "server-only";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function cleanName(name: unknown) {
  const n = String(name ?? "").trim().slice(0, 80);
  if (!n) throw new Error("Bitte einen Ordnernamen eingeben.");
  return n;
}

/** Legt einen Ordner an. Gibt es den Namen schon, wird der vorhandene benutzt. */
export async function createFolder(name: unknown) {
  const sb = supabaseAdmin();
  const n = cleanName(name);
  const existing = await sb.from("folders").select("id, name").eq("name", n).maybeSingle();
  if (existing.error) throw new Error(existing.error.message);
  if (existing.data) return existing.data;
  const { data, error } = await sb.from("folders").insert({ name: n }).select("id, name").single();
  if (error) throw new Error(error.message);
  return data;
}

export async function renameFolder(id: string, name: unknown) {
  const { error } = await supabaseAdmin().from("folders").update({ name: cleanName(name) }).eq("id", id);
  if (error) {
    throw new Error(error.code === "23505" ? "Einen Ordner mit diesem Namen gibt es schon." : error.message);
  }
}

/** Creator in einen Ordner legen (doppelt wird ignoriert). */
export async function addToFolder(folderId: string, creatorIds: string[]) {
  const ids = [...new Set(creatorIds.filter((id) => UUID.test(id)))];
  if (!ids.length) return 0;
  const { error } = await supabaseAdmin()
    .from("creator_folders")
    .upsert(
      ids.map((creator_id) => ({ creator_id, folder_id: folderId })),
      { onConflict: "creator_id,folder_id", ignoreDuplicates: true },
    );
  if (error) throw new Error(error.message);
  return ids.length;
}

export async function removeFromFolder(folderId: string, creatorIds: string[]) {
  const ids = creatorIds.filter((id) => UUID.test(id));
  if (!ids.length) return;
  const { error } = await supabaseAdmin()
    .from("creator_folders")
    .delete()
    .eq("folder_id", folderId)
    .in("creator_id", ids);
  if (error) throw new Error(error.message);
}
