-- v26 · retos con amigos: apodo opcional (solo para mostrar «Tú 2/3 · Ana 1/3»). No se guarda nada más.
alter table reto_checks add column if not exists nick text;
