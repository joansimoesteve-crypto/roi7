-- v21 · caché diaria de la agenda por zona y fuentes de agenda que dan de alta las organizaciones
create table if not exists kids_agenda(
  cell text primary key,
  data jsonb not null default '[]',
  updated_at timestamptz not null default now(),
  fail_at timestamptz,
  why text
);
alter table kids_agenda enable row level security;
create table if not exists kids_sources(
  id uuid primary key default gen_random_uuid(),
  org_id text not null,
  url text not null,
  lat double precision not null,
  lng double precision not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table kids_sources enable row level security;
