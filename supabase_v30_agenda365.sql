-- v30: agenda365.es como fuente de planes (La Safor). Si la web carga el listado por JavaScript saldrá 0 en dbg=1.
-- Además, la agenda lee sola agenda365.es/<municipio>/eventos y /kids del municipio buscado (si existe).
insert into kids_sources(org_id, url, lat, lng) select 'citizenvoice', v.u, v.la, v.lo from (values
 ('https://agenda365.es/gandia/eventos',38.9681,-0.1851),
 ('https://agenda365.es/gandia/kids',38.9681,-0.1851),
 ('https://agenda365.es/oliva/eventos',38.9190,-0.1210),
 ('https://agenda365.es/oliva/kids',38.9190,-0.1210),
 ('https://agenda365.es/piles/eventos',38.9528,-0.1500),
 ('https://agenda365.es/piles/kids',38.9528,-0.1500)
) as v(u,la,lo) where not exists (select 1 from kids_sources k where k.url = v.u);
