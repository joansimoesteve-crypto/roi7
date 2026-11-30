-- v22 · fuentes de agenda fijas (webs que he visto que publican planes). Se leen directamente, sin gastar búsquedas.
-- Cada una vale para su ciudad y alrededores (radio de 40 km). Para añadir más:
--   insert into kids_sources(org_id,url,lat,lng) values('citizenvoice','https://...',LAT,LNG);
insert into kids_sources(org_id,url,lat,lng) values
 -- València
 ('citizenvoice','https://www.visitvalencia.com/agenda-valencia/agenda-mensual',39.4699,-0.3763),
 ('citizenvoice','https://www.visitvalencia.com/agenda-valencia',39.4699,-0.3763),
 ('citizenvoice','https://www.valenciabonita.es/tag/ocio-con-ninos-en-valencia/',39.4699,-0.3763),
 ('citizenvoice','https://www.valenciabonita.es/',39.4699,-0.3763),
 -- Castelló de la Plana
 ('citizenvoice','https://www.elperiodic.com/castellon/noticias/cultura-espectaculos',39.9864,-0.0513),
 ('citizenvoice','https://feverup.com/es/castellon-de-la-plana',39.9864,-0.0513),
 ('citizenvoice','https://www.planomato.com/es/castellon-de-la-plana',39.9864,-0.0513),
 -- Alicante
 ('citizenvoice','https://www.alicante.es/es/agenda',38.3452,-0.4810),
 ('citizenvoice','https://alicanteturismo.com/agenda',38.3452,-0.4810),
 ('citizenvoice','https://feverup.com/es/alicante',38.3452,-0.4810),
 ('citizenvoice','https://planomato.com/es/alicante',38.3452,-0.4810);
