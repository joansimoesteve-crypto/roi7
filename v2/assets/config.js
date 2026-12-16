// CitizenVoice v2 — una sola configuración para landing, mapa y usuario.
// En producción, dentro de citizenvoice.es, deja apiBase vacío: usa el mismo dominio.
// En GitHub Pages/local, pon "https://www.citizenvoice.es" si tu API permite CORS.
window.CV_CONFIG = {
  apiBase: "",
  city: "Valencia",
  center: [39.4699, -0.3763],
  proximityMeters: 800,
  radiusKm: 5,
  maxPins: 60,
  maxCards: 80,
  requestTimeoutMs: 9000,
  chatTimeoutMs: 25000,
  endpoints: {
    areas: "/api/v1/areas",
    events: "/api/v1/events",
    routes: "/api/v1/routes",
    coverage: "/api/v1/coverage",
    community: "/api/v1/community",
    public: "/api/public",
    near: "/api/near",
    search: "/api/search",
    ratings: "/api/ratings",
    rankings: "/api/rankings"
  }
};
