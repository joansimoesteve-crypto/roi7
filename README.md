# CitizenVoice v2 — carpeta independiente

Carpeta nueva para probar sin pisar lo actual. No crea backend ni APIs nuevas: apunta a las que CitizenVoice ya tiene.

## Archivos
- `index.html` — landing limpia.
- `mapa.html` — mapa móvil a pantalla completa, Ahora/Gana/Participa/Quiero ir, check-in suave y Quiero ir.
- `usuario.html` — crear área en 3 pasos y actualizar fácil.
- `assets/config.js` — única configuración de API/ciudad/centro.
- `assets/api.js` — adaptador único a endpoints existentes.
- `assets/app.css` — estilo CitizenVoice limpio.
- `assets/logo.svg` — logo final.

## Cómo subir a GitHub
1. Crea una carpeta independiente en tu repo, por ejemplo `v2/`.
2. Copia dentro todo el contenido de `citizenvoice-v2/`.
3. Publica y prueba `https://www.citizenvoice.es/v2/`, `/v2/mapa.html` y `/v2/usuario.html`.
4. No borres ni renombres todavía `index`, `/planes` ni panel actuales.

## APIs que usa
- `GET /api/v1/areas`
- `GET /api/v1/events`
- `GET /api/v1/routes`
- `GET /api/v1/coverage`
- `GET /api/v1/community`
- `GET /api/public?plan=...`
- `GET /api/near`
- `GET /api/search?near=1`
- `GET /api/ratings`
- `GET /api/rankings`
- `POST /api/public?plan=propose`

En producción dentro de `citizenvoice.es`, deja `apiBase: ""` en `assets/config.js`.
Si pruebas desde GitHub Pages u otro dominio, pon `apiBase: "https://www.citizenvoice.es"` y tu API debe permitir CORS para ese origen.

## Qué falta trasplantar de lo existente
Esta v2 es la carcasa limpia conectada a APIs reales. Para sustituir producción hay que trasplantar y probar, función a función: Roi/chat, avatar/ánimo completo, personas cerca/salas, pasaporte/sellos/cofres, Mi plan/rutas compartidas, PWA/push, fuentes predefinidas por ciudad, caritas/ratings, panel propietario autenticado y escritura de agente con confirmación.

## Reglas visuales
Inter, beige/blanco, tinta casi negra, verde solo acento/en directo, botones iguales, mapa protagonista en móvil, círculos con icono, radio solo al seleccionar, agrupar de lejos y nada de actividad inventada.
