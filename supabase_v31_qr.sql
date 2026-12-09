-- v31: registro de QR (Activa tu zona con QR en 3 pasos). Estado: pendiente -> activo | rechazado
create table if not exists qr_puntos (
  id uuid primary key default gen_random_uuid(),
  num bigserial,
  codigo text unique not null,            -- código de activación que lleva el QR (CV-XXXXXX)
  tipo text not null default 'place',     -- place | project | org | web
  nombre text not null,
  lugar text,
  url text,
  email text,
  tel text,
  lat double precision,
  lng double precision,
  estado text not null default 'pendiente',
  pin text,                               -- clave de gestión, se rellena al activar
  created_at timestamptz default now(),
  activado_at timestamptz
);
alter table qr_puntos enable row level security;
-- Para activar un punto:  update qr_puntos set estado='activo', pin='4821', activado_at=now() where codigo='CV-XXXXXX';
