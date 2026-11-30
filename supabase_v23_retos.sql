-- v23 · retos del vecindario: un sello por persona anónima, reto y parada. No se guarda ubicación ni datos personales.
create table if not exists reto_checks(
  id uuid primary key default gen_random_uuid(),
  anon text not null,
  reto text not null,
  stop text not null,
  created_at timestamptz not null default now(),
  unique(anon, reto, stop)
);
create index if not exists reto_checks_reto on reto_checks(reto);
alter table reto_checks enable row level security;
