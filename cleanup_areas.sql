-- Limpieza de áreas (ejecútalo una vez en Supabase → SQL Editor)
-- 1) Ver qué áreas activas no tienen descripción (no se publican en la API):
select id, name, kind from places where active and coalesce(trim(description),'') = '';

-- 2) Retirar las erratas «Parque 1» / «Parqeu 2» (sin descripción). Si prefieres renombrarlas, usa el UPDATE comentado.
update places set active = false
 where active and name ilike 'parq%' and coalesce(trim(description),'') = '';
-- update places set name = 'Parque del Oeste', description = 'Zona verde con muro de vecinos' where id = '<id>';

-- 3) Apagar ya las áreas con fecha pasada (la API lo hace sola desde ahora; esto limpia lo antiguo).
--    Requiere la columna ends_on; si da error «column does not exist», sáltate este paso.
update places set active = false where active and ends_on is not null and ends_on < current_date;
