// Adaptador único a las APIs que CitizenVoice ya tiene. No crea backend nuevo.
(function(){
  const cfg = window.CV_CONFIG || {apiBase:"", endpoints:{}};
  const url = (path, params={}) => {
    const u = new URL((cfg.apiBase || location.origin) + path);
    Object.entries(params).forEach(([k,v]) => { if(v !== undefined && v !== null && v !== "") u.searchParams.set(k,v); });
    return u.toString();
  };
  async function get(path, params){
    const r = await fetch(url(path, params), {headers:{Accept:"application/json"}});
    if(!r.ok) throw new Error(path + " " + r.status);
    return r.json();
  }
  async function post(path, body){
    const r = await fetch(url(path), {method:"POST", headers:{"Content-Type":"application/json",Accept:"application/json"}, body:JSON.stringify(body)});
    if(!r.ok) throw new Error(path + " " + r.status);
    return r.json();
  }
  window.CV_API = {
    areas: (lat,lng,radius_km=5) => get(cfg.endpoints.areas,{lat,lng,radius_km}),
    events: (city,lat,lng) => get(cfg.endpoints.events,{city,lat,lng}),
    routes: () => get(cfg.endpoints.routes),
    coverage: (lat,lng,radius_km=5) => get(cfg.endpoints.coverage,{lat,lng,radius_km}),
    community: (lat,lng,radius_km=5) => get(cfg.endpoints.community,{lat,lng,radius_km}),
    public: (plan, params={}) => get(cfg.endpoints.public,{plan,...params}),
    near: (params={}) => get(cfg.endpoints.near,params),
    searchNear: (params={}) => get(cfg.endpoints.search,{near:1,...params}),
    ratings: (params={}) => get(cfg.endpoints.ratings,params),
    rankings: (params={}) => get(cfg.endpoints.rankings,params),
    proposeArea: ({texto,lat,lng,city,tareas=[]}) => post(cfg.endpoints.public + "?plan=propose",{texto,lat,lng,city,tareas})
  };
})();
