-- =====================================================================
-- Stats für Unternehmen: zusätzliche Kennzahlen pro Kanal.
-- Werden über den Button „Stats für Unternehmen laden“ von YouTube geholt
-- und als Tages-Snapshot in public.stats gespeichert (Verlauf bleibt erhalten).
-- avg_views_recent und engagement_rate gibt es schon seit dem Grundschema.
-- =====================================================================

alter table public.stats
  add column if not exists median_views_recent integer,      -- Median Aufrufe der letzten Videos
  add column if not exists avg_likes_recent    integer,      -- Ø Likes der letzten Videos
  add column if not exists avg_comments_recent integer,      -- Ø Kommentare der letzten Videos
  add column if not exists uploads_per_month   numeric(6,2), -- Uploads pro Monat (letzte 90 Tage)
  add column if not exists last_upload_at      timestamptz,  -- Datum des neuesten Videos
  add column if not exists videos_analyzed     smallint,     -- wie viele Videos ausgewertet wurden
  add column if not exists fetched_at          timestamptz;  -- wann die Detail-Stats geholt wurden

-- View um die neuesten Detail-Stats erweitern (neue Spalten müssen hinten stehen).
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
  s.videos_analyzed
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
left join lateral (
  select st.*
  from public.stats st
  where st.account_id = base.account_id and st.fetched_at is not null
  order by st.captured_on desc
  limit 1
) s on true;

revoke all on public.creator_overview from anon, authenticated;
grant select on public.creator_overview to service_role;
