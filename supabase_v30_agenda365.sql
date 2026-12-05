-- v30: agenda365.es como fuente de planes para La Safor (Gandia, Oliva). Si la web carga el listado por JavaScript saldrá 0 en dbg=1 y se puede desactivar.
insert into kids_sources(org_id, url, lat, lng) select 'citizenvoice', v.u, v.la, v.lo from (values
 ('https://agenda365.es/gandia/eventos',38.9681,-0.1851),
 ('https://agenda365.es/oliva/eventos',38.9190,-0.1210)
) as v(u,la,lo) where not exists (select 1 from kids_sources k where k.url = v.u);
