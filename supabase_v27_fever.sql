-- v27 · Fever (la mayoría de planes de valenciasecreta.com son de Fever). NO verificado: tras ejecutarlo, comprueba con
-- /api/public?plan=agenda&city=Valencia&prov=Valencia&cell=39.470,-0.380&force=1&dbg=1 si esa URL aporta eventos (campo "fuentes").
insert into kids_sources(org_id, url, lat, lng, active)
select null, 'https://feverup.com/es/valencia', 39.4699, -0.3763, true
where not exists (select 1 from kids_sources where url = 'https://feverup.com/es/valencia');
