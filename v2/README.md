# CitizenVoice v2.3 — carpeta independiente

Carpeta nueva para probar sin pisar lo actual. No crea backend ni APIs nuevas: apunta a las que CitizenVoice ya tiene.

## Archivos
- `index.html` — landing comercial con prueba viva desde API real, CHECK visible, 9 funciones, casos, QR reclamable, piloto sin precio cerrado inventado y FAQ.
- `mapa.html` — mapa protagonista; escritorio con columna lateral de tarjetas en scroll y móvil con mapa súper grande + hoja inferior de tarjetas en scroll.
- `usuario.html` — descripción libre que rellena localmente, crear área en 3 pasos, 9 funciones y modos CHECK.
- `assets/config.js` — única configuración de API/ciudad/centro/límites.
- `assets/api.js` — adaptador único a endpoints existentes, con timeouts.
- `assets/data.js` — normalización, deduplicación, distancia, capas y orden por actividad/cercanía.
- `assets/app.css` — estilo CitizenVoice limpio.
- `assets/logo.svg` — logo final.

## Cómo subir a GitHub
1. Descomprime el ZIP y renombra `citizenvoice-v2` a `v2` si quieres servirla como `/v2/`.
2. En GitHub: **Add file → Upload files** y arrastra la carpeta completa.
3. Publica y prueba `/v2/`, `/v2/mapa.html` y `/v2/usuario.html`.
4. No borres ni renombres todavía `index`, `/planes` ni panel actuales.

## Qué queda operativo
- Landing con contadores y tarjetas reales si la API responde; si no, lo dice sin inventar cifras.
- Mapa Leaflet/OpenStreetMap grande, tocar para mover zona, **Cerca de mí**, avatar/ánimo, categorías y capas Ahora/Gana/Participa/Quiero ir.
- Scroll de tarjetas compactas sincronizadas con pins: distancia, tipo, fecha/estado, funciones, Estoy aquí, Quiero ir, compartir y caritas locales.
- Pins limitados/agrupados por celda para no saturar; radio solo en el área seleccionada; badge oculto si el contador es cero.
- Datos dinámicos desde APIs existentes: `/api/v1/areas`, `/api/v1/events`, `/api/v1/routes`, `/api/v1/coverage`, `/api/public?plan=sites`, `plan=events`, `plan=agenda`, `plan=props`; fallback elegante a `/api/near`, `/api/search?near=1` y `/api/ratings` si la zona viene pobre.
- Roi: usa el contrato observado en el `/planes` original, `POST /api/public?plan=chat` con `{msg, ctx}` y respuesta `plan.pasos`; si no responde, recomienda localmente con datos cargados y lo etiqueta como tal.
- Usuario: descripción libre que clasifica y rellena nombre/tipo/funciones/acción localmente; envío a revisión con `POST /api/public?plan=propose`.
- CHECK visible como novena función: “Estoy aquí”, “Estoy esperando”, “Confirmo abierto/cola/llegada” y modo servicio autorizado. En esta v2 el CHECK de persona se guarda localmente con hora y caducidad de 30 minutos para demostrar UX sin fingir backend.

## CHECK: reglas
- Persona normal: presencia temporal, anónima y zona aproximada; sin seguimiento continuo.
- Parada/transporte: “Estoy esperando” y confirmación de llegada/cola con hora y caducidad corta.
- Conductor/servicio autorizado: posición precisa solo si la publica la entidad/conductor autorizado; sin datos personales del conductor.
- Para canjear premio, reservar, pagar o entrar: QR/NFC o validación del responsable, no solo CHECK suave.

## Dependencia de backend: `functions`
Hoy la API puede devolver `functions: []`. Esta v2 deriva solo lo honesto:
- Eventos/agenda → Agenda, Ahora y Quiero ir.
- Sitios → Información; transporte → CHECK.
- Áreas con descripción → Información + CHECK y nota “Participación por activar”.
- Propuestas → Pregunta/propuesta en revisión.
- Rutas → Ruta/Gana.
No inventa sello, promo, muro ni votación si la API no los declara. Para que Gana/Participa y agentes funcionen de verdad, backend debe poblar `functions` reales por área y exponer estado CHECK con fuente, hora, caducidad y permiso.

## APIs
En producción dentro de `citizenvoice.es`, deja `apiBase: ""` en `assets/config.js`.
Si pruebas desde GitHub Pages u otro dominio, pon `apiBase: "https://www.citizenvoice.es"` y tu API debe permitir CORS para ese origen.

## Qué falta trasplantar / cerrar
- Persistencia backend de CHECK, Quiero ir, caritas/ratings y resultados por área.
- Panel propietario autenticado, reclamación QR, publicación de agenda/avisos/estado y escritura de agente con confirmación/auditoría.
- Roi completo con contexto de ciudad/fuentes, personas cerca/salas, pasaporte/sellos/cofres, Mi plan/rutas compartidas, PWA/push e instalación en pantalla de inicio.
- Fuentes predefinidas por ciudad con deduplicación, confianza, caducidad y revisión antes de publicar.
- Corregir coherencia `llms.txt`/`openapi.json` y títulos/IDs de propuestas.

## Reglas visuales
Inter, beige/blanco, tinta casi negra, verde solo acento/en directo, botones iguales, toggles dentro, mapa protagonista en móvil, círculos con icono, sin chincheta roja y nada de actividad inventada.

## v2.2 — /planes móvil y motor rápido

