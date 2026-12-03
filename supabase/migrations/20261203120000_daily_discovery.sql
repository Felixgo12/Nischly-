-- =====================================================================
-- Tägliche Creator-Suche (GitHub Actions, scripts/daily_discovery.py)
--  - accounts: Kontakt ja/nein, Qualitäts-Score, Stichwort der Entdeckung
--  - search_keywords: welches Stichwort wann zuletzt gesucht wurde (Rotation)
--  - channel_review: Prüfliste für Kanäle mit niedrigem Score
--  - channel_rejections: abgelehnte Kanäle (werden 90 Tage lang übersprungen)
--  - discovery_runs: Protokoll jedes Laufs
-- =====================================================================

-- ---------- 1. Neue Spalten in accounts -------------------------------
alter table public.accounts
  add column if not exists has_contact    boolean,   -- E-Mail oder Social-Link in der Beschreibung
  add column if not exists quality_score  smallint,  -- 0–100, aus der täglichen Prüfung
  add column if not exists discovered_via text;      -- Stichwort, über das der Kanal gefunden wurde

-- ---------- 2. Stichwort-Rotation -------------------------------------
create table public.search_keywords (
  keyword      text primary key,
  niche_slug   text not null references public.niches(slug),
  runs         integer not null default 0,     -- wie oft schon gesucht
  last_run_at  timestamptz,                    -- null = noch nie gesucht, kommt zuerst dran
  last_order   text,                           -- relevance / date / viewCount
  found_total  integer not null default 0,     -- so viele Kanäle hat es insgesamt gespeichert
  created_at   timestamptz not null default now()
);
create index on public.search_keywords (last_run_at nulls first);

-- ---------- 3. Prüfliste ----------------------------------------------
-- Status auf 'freigegeben' setzen => Kanal wird automatisch in die Datenbank übernommen.
-- Status auf 'abgelehnt' setzen  => Kanal bleibt draußen.
create type public.review_status as enum ('offen', 'freigegeben', 'abgelehnt');

create table public.channel_review (
  platform_id    text primary key,              -- YouTube-Channel-ID "UC..."
  name           text not null,
  url            text not null,
  handle         text,
  description    text,
  country        text,
  followers      integer,
  niche_slug     text references public.niches(slug),
  keyword        text,
  quality_score  smallint not null,
  score_details  jsonb,                          -- Einzelwerte des Scores, zum Nachvollziehen
  metrics        jsonb,                          -- Kennzahlen (Ø Aufrufe, Engagement …)
  has_contact    boolean,
  status         public.review_status not null default 'offen',
  created_at     timestamptz not null default now(),
  decided_at     timestamptz
);
create index on public.channel_review (status, quality_score desc);

-- ---------- 4. Abgelehnte Kanäle --------------------------------------
create table public.channel_rejections (
  platform_id  text primary key,
  name         text,
  reason       text not null,                    -- z.B. "zu viele Abos (25.300)"
  followers    integer,
  keyword      text,
  checked_at   timestamptz not null default now()
);
create index on public.channel_rejections (checked_at);

-- ---------- 5. Lauf-Protokoll -----------------------------------------
create table public.discovery_runs (
  id            bigserial primary key,
  started_at    timestamptz not null default now(),
  finished_at   timestamptz,
  searches      integer not null default 0,
  checked       integer not null default 0,     -- neue Kanäle, die geprüft wurden
  saved         integer not null default 0,     -- direkt in die Datenbank
  to_review     integer not null default 0,     -- in die Prüfliste
  rejected      integer not null default 0,
  quota_used    integer not null default 0,
  stop_reason   text,                           -- z.B. "Budget erreicht", "Quota aufgebraucht"
  error         text
);

-- ---------- 6. Freigabe aus der Prüfliste -----------------------------
-- Wird ein Eintrag auf 'freigegeben' gesetzt, legt die Datenbank selbst
-- Creator, Account, Nische und Stats an (gleiche Struktur wie der Job).
create function public.approve_channel_review() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_creator uuid;
  v_account uuid;
begin
  if new.status is distinct from old.status then
    new.decided_at := now();
  end if;
  if new.status <> 'freigegeben' or old.status = 'freigegeben' then
    return new;
  end if;
  if exists (select 1 from accounts where platform = 'youtube' and platform_id = new.platform_id) then
    return new;  -- schon in der Datenbank
  end if;

  insert into creators (name, language, region_code)
  values (new.name, 'de', case when new.country in ('DE','AT','CH') then new.country end)
  returning id into v_creator;

  insert into accounts (creator_id, platform, platform_id, handle, url, description, country,
                        followers_current, last_checked_at, has_contact, quality_score, discovered_via)
  values (v_creator, 'youtube', new.platform_id, new.handle, new.url, new.description, new.country,
          new.followers, now(), new.has_contact, new.quality_score, new.keyword)
  returning id into v_account;

  if new.niche_slug is not null then
    insert into creator_niches (creator_id, niche_id)
    select v_creator, id from niches where slug = new.niche_slug
    on conflict do nothing;
  end if;

  insert into stats (account_id, captured_on, followers, total_views, video_count,
                     avg_views_recent, median_views_recent, avg_likes_recent, avg_comments_recent,
                     engagement_rate, uploads_per_month, last_upload_at, videos_analyzed, fetched_at)
  values (v_account, current_date, new.followers,
          (new.metrics->>'total_views')::bigint, (new.metrics->>'video_count')::int,
          (new.metrics->>'avg_views_recent')::int, (new.metrics->>'median_views_recent')::int,
          (new.metrics->>'avg_likes_recent')::int, (new.metrics->>'avg_comments_recent')::int,
          (new.metrics->>'engagement_rate')::numeric, (new.metrics->>'uploads_per_month')::numeric,
          (new.metrics->>'last_upload_at')::timestamptz, (new.metrics->>'videos_analyzed')::smallint,
          now())
  on conflict (account_id, captured_on) do nothing;

  return new;
end $$;

create trigger channel_review_approve before update on public.channel_review
  for each row execute function public.approve_channel_review();

-- ---------- 7. Rechte -------------------------------------------------
-- Wie alle anderen Tabellen: RLS an, nur der Server (Secret Key) darf ran.
alter table public.search_keywords    enable row level security;
alter table public.channel_review     enable row level security;
alter table public.channel_rejections enable row level security;
alter table public.discovery_runs     enable row level security;
grant all on public.search_keywords, public.channel_review,
             public.channel_rejections, public.discovery_runs to service_role;
grant all on sequence public.discovery_runs_id_seq to service_role;
revoke execute on function public.approve_channel_review() from public, anon, authenticated;

-- ---------- 8. View um Kontakt und Score erweitern --------------------
-- Neue Spalten müssen hinten stehen, daher als eigener Join am Ende.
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
  acc.discovered_via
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
