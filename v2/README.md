# CitizenVoice v2.1 — carpeta independiente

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