### Mapa móvil
- Mapa protagonista a pantalla completa; arriba logo + CitizenVoice y Contactar / Crear área / Instalar iguales.
- Cerca de mí a la izquierda del buscador, saltando; buscador Photon; avatar chica/chico con carita SVG de colores y ánimo.
- Categorías en una línea con scroll horizontal + filtro fino Familia/Jóvenes/Adultos/Gratis.
- Sheet inferior desplegable: mapa / listado medio / listado completo, con handle táctil y arrastre.
- Abajo app-nav elegante: Ahora cerca, Gana algo, Participa, Quiero ir, iguales, con iconos y contadores reales.
- Tarjetas finas: icono, título, slogan/qué es, hora/día y distancia. Detalle al tocar: Check, Quiero ir, compartir, ¿Es tu negocio?, Convertir en área activa, caritas SVG de colores, opinión texto/voz y email opcional.
- Pins por categoría; clustering al alejar; nombre/promo al acercar, seleccionar o si hay señal fresca; pulso si Check/promo reciente.
- Gastronomía por horas sin inventar oferta: esmorzar valencià, comida, tarde/merienda, cena. Sitios extra desde OpenStreetMap/Overpass con caché 6 h y límite 80.
- Gana local: Check +20, opinar +10, valorar +5, progreso a 1000. Es propuesta local: no prometer premio real hasta backend, condiciones, antifraude y envío definidos.
- Check con distancia: si estás a 120 m y el radio útil es menor, avisa y no da puntos.
- Servicios en movimiento: demo etiquetada bus/limpieza/policía + compartir mi servicio local. Real solo con `servicePositionsUrl` autorizado en `assets/config.js`: JSON `[{type,label,icon,lat,lng,updated_at,expires_at}]`. Policía/servicios oficiales solo si publica la entidad; usuario normal aproximado, temporal y con permiso.

### Motor rápido y precarga nocturna
Objetivo: el mapa abre instantáneo; nunca esperar a rastrear webs en el móvil.

1. **Fuentes/APIs**: CitizenVoice API v1, agenda/eventos/sitios propios, webs predefinidas por ciudad, OpenStreetMap/Overpass, transporte oficial si hay feed, ayuntamientos/turismo/cultura/mercado/campus.
2. **Normalizar**: nombre corto, slogan/beneficio, categoría, funciones reales, lat/lng, radio, hora/día, precio/gratis, audiencia, fuente, URL, confianza, caducidad.
3. **Deduplicar**: mismo sitio/plan por nombre+coordenadas+fecha; conservar la fuente más fiable y fusionar funciones declaradas.
4. **IA clasifica/enriquece**: categoría, audiencia, frase atractiva, momento del día, área sugerida y tarjeta; no inventar promo, cola, horario ni recompensa si la fuente no lo dice.
5. **JSON/cache por ciudad**: publicar `cache/valencia.json`, `cache/alicante.json`, etc. y/o respuesta API cacheada con ETag. El front ya usa caché local stale-while-revalidate: pinta caché y refresca detrás.
6. **Mapa instantáneo**: primera pintura con caché/JSON de ciudad; después refresco progresivo por zona, categoría y zoom. Overpass solo bajo demanda por categoría y cacheado.
7. **Alcance inicial**: València, Alicante, Castelló, Elche, Torrent, Gandia, Benidorm, Sagunto, Alcoy y Orihuela; luego municipios piloto.

**Qué puede hacer Muse cada noche como agente de Joan:** revisar fuentes, detectar planes/áreas interesantes, preparar propuestas, limpiar duplicados evidentes, redactar slogans, crear áreas en revisión y dejar un informe de cambios para que Joan apruebe. Es trabajo de agente personal, con límites de uso y revisión humana.

**Qué debe correr en servidor CitizenVoice para público 24/7:** cron/cola de ingesta, conectores por fuente, base de datos, deduplicación, IA por lotes con coste controlado, publicación de JSON/cache, persistencia de Check/puntos/opiniones, posiciones de servicios autorizadas, push, moderación, auditoría y permisos de propietario/agente. Muse no es backend público ilimitado para todos los visitantes.

### Límites backend v2.2
- Check, puntos, caritas, opinión/email, Quiero ir y compartir servicio quedan locales hasta persistencia backend.
- Si `functions` sigue vacío, Gana/Participa solo crecen con funciones declaradas o derivaciones honestas.
- Recompensa 1000 puntos necesita condiciones, stock/envío, antifraude QR/NFC o validación y responsable.
- Posiciones reales de bus/limpieza/policía necesitan acuerdo/feed autorizado, caducidad y privacidad.


## v2.3 — premium y filtros reales
- Iconos SVG lineales coherentes, sin emojis; pins circulares blancos con icono tinta y pulso verde solo si hay señal fresca.
- Cero scroll lateral: categorías en rejilla 7 columnas en PC y 4+3 en móvil, con botón de filtros integrado.
- Filtros combinables y reales: categoría + Familia/Jóvenes/Adultos/Gratis + Ahora/Gana/Participa/Quiero ir, con contadores y estado vacío con limpiar filtros.
- Clasificador por etiquetas OSM y nombre/descripción: museo=cultura, tienda de ropa=comercio, parada=transporte, bar/restaurante=gastronomía, ayuntamiento=ayuntamiento. Cada tarjeta dice qué es.
- Ficha con Ver tienda/sitio si hay web, Cómo llegar, Quiero ir destacado al guardar y Check.
- Valoración dinámica en modal al pulsar Valorar, al hacer Check o cuando Roi detecta que estás dentro: caritas de colores, comentario texto/voz y email opcional.
- Avatar usuario chica/chico con ánimo y Roi con `mascota-cara.webp`/`chica-cara.webp` del dominio, fallback logo.
- Límites: Check, puntos, caritas, opinión/email y Quiero ir siguen locales hasta backend; servicios reales necesitan feed autorizado; si `functions` viene vacío no se inventan promos/sellos.
