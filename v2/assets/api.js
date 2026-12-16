// Adaptador único a las APIs que CitizenVoice ya tiene. No crea backend nuevo.
(function(){
  const cfg = window.CV_CONFIG || {apiBase:"", endpoints:{}, requestTimeoutMs:9000};
  const url = (path, params={}) => {
    const base = cfg.apiBase || location.origin;
    const u = new URL(base.replace(/\/$/,"") + path);
    Object.entries(params).forEach(([k,v]) => {
      if(v !== undefined && v !== null && v !== "") u.searchParams.set(k,v);
    });
    return u.toString();
  };
  async function request(path, options={}, timeoutMs=cfg.requestTimeoutMs){
    const controller = new AbortController();
    const timer = setTimeout(()=>controller.abort(), timeoutMs || 9000);
    try{
      const r = await fetch(url(path, options.params), {
        method: options.method || "GET",
        headers: {Accept:"application/json", ...(options.body ? {"Content-Type":"application/json"} : {})},
        body: options.body ? JSON.stringify(options.body) : undefined,
        signal: controller.signal
      });
      if(!r.ok) throw new Error(path + " " + r.status);
      return await r.json();
    } finally { clearTimeout(timer); }
  }
  const get = (path, params) => request(path,{params});
  const post = (path, body, timeoutMs) => request(path,{method:"POST",body},timeoutMs);

  window.CV_API = {
    areas: (lat,lng,radius_km=cfg.radiusKm||5) => get(cfg.endpoints.areas,{lat,lng,radius_km}),
    events: (city,lat,lng) => get(cfg.endpoints.events,{city,lat,lng}),
    routes: () => get(cfg.endpoints.routes),
    coverage: (lat,lng,radius_km=cfg.radiusKm||5) => get(cfg.endpoints.coverage,{lat,lng,radius_km}),
    community: (lat,lng,radius_km=cfg.radiusKm||5) => get(cfg.endpoints.community,{lat,lng,radius_km}),
    public: (plan, params={}) => get(cfg.endpoints.public,{plan,...params}),
    sites: (lat,lng,r=5) => get(cfg.endpoints.public,{plan:"sites",lat,lng,r}),
    publicEvents: (lat,lng,r=15) => get(cfg.endpoints.public,{plan:"events",lat,lng,r}),
    agenda: (city) => get(cfg.endpoints.public,{plan:"agenda",city}),
    proposals: (lat,lng,km=5) => get(cfg.endpoints.public,{plan:"props",lat,lng,km}),
    near: (params={}) => get(cfg.endpoints.near,params),
    searchNear: (params={}) => get(cfg.endpoints.search,{near:1,...params}),
    ratings: (params={}) => get(cfg.endpoints.ratings,params),
    rankings: (params={}) => get(cfg.endpoints.rankings,params),
    // Contrato observado en el /planes original: POST {msg, ctx} -> {ok, plan:{pasos:[...]}}.
    roiChat: (msg, ctx={}) => post(cfg.endpoints.public + "?plan=chat", {msg,ctx}, cfg.chatTimeoutMs || 25000),
    proposeArea: ({texto,lat,lng,city,tareas=[]}) =>
      post(cfg.endpoints.public + "?plan=propose", {texto,lat,lng,city,tareas}),
    searchPlace: async (q) => {
      const r = await fetch("https://photon.komoot.io/api/?limit=6&lang=es&q=" + encodeURIComponent(q));
      if(!r.ok) throw new Error("Photon " + r.status);
      const j = await r.json();
      return (j.features||[]).map(f=>({label:[f.properties.name,f.properties.street,f.properties.city,f.properties.state].filter(Boolean).join(", "),lat:f.geometry.coordinates[1],lng:f.geometry.coordinates[0]})).filter(x=>x.label);
    },
    overpass: async (query) => {
      const mirrors=["https://overpass-api.de/api/interpreter","https://overpass.kumi.systems/api/interpreter","https://overpass.private.coffee/api/interpreter"];
      let last;
      for(const m of mirrors){try{const r=await fetch(m,{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:"data="+encodeURIComponent(query)});if(!r.ok)throw new Error(r.status);return await r.json()}catch(e){last=e}}
      throw last;
    },
    servicePositions: async () => {
      if(!cfg.servicePositionsUrl) return [];
      const r=await fetch(cfg.servicePositionsUrl,{headers:{Accept:"application/json"}});
      if(!r.ok) throw new Error("services "+r.status);
      const j=await r.json(); return Array.isArray(j)?j:(j.services||j.items||[]);
    }
  };
})();
