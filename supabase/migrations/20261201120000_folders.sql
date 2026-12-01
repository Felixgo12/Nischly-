-- =====================================================================
-- Ordner: Creator in eigene Listen sortieren, z.B. "Tech-YouTuber".
-- Ein Creator kann in mehreren Ordnern liegen (viele-zu-viele).
-- Ordner löschen entfernt nur den Ordner, die Creator bleiben erhalten.
-- =====================================================================

create table public.folders (
  id          uuid primary key default gen_random_uuid(),
  name        text not null unique check (length(trim(name)) > 0),
  created_at  timestamptz not null default now()
);

create table public.creator_folders (
  creator_id  uuid not null references public.creators(id) on delete cascade,
  folder_id   uuid not null references public.folders(id)  on delete cascade,
  added_at    timestamptz not null default now(),
  primary key (creator_id, folder_id)
);
create index on public.creator_folders (folder_id);

-- Wie alle anderen Tabellen: RLS an, nur der Server (Secret Key) darf ran.
alter table public.folders         enable row level security;
alter table public.creator_folders enable row level security;
grant all on public.folders, public.creator_folders to service_role;

-- View um die Ordner-IDs erweitern (neue Spalte muss hinten stehen).
create or replace view public.creator_overview
with (security_invoker = true)
as
select
  a.id                 as account_id,
  c.id                 as creator_id,
  c.name,
  c.status,
  c.gender,
  c.region_code,
  c.language,
  c.notes,
  c.created_at,
  a.platform,
  a.handle,
  a.url,
  a.country,
  a.followers_current,
  a.last_checked_at,
  coalesce(array_agg(n.slug order by n.slug) filter (where n.slug is not null), '{}') as niche_slugs,
  coalesce(string_agg(n.name, ', ' order by n.name), '')                             as niche_names,
  array(select cf.folder_id from public.creator_folders cf where cf.creator_id = c.id) as folder_ids
from public.accounts a
join public.creators c            on c.id = a.creator_id
left join public.creator_niches cn on cn.creator_id = c.id
left join public.niches n          on n.id = cn.niche_id
group by a.id, c.id;

revoke all on public.creator_overview from anon, authenticated;
grant select on public.creator_overview to service_role;
