// Normalización honesta de áreas, eventos, sitios, propuestas y rutas existentes.
// No inventa actividad: si la API no declara sello/promo/muro, no se finge.
(function(){
  const cfg = window.CV_CONFIG || {};
  const arr = (v) => Array.isArray(v) ? v : [];
  const firstArray = (obj, keys) => {
    if(Array.isArray(obj)) return obj;
    if(!obj || typeof obj !== "object") return [];
    for(const k of keys) if(Array.isArray(obj[k])) return obj[k];
    for(const v of Object.values(obj)) if(Array.isArray(v) && v.length && typeof v[0] === "object") return v;
    return [];
  };
  const num = (...vals) => {
    for(const v of vals){ const n = Number(v); if(Number.isFinite(n) && n !== 0) return n; }
    return null;
  };
  const text = (...vals) => {
    for(const v of vals){ if(typeof v === "string" && v.trim()) return v.trim(); }
    return "";
  };
  const slug = (s) => String(s||"").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
  const distance = (a,b,c,d) => {
    if([a,b,c,d].some(v=>v===null||v===undefined)) return null;
    const R=6371000, rad=x=>x*Math.PI/180;
    const dLat=rad(c-a), dLng=rad(d-b);
    const h=Math.sin(dLat/2)**2 + Math.cos(rad(a))*Math.cos(rad(c))*Math.sin(dLng/2)**2;
    return Math.round(2*R*Math.asin(Math.sqrt(h)));
  };
  const fmtDistance = (m) => m===null ? "" : m<1000 ? `${m} m` : `${(m/1000).toFixed(m<10000?1:0).replace(".",",")} km`;
  const parseDate = (v) => {
    if(!v) return null;
    if(typeof v === "number") return new Date(v < 1e12 ? v*1000 : v);
    const d = new Date(v); return Number.isNaN(d.getTime()) ? null : d;
  };
  const fmtDate = (d) => {
    if(!d) return "";
    const today = new Date(); const same = d.toDateString() === today.toDateString();
    const time = d.toLocaleTimeString("es-ES",{hour:"2-digit",minute:"2-digit"});
    return same ? `Hoy ${time}` : d.toLocaleDateString("es-ES",{day:"numeric",month:"short"}) + ` ${time}`;
  };

  function classify(raw, fallback="Ocio"){
    const tags = raw.t && typeof raw.t === "object" ? raw.t : (raw.tags || {});
    const t = {...tags, ...raw};
    const amenity=slug(t.amenity), shop=slug(t.shop), tourism=slug(t.tourism), leisure=slug(t.leisure), office=slug(t.office);
    const name=slug(t.name||t.title||t.titulo||t.nombre), desc=slug(t.description||t.descripcion||t.desc||t.summary||t.resumen);
    const hay=[name,desc,slug(t.kind),slug(t.type),slug(t.category),slug(t.categoria),slug(t.k)].join(" ");
    const out=(category,kindLabel,confidence="alta")=>({category,kindLabel,confidence});
    // 1) Etiquetas OSM exactas: mandan sobre el nombre. Un museo nunca es transporte/comer.
    if(t.highway==="bus_stop"||t.public_transport||t.railway||/^(bus-station|taxi|parking|charging-station)$/.test(amenity)) return out("Transporte", t.highway==="bus_stop"||t.public_transport ? "Parada de transporte" : "Transporte");
    if(/^(restaurant|cafe|bar|fast-food|ice-cream|bakery|food-court|pub|biergarten)$/.test(amenity)) return out("Gastronomía", amenity==="cafe"?"Cafetería":amenity==="bar"||amenity==="pub"?"Bar":amenity==="bakery"?"Panadería":amenity==="ice-cream"?"Heladería":"Restaurante");
    if(shop) return out("Comercio", /clothes|fashion|shoes|boutique/.test(shop)?"Tienda de ropa":shop==="supermarket"?"Supermercado":shop==="convenience"?"Tienda de alimentación":shop==="books"?"Librería":shop==="chemist"||shop==="pharmacy"?"Farmacia":"Tienda");
    if(/^(museum|gallery)$/.test(tourism)) return out("Cultura", tourism==="museum"?"Museo":"Galería");
    if(/^(library|theatre|arts-centre|cinema)$/.test(amenity)) return out("Cultura", amenity==="library"?"Biblioteca":amenity==="cinema"?"Cine":amenity==="theatre"?"Teatro":"Centro cultural");
    if(/^(townhall|community-centre|public-building|courthouse)$/.test(amenity)||office==="government") return out("Ayuntamiento", amenity==="townhall"?"Ayuntamiento":"Servicio municipal");
    if(/^(park|playground|pitch|sports-centre|fitness-centre|swimming-pool|garden)$/.test(leisure)||tourism==="attraction") return out("Ocio", leisure==="playground"?"Parque infantil":leisure==="park"||leisure==="garden"?"Parque":"Ocio");
    if(amenity==="marketplace") return out("Comercio","Mercado");
    // 2) Nombre/descripción con orden semántico estricto.
    if(/\b(museo|museum|ivam|galeria|exposicion)\b/.test(hay)) return out("Cultura","Museo");
    if(/\b(biblioteca|teatro|auditorio|palau de la musica|centro cultural|cine)\b/.test(hay)) return out("Cultura",/biblioteca/.test(hay)?"Biblioteca":/teatro/.test(hay)?"Teatro":/cine/.test(hay)?"Cine":"Cultura");
    if(/\b(parada|autobus|bus|emt|metro|tranvia|estacion de tren)\b/.test(hay)) return out("Transporte",/parada/.test(hay)?"Parada de bus":"Transporte");
    if(/\b(ayuntamiento|ajuntament|consistorio|oficina municipal|servicio municipal)\b/.test(hay)) return out("Ayuntamiento","Ayuntamiento");
    if(/\b(tienda de ropa|moda|boutique|ropa|calzado|zapatos)\b/.test(hay)) return out("Comercio","Tienda de ropa");
    if(/\b(mercado municipal|mercado central|mercado de|mercat)\b/.test(hay)) return out("Comercio","Mercado");
    if(/\b(restaurante|cafeteria|cafe|bar|horchateria|heladeria|panaderia|almuerzo|esmorzar|menu del dia)\b/.test(hay)) return out("Gastronomía",/cafeteria|cafe/.test(hay)?"Cafetería":/\bbar\b/.test(hay)?"Bar":"Restaurante");
    if(/\b(tienda|comercio|supermercado|libreria|farmacia|centro comercial)\b/.test(hay)) return out("Comercio","Tienda");
    if(/\b(parque|playa|jardin|polideportivo|piscina|zoo|feria|expojove)\b/.test(hay)) return out("Ocio",/playa/.test(hay)?"Playa":/parque|jardin/.test(hay)?"Parque":"Ocio");
    if(/\b(campus|universitat|universidad|upv)\b/.test(hay)) return out("Cultura","Campus");
    if(/\b(plaza|barrio|vecinal|participacion)\b/.test(hay)) return out("Ayuntamiento","Plaza / barrio");
    return out(fallback, fallback==="Ocio"?"Plan":"Lugar", "baja");
  }
  function categoryOf(raw, fallback="Ocio"){ return classify(raw,fallback).category; }

  function declaredFunctions(raw){
    let f = arr(raw.functions).concat(arr(raw.funciones)).map(x=>slug(x));
    if(raw.config && typeof raw.config === "object"){
      Object.entries(raw.config).forEach(([k,v])=>{ if(v) f.push(slug(k)); });
    }
    const map = {
      info:"informacion",informacion:"informacion",escaparate:"informacion",
      agenda:"agenda",plan:"agenda",evento:"agenda",
      aviso:"avisos",avisos:"avisos",incidencia:"avisos",
      muro:"muro",chat:"muro",
      pregunta:"pregunta",voz:"pregunta",vota:"pregunta",votacion:"pregunta",
      gana:"gana",promo:"gana",reto:"gana",checkin:"gana",ruleta:"gana",sello:"gana",
      reserva:"reserva",turno:"reserva",acceso:"reserva",pago:"reserva",
      ruta:"ruta",check:"check",presencia:"check",esperando:"check"
    };
    return [...new Set(f.map(x=>map[x]).filter(Boolean))];
  }

  function normalize(raw, source, center){
    const tags = raw.t && typeof raw.t === "object" ? raw.t : (raw.tags || {});
    const lat = num(raw.lat, raw.la, raw.latitude, raw.center?.lat, raw.location?.lat);
    const lng = num(raw.lng, raw.lo, raw.lon, raw.longitude, raw.center?.lng, raw.center?.lon, raw.location?.lng, raw.location?.lon);
    const name = text(raw.name, raw.title, raw.titulo, raw.n, tags.name, raw.nombre);
    if(!name) return null;
    const date = parseDate(raw.start_at || raw.starts_at || raw.start || raw.inicio || raw.fecha || raw.date || raw.ts);
    const functions = declaredFunctions(raw);
    const classified = classify({...raw,...tags,name}, source==="event"||source==="agenda" ? "Ocio" : "Ocio");
    const category = classified.category;
    const layers = new Set(["ahora","quiero"]);
    const notes = [];

    if(source==="event" || source==="agenda"){
      if(!functions.includes("agenda")) functions.push("agenda");
    }
    if(source==="site"||source==="osm"){
      if(!functions.includes("informacion")) functions.push("informacion");
      if(category==="Transporte" && !functions.includes("check")) functions.push("check");
    }
    if(source==="area"){
      if(!functions.length && text(raw.description,raw.descripcion,raw.desc)){
        functions.push("informacion");
        notes.push("Participación por activar");
      }
      if(!functions.includes("check")) functions.push("check");
    }
    if(source==="proposal"){
      if(!functions.includes("pregunta")) functions.push("pregunta");
      notes.push("Propuesta en revisión");
    }
    if(source==="route"){
      if(!functions.includes("ruta")) functions.push("ruta");
      if(!functions.includes("gana")) functions.push("gana");
    }
    if(functions.includes("gana")) layers.add("gana");
    if(functions.some(f=>["muro","pregunta","avisos","check"].includes(f))) layers.add("participa");

    const dist = distance(center[0],center[1],lat,lng);
    const hoursTo = date ? (date.getTime()-Date.now())/36e5 : null;
    let score = 0;
    if(dist!==null) score += Math.max(0, 5000-dist)/100;
    if(hoursTo!==null && hoursTo>=-2 && hoursTo<72) score += 80-Math.abs(hoursTo);
    score += functions.length*4;
    if(source==="area") score += 18;
    if(source==="event"||source==="agenda") score += 14;

    return {
      id: String(raw.id || raw._id || `${source}-${slug(name)}-${lat?.toFixed?.(4)||""}-${lng?.toFixed?.(4)||""}`),
      source, name, lat, lng, category, functions:[...new Set(functions)], layers:[...layers], notes,
      description: text(raw.description,raw.descripcion,raw.desc,raw.resumen,raw.summary,tags.description),
      place: text(raw.place,raw.lugar,raw.address,raw.direccion,tags["addr:street"]),
      date, dateLabel: fmtDate(date), distance: dist, distanceLabel: fmtDistance(dist),
      radius_m: num(raw.radius_m,raw.radius,raw.radio) || 150,
      url: text(raw.url,raw.link,raw.web,tags.website),
      opening: text(raw.opening_hours,tags.opening_hours),
      promo: text(raw.promo,raw.promotion,raw.oferta,raw.offer),
      freshAt: (parseDate(raw.updated_at||raw.fresh_at||raw.last_check_at||raw.checked_at)||{}).getTime?.() || null,
      freshLabel: text(raw.status_label,raw.estado),
      sourceLabel: source==="osm" ? "OpenStreetMap" : source==="area" ? "Área CitizenVoice" : source==="event"||source==="agenda" ? "Agenda" : "CitizenVoice",
      kindLabel: classified.kindLabel,
      classificationConfidence: classified.confidence,
      free: (()=>{const h=slug([raw.price,raw.precio,raw.description,raw.desc,raw.title,raw.name,tags.fee].filter(Boolean).join(" "));return /gratis|entrada-libre|free|0-eur|fee-no/.test(h)||["Parque","Parque infantil","Playa","Plaza / barrio","Biblioteca"].includes(classified.kindLabel)})(),
      audience: (()=>{const h=slug([raw.audience,raw.publico,raw.description,raw.desc,raw.title,raw.name,tags.amenity,tags.leisure,tags.tourism,tags.shop].filter(Boolean).join(" "));const a=[];
        if(/nino|familia|infantil|peques|children|family|playground|parque|playa|zoo|museo|biblioteca|feria/.test(h)||["Parque","Parque infantil","Playa","Museo","Biblioteca"].includes(classified.kindLabel))a.push("Familia");
        if(/joven|juvenil|youth|estudiante|campus|universidad|cafe|cine|deporte|concierto|mercado|tienda/.test(h)||["Cultura","Ocio","Comercio","Gastronomía"].includes(category))a.push("Jóvenes");
        if(!/playground|parque-infantil|infantil/.test(h))a.push("Adultos");
        return [...new Set(a)]})(),
      score
    };
  }

  async function loadNearby(center, city=cfg.city){
    const [lat,lng] = center;
    const calls = [
      ["area", CV_API.areas(lat,lng,cfg.radiusKm||5), ["areas","items","results","data"]],
      ["event", CV_API.events(city,lat,lng), ["events","items","results","data"]],
      ["site", CV_API.sites(lat,lng,5), ["els","sites","items","results","data"]],
      ["event", CV_API.publicEvents(lat,lng,15), ["events","items","results","data"]],
      ["agenda", CV_API.agenda(city), ["events","agenda","items","results","data"]],
      ["proposal", CV_API.proposals(lat,lng,5), ["props","proposals","items","results","data"]],
      ["route", CV_API.routes(), ["routes","items","results","data"]]
    ];
    const settled = await Promise.allSettled(calls.map(c=>c[1]));
    let items = [], sourcesOk = 0;
    settled.forEach((res,i)=>{
      if(res.status!=="fulfilled") return;
      sourcesOk++;
      const [source,,keys] = calls[i];
      firstArray(res.value,keys).forEach(raw=>{
        const item = normalize(raw,source,center);
        if(item) items.push(item);
      });
    });

    // Fallbacks elegantes solo si la zona viene pobre; no bloquean la pantalla.
    if(items.length < 6){
      const extra = await Promise.allSettled([
        CV_API.near({lat,lng}), CV_API.searchNear({lat,lng}), CV_API.ratings({lat,lng})
      ]);
      extra.forEach(res=>{
        if(res.status!=="fulfilled") return;
        firstArray(res.value,["items","results","places","sites","data"]).forEach(raw=>{
          const item = normalize(raw,"site",center);
          if(item) items.push(item);
        });
      });
    }

    const seen = new Map();
    items.forEach(item=>{
      const key = item.lat&&item.lng ? `${slug(item.name)}|${item.lat.toFixed(3)}|${item.lng.toFixed(3)}` : item.id;
      const prev = seen.get(key);
      if(!prev || item.score > prev.score) seen.set(key,item);
      else if(prev) prev.functions=[...new Set([...prev.functions,...item.functions])];
    });
    items = [...seen.values()].sort((a,b)=>b.score-a.score || (a.distance??1e9)-(b.distance??1e9));

    let coverage = null;
    try{ coverage = await CV_API.coverage(lat,lng,cfg.radiusKm||5); }catch(e){}
    return {items, sourcesOk, coverage};
  }

  const cacheKey=(center)=>"cv_cache_"+center[0].toFixed(3)+"_"+center[1].toFixed(3);
  function getCached(center){try{const j=JSON.parse(localStorage.getItem(cacheKey(center))||"null");if(!j||Date.now()-j.at>(cfg.cacheTtlMs||43200000))return null;j.items.forEach(i=>{if(i.date)i.date=new Date(i.date)});return j}catch(e){return null}}
  function saveCached(center,items){try{localStorage.setItem(cacheKey(center),JSON.stringify({at:Date.now(),items:items.slice(0,120)}))}catch(e){}}
  const OSM_QUERY={
    "Gastronomía":'nwr["amenity"~"restaurant|cafe|bar|fast_food|ice_cream|bakery"](around:RADIUS,LAT,LNG);',
    "Ocio":'nwr["leisure"~"park|playground|sports_centre|fitness_centre"](around:RADIUS,LAT,LNG);nwr["amenity"~"cinema|theatre"](around:RADIUS,LAT,LNG);',
    "Transporte":'nwr["highway"="bus_stop"](around:RADIUS,LAT,LNG);nwr["public_transport"~"station|stop_position|platform"](around:RADIUS,LAT,LNG);nwr["railway"~"station|tram_stop"](around:RADIUS,LAT,LNG);',
    "Comercio":'nwr["shop"](around:RADIUS,LAT,LNG);',
    "Cultura":'nwr["amenity"~"library|theatre|arts_centre"](around:RADIUS,LAT,LNG);nwr["tourism"~"museum|gallery|attraction"](around:RADIUS,LAT,LNG);',
    "Ayuntamiento":'nwr["amenity"~"townhall|community_centre|public_building"](around:RADIUS,LAT,LNG);nwr["office"="government"](around:RADIUS,LAT,LNG);'
  };
  async function loadOsm(center,category){
    const q=OSM_QUERY[category]; if(!q) return [];
    const cacheK="cv_osm_"+category+"_"+center[0].toFixed(3)+"_"+center[1].toFixed(3);
    try{const c=JSON.parse(localStorage.getItem(cacheK)||"null");if(c&&Date.now()-c.at<6*3600000){c.items.forEach(i=>{if(i.date)i.date=new Date(i.date)});return c.items}}catch(e){}
    const query="[out:json][timeout:12];("+q.replaceAll("RADIUS",cfg.osmRadiusMeters||1400).replaceAll("LAT",center[0]).replaceAll("LNG",center[1])+");out center tags 90;";
    const j=await CV_API.overpass(query);
    const items=(j.elements||[]).map(el=>{
      const tags=el.tags||{}; if(!tags.name) return null;
      return normalize({id:"osm-"+el.type+"-"+el.id,name:tags.name,lat:el.lat||el.center?.lat,lng:el.lon||el.center?.lon,tags,description:[tags.cuisine,tags.amenity,tags.shop,tags.leisure,tags.tourism].filter(Boolean).join(" · "),opening_hours:tags.opening_hours,url:tags.website||tags["contact:website"]},"osm",center);
    }).filter(Boolean).sort((a,b)=>(a.distance??1e9)-(b.distance??1e9)).slice(0,80);
    try{localStorage.setItem(cacheK,JSON.stringify({at:Date.now(),items}))}catch(e){}
    return items;
  }
  window.CV_DATA = {loadNearby, loadOsm, getCached, saveCached, normalize, classify, fmtDistance, slug};
})();
