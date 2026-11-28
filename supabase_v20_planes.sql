-- v20 · Planes con niños: actividades que publican las organizaciones y avisos de «ya no está así»
create table if not exists kids_events(
  id uuid primary key default gen_random_uuid(),
  org_id text not null,
  title text not null,
  description text,
  place_name text,
  lat double precision not null,
  lng double precision not null,
  starts_at timestamptz not null,
  ends_at timestamptz,
  url text,
  ages text,
  price text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists kids_events_starts on kids_events(starts_at) where active;
alter table kids_events enable row level security;

create table if not exists kids_reports(
  id bigserial primary key,
  name text not null,
  lat double precision not null,
  lng double precision not null,
  kind text,
  created_at timestamptz not null default now()
);
create index if not exists kids_reports_created on kids_reports(created_at);
alter table kids_reports enable row level security;
-- (sin políticas públicas: solo el servidor, con la clave de servicio, lee y escribe)
