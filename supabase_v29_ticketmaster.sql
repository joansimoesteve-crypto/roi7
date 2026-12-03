-- v29: Ticketmaster como fuente de planes de pago (si la web no se deja leer sin navegador, saldrá 0 en dbg y se puede quitar)
insert into kids_sources(org_id, url, lat, lng) select 'citizenvoice', v.u, v.la, v.lo from (values
 ('https://www.ticketmaster.es/',39.4699,-0.3763)
) as v(u,la,lo) where not exists (select 1 from kids_sources k where k.url = v.u);
