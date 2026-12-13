-- Ejecutar una vez en Supabase (SQL editor)
create table if not exists area_props(
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz default now(),
  origin text default 'user',          -- user | agent
  status text default 'pending',       -- pending | approved | rejected
  nombre text, lugar text, city text,
  lat double precision, lng double precision, radio int default 30,
  texto text, f jsonb, sch jsonb, email text,
  decided_at timestamptz
);
create index if not exists area_props_geo on area_props(status, lat, lng);
alter table area_props enable row level security;
