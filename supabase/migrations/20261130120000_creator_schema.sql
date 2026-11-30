-- =====================================================================
-- Nischly: Grundschema für die Creator-Datenbank
-- Diese Datei ist eine "Migration": Supabase führt sie genau einmal aus
-- und merkt sich das. Änderungen später immer als NEUE Datei anlegen.
-- =====================================================================

-- ---------- 1. Feste Auswahllisten (Enums) ----------------------------
-- Statt Freitext ("weiblich", "w", "Frau") gibt es nur erlaubte Werte.
create type public.creator_status as enum
  ('gefunden', 'informiert', 'verifiziert', 'widerspruch');

create type public.gender as enum
  ('weiblich', 'maennlich', 'divers', 'unbekannt');

create type public.platform as enum
  ('youtube', 'instagram', 'tiktok');

create type public.consent_event as enum
  ('info_gesendet', 'zugestimmt', 'widerspruch', 'loeschung_beantragt', 'geloescht');

-- ---------- 2. Regionen (Lookup-Tabelle) ------------------------------
create table public.regions (
  code  text primary key,          -- z.B. 'DE-BY' (Bayern), 'AT', 'CH'
  name  text not null
);

insert into public.regions (code, name) values
  ('DE','Deutschland (unbekanntes Bundesland)'),
  ('DE-BW','Baden-Württemberg'),('DE-BY','Bayern'),('DE-BE','Berlin'),
  ('DE-BB','Brandenburg'),('DE-HB','Bremen'),('DE-HH','Hamburg'),
  ('DE-HE','Hessen'),('DE-MV','Mecklenburg-Vorpommern'),('DE-NI','Niedersachsen'),
  ('DE-NW','Nordrhein-Westfalen'),('DE-RP','Rheinland-Pfalz'),('DE-SL','Saarland'),
  ('DE-SN','Sachsen'),('DE-ST','Sachsen-Anhalt'),('DE-SH','Schleswig-Holstein'),
  ('DE-TH','Thüringen'),('AT','Österreich'),('CH','Schweiz');

-- ---------- 3. Nischen (feste Liste) ----------------------------------
create table public.niches (
  id    smallserial primary key,
  slug  text unique not null,      -- maschinenlesbar, z.B. 'fitness'
  name  text not null              -- Anzeigename
);

insert into public.niches (slug, name) values
  ('fitness','Fitness & Sport'),('food','Food & Kochen'),('beauty','Beauty & Kosmetik'),
  ('fashion','Mode'),('travel','Reisen'),('gaming','Gaming'),('tech','Technik'),
  ('finance','Finanzen'),('parenting','Familie & Eltern'),('pets','Haustiere'),
  ('diy','DIY & Handwerk'),('garden','Garten'),('cars','Auto & Motor'),
  ('music','Musik'),('education','Bildung'),('lifestyle','Lifestyle'),
  ('health','Gesundheit'),('outdoor','Outdoor & Natur');

-- ---------- 4. Creators: die Person / Marke ---------------------------
create table public.creators (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  region_code text references public.regions(code),
  gender      public.gender not null default 'unbekannt',
  language    text not null default 'de',     -- ISO-Code: de, en …
  status      public.creator_status not null default 'gefunden',
  notes       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- ---------- 5. Accounts: ein Eintrag pro Plattform --------------------
-- Ein Creator kann YouTube UND Instagram haben -> zwei Zeilen hier.
create table public.accounts (
  id                  uuid primary key default gen_random_uuid(),
  creator_id          uuid not null references public.creators(id) on delete cascade,
  platform            public.platform not null,
  platform_id         text not null,   -- z.B. YouTube-Channel-ID "UC..."
  handle              text,            -- z.B. "@meinkanal"
  url                 text,
  description         text,
  country             text,            -- Land laut Plattform (falls angegeben)
  followers_current   integer,         -- letzter Stand, für schnelles Filtern
  last_checked_at     timestamptz,
  created_at          timestamptz not null default now(),
  unique (platform, platform_id)       -- verhindert Duplikate!
);

-- ---------- 6. Stats: Verlauf über die Zeit ---------------------------
create table public.stats (
  id           bigserial primary key,
  account_id   uuid not null references public.accounts(id) on delete cascade,
  captured_on  date not null default current_date,
  followers    integer,
  total_views  bigint,
  video_count  integer,
  avg_views_recent integer,            -- Ø Views der letzten Videos (optional)
  engagement_rate  numeric(6,4),       -- z.B. 0.0350 = 3,5 %
  unique (account_id, captured_on)     -- max. ein Snapshot pro Tag
);

-- ---------- 7. Creator <-> Nische (viele-zu-viele) --------------------
create table public.creator_niches (
  creator_id uuid not null references public.creators(id) on delete cascade,
  niche_id   smallint not null references public.niches(id),
  primary key (creator_id, niche_id)
);

-- ---------- 8. DSGVO-Protokoll (Art. 14) ------------------------------
create table public.consent_log (
  id          bigserial primary key,
  creator_id  uuid references public.creators(id) on delete set null,
  event       public.consent_event not null,
  channel     text,                    -- z.B. 'email', 'instagram-dm'
  details     text,
  created_at  timestamptz not null default now()
);

-- ---------- 9. Indizes für schnelle Filter -----------------------------
create index on public.accounts (followers_current);
create index on public.accounts (creator_id);
create index on public.creators (region_code);
create index on public.creators (status);
create index on public.stats (account_id, captured_on desc);

-- updated_at automatisch pflegen
create function public.touch_updated_at() returns trigger
language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

create trigger creators_touch before update on public.creators
  for each row execute function public.touch_updated_at();

-- ---------- 10. Row Level Security ------------------------------------
-- RLS an + KEINE Policies = niemand mit dem öffentlichen "anon"-Key
-- kommt an die Daten. Nur der service_role-Key (Skript, Dashboard) darf.
alter table public.regions        enable row level security;
alter table public.niches         enable row level security;
alter table public.creators       enable row level security;
alter table public.accounts       enable row level security;
alter table public.stats          enable row level security;
alter table public.creator_niches enable row level security;
alter table public.consent_log    enable row level security;

-- Die Auswahllisten dürfen eingeloggte Nutzer lesen (für ein späteres Frontend)
create policy "regions lesbar" on public.regions for select to authenticated using (true);
create policy "niches lesbar"  on public.niches  for select to authenticated using (true);
