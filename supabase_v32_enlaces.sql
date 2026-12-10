-- v32: enlaces cortos para compartir rutas y retos (https://www.citizenvoice.es/s/CODIGO)
create table if not exists enlaces (
  code text primary key,
  u text not null,          -- ruta interna: /planes?mr=... o /planes?sala=...
  t text,                   -- título de la vista previa
  d text,                   -- descripción de la vista previa
  created_at timestamptz default now()
);
alter table enlaces enable row level security;
