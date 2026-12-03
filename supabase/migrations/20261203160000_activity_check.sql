-- =====================================================================
-- Monatlicher Aktivitäts-Check (scripts/activity_check.py)
--  - accounts.last_upload_at: Datum des neuesten Videos beim letzten Check
--  - accounts.inactive_since: gesetzt, solange der Kanal als inaktiv gilt
--    (kein Video in den letzten 60 Tagen). Inaktive Kanäle werden aus den
--    Nischen-Ordnern genommen, bleiben aber in der Datenbank. Wird ein Kanal
--    wieder aktiv, kommt er automatisch zurück in seine Nischen-Ordner.
-- =====================================================================

alter table public.accounts
  add column if not exists last_upload_at timestamptz,
  add column if not exists inactive_since timestamptz;
create index if not exists accounts_inactive_since_idx on public.accounts (inactive_since);

-- Nischen-Ordner: inaktive Creator nicht mehr automatisch einsortieren
create or replace function public.sort_into_niche_folder() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from accounts a where a.creator_id = new.creator_id and a.inactive_since is not null)
     and not exists (select 1 from accounts a where a.creator_id = new.creator_id and a.inactive_since is null) then
    return new;
  end if;
  insert into creator_folders (creator_id, folder_id)
  select new.creator_id, f.id from folders f where f.niche_id = new.niche_id
  on conflict do nothing;
  return new;
end $$;

-- Protokoll der Checks
create table public.activity_checks (
  id           bigserial primary key,
  started_at   timestamptz not null default now(),
  finished_at  timestamptz,
  checked      integer not null default 0,
  now_inactive integer not null default 0,   -- neu inaktiv geworden
  reactivated  integer not null default 0,   -- wieder aktiv
  quota_used   integer not null default 0,
  stop_reason  text,
  error        text
);
alter table public.activity_checks enable row level security;
grant all on public.activity_checks to service_role;
grant all on sequence public.activity_checks_id_seq to service_role;

-- View um Inaktivität erweitern (neue Spalten hinten)
create or replace view public.creator_overview
with (security_invoker = true)
as
select base.*,
  s.fetched_at          as stats_fetched_at,
  s.total_views,
  s.video_count,
  s.avg_views_recent,
  s.median_views_recent,
  s.avg_likes_recent,
  s.avg_comments_recent,
  s.engagement_rate,
  s.uploads_per_month,
  s.last_upload_at,
  s.videos_analyzed,
  acc.has_contact,
  acc.quality_score,
  acc.discovered_via,
  acc.inactive_since,
  acc.last_upload_at    as last_upload_checked_at
from (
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
  group by a.id, c.id
) base
join public.accounts acc on acc.id = base.account_id
left join lateral (
  select st.*
  from public.stats st
  where st.account_id = base.account_id and st.fetched_at is not null
  order by st.captured_on desc
  limit 1
) s on true;

revoke all on public.creator_overview from anon, authenticated;
grant select on public.creator_overview to service_role;
