-- =====================================================================
-- Nische eines gespeicherten Creators ändern (Weboberfläche).
-- Ersetzt alle Nischen durch die gewählte und verschiebt den Creator
-- vom alten in den neuen Nischen-Ordner. Eigene Ordner bleiben unberührt.
-- =====================================================================
create function public.set_creator_niche(p_creator uuid, p_niche_slug text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_niche smallint;
begin
  select id into v_niche from niches where slug = p_niche_slug;
  if v_niche is null then
    raise exception 'Unbekannte Nische: %', p_niche_slug;
  end if;
  delete from creator_folders cf
   using folders f
   where cf.folder_id = f.id and f.niche_id is not null and f.niche_id <> v_niche
     and cf.creator_id = p_creator;
  delete from creator_niches where creator_id = p_creator and niche_id <> v_niche;
  insert into creator_niches (creator_id, niche_id) values (p_creator, v_niche)
  on conflict do nothing;
  -- Falls die Nische schon gesetzt war, Ordner trotzdem sicherstellen (außer bei inaktiven)
  if not exists (select 1 from accounts a where a.creator_id = p_creator and a.inactive_since is not null) then
    insert into creator_folders (creator_id, folder_id)
    select p_creator, f.id from folders f where f.niche_id = v_niche
    on conflict do nothing;
  end if;
end $$;

revoke execute on function public.set_creator_niche(uuid, text) from public, anon, authenticated;
grant execute on function public.set_creator_niche(uuid, text) to service_role;
