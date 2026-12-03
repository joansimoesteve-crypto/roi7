-- v28: cofres del tesoro, chat de sala y fuentes nuevas (Telegram público + Enterticket)
create table if not exists cofres(id uuid primary key default gen_random_uuid(), org_id text not null, titulo text not null, pista text, premio text, lat double precision not null, lng double precision not null, code text not null, active boolean default true, created_at timestamptz default now());
create table if not exists cofre_abiertos(cofre uuid not null, anon text not null, created_at timestamptz default now(), primary key(cofre, anon));
create table if not exists cofre_notas(id uuid primary key default gen_random_uuid(), cofre uuid not null, anon text not null, nick text, texto text not null, created_at timestamptz default now(), unique(cofre, anon));
create table if not exists chat_msgs(id uuid primary key default gen_random_uuid(), sala text not null, anon text not null, nick text, texto text not null, created_at timestamptz default now());
create index if not exists chat_msgs_sala on chat_msgs(sala, created_at desc);
alter table cofres enable row level security; alter table cofre_abiertos enable row level security; alter table cofre_notas enable row level security; alter table chat_msgs enable row level security;
-- fuentes (solo canales PÚBLICOS de Telegram: t.me/s/NOMBRE; los grupos privados no se pueden leer)
insert into kids_sources(org_id, url, lat, lng) select 'citizenvoice', v.u, v.la, v.lo from (values
 ('https://t.me/s/ValenciaBonitaTelegram',39.4699,-0.3763),
 ('https://t.me/s/excursionesdesdevalencia',39.4699,-0.3763),
 ('https://t.me/s/alicantelivemusic',38.3452,-0.4810),
 ('https://t.me/s/quedadasenalicante',38.3452,-0.4810),
 ('https://t.me/s/clublaspalmeras',39.9864,-0.0513),
 ('https://www.enterticket.es/',39.4699,-0.3763)
) as v(u,la,lo) where not exists (select 1 from kids_sources k where k.url = v.u);
