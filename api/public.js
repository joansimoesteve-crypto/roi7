// GET /api/public · datos públicos que ve quien vota.
//   ?pulse=<id>  la pregunta puntual (si está activa)      ?n=<nombre>  las últimas novedades publicadas para ese servicio
const db = require('./_db');
module.exports = async (req, res) => {
  if (db.cors(req, res)) return;
  if (!db.ok()) return res.status(503).json({ ok: false });
  if (db.limited(req, 60)) return res.status(429).json({ ok: false });
  const { pulse, n, places, sitemap, c, l, hub } = req.query || {};
  try {
    if (req.query && req.query.plan) return plan(req, res);
    if (sitemap || c || hub) return seo(req, res, { sitemap, c, l, hub }); // SEO: /sitemap-dinamico.xml y /mapa/<municipio>[/<lugar>]
    if (places) { // lugares, iniciativas y rutas de las organizaciones (para /mapa)
      const base = 'id,org_id,name,kind,description,lat,lng,radius_m';
      let pl = null;
      for (const cols of [`${base},shape,info,cta_label,cta_url,hitos,starts_on,ends_on,organizations(name)`, `${base},shape,info,cta_label,cta_url,hitos,organizations(name)`, `${base},shape,info,cta_label,cta_url,hitos`, `${base},shape,info,cta_label,cta_url`, `${base},shape,info`, base]) {
        pl = await db.select(`places?select=${cols}&active=eq.true&limit=500`); if (Array.isArray(pl)) break;
      }
      pl = (Array.isArray(pl) ? pl : []).map(p => { const o = p.organizations; delete p.organizations; delete p.org_id; if (o && o.name) p.org = o.name; return p });
      let rt = await db.select('routes?select=id,name,description,reward,place_ids&active=eq.true&limit=100');
      res.setHeader('Cache-Control', 's-maxage=60'); return res.status(200).json({ ok: true, places: pl, routes: Array.isArray(rt) ? rt : [] });
    }
    if (pulse) {
      if (!/^[0-9a-f-]{32,40}$/i.test(String(pulse))) return res.status(400).json({ ok: false });
      const p = (await db.select('pulses?select=question,subject,type,location,active,closes_at&id=eq.' + pulse + '&limit=1'))[0];
      if (!p || !p.active || (p.closes_at && Date.parse(p.closes_at) < Date.now())) return res.status(404).json({ ok: false });
      res.setHeader('Cache-Control', 's-maxage=30'); return res.status(200).json({ ok: true, question: p.question, subject: p.subject, type: p.type, location: p.location });
    }
    const name = db.clip(n, 160); if (!name) return res.status(400).json({ ok: false });
    const qn = '"' + name.replace(/[\\"]/g, '\\$&') + '"';
    const updQ = cols => db.select(`org_updates?select=${cols}&published=eq.true&target=eq.` + encodeURIComponent(name) + '&order=created_at.desc&limit=3');
    const placeQ = async () => { const q = c => db.select(`places?select=${c}&active=eq.true&name=eq.${encodeURIComponent(name)}&limit=1`); let r = await q('info,cta_label,cta_url,hitos'); if (!Array.isArray(r)) r = await q('info,cta_label,cta_url'); if (!Array.isArray(r)) r = await q('info'); return Array.isArray(r) && r[0] ? r[0] : null };
    const [u0, rs, pls, plc] = await Promise.all([
      updQ('title,body,created_at,status'),
      db.select('ratings?select=rating&type=neq.person&or=' + encodeURIComponent(`(subject.eq.${qn},site.eq.${qn})`) + '&created_at=gte.' + new Date(Date.now() - 864e5).toISOString() + '&limit=2000'),
      db.select('pulses?select=id,question&active=eq.true&subject=eq.' + encodeURIComponent(name) + '&order=created_at.desc&limit=1'),
      placeQ()
    ]);
    const u = Array.isArray(u0) ? u0 : await updQ('title,body,created_at');
    // «Hoy han valorado N personas»: solo se enseña a partir de 3 votos, para no señalar a nadie
    const today = Array.isArray(rs) && rs.length >= 3 ? { n: rs.length, avg: Math.round(rs.reduce((s, r) => s + r.rating, 0) / rs.length * 10) / 10 } : null;
    res.setHeader('Cache-Control', 's-maxage=60'); res.status(200).json({ ok: true, updates: Array.isArray(u) ? u : [], today, pulse: Array.isArray(pls) && pls[0] ? pls[0] : null, place: plc });
  } catch (e) { res.status(500).json({ ok: false }) }
};

// ---- SEO hiperlocal: páginas indexables por municipio y lugar (datos reales; sin valoraciones inventadas) ----
const SITE = 'https://www.citizenvoice.es';
const CITIES = [['valencia', 'València', 39.4699, -0.3763, 9], ['el-real-de-gandia', 'El Real de Gandia', 38.9472, -0.1906, 3], ['gandia', 'Gandia', 38.9680, -0.1850, 6], ['picassent', 'Picassent', 39.3625, -0.4619, 4], ['ayora', 'Ayora', 39.0592, -1.0589, 5], ['cofrentes', 'Cofrentes', 39.2306, -1.0642, 4], ['torrent', 'Torrent', 39.4370, -0.4650, 4], ['paterna', 'Paterna', 39.5028, -0.4403, 4], ['sagunto', 'Sagunt', 39.6800, -0.2780, 5], ['alzira', 'Alzira', 39.1510, -0.4350, 4], ['xativa', 'Xàtiva', 38.9904, -0.5200, 4], ['sueca', 'Sueca', 39.2020, -0.3100, 4], ['cullera', 'Cullera', 39.1650, -0.2510, 4], ['oliva', 'Oliva', 38.9190, -0.1210, 4], ['mislata', 'Mislata', 39.4750, -0.4180, 2], ['burjassot', 'Burjassot', 39.5090, -0.4120, 2], ['manises', 'Manises', 39.4900, -0.4590, 3], ['castello-de-la-plana', 'Castelló de la Plana', 39.9864, -0.0513, 6], ['alicante', 'Alicante', 38.3452, -0.4810, 7], ['elche', 'Elche', 38.2669, -0.6983, 7], ['benidorm', 'Benidorm', 38.5390, -0.1310, 4]];
const NAMES = Object.fromEntries(CITIES.map(x => [x[0], x[1]]));
const slug = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 70);
const esc = t => String(t == null ? '' : t).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
const km = (a, b, c, d) => { const R = 6371, r = Math.PI / 180, x = (c - a) * r, y = (d - b) * r, h = Math.sin(x / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin(y / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
async function seo(req, res, { sitemap, c, l, hub }) {
  const pl0 = await db.select('places?select=name,description,lat,lng,kind,org_id&active=eq.true&limit=500'), pl = (Array.isArray(pl0) ? pl0 : []).filter(p => p.lat != null && p.lng != null);
  const cityOf = p => CITIES.map(x => ({ x, d: km(x[2], x[3], p.lat, p.lng) })).filter(z => z.d <= z.x[4]).sort((a, b) => a.d - b.d)[0];
  if (sitemap) {
    const u = [SITE + '/', SITE + '/mapa', SITE + '/municipios', SITE + '/planes', SITE + '/participacion-ciudadana', SITE + '/empresas'];
    CITIES.forEach(x => { if (pl.some(p => km(x[2], x[3], p.lat, p.lng) <= x[4])) u.push(SITE + '/mapa/' + x[0]); });
    pl.forEach(p => { const z = cityOf(p); if (z) u.push(SITE + '/mapa/' + z.x[0] + '/' + slug(p.name)); });
    res.setHeader('Content-Type', 'application/xml; charset=utf-8'); res.setHeader('Cache-Control', 's-maxage=3600');
    return res.status(200).send('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + [...new Set(u)].map(x => '<url><loc>' + esc(x) + '</loc><lastmod>' + new Date().toISOString().slice(0, 10) + '</lastmod></url>').join('\n') + '\n</urlset>');
  }
  if (hub) {
    const act = CITIES.filter(x => pl.some(p => km(x[2], x[3], p.lat, p.lng) <= x[4]));
    const t = 'Opiniones por municipio: servicios, lugares y proyectos | CitizenVoice', d = 'Elige tu municipio y mira qué opina la gente de sus lugares, rutas y proyectos. Vota en 10 segundos, sin registro.';
    const ld = { '@context': 'https://schema.org', '@type': 'CollectionPage', name: t, url: SITE + '/municipios', hasPart: act.map(x => ({ '@type': 'WebPage', name: x[1], url: SITE + '/mapa/' + x[0] })) };
    res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');
    return res.status(200).send(`<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(t)}</title><meta name="description" content="${esc(d)}"><link rel="canonical" href="${SITE}/municipios"><meta property="og:title" content="${esc(t)}"><meta property="og:description" content="${esc(d)}"><meta property="og:image" content="${SITE}/og.png"><link rel="icon" href="/favicon.png"><script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script><style>body{margin:0;background:#faf6ea;color:#26331f;font:17px/1.5 system-ui,sans-serif}main{max-width:640px;margin:0 auto;padding:20px 16px 60px}a{color:#0b6e44}h1{font-size:28px;line-height:1.2}ul{padding:0;list-style:none;display:grid;grid-template-columns:1fr 1fr;gap:8px}li a{display:block;background:#fff;border-radius:14px;padding:12px 14px;text-decoration:none;font-weight:700;box-shadow:0 2px 10px rgba(0,0,0,.06)}.b{display:block;text-align:center;background:#139556;color:#fff;border-radius:16px;padding:15px;font-weight:800;text-decoration:none;margin:18px 0}</style></head><body><main><p><a href="/">CitizenVoice</a> › Municipios</p><h1>Qué opina la gente en tu municipio</h1><p>Elige un municipio para ver sus lugares, rutas y proyectos, y cuéntanos cómo te sientes en 10 segundos, sin registro.</p><ul>${act.map(x => `<li><a href="/mapa/${x[0]}">${esc(x[1])}</a></li>`).join('')}</ul><a class="b" href="/mapa?near=1">Abrir el mapa cerca de mí</a></main></body></html>`);
  }
  const city = CITIES.find(x => x[0] === slug(c));
  if (!city) { res.setHeader('Content-Type', 'text/html; charset=utf-8'); return res.status(404).send('<!doctype html><meta charset="utf-8"><title>No encontrado</title><p style="font:18px system-ui;padding:40px">No tenemos ese municipio todavía. <a href="/mapa">Abrir el mapa</a></p>'); }
  const inCity = pl.filter(p => km(city[2], city[3], p.lat, p.lng) <= city[4]);
  let place = null; if (l) { place = inCity.find(p => slug(p.name) === slug(l)); if (!place) { res.setHeader('Content-Type', 'text/html; charset=utf-8'); return res.status(404).send('<!doctype html><meta charset="utf-8"><title>No encontrado</title><p style="font:18px system-ui;padding:40px">No encontramos ese lugar. <a href="/mapa/' + city[0] + '">Ver ' + esc(city[1]) + '</a></p>'); } }
  // valoraciones reales de la zona (solo se enseña la media a partir de 3 votos, para no señalar a nadie)
  const since = encodeURIComponent(new Date(Date.now() - 90 * 864e5).toISOString()), cen = place ? [place.lat, place.lng, 0.3] : [city[2], city[3], city[4]];
  const dl = cen[2] / 111, dn = dl / Math.max(0.2, Math.cos(cen[0] * Math.PI / 180));
  const rs0 = await db.select(`ratings?select=rating,feeling&type=neq.person&created_at=gte.${since}&lat=gte.${cen[0] - dl}&lat=lte.${cen[0] + dl}&lng=gte.${cen[1] - dn}&lng=lte.${cen[1] + dn}&limit=2000`), rs = Array.isArray(rs0) ? rs0 : [];
  const avg = rs.length >= 3 ? (rs.reduce((a, r) => a + r.rating, 0) / rs.length).toFixed(1).replace('.', ',') : null;
  const fe = {}; rs.forEach(r => { if (r.feeling) fe[r.feeling] = (fe[r.feeling] || 0) + 1; }); const top = rs.length >= 3 ? Object.entries(fe).sort((a, b) => b[1] - a[1]).slice(0, 3).map(x => x[0]) : [];
  const name = place ? place.name : city[1], title = place ? `Opiniones sobre ${place.name}${slug(place.name).includes(city[0]) ? '' : ' en ' + city[1]} | CitizenVoice` : `Opiniones y estado de servicios, obras y lugares en ${city[1]} | CitizenVoice`;
  const desc = place ? `Qué opina la gente de ${place.name} (${city[1]}). Vota en 10 segundos, sin registro.` : `Qué opina la gente en ${city[1]}: lugares, rutas, trámites y proyectos. Vota en 10 segundos, sin registro.`;
  const canon = SITE + '/mapa/' + city[0] + (place ? '/' + slug(place.name) : ''), thin = !place && !inCity.length && rs.length < 3;
  const rel = CITIES.filter(x => x !== city && pl.some(p => km(x[2], x[3], p.lat, p.lng) <= x[4])).map(x => ({ x, d: km(city[2], city[3], x[2], x[3]) })).sort((a, b) => a.d - b.d).slice(0, 6).map(z => z.x);
  const list = place ? [] : inCity.slice(0, 40);
  const mapUrl = '/mapa?lat=' + cen[0].toFixed(4) + '&lng=' + cen[1].toFixed(4) + '&near=1', vUrl = place ? '/v?t=place&n=' + encodeURIComponent(place.name) + '&s=seo' : mapUrl;
  const ld = place ? { '@context': 'https://schema.org', '@type': 'Place', name: place.name, description: place.description || undefined, geo: { '@type': 'GeoCoordinates', latitude: place.lat, longitude: place.lng }, url: canon } : { '@context': 'https://schema.org', '@type': 'WebPage', name: title, url: canon, about: { '@type': 'City', name: city[1] } };
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><meta name="description" content="${esc(desc)}"><link rel="canonical" href="${esc(canon)}">${thin ? '<meta name="robots" content="noindex,follow">' : '<meta name="robots" content="index,follow,max-image-preview:large">'}<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:image" content="${SITE}/og.png"><meta property="og:type" content="website"><link rel="icon" href="/favicon.png"><script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>
<style>body{margin:0;background:#faf6ea;color:#26331f;font:17px/1.5 system-ui,sans-serif}main{max-width:640px;margin:0 auto;padding:20px 16px 60px}a{color:#0b6e44}h1{font-size:28px;line-height:1.2;margin:.4em 0}.b{display:block;text-align:center;background:#139556;color:#fff;border-radius:16px;padding:15px;font-weight:800;text-decoration:none;margin:18px 0}.c{background:#fff;border-radius:18px;padding:14px 16px;margin:12px 0;box-shadow:0 2px 10px rgba(0,0,0,.06)}ul{padding:0;list-style:none}li{padding:9px 0;border-bottom:1px solid #eee}small{color:#667}</style></head><body><main>
<p><a href="/">CitizenVoice</a> › <a href="/mapa/${city[0]}">${esc(city[1])}</a>${place ? ' › ' + esc(place.name) : ''}</p>
<h1>${place ? 'Opiniones sobre ' + esc(place.name) : 'Qué opina la gente en ' + esc(city[1])}</h1>
${place && place.description ? '<p>' + esc(place.description) + '</p>' : ''}
<div class="c">${avg ? `<b>Ánimo medio ${avg} de 5</b> · ${rs.length} valoraciones en los últimos 90 días${top.length ? '<br>Lo que más se siente: ' + top.map(esc).join(', ') : ''}` : `<b>Aún hay pocas valoraciones.</b><br>Se muestra el resultado a partir de 3 opiniones, para proteger a quien opina. Sé de las primeras personas.`}</div>
<a class="b" href="${esc(vUrl)}">Opinar en 10 segundos</a><p><a href="${esc(mapUrl)}">Ver el mapa de ${esc(name)} →</a></p>
${list.length ? '<h2>Lugares y proyectos</h2><ul>' + list.map(p => `<li><a href="/mapa/${city[0]}/${slug(p.name)}">${esc(p.name)}</a>${p.description ? '<br><small>' + esc(String(p.description).slice(0, 110)) + '</small>' : ''}</li>`).join('') + '</ul>' : ''}
${rel.length ? '<h2>Otros municipios</h2><p>' + rel.map(x => `<a href="/mapa/${x[0]}">${esc(x[1])}</a>`).join(' · ') + ' · <a href="/municipios">Todos</a></p>' : '<p><a href="/municipios">Todos los municipios</a></p>'}
<p><small>Opiniones anónimas de personas que han estado allí. CitizenVoice no es un canal oficial del ayuntamiento.</small></p></main></body></html>`;
  res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.setHeader('Cache-Control', 's-maxage=1800, stale-while-revalidate=86400');
  return res.status(200).send(html);
}


// ---- Planes con niños: agenda (Gemini + búsqueda de Google, cacheada por zona en el CDN) y plan por chat ----
async function gem(body) { const r = await gemx(body); return r.j || null; }
const gtext = j => ((((j || {}).candidates || [])[0] || {}).content || {}).parts ? j.candidates[0].content.parts.map(p => p.text || '').join('') : '';
const jparse = (t, re) => { try { const m = String(t).match(re); return m ? JSON.parse(m[0]) : null; } catch (e) { return null; } };
const sbU = () => String(process.env.SUPABASE_URL || '').replace(/\/+$/, ''), sbK = () => process.env.SUPABASE_SERVICE_KEY;
async function sb(method, path, body, prefer) {
  const r = await fetch(sbU() + '/rest/v1/' + path, { method, headers: { apikey: sbK(), Authorization: 'Bearer ' + sbK(), 'Content-Type': 'application/json', Prefer: prefer || 'return=representation' }, body: body ? JSON.stringify(body) : undefined });
  let j = null; try { j = await r.json(); } catch (e) { /* sin cuerpo */ }
  return { ok: r.ok, j };
}
const kmd = (a, b, c, d) => { const t = x => x * Math.PI / 180, h = Math.sin(t(c - a) / 2) ** 2 + Math.cos(t(a)) * Math.cos(t(c)) * Math.sin(t(d - b) / 2) ** 2; return 12742 * Math.asin(Math.sqrt(h)); };
const pubUrl = u => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) && !/^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[)/i.test(x.hostname) && x.hostname.includes('.'); } catch (e) { return false; } };
// Lee los eventos con marcado schema.org/Event (JSON-LD) de una página pública: fechas reales, no inventadas.
async function pageEvents(u) {
  if (!pubUrl(u)) return null;
  try {
    const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), 4500);
    const r = await fetch(u, { signal: ctl.signal, redirect: 'follow', headers: { 'User-Agent': 'CitizenVoiceBot/1.0 (+https://www.citizenvoice.es)', Accept: 'text/html' } });
    clearTimeout(tm); if (!r.ok) return null;
    const html = (await r.text()).slice(0, 700000), out = [];
    const walk = o => { if (!o || typeof o !== 'object') return; if (Array.isArray(o)) return o.forEach(walk); const t = [].concat(o['@type'] || []).join(' '); if (/Event\b/.test(t) && o.startDate) out.push(o); if (o['@graph']) walk(o['@graph']); if (o.itemListElement) walk(o.itemListElement); if (o.item) walk(o.item); };
    for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) { try { walk(JSON.parse(m[1].trim())); } catch (e) { /* JSON-LD roto */ } }
    return out.slice(0, 40).map(o => { const l = Array.isArray(o.location) ? o.location[0] : o.location || {}, g = l.geo || {}; return { titulo: String(o.name || '').slice(0, 140), ts: Date.parse(o.startDate), fin: Date.parse(o.endDate || ''), lugar: String(l.name || (l.address && l.address.addressLocality) || '').slice(0, 100), la: +g.latitude || null, lo: +g.longitude || null, url: typeof o.url === 'string' && pubUrl(o.url) ? o.url : u }; }).filter(e => e.titulo && isFinite(e.ts));
  } catch (e) { return null; }
}
// Agenda abierta de Madrid (datos.madrid.es). Otras ciudades se añaden aquí cuando publican un JSON abierto.
async function openData(lat, lng) {
  const out = [];
  if (kmd(lat, lng, 40.4168, -3.7038) < 45) {
    try {
      const r = await fetch('https://datos.madrid.es/egob/catalogo/206974-0-agenda-eventos-culturales-100.json', { headers: { Accept: 'application/json' } });
      if (r.ok) { const j = await r.json(); (j['@graph'] || []).forEach(e => { const ts = Date.parse(e.dtstart); if (!isFinite(ts) || ts < Date.now() - 36e5 || ts > Date.now() + 10 * 864e5) return; const tx = (e.title || '') + ' ' + (e.description || '') + ' ' + (e.audience || ''); if (!/ni[ñn]o|infantil|familia|cuent|taller|peque/i.test(tx)) return; const l = e.location || {}; out.push({ titulo: String(e.title || '').slice(0, 140), ts, fin: Date.parse(e.dtend || ''), lugar: String(e['event-location'] || '').slice(0, 100), la: +l.latitude || null, lo: +l.longitude || null, url: e.link, src: 'datos.madrid.es', ver: true }); }); }
    } catch (e) { /* sin datos abiertos ahora */ }
  }
  return out;
}
async function plan(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const q = req.query, T = (v, n) => String(v || '').replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, n);
  if (q.plan === 'events') { // actividades que publican organizaciones en su panel
    const la = +q.lat, lo = +q.lng, r = Math.min(60, Math.max(1, +q.r || 10));
    if (!isFinite(la) || !isFinite(lo)) return res.status(400).json({ ok: false });
    const x = await sb('GET', 'kids_events?select=id,org_id,title,description,place_name,lat,lng,starts_at,ends_at,url,ages,price&active=eq.true&starts_at=gte.' + new Date(Date.now() - 2 * 36e5).toISOString() + '&order=starts_at.asc&limit=300');
    const rows = Array.isArray(x.j) ? x.j.filter(e => e.lat != null && kmd(la, lo, e.lat, e.lng) <= r) : [];
    const names = {}; if (rows.length) { const o = await sb('GET', 'organizations?select=id,name&id=in.(' + [...new Set(rows.map(e => e.org_id))].filter(i => /^[0-9a-f-]{8,40}$/i.test(i)).join(',') + ')'); (Array.isArray(o.j) ? o.j : []).forEach(z => { names[z.id] = z.name; }); }
    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
    return res.status(200).json({ ok: true, events: rows.slice(0, 60).map(e => ({ titulo: e.title, fecha: '', ts: Date.parse(e.starts_at), fin: Date.parse(e.ends_at || ''), lugar: e.place_name || '', la: e.lat, lo: e.lng, url: e.url || '', ages: e.ages || '', price: e.price || '', desc: e.description || '', org: names[e.org_id] || '', src: 'org', ver: true })) });
  }
  if (q.plan === 'reports') { // sitios que varias personas han marcado como «ya no está así»
    const la = +q.lat, lo = +q.lng; if (!isFinite(la) || !isFinite(lo)) return res.status(400).json({ ok: false });
    const x = await sb('GET', 'kids_reports?select=name,lat,lng&created_at=gte.' + new Date(Date.now() - 60 * 864e5).toISOString() + '&limit=2000');
    const C = {}; (Array.isArray(x.j) ? x.j : []).forEach(r => { if (r.lat != null && kmd(la, lo, r.lat, r.lng) <= 30) C[r.name] = (C[r.name] || 0) + 1; });
    res.setHeader('Cache-Control', 's-maxage=120');
    return res.status(200).json({ ok: true, dudosos: Object.keys(C).filter(k => C[k] >= 3) });
  }
  if (q.plan === 'report' && req.method === 'POST') {
    if (db.limited(req, 6)) return res.status(429).json({ ok: false });
    let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b) } catch (e) { b = {} } }
    const name = T(b && b.name, 120), la = +b.lat, lo = +b.lng; if (!name || !isFinite(la) || !isFinite(lo)) return res.status(400).json({ ok: false });
    const x = await sb('POST', 'kids_reports', { name, lat: la, lng: lo, kind: T(b.kind, 20) || 'cerrado' });
    return res.status(x.ok ? 200 : 500).json({ ok: x.ok });
  }
  if (q.plan === 'publish' && req.method === 'POST') { // panel de organizaciones: publicar/listar/borrar actividades para familias
    const a = await require('./_org').auth(req); if (!a.org) return res.status(a.status || 401).json({ ok: false, error: a.error });
    let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b) } catch (e) { b = {} } } b = b || {};
    const oid = String(a.org.id);
    if (b.a === 'list') { const x = await sb('GET', 'kids_events?select=id,title,place_name,starts_at,ages,price&org_id=eq.' + encodeURIComponent(oid) + '&active=eq.true&order=starts_at.asc&limit=100'); return res.status(200).json({ ok: true, events: Array.isArray(x.j) ? x.j : [] }); }
    if (b.a === 'del') { if (!/^[0-9a-f-]{32,40}$/i.test(String(b.id))) return res.status(400).json({ ok: false }); const x = await sb('PATCH', 'kids_events?id=eq.' + b.id + '&org_id=eq.' + encodeURIComponent(oid), { active: false }); return res.status(x.ok ? 200 : 500).json({ ok: x.ok }); }
    if (b.a === 'srclist') { const x = await sb('GET', 'kids_sources?select=id,url&org_id=eq.' + encodeURIComponent(oid) + '&active=eq.true&limit=20'); return res.status(200).json({ ok: true, sources: Array.isArray(x.j) ? x.j : [] }); }
    if (b.a === 'srcdel') { if (!/^[0-9a-f-]{32,40}$/i.test(String(b.id))) return res.status(400).json({ ok: false }); const x = await sb('PATCH', 'kids_sources?id=eq.' + b.id + '&org_id=eq.' + encodeURIComponent(oid), { active: false }); return res.status(x.ok ? 200 : 500).json({ ok: x.ok }); }
    if (b.a === 'srcadd') { const url = T(b.url, 300), la = +b.lat, lo = +b.lng; if (!pubUrl(url) || !isFinite(la) || !isFinite(lo)) return res.status(400).json({ ok: false, error: 'enlace o lugar no válidos' }); const x = await sb('POST', 'kids_sources', { org_id: oid, url, lat: la, lng: lo }); return res.status(x.ok ? 200 : 500).json({ ok: x.ok }); }
    if (b.a === 'add') {
      const e = b.ev || {}, ts = Date.parse(e.starts_at), la = +e.lat, lo = +e.lng, title = T(e.title, 120);
      if (!title || !isFinite(ts) || !isFinite(la) || !isFinite(lo)) return res.status(400).json({ ok: false, error: 'faltan título, fecha o lugar' });
      const url = T(e.url, 300);
      const x = await sb('POST', 'kids_events', { org_id: oid, title, description: T(e.description, 400), place_name: T(e.place_name, 120), lat: la, lng: lo, starts_at: new Date(ts).toISOString(), ends_at: isFinite(Date.parse(e.ends_at)) ? new Date(Date.parse(e.ends_at)).toISOString() : null, url: pubUrl(url) ? url : null, ages: T(e.ages, 40), price: T(e.price, 40) });
      return res.status(x.ok ? 200 : 500).json({ ok: x.ok });
    }
    return res.status(400).json({ ok: false });
  }
  if (q.plan === 'diag') { // diagnóstico sin secretos: ¿hay clave?, ¿responde Gemini?, ¿funciona la búsqueda de Google?
    const out = { clave: !!(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY), supabase: !!(sbU() && sbK()) };
    const t1 = await gemx({ contents: [{ role: 'user', parts: [{ text: 'Responde solo: ok' }] }] });
    out.gemini = t1.err ? t1.err : 'ok (' + t1.model + ')';
    const t2 = await gemx({ contents: [{ role: 'user', parts: [{ text: 'Agenda infantil en Valencia este mes' }] }], tools: [{ google_search: {} }] });
    out.busqueda = t2.err ? t2.err : 'ok, fuentes: ' + gsources(t2.j).length;
    return res.status(200).json(out);
  }
  if (q.plan === 'agenda') return agenda(req, res, q, T);
  if (q.plan === 'chat' && req.method === 'POST') {
    let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b) } catch (e) { b = {} } }
    const msg = T(b && b.msg, 400), c = (b && b.ctx) || {};
    if (!msg) return res.status(400).json({ ok: false });
    const lugares = (Array.isArray(c.lugares) ? c.lugares : []).slice(0, 30).map(x => ({ nombre: T(x.nombre, 80), tipo: T(x.tipo, 30), metros: +x.m || 0, interior: !!x.interior, horario: T(x.horario, 60) }));
    const eventos = (Array.isArray(c.eventos) ? c.eventos : []).slice(0, 8).map(x => ({ titulo: T(x.titulo, 120), fecha: T(x.fecha, 60), lugar: T(x.lugar, 80) }));
    const sys = `Eres Roi, la guía de planes familiares de CitizenVoice. Tuteas, eres cercano y concreto. Armas un plan para ${T(c.cuando, 20) || 'hoy'} (${T(c.dia, 12)} ${T(c.fecha, 12)}) en ${T(c.ciudad, 60)} ${T(c.provincia, 60)}. Tiempo: ${T(c.tiempo, 40)}${c.lluvia ? ' (llueve: prioriza sitios interiores)' : ''}. Edad de los peques por defecto: ${T(c.edad, 10)}.
REGLAS: usa SOLO sitios de la lista "lugares" (campo "lugar" = nombre exacto) o actividades de "eventos"; no inventes sitios, precios ni horarios; si no hay horario, di que lo confirmen. Respeta lo que pida la persona (presupuesto, edades, duración, sin coche). Máximo 6 pasos, cada uno con hora aproximada. Si pide algo que no puedes cubrir con la lista, dilo en "resumen" y ofrece lo más parecido.
Devuelve SOLO JSON: {"titulo":"","resumen":"","pasos":[{"hora":"10:30","titulo":"","lugar":"","motivo":""}],"consejos":[""]}`;
    const j = await gem({
      systemInstruction: { parts: [{ text: sys }] },
      contents: [{ role: 'user', parts: [{ text: 'Petición: ' + msg + '\n\nlugares: ' + JSON.stringify(lugares) + '\neventos: ' + JSON.stringify(eventos) }] }],
      generationConfig: { temperature: 0.5, responseMimeType: 'application/json' }
    });
    const p = j && jparse(gtext(j), /\{[\s\S]*\}/);
    if (!p || !Array.isArray(p.pasos)) return res.status(200).json({ ok: false });
    const names = new Set(lugares.map(x => x.nombre));
    p.pasos = p.pasos.slice(0, 6).map(s => ({ hora: T(s.hora, 8), titulo: T(s.titulo, 90), lugar: names.has(s.lugar) ? s.lugar : T(s.lugar, 80), motivo: T(s.motivo, 220) }));
    return res.status(200).json({ ok: true, plan: { titulo: T(p.titulo, 90), resumen: T(p.resumen, 300), pasos: p.pasos, consejos: (Array.isArray(p.consejos) ? p.consejos : []).slice(0, 4).map(x => T(x, 160)) } });
  }
  return res.status(400).json({ ok: false });
}

let MODELS = null, MODELS_AT = 0;
// Elige solos los modelos «flash» vigentes de tu cuenta (los nombres cambian y los antiguos se retiran).
async function pickModels(key) {
  if (MODELS && Date.now() - MODELS_AT < 6 * 36e5) return MODELS;
  const pref = process.env.GEMINI_MODEL ? [process.env.GEMINI_MODEL] : [];
  try {
    const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=' + key);
    if (r.ok) {
      const j = await r.json(), ver = n => (n.match(/gemini-(\d+(?:\.\d+)?)/) || [0, 0])[1] * 1;
      const L = (j.models || []).filter(m => (m.supportedGenerationMethods || []).includes('generateContent')).map(m => String(m.name).replace('models/', '')).filter(n => /^gemini-[\d.]+-flash(-\d+)?$/.test(n) || /^gemini-[\d.]+-flash$/.test(n)).filter(n => !/lite|image|tts|live|thinking|exp/.test(n)).sort((x, y) => ver(y) - ver(x));
      if (L.length) { MODELS = [...new Set(pref.concat(L.slice(0, 3)))]; MODELS_AT = Date.now(); return MODELS; }
    }
  } catch (e) { /* usa la lista de respaldo */ }
  return [...new Set(pref.concat(['gemini-3.8-flash', 'gemini-3-flash', 'gemini-2.5-flash']))];
}
async function gemx(body, models) {
  const key = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY; if (!key) return { err: 'sin clave GEMINI_API_KEY en Vercel' };
  const errs = [];
  for (const m of models || await pickModels(key)) {
    try {
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + m + ':generateContent?key=' + key, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const t = await r.text();
      if (r.ok) { if (MODELS && MODELS[0] !== m) { MODELS = [m].concat(MODELS.filter(x => x !== m)); } return { j: JSON.parse(t), model: m }; }
      errs.push(m + ' → ' + r.status + ' ' + t.replace(/\s+/g, ' ').replace(key, '***').slice(0, 140));
    } catch (e) { errs.push(m + ' → ' + String(e).slice(0, 90)); }
  }
  return { err: errs.join(' || ') || 'sin respuesta' };
}
const gsources = j => (((((j || {}).candidates || [])[0] || {}).groundingMetadata || {}).groundingChunks || []).map(c => c.web && c.web.uri).filter(Boolean);
function madridTs(str) { // «2026-12-05T11:00» (hora de Madrid) → milisegundos
  const s = String(str || '').trim(); if (!/^\d{4}-\d{2}-\d{2}/.test(s)) return NaN;
  const base = Date.parse(s.length === 10 ? s + 'T10:00:00Z' : s.replace(/(Z|[+-]\d\d:?\d\d)$/, '') + 'Z'); if (!isFinite(base)) return NaN;
  if (/(Z|[+-]\d\d:?\d\d)$/.test(s) && s.length > 10) return Date.parse(s);
  let off = 1; try { const z = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Madrid', timeZoneName: 'shortOffset' }).format(new Date(base)); const m = z.match(/GMT([+-]\d+)/); if (m) off = +m[1]; } catch (e) { /* CET */ }
  return base - off * 36e5;
}
async function fetchPage(u) {
  if (!pubUrl(u)) return null;
  try {
    const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), 5000);
    const r = await fetch(u, { signal: ctl.signal, redirect: 'follow', headers: { 'User-Agent': 'CitizenVoiceBot/1.0 (+https://www.citizenvoice.es)', Accept: 'text/html' } });
    clearTimeout(tm); if (!r.ok) return null;
    const ct = r.headers && r.headers.get ? String(r.headers.get('content-type') || '') : 'text/html'; if (ct && !/html|xml|text/i.test(ct)) return null;
    return { url: r.url || u, html: (await r.text()).slice(0, 700000) };
  } catch (e) { return null; }
}
function ldEvents(html, url) {
  const out = [];
  const walk = o => { if (!o || typeof o !== 'object') return; if (Array.isArray(o)) return o.forEach(walk); const t = [].concat(o['@type'] || []).join(' '); if (/Event\b/.test(t) && o.startDate) out.push(o); if (o['@graph']) walk(o['@graph']); if (o.itemListElement) walk(o.itemListElement); if (o.item) walk(o.item); };
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) { try { walk(JSON.parse(m[1].trim())); } catch (e) { /* JSON-LD roto */ } }
  return out.slice(0, 40).map(o => { const l = Array.isArray(o.location) ? o.location[0] : o.location || {}, g = l.geo || {}; return { titulo: String(o.name || '').slice(0, 140), ts: /^\d{4}-\d\d-\d\dT[\d:.]+$/.test(String(o.startDate)) ? madridTs(o.startDate) : Date.parse(o.startDate), fin: Date.parse(o.endDate || ''), lugar: String(l.name || (l.address && l.address.addressLocality) || '').slice(0, 100), la: +g.latitude || null, lo: +g.longitude || null, url: typeof o.url === 'string' && pubUrl(o.url) ? o.url : url }; }).filter(e => e.titulo && isFinite(e.ts));
}
const htmlText = h => h.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<nav[\s\S]*?<\/nav>|<footer[\s\S]*?<\/footer>|<!--[\s\S]*?-->/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

// Agenda: se prepara UNA vez por zona y día (caché en Supabase) y se sirve al instante.
// 1) páginas de agenda que las organizaciones dan de alta + búsqueda de Google (Gemini) → 2) las leemos nosotros
// (marcado de eventos y texto) → 3) la IA extrae solo lo que la página dice, con fecha. Si la IA no tiene cuota, se sirve lo último guardado.
async function agenda(req, res, q, T) {
  const city = T(q.city, 80), prov = T(q.prov, 80), cell = String(q.cell || '').replace(/[^0-9.,-]/g, '').slice(0, 24), cc = cell.split(',').map(Number);
  if (!city || cc.length !== 2 || !isFinite(cc[0])) return res.status(400).json({ ok: false });
  const hoy = new Date().toISOString().slice(0, 10), mes = new Date().toLocaleString('es-ES', { month: 'long', year: 'numeric', timeZone: 'Europe/Madrid' });
  const upcoming = ev => (Array.isArray(ev) ? ev : []).filter(e => e && isFinite(e.ts) && (e.fin || e.ts) > Date.now() - 36e5 && e.ts < Date.now() + 16 * 864e5);
  let row = null;
  if (sbU() && sbK()) { const r = await sb('GET', 'kids_agenda?select=data,updated_at,fail_at,why&cell=eq.' + encodeURIComponent(cell) + '&limit=1'); row = Array.isArray(r.j) && r.j[0] || null; }
  const stale = row ? upcoming(row.data) : [];
  const age = row ? Date.now() - Date.parse(row.updated_at) : Infinity;
  if (row && ((age < 20 * 36e5 && stale.length) || (row.fail_at && Date.now() - Date.parse(row.fail_at) < 30 * 6e4))) {
    res.setHeader('Cache-Control', 's-maxage=900, stale-while-revalidate=3600');
    return res.status(200).json({ ok: true, events: stale, cache: true, why: stale.length ? '' : (row.why || 'sin actividades por ahora') });
  }
  const why = []; let quota = false;
  const urls = [];
  // fuentes que dan de alta las organizaciones cercanas (lectura diaria sin gastar IA si llevan marcado de eventos)
  if (sbU() && sbK()) { const r = await sb('GET', 'kids_sources?select=url,lat,lng&active=eq.true&limit=200'); (Array.isArray(r.j) ? r.j : []).filter(x => kmd(cc[0], cc[1], x.lat, x.lng) <= 40).slice(0, 6).forEach(x => urls.push(x.url)); }
  const g = await gemx({ contents: [{ role: 'user', parts: [{ text: `Agenda de actividades infantiles y familiares en ${city} (${prov}) en ${mes}: cuentacuentos, talleres, teatro, cine, fiestas, bibliotecas y centros culturales. Lista actividades concretas con fecha y fuente.` }] }], tools: [{ google_search: {} }], generationConfig: { temperature: 0.1 } });
  if (g.err) { why.push(g.err); if (/429|quota|RESOURCE_EXHAUSTED/i.test(g.err)) quota = true; }
  gsources(g.j).forEach(u => urls.push(u));
  const pages = (await Promise.all([...new Set(urls)].slice(0, 10).map(fetchPage))).filter(Boolean);
  const seen = new Set(), pg = [];
  pages.forEach(p => { if (!seen.has(p.url)) { seen.add(p.url); pg.push(p); } });
  let ev = [];
  pg.forEach(p => ldEvents(p.html, p.url).forEach(e => ev.push({ ...e, ver: true, src: 'web' })));
  if (pg.length && !quota) {
    const docs = pg.slice(0, 7).map((p, i) => ({ i, url: p.url, texto: htmlText(p.html).slice(0, 4500) }));
    const x = await gemx({
      systemInstruction: { parts: [{ text: `Hoy es ${hoy} (hora de Madrid). Del texto de cada página extrae SOLO actividades infantiles o familiares que el propio texto describa con fecha concreta entre hoy y los próximos 14 días, en ${city} o muy cerca. No inventes: si no hay fecha clara, no la incluyas. Devuelve SOLO un array JSON: [{"titulo":"","inicio":"AAAA-MM-DDTHH:MM (o AAAA-MM-DD si no hay hora)","lugar":"","pagina":N}] donde pagina es el índice "i" del documento. Máximo 20.` }] },
      contents: [{ role: 'user', parts: [{ text: JSON.stringify(docs) }] }], generationConfig: { temperature: 0, responseMimeType: 'application/json' }
    });
    if (x.err) { why.push(x.err); if (/429|quota|RESOURCE_EXHAUSTED/i.test(x.err)) quota = true; }
    const arr = x.j && jparse(gtext(x.j), /\[[\s\S]*\]/);
    (Array.isArray(arr) ? arr : []).forEach(e => { const ts = madridTs(e.inicio), d = docs[+e.pagina]; if (e.titulo && d && isFinite(ts)) ev.push({ titulo: T(e.titulo, 140), ts, fin: NaN, lugar: T(e.lugar, 100), la: null, lo: null, url: d.url, ver: true, src: 'web' }); });
  }
  ev = ev.concat(await openData(cc[0], cc[1]));
  const done = new Set();
  ev = ev.filter(e => isFinite(e.ts) && (e.fin || e.ts) > Date.now() - 36e5 && e.ts < Date.now() + 15 * 864e5 && pubUrl(String(e.url || ''))).filter(e => { const k = e.titulo.toLowerCase().replace(/\W+/g, '').slice(0, 30) + new Date(e.ts).toISOString().slice(0, 10); if (done.has(k)) return false; done.add(k); return true; })
    .sort((a, b) => a.ts - b.ts).slice(0, 30).map(e => ({ titulo: e.titulo, fecha: '', ts: e.ts, fin: isFinite(e.fin) ? e.fin : null, lugar: e.lugar || '', la: e.la || null, lo: e.lo || null, url: e.url, ver: true, src: e.src || 'web' }));
  const out = ev.length ? ev : stale; // si hoy no hemos podido, servimos lo último bueno
  const motivo = out.length ? '' : (why[0] || (pg.length ? 'las páginas encontradas no traen actividades con fecha' : 'sin páginas con agenda'));
  if (sbU() && sbK()) {
    const rec = ev.length ? { cell, data: ev, updated_at: new Date().toISOString(), fail_at: null, why: null } : { cell, data: row ? row.data : [], updated_at: row ? row.updated_at : new Date(0).toISOString(), fail_at: new Date().toISOString(), why: String(why[0] || motivo).slice(0, 300) };
    await sb('POST', 'kids_agenda?on_conflict=cell', rec, 'resolution=merge-duplicates,return=minimal');
  }
  res.setHeader('Cache-Control', out.length ? 's-maxage=900, stale-while-revalidate=3600' : 'no-store');
  return res.status(200).json({ ok: true, events: out, paginas: pg.length, cache: !ev.length && !!out.length, why: motivo });
}
