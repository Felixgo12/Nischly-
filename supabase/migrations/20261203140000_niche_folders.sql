-- =====================================================================
-- Ein Ordner pro Nische, Creator werden automatisch einsortiert.
--  - Jede Nische bekommt einen Ordner mit ihrem Anzeigenamen (z.B. "Fitness & Sport").
--    Gibt es schon einen Ordner mit genau diesem Namen, wird er übernommen.
--  - Alle bereits gespeicherten Creator landen im Ordner ihrer Nische(n).
--  - Künftig: Sobald ein Creator eine Nische bekommt (täglicher Job, Freigabe aus der
--    Prüfliste, Speichern in der Weboberfläche), kommt er automatisch in den Ordner.
--  - Wird ein Nischen-Ordner gelöscht, wird er nicht neu angelegt.
-- =====================================================================

alter table public.folders
  add column if not exists niche_id smallint unique references public.niches(id) on delete set null;

-- Vorhandene Ordner mit gleichem Namen verknüpfen
update public.folders f
set niche_id = n.id
from public.niches n
where f.name = n.name and f.niche_id is null;

-- Fehlende Nischen-Ordner anlegen
insert into public.folders (name, niche_id)
select n.name, n.id
from public.niches n
where not exists (select 1 from public.folders f where f.niche_id = n.id)
on conflict (name) do nothing;

-- Bestehende Creator einsortieren
insert into public.creator_folders (creator_id, folder_id)
select cn.creator_id, f.id
from public.creator_niches cn
join public.folders f on f.niche_id = cn.niche_id
on conflict do nothing;

-- Künftige Creator automatisch einsortieren
create function public.sort_into_niche_folder() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into creator_folders (creator_id, folder_id)
  select new.creator_id, f.id from folders f where f.niche_id = new.niche_id
  on conflict do nothing;
  return new;
end $$;

create trigger creator_niches_folder after insert on public.creator_niches
  for each row execute function public.sort_into_niche_folder();

revoke execute on function public.sort_into_niche_folder() from public, anon, authenticated;
