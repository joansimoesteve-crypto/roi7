// GET /api/public · datos públicos que ve quien vota.
//   ?pulse=<id>  la pregunta puntual (si está activa)      ?n=<nombre>  las últimas novedades publicadas para ese servicio
const db = require('./_db');
const { timingSafeEqual } = require('crypto');
module.exports = async (req, res) => {
  if (db.cors(req, res)) return;
  if (req.query && req.query.plan === 'precarga') return handlePrecarga(req, res);
  if (!db.ok()) return res.status(503).json({ ok: false });
  if (req.method === 'POST' && db.limited(req, 180)) return res.status(429).json({ ok: false, why: 'Un momento, por favor.' });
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
      pl = (Array.isArray(pl) ? pl : []).map(p => { const o = p.organizations; delete p.organizations; delete p.org_id; if (o && o.name) p.org = o.name; if (p.info) { const m = String(p.info).match(/\[\[zv:(\{[\s\S]*?\})\]\]/); if (m) { try { p.zv = JSON.parse(m[1]); } catch (e) { } p.info = String(p.info).replace(m[0], '').trim(); } } return p });
      if (Array.isArray(pl)) pl = pl.filter(p => !areaExpired(p, zvOf(p.info)) && areaOk(p));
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
    const placeQ = async () => { const q = c => db.select(`places?select=${c}&active=eq.true&name=eq.${encodeURIComponent(name)}&limit=1`); let r = await q('info,cta_label,cta_url,hitos'); if (!Array.isArray(r)) r = await q('info,cta_label,cta_url'); if (!Array.isArray(r)) r = await q('info'); const z = Array.isArray(r) && r[0] ? r[0] : null; if (z && z.info) { const m = String(z.info).match(/\[\[zv:(\{[\s\S]*?\})\]\]/); if (m) { try { z.zv = JSON.parse(m[1]); } catch (e) { } z.info = String(z.info).replace(m[0], '').trim(); } } return z };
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
    const u = [SITE + '/', SITE + '/municipios', SITE + '/planes', SITE + '/participacion-ciudadana', SITE + '/empresas'];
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
  const mapUrl = '/planes?lat=' + cen[0].toFixed(4) + '&lng=' + cen[1].toFixed(4), vUrl = place ? '/v?t=place&n=' + encodeURIComponent(place.name) + '&s=seo' : mapUrl;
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
// ---- Push web real (VAPID, RFC 8291/8292) sin dependencias: solo crypto de Node ----
// Claves SOLO por variables de entorno en Vercel: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY,
// VAPID_SUBJECT (mailto:...). Sin ellas, plan=push responde configured:false y nada se rompe.
const crypto = require('crypto');
const b64u = b => Buffer.from(b).toString('base64url');
const b64uDec = s => Buffer.from(String(s || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64');
const vapidPub = () => String(process.env.VAPID_PUBLIC_KEY || '').trim();
const vapidOk = () => /^[A-Za-z0-9_-]{80,100}$/.test(vapidPub()) && /^[A-Za-z0-9_-]{40,60}$/.test(String(process.env.VAPID_PRIVATE_KEY || '').trim());
function hkdf(salt, ikm, info, len) {
  const prk = crypto.createHmac('sha256', salt).update(ikm).digest();
  let out = Buffer.alloc(0), t = Buffer.alloc(0);
  for (let i = 1; out.length < len; i++) { t = crypto.createHmac('sha256', prk).update(Buffer.concat([t, info, Buffer.from([i])])).digest(); out = Buffer.concat([out, t]); }
  return out.subarray(0, len);
}
function vapidJwt(endpoint) {
  const pub = b64uDec(vapidPub());
  const jwk = { kty: 'EC', crv: 'P-256', x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)), d: String(process.env.VAPID_PRIVATE_KEY).trim() };
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const body = b64u(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: String(process.env.VAPID_SUBJECT || 'mailto:hola@citizenvoice.es') }));
  const sig = crypto.sign('sha256', Buffer.from(head + '.' + body), { key: crypto.createPrivateKey({ key: jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' });
  return head + '.' + body + '.' + b64u(sig);
}
function pushEncrypt(sub, payload) { // aes128gcm: salt + rs + idlen + clave efímera + cifrado
  const uaPub = b64uDec(sub.p256dh), auth = b64uDec(sub.auth);
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  const asPub = ecdh.getPublicKey(), secret = ecdh.computeSecret(uaPub);
  const ikm = hkdf(auth, secret, Buffer.concat([Buffer.from('WebPush: info\0'), uaPub, asPub]), 32);
  const salt = crypto.randomBytes(16);
  const cek = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const data = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPub.length]), asPub, data]);
}
async function pushSendOne(sub, msg) {
  const r = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/octet-stream', 'Content-Encoding': 'aes128gcm',
      TTL: String(msg.ttl || 3600), Urgency: msg.urgency || 'normal',
      Authorization: 'vapid t=' + vapidJwt(sub.endpoint) + ', k=' + vapidPub()
    },
    body: pushEncrypt(sub, JSON.stringify({ title: msg.title, body: msg.body || '', url: msg.url || '/planes', tag: msg.tag || 'citizenvoice' })),
    signal: AbortSignal.timeout(8000)
  });
  if (r.status === 404 || r.status === 410) { try { await sb('DELETE', 'push_subscriptions?endpoint=eq.' + encodeURIComponent(sub.endpoint), null, 'return=minimal'); } catch (e) { } return 'gone'; }
  return r.ok ? 'ok' : 'err' + r.status;
}
// Avisa a quien pidió ese tema (kind+id) o a un dispositivo. dedupe: clave única por aviso.
// Nunca lanza: un push caído no debe tumbar check, sello ni conductor.
async function pushNotify(o) {
  try {
    if (!vapidOk() || !sbU() || !sbK()) return { sent: 0, why: 'sin VAPID o sin BD' };
    const x = await sb('GET', 'push_subscriptions?select=endpoint,p256dh,auth,device_id,topics&limit=1000');
    if (!x.ok) return { sent: 0, why: 'falta SQL push_subscriptions' };
    let sent = 0;
    for (const sub of (Array.isArray(x.j) ? x.j : [])) {
      const topics = Array.isArray(sub.topics) ? sub.topics : [];
      const topic = o.kind ? topics.find(t => t && t.kind === o.kind && String(t.id) === String(o.id)) : null;
      if (o.kind && !topic) continue;
      if (o.device_id && sub.device_id !== o.device_id) continue;
      if (o.endpoint && sub.endpoint !== o.endpoint) continue;
      if (o.filter && !o.filter(sub, topic)) continue;
      if (o.dedupe) {
        const key = (typeof o.dedupe === 'function' ? o.dedupe(sub, topic) : o.dedupe) + '|' + crypto.createHash('sha256').update(sub.endpoint).digest('hex').slice(0, 16);
        const ins = await sb('POST', 'push_log?on_conflict=dedupe_key', { dedupe_key: key }, 'resolution=ignore-duplicates,return=representation');
        if (!ins.ok || !(Array.isArray(ins.j) && ins.j.length)) continue; // ya avisado (o falta SQL): no repetir
      }
      const msg = typeof o.msg === 'function' ? o.msg(sub, topic) : o;
      if ((await pushSendOne(sub, msg).catch(() => 'err')) === 'ok') sent++;
    }
    return { sent };
  } catch (e) { return { sent: 0, why: String(e && e.message || e).slice(0, 80) }; }
}
// ---- Horarios OSM (opening_hours) y OpenRouter ----
function openNow(oh, now) {
  try {
    oh = String(oh || '').trim(); if (!oh) return null; if (/^24\/7$/.test(oh)) return true;
    const D = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'], parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Madrid', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(now || new Date());
    const wd = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 }[(parts.find(p => p.type === 'weekday') || {}).value], hh = +(parts.find(p => p.type === 'hour') || {}).value % 24, mm = +(parts.find(p => p.type === 'minute') || {}).value, min = hh * 60 + mm;
    let res = null, seen = false;
    for (let r of oh.split(';')) {
      r = r.trim(); if (!r || /PH|SH|week|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|sunrise|sunset/.test(r)) continue;
      const m = r.match(/^([A-Za-z,\- ]*?)\s*((?:\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}\s*,?\s*)+|off|closed)$/i); if (!m) continue;
      let days = [0, 1, 2, 3, 4, 5, 6]; const dp = m[1].trim();
      if (dp) { days = []; for (const t of dp.split(',')) { const x = t.trim().split('-').map(z => D.indexOf(z.trim().slice(0, 2))); if (x.some(v => v < 0)) { days = null; break } if (x.length === 1) days.push(x[0]); else { let i = x[0]; for (let k = 0; k < 8; k++) { days.push(i); if (i === x[1]) break; i = (i + 1) % 7 } } } if (!days) continue; }
      if (!days.includes(wd)) continue; seen = true;
      if (/off|closed/i.test(m[2])) { res = false; continue }
      res = m[2].split(',').some(t => { const q = t.match(/(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/); if (!q) return false; const a = +q[1] * 60 + +q[2]; let z = +q[3] * 60 + +q[4]; if (z <= a) z += 1440; return min >= a && min < z });
    }
    return seen ? res : (res === null ? null : res);
  } catch (e) { return null; }
}
async function orx(sys, user, t) {
  const key = process.env.OPENROUTER_API_KEY; if (!key) throw new Error('openrouter sin clave');
  const r = await fetch('https://openrouter.ai/api/v1/chat/completions', { method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', 'HTTP-Referer': 'https://www.citizenvoice.es', 'X-Title': 'CitizenVoice Roi' }, body: JSON.stringify({ models: ['google/gemma-4-31b-it:free','z-ai/glm-5.3:free','openrouter/free'], max_tokens: 800, temperature: 0.4, messages: [{ role: 'system', content: sys }, { role: 'user', content: user }] }), signal: AbortSignal.timeout(t || 8000) });
  if (!r.ok) throw new Error('openrouter ' + r.status + ' ' + (await r.text().catch(() => '')).slice(0, 120));
  const j = await r.json(), tx = (((j.choices || [])[0] || {}).message || {}).content || '', o = jparse(tx, /\{[\s\S]*\}/);
  return { o, err: o ? '' : 'openrouter respuesta no válida' };
}
const kmd = (a, b, c, d) => { const t = x => x * Math.PI / 180, h = Math.sin(t(c - a) / 2) ** 2 + Math.cos(t(a)) * Math.cos(t(c)) * Math.sin(t(d - b) / 2) ** 2; return 12742 * Math.asin(Math.sqrt(h)); };

// ---- Áreas: funciones normalizadas, acción principal, caducidad y calidad ----
const FNORM = { info: 'info', waze: 'waze', check: 'check', pasaporte: 'pasaporte', reserva: 'reserva', pago: 'pago', valorar: 'valorar', encuesta: 'encuesta', promo: 'pasaporte', reto: 'pasaporte', voz: 'encuesta', turno: 'reserva', muro: 'muro', ruleta: 'pasaporte', aviso: 'info', plan: 'info', vota: 'encuesta', acceso: 'reserva', sos: 'sos', agenda: 'agenda', avisos: 'info', pregunta: 'encuesta', gana: 'pasaporte', ruta: 'pasaporte', ficha: 'info', vent: 'pasaporte', cons: 'encuesta', cola: 'reserva', ani: 'valorar', opinar: 'valorar', tag: 'valorar', sello: 'pasaporte', qr: 'pasaporte', pay: 'pago' };
// Funciones fijas de un área (Información · Acción · Interacción). Lo legacy se mapea a esto; muro/sos se conservan si ya existían.
const FCANON = ['info', 'agenda', 'check', 'pasaporte', 'reserva', 'pago', 'valorar', 'encuesta'];
const canonF = f => { const o = {}; if (!f || typeof f !== 'object') return o; for (const k of Object.keys(f)) { if (k === 'cvmeta') { o.cvmeta = f[k]; continue; } let n = FNORM[k] || (['muro', 'sos'].includes(k) ? k : null); if ((k === 'voz' || k === 'pregunta') && f[k] && /caritas/i.test(String(f[k].fmt || ''))) n = 'valorar'; if (!n) continue; const v = (f[k] && typeof f[k] === 'object') ? { ...f[k] } : {}; if (n === 'encuesta') { v.preg = v.preg || v.prop || ''; v.ops = v.ops || ''; delete v.prop; delete v.fmt; } if (n === 'reserva') { if (v.plazas == null && v.aforo != null) v.plazas = v.aforo; } if (n === 'check') delete v.modo; if (n === 'pago' && !v.link && v.u) v.link = v.u; o[n] = { ...(o[n] || {}), ...v }; } if (o.pago) { const pr = parseFloat(String(o.pago.precio == null ? '' : o.pago.precio).replace(',', '.')); o.pago.precio = isFinite(pr) && pr > 0 ? Math.round(pr * 100) / 100 : null; if (!/^https:\/\/\S+$/i.test(String(o.pago.link || ''))) delete o.pago; } if (o.agenda && (!/^\d{4}-\d{2}-\d{2}$/.test(String(o.agenda.dia || '')) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(o.agenda.hora || '')))) delete o.agenda; if (o.agenda) { o.agenda = { titulo: String(o.agenda.titulo || '').slice(0, 100), dia: o.agenda.dia, hora: o.agenda.hora, plazas: +o.agenda.plazas > 0 ? Math.round(+o.agenda.plazas) : null, txt: String(o.agenda.txt || '').slice(0, 160) }; } if (o.encuesta && (!String(o.encuesta.preg || '').trim() || String(o.encuesta.ops || '').split(/[\n|]/).filter(x => x.trim()).length < 2)) delete o.encuesta; return o };
const FACT = { info: 'Ver información', agenda: 'Ver agenda', check: 'Hacer Check', pasaporte: 'Sellar pasaporte', reserva: 'Reservar plaza / cola', pago: 'Pagar', valorar: 'Valorar con caritas', encuesta: 'Responder encuesta', muro: 'Escribir en el muro', sos: 'Pedir ayuda' };
const FPRI = ['check', 'pasaporte', 'reserva', 'pago', 'agenda', 'valorar', 'encuesta', 'info', 'muro', 'sos'];
const zvOf = info => { const m = String(info || '').match(/\[\[zv:(\{[\s\S]*?\})\]\]/); if (!m) return {}; try { return JSON.parse(m[1]) } catch (e) { return {} } };
const areaFns = z => { const o = [], add = k => { const n = FNORM[k]; if (n && !o.includes(n)) o.push(n) }; if (z.v2 && z.v2.f) Object.keys(z.v2.f).forEach(add); (z.m || []).forEach(add); if (!o.length) o.push('valorar'); return o.sort((a, b) => FPRI.indexOf(a) - FPRI.indexOf(b)) };
const areaPrimary = (fns, p, z) => { const t = fns[0], b = z.v2 && z.v2.btn; return { type: t, label: (p.cta_label || (b && b.t) || FACT[t] || 'Participar'), url: p.cta_url || (b && b.u) || '' } };
const todayMad = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
const areaExpired = (p, z) => { const t = todayMad(); if (p.ends_on && String(p.ends_on).slice(0, 10) < t) return true; const v = z.v2 || {}, pl = v.f && v.f.plan; if (pl && pl.cuando && !(v.s && v.s.length) && String(pl.cuando).slice(0, 10) < t) return true; return false };
const areaOk = p => String(p.description || '').replace(/\[\[zv:[\s\S]*?\]\]/g, '').trim().length >= 8;
const selPlaces = async tail => { for (const c of ['id,org_id,name,kind,description,lat,lng,radius_m,shape,info,cta_label,cta_url,starts_on,ends_on', 'id,org_id,name,kind,description,lat,lng,radius_m,shape,info,cta_label,cta_url', 'id,name,kind,description,lat,lng,radius_m,shape,info']) { const r = await db.select('places?select=' + c + tail); if (Array.isArray(r)) return r } return [] };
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
// Cobertura: ¿hay gente y áreas activas cerca de un punto? (para que ni agentes ni usuarios se encuentren con un desierto)
async function coverage(la, lo, km) {
  const d = km / 111, bb = '&lat=gte.' + (la - d) + '&lat=lte.' + (la + d) + '&lng=gte.' + (lo - d * 1.4) + '&lng=lte.' + (lo + d * 1.4);
  const since = new Date(Date.now() - 30 * 864e5).toISOString();
  const [rp, pl, pr] = await Promise.all([
    (async () => sb('GET', 'kids_reports?select=lat,lng&created_at=gte.' + since + bb + '&limit=1000'))().catch(() => ({})),
    (async () => db.select('places?select=lat,lng&active=eq.true' + bb + '&limit=500'))().catch(() => []),
    (async () => sb('GET', 'area_props?select=lat,lng&status=eq.approved' + bb + '&limit=200'))().catch(() => ({}))]);
  const n = x => (Array.isArray(x) ? x : []).filter(p => p && isFinite(p.lat) && kmd(la, lo, +p.lat, +p.lng) <= km).length;
  const people = n(rp && rp.j), areas = n(pl) + n(pr && pr.j), score = people + areas * 8;
  const level = score >= 40 ? 'high' : score >= 10 ? 'medium' : score > 0 ? 'low' : 'none';
  return { level, radius_km: km, people_signals_30d: people, active_areas: areas, validation_eta: { high: 'horas', medium: '1-2 días', low: 'varios días', none: 'sin personas activas aún: la propuesta queda en espera' }[level] };
}


// ---- Responsables por correo: organización / ciudad / zona / área ----
// Todo vive en Supabase (organizations + org_members + org_id/responsable_email
// en el área). Joan (all_data) puede todo; el resto solo su ámbito y su rol:
// ver < editar < activar. El correo se verifica contra Supabase Auth, no se
// cree lo que diga el navegador.
const normTxt = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const emailOk = e => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(e || '').trim().toLowerCase());
const ROLE_RANK = { ver: 1, editar: 2, activar: 3 };
async function verifiedEmail(req) {
  const tok = String((req.headers && req.headers.authorization) || '').replace(/^Bearer\s+/i, '').trim();
  if (!tok || !sbU() || !sbK()) return '';
  try {
    const r = await fetch(sbU() + '/auth/v1/user', { headers: { apikey: sbK(), Authorization: 'Bearer ' + tok }, signal: AbortSignal.timeout(5000) });
    if (!r.ok) return '';
    const j = await r.json();
    return emailOk(j && j.email) ? String(j.email).toLowerCase() : '';
  } catch (e) { return ''; }
}
async function authInfo(req) {
  let a = {}; try { a = await require('./_org').auth(req) || {}; } catch (e) { }
  const email = (emailOk(a.email) ? String(a.email).toLowerCase() : '') || await verifiedEmail(req);
  return { org: a.org || null, email, admin: !!(a.org && a.org.all_data) };
}
async function memberRows(email) {
  if (!emailOk(email)) return [];
  const x = await sb('GET', 'org_members?select=*&email=ilike.' + encodeURIComponent(email) + '&limit=100');
  return (Array.isArray(x.j) ? x.j : []).filter(m => m.active !== false);
}
function scopeMatches(m, ctx) {
  const type = normTxt(m.scope_type || (m.area_id ? 'area' : 'organizacion'));
  const val = normTxt(m.scope_value || '');
  if (type === 'area') return !!(ctx.area_id && String(m.area_id || m.scope_value || '') === String(ctx.area_id));
  if (type === 'ciudad') return !!(val && (val === normTxt(ctx.city) || val === normTxt(ctx.zona)));
  if (type === 'zona') return !!(val && (val === normTxt(ctx.zona) || val === normTxt(ctx.city) || val === normTxt(ctx.lugar)));
  // organizacion (defecto): solo su organización
  return !!(m.org_id && ctx.org_id && String(m.org_id) === String(ctx.org_id));
}
async function permiso(req, ctx, need) {
  const info = await authInfo(req);
  if (info.admin) return { ok: true, ...info, role: 'activar' };
  // Dueño histórico: la organización del panel sigue pudiendo gestionar lo suyo.
  if (info.org && ctx.org_id && String(info.org.id) === String(ctx.org_id)) return { ok: true, ...info, role: 'activar' };
  if (info.email && ctx.responsable_email && normTxt(info.email) === normTxt(ctx.responsable_email)) return { ok: true, ...info, role: 'activar' };
  const rows = await memberRows(info.email);
  const best = rows.filter(m => scopeMatches(m, ctx)).sort((x, y) => (ROLE_RANK[y.role] || 0) - (ROLE_RANK[x.role] || 0))[0];
  return { ok: !!(best && (ROLE_RANK[best.role] || 0) >= (ROLE_RANK[need] || 1)), ...info, role: best ? best.role : null, member: best || null };
}

async function plan(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const q = req.query, T = (v, n) => String(v || '').replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, n);


  if (q.plan === 'responsables') { // asignar correo responsable por organización/ciudad/zona/área (solo Joan asigna)
    res.setHeader('Cache-Control', 'no-store');
    let b = {}; if (req.method === 'POST') { b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b) } catch (e) { b = {} } } b = b || {}; }
    const info = await authInfo(req);
    if (!info.email && !info.admin) return res.status(401).json({ ok: false, why: 'Inicia sesión en el panel.' });
    const uuidR = x => /^[0-9a-f-]{32,40}$/i.test(String(x || ''));
    if (req.method !== 'POST') {
      const [orgs, members, areas] = await Promise.all([
        sb('GET', 'organizations?select=*&order=name.asc&limit=200'),
        sb('GET', 'org_members?select=*&order=created_at.desc&limit=500'),
        sb('GET', 'area_props?select=id,nombre,lugar,city,org_id,cliente,responsable_email,status&status=in.(pending,approved)&order=created_at.desc&limit=200')]);
      if (!Array.isArray(members.j)) return res.status(503).json({ ok: false, why: 'Falta ejecutar el SQL nuevo (org_members).' });
      const myMembers = info.admin ? members.j : members.j.filter(m => normTxt(m.email) === normTxt(info.email));
      const myOrgIds = new Set(myMembers.map(m => m.org_id).filter(Boolean).map(String));
      if (info.org && info.org.id) myOrgIds.add(String(info.org.id));
      const orgRows = (Array.isArray(orgs.j) ? orgs.j : []).filter(o => info.admin || myOrgIds.has(String(o.id)))
        .map(o => ({ id: o.id, name: o.name || '', city: o.city || o.ciudad || '', zona: o.zona || '', responsable_email: o.responsable_email || o.email || '' }));
      const areaRows = (Array.isArray(areas.j) ? areas.j : []).filter(a => info.admin || myMembers.some(m => scopeMatches(m, { org_id: a.org_id, city: a.city, zona: a.lugar, lugar: a.lugar, area_id: a.id })) || normTxt(a.responsable_email) === normTxt(info.email));
      return res.status(200).json({ ok: true, admin: info.admin, email: info.email, organizations: orgRows, members: myMembers, areas: areaRows });
    }
    if (!info.admin) return res.status(403).json({ ok: false, why: 'Solo el administrador asigna responsables.' });
    if (b.a === 'org_create') {
      const name = T(b.name, 120); if (!name) return res.status(400).json({ ok: false, why: 'Pon el nombre de la organización.' });
      const row = { name, city: T(b.city, 80), zona: T(b.zona, 120), responsable_email: emailOk(b.email) ? String(b.email).trim().toLowerCase() : null };
      let x = await sb('POST', 'organizations', row, 'return=representation');
      if (!x.ok) x = await sb('POST', 'organizations', { name }, 'return=representation');
      const org = Array.isArray(x.j) && x.j[0];
      return res.status(org ? 200 : 503).json({ ok: !!org, organization: org || null, why: org ? '' : 'No se pudo crear. ¿SQL nuevo ejecutado?' });
    }
    if (b.a === 'assign') {
      const email = String(b.email || '').trim().toLowerCase(), role = ['ver', 'editar', 'activar'].includes(b.role) ? b.role : 'ver';
      const scope_type = ['organizacion', 'ciudad', 'zona', 'area'].includes(b.scope_type) ? b.scope_type : 'organizacion';
      if (!emailOk(email)) return res.status(400).json({ ok: false, why: 'Correo no válido.' });
      const ZERO='00000000-0000-0000-0000-000000000000';
      const row = { org_id: uuidR(b.org_id) ? b.org_id : ZERO, email, role, scope_type,
        scope_value: T(b.scope_value, 160), area_id: uuidR(b.area_id) ? b.area_id : ZERO, active: true, updated_at: new Date().toISOString() };
      if (scope_type === 'organizacion' && row.org_id === ZERO) return res.status(400).json({ ok: false, why: 'Elige organización.' });
      if ((scope_type === 'ciudad' || scope_type === 'zona') && !row.scope_value) return res.status(400).json({ ok: false, why: 'Escribe la ciudad o zona.' });
      if (scope_type === 'area' && row.area_id === ZERO) return res.status(400).json({ ok: false, why: 'Elige el área.' });
      const x = await sb('POST', 'org_members?on_conflict=org_id,email,scope_type,scope_value,area_id', row, 'resolution=merge-duplicates,return=representation');
      const member = Array.isArray(x.j) && x.j[0];
      // Si es de un área, el área queda ligada a organización y responsable.
      if (member && row.area_id !== ZERO) {
        const patch = { responsable_email: email }; if (row.org_id !== ZERO) patch.org_id = row.org_id;
        await sb('PATCH', 'area_props?id=eq.' + row.area_id, patch, 'return=minimal').catch(() => null);
        await sb('PATCH', 'places?id=eq.' + row.area_id, patch, 'return=minimal').catch(() => null);
      }
      return res.status(member ? 200 : 503).json({ ok: !!member, member: member || null, why: member ? '' : 'No se pudo asignar. ¿SQL nuevo ejecutado?' });
    }
    if (b.a === 'revoke') {
      if (!uuidR(b.id)) return res.status(400).json({ ok: false });
      const x = await sb('PATCH', 'org_members?id=eq.' + b.id, { active: false, updated_at: new Date().toISOString() }, 'return=minimal');
      return res.status(x.ok ? 200 : 503).json({ ok: !!x.ok });
    }
    if (b.a === 'area_link') { // ligar área a organización/responsable sin crear miembro
      if (!uuidR(b.area_id)) return res.status(400).json({ ok: false, why: 'Elige el área.' });
      const patch = {}; if (uuidR(b.org_id)) patch.org_id = b.org_id;
      if (emailOk(b.email)) patch.responsable_email = String(b.email).trim().toLowerCase();
      if (!Object.keys(patch).length) return res.status(400).json({ ok: false, why: 'Elige organización o correo.' });
      let x = await sb('PATCH', 'area_props?id=eq.' + b.area_id, patch, 'return=representation');
      if (!x.ok || !(Array.isArray(x.j) && x.j.length)) x = await sb('PATCH', 'places?id=eq.' + b.area_id, patch, 'return=representation');
      return res.status(x.ok && Array.isArray(x.j) && x.j.length ? 200 : 503).json({ ok: !!(x.ok && Array.isArray(x.j) && x.j.length) });
    }
    return res.status(400).json({ ok: false, why: 'Acción no conocida.' });
  }

  if (q.plan === 'qrkit') { // Kit QR imprimible: lote de códigos únicos libres; el cliente activa cada uno asignando área/zona/responsable
    let b = {}; if (req.method === 'POST') { b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b) } catch (e) { b = {} } } b = b || {}; }
    const uuidQ = x => /^[0-9a-f-]{32,40}$/i.test(String(x || ''));
    const codeQ = x => /^CV-[A-Z0-9]{6}$/.test(String(x || '').toUpperCase());
    const colsQ = 'codigo,nombre,lugar,email,tipo,estado,area_id,lat,lng,lote,org_id,ciudad,zona,responsable_email,kit_estado,activado_at,activado_por,created_at,updated_at';
    const estadoQ = r => r.kit_estado || (r.area_id ? 'activado' : (['revocado', 'rechazado'].includes(String(r.estado || '')) ? 'revocado' : 'libre'));
    const mapQ = r => ({ codigo: r.codigo, nombre: r.nombre || '', lugar: r.lugar || '', tipo: r.tipo || 'kit', estado: estadoQ(r), area_id: r.area_id || null,
      org_id: r.org_id || null, ciudad: r.ciudad || '', zona: r.zona || '', responsable_email: r.responsable_email || r.email || '', lote: r.lote || '',
      lat: r.lat != null ? +r.lat : null, lng: r.lng != null ? +r.lng : null, activado_at: r.activado_at || null,
      url: 'https://www.citizenvoice.es/planes?qr=' + r.codigo });
    const getQr = async codigo => { const x = await sb('GET', 'qr_puntos?select=' + colsQ + '&codigo=eq.' + codigo + '&limit=1'); return { ok: x.ok, row: Array.isArray(x.j) && x.j[0] }; };
    // Resolver público al escanear: sin correo responsable ni datos internos.
    if (req.method !== 'POST' && q.codigo) {
      const codigo = String(q.codigo).toUpperCase();
      if (!codeQ(codigo)) return res.status(400).json({ ok: false, why: 'Código QR no válido.' });
      const { ok, row } = await getQr(codigo);
      if (!ok) return res.status(503).json({ ok: false, why: 'Falta ejecutar actualizacion-facil.sql (sección 9, kit QR).' });
      if (!row) return res.status(404).json({ ok: false, why: 'Ese QR no existe.' });
      const r = mapQ(row); delete r.responsable_email; delete r.org_id; delete r.lote;
      return res.status(200).json({ ok: true, qr: r, libre: r.estado === 'libre', activado: r.estado === 'activado' });
    }
    const info = await authInfo(req);
    if (!info.email && !info.admin && !info.org) return res.status(401).json({ ok: false, why: 'Inicia sesión en el panel.' });
    const members = info.admin ? [] : await memberRows(info.email);
    const ctxQ = r => ({ org_id: r.org_id || null, city: r.ciudad || '', zona: r.zona || r.lugar || '', lugar: r.lugar || r.zona || '', area_id: r.area_id || null, responsable_email: r.responsable_email || r.email || '' });
    const canSee = r => info.admin || (info.org && r.org_id && String(info.org.id) === String(r.org_id)) ||
      (info.email && normTxt(info.email) === normTxt(r.responsable_email || r.email)) ||
      members.some(m => scopeMatches(m, ctxQ(r)));
    const canActivate = async (ctx, allowResponsable) => {
      if (info.admin) return true;
      if (info.org && ctx.org_id && String(info.org.id) === String(ctx.org_id)) return true;
      if (members.some(m => scopeMatches(m, ctx) && (ROLE_RANK[m.role] || 0) >= ROLE_RANK.activar)) return true;
      // Ser el correo responsable no da permiso para inventar otra ciudad/zona:
      // solo vale para lo ya asignado a ti o un lote personal sin ámbito.
      return !!(allowResponsable && info.email && normTxt(info.email) === normTxt(ctx.responsable_email));
    };
    const loadRefs = async () => {
      const [orgs, aps, pls] = await Promise.all([
        sb('GET', 'organizations?select=*&order=name.asc&limit=200'),
        sb('GET', 'area_props?select=id,nombre,lugar,city,org_id,responsable_email,lat,lng,status&status=eq.approved&order=created_at.desc&limit=300'),
        sb('GET', 'places?select=id,name,city,org_id,responsable_email,lat,lng&limit=300')]);
      const orgRows = (Array.isArray(orgs.j) ? orgs.j : []).map(o => ({ id: o.id, name: o.name || '', city: o.city || o.ciudad || '', zona: o.zona || '', responsable_email: o.responsable_email || o.email || '' }))
        .filter(o => info.admin || (info.org && String(info.org.id) === String(o.id)) || normTxt(o.responsable_email) === normTxt(info.email) || members.some(m => scopeMatches(m, { org_id: o.id, city: o.city, zona: o.zona, responsable_email: o.responsable_email })));
      const areaRows = [
        ...(Array.isArray(aps.j) ? aps.j : []).map(a => ({ id: a.id, nombre: a.nombre || '', lugar: a.lugar || '', city: a.city || '', org_id: a.org_id || null, responsable_email: a.responsable_email || '', lat: a.lat, lng: a.lng })),
        ...(Array.isArray(pls.j) ? pls.j : []).map(a => ({ id: a.id, nombre: a.name || '', lugar: '', city: a.city || '', org_id: a.org_id || null, responsable_email: a.responsable_email || '', lat: a.lat, lng: a.lng }))]
        .filter(a => info.admin || (info.org && a.org_id && String(info.org.id) === String(a.org_id)) || normTxt(a.responsable_email) === normTxt(info.email) ||
          members.some(m => scopeMatches(m, { org_id: a.org_id, city: a.city, zona: a.lugar, lugar: a.lugar, area_id: a.id, responsable_email: a.responsable_email })));
      return { organizations: orgRows, areas: areaRows };
    };
    if (req.method !== 'POST') {
      const x = await sb('GET', 'qr_puntos?select=' + colsQ + '&or=(lote.not.is.null,kit_estado.not.is.null)&order=created_at.desc&limit=500');
      if (!x.ok) return res.status(503).json({ ok: false, why: 'Falta ejecutar actualizacion-facil.sql (sección 9, kit QR).' });
      const refs = await loadRefs();
      const qrs = (Array.isArray(x.j) ? x.j : []).filter(canSee).map(mapQ);
      return res.status(200).json({ ok: true, admin: info.admin, email: info.email, qrs,
        resumen: { total: qrs.length, libres: qrs.filter(r => r.estado === 'libre').length, activados: qrs.filter(r => r.estado === 'activado').length },
        organizations: refs.organizations, areas: refs.areas });
    }
    if (b.a === 'generate' || b.a === 'generar') {
      const n = Math.max(1, Math.min(100, parseInt(b.n || b.cantidad || 12, 10) || 12));
      const org_id = uuidQ(b.org_id) ? b.org_id : (info.org && uuidQ(info.org.id) ? info.org.id : null);
      const ciudad = T(b.ciudad || b.city, 80), zona = T(b.zona, 120);
      const responsable = emailOk(b.responsable_email || b.email) ? String(b.responsable_email || b.email).trim().toLowerCase() : (info.email || '');
      const ctx = { org_id, city: ciudad, zona, lugar: zona, responsable_email: responsable };
      if (!info.admin && !org_id && !ciudad && !zona && !responsable) return res.status(400).json({ ok: false, why: 'Elige organización, ciudad, zona o responsable para el lote.' });
      if (!(await canActivate(ctx, !org_id && !ciudad && !zona))) return res.status(403).json({ ok: false, why: 'Fuera de tu zona o sin rol activar para crear este lote.' });
      const lote = T(b.lote, 80) || ('Lote ' + new Date().toISOString().slice(0, 10) + ' ' + new Date().toISOString().slice(11, 16));
      const titulo = T(b.titulo || b.nombre, 80) || 'Planazo';
      const ALQ = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      for (let intento = 0; intento < 6; intento++) {
        const codes = new Set();
        while (codes.size < n) { let c = 'CV-'; for (let i = 0; i < 6; i++) c += ALQ[crypto.randomInt(ALQ.length)]; codes.add(c); }
        const rows = [...codes].map(codigo => ({ codigo, tipo: 'kit', nombre: titulo, lugar: zona || ciudad, email: responsable || '',
          estado: 'libre', kit_estado: 'libre', lote, org_id, ciudad, zona, responsable_email: responsable || null, area_id: null }));
        const x = await sb('POST', 'qr_puntos', rows, 'return=representation');
        if (x.ok && Array.isArray(x.j) && x.j.length === n) return res.status(200).json({ ok: true, lote, qrs: x.j.map(mapQ) });
        if (intento === 5) return res.status(503).json({ ok: false, why: 'No se pudo generar el lote. ¿SQL sección 9 ejecutado?' });
      }
    }
    if (b.a === 'activate' || b.a === 'activar' || b.a === 'assign' || b.a === 'asignar') {
      const codigo = String(b.codigo || '').toUpperCase();
      if (!codeQ(codigo)) return res.status(400).json({ ok: false, why: 'Código QR no válido.' });
      const { ok, row } = await getQr(codigo);
      if (!ok) return res.status(503).json({ ok: false, why: 'Falta ejecutar actualizacion-facil.sql (sección 9, kit QR).' });
      if (!row) return res.status(404).json({ ok: false, why: 'Ese QR no existe.' });
      if (estadoQ(row) === 'revocado') return res.status(403).json({ ok: false, why: 'Ese QR está revocado.' });
      let area = null;
      if (uuidQ(b.area_id)) {
        const refs = await loadRefs(); area = refs.areas.find(a => String(a.id) === String(b.area_id)) || null;
        if (!area && !info.admin) return res.status(403).json({ ok: false, why: 'Esa área está fuera de tu zona.' });
        if (!area) {
          const [ap, pl] = await Promise.all([
            sb('GET', 'area_props?select=id,nombre,lugar,city,org_id,responsable_email,lat,lng&id=eq.' + b.area_id + '&limit=1'),
            sb('GET', 'places?select=id,name,city,org_id,responsable_email,lat,lng&id=eq.' + b.area_id + '&limit=1')]);
          const a0 = (Array.isArray(ap.j) && ap.j[0]) || null, p0 = (Array.isArray(pl.j) && pl.j[0]) || null;
          if (a0) area = { id: a0.id, nombre: a0.nombre, lugar: a0.lugar || '', city: a0.city || '', org_id: a0.org_id || null, responsable_email: a0.responsable_email || '', lat: a0.lat, lng: a0.lng };
          else if (p0) area = { id: p0.id, nombre: p0.name, lugar: '', city: p0.city || '', org_id: p0.org_id || null, responsable_email: p0.responsable_email || '', lat: p0.lat, lng: p0.lng };
        }
        if (!area) return res.status(404).json({ ok: false, why: 'Área no encontrada.' });
      }
      const org_id = uuidQ(b.org_id) ? b.org_id : (area && area.org_id) || row.org_id || (info.org && uuidQ(info.org.id) ? info.org.id : null);
      const ciudad = T(b.ciudad || b.city || (area && area.city) || row.ciudad, 80);
      const zona = T(b.zona || (area && area.lugar) || row.zona, 120);
      const responsable = emailOk(b.responsable_email || b.email) ? String(b.responsable_email || b.email).trim().toLowerCase()
        : ((area && area.responsable_email) || row.responsable_email || row.email || info.email || '');
      if (!area && !zona && !ciudad && !org_id && !responsable) return res.status(400).json({ ok: false, why: 'Asigna un área, una zona o un responsable.' });
      const target = { org_id, city: ciudad, zona, lugar: zona, area_id: area ? area.id : row.area_id, responsable_email: responsable };
      if (!(await canActivate(ctxQ(row), true)) || !(await canActivate(target, !org_id && !ciudad && !zona && !area))) return res.status(403).json({ ok: false, why: 'Fuera de tu zona o sin rol activar.' });
      const patch = { area_id: area ? area.id : (b.area_id === '' || b.area_id === null ? null : row.area_id), org_id, ciudad, zona,
        responsable_email: responsable || null, email: responsable || '', nombre: T(b.nombre || (area && area.nombre) || row.nombre, 120) || 'Planazo',
        lugar: T(b.lugar || zona || ciudad || (area && area.lugar) || row.lugar, 160), estado: 'activado', kit_estado: 'activado',
        activado_at: new Date().toISOString(), activado_por: info.email || (info.org && info.org.name) || 'panel', updated_at: new Date().toISOString() };
      if (area && area.lat != null) { patch.lat = area.lat; patch.lng = area.lng; }
      const x = await sb('PATCH', 'qr_puntos?codigo=eq.' + codigo, patch, 'return=representation');
      const saved = Array.isArray(x.j) && x.j[0];
      if (!saved) return res.status(503).json({ ok: false, why: 'No se pudo activar. ¿SQL sección 9 ejecutado?' });
      if (area && (org_id || responsable)) {
        const ap = {}; if (org_id) ap.org_id = org_id; if (responsable) ap.responsable_email = responsable;
        await sb('PATCH', 'area_props?id=eq.' + area.id, ap, 'return=minimal').catch(() => null);
        await sb('PATCH', 'places?id=eq.' + area.id, ap, 'return=minimal').catch(() => null);
      }
      return res.status(200).json({ ok: true, qr: mapQ(saved) });
    }
    if (b.a === 'release' || b.a === 'liberar' || b.a === 'revoke' || b.a === 'revocar') {
      const codigo = String(b.codigo || '').toUpperCase();
      if (!codeQ(codigo)) return res.status(400).json({ ok: false, why: 'Código QR no válido.' });
      const { ok, row } = await getQr(codigo);
      if (!ok) return res.status(503).json({ ok: false, why: 'Falta ejecutar actualizacion-facil.sql (sección 9, kit QR).' });
      if (!row) return res.status(404).json({ ok: false, why: 'Ese QR no existe.' });
      if (!(await canActivate(ctxQ(row), true))) return res.status(403).json({ ok: false, why: 'Fuera de tu zona o sin rol activar.' });
      const revocar = b.a === 'revoke' || b.a === 'revocar';
      const patch = revocar ? { estado: 'revocado', kit_estado: 'revocado', pin: null, updated_at: new Date().toISOString() }
        : { area_id: null, estado: 'libre', kit_estado: 'libre', activado_at: null, activado_por: null, updated_at: new Date().toISOString() };
      const x = await sb('PATCH', 'qr_puntos?codigo=eq.' + codigo, patch, 'return=representation');
      const saved = Array.isArray(x.j) && x.j[0];
      return res.status(saved ? 200 : 503).json({ ok: !!saved, qr: saved ? mapQ(saved) : null });
    }
    return res.status(400).json({ ok: false, why: 'Acción no conocida: generate|activate|release|revoke' });
  }

  if (q.plan === 'push') { // Push web: clave pública, suscribir «Avísame», prueba y envío (admin/token)
    let b = {}; if (req.method === 'POST') { b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b) } catch (e) { b = {} } } b = b || {}; }
    const act = String(b.a || q.a || 'key');
    if (act === 'key') return res.status(200).json({ ok: true, configured: vapidOk(), publicKey: vapidOk() ? vapidPub() : null, why: vapidOk() ? '' : 'Faltan VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY en Vercel.' });
    if (db.limited(req, 30)) return res.status(429).json({ ok: false, why: 'Vas muy rápido.' });
    const topicOk = t => t && ['area', 'reto', 'plan', 'passport', 'sitio', 'ciudad'].includes(t.kind) && String(t.id || '').length >= 1 && String(t.id).length <= 120;
    const topicClean = t => ({ kind: t.kind, id: String(t.id).slice(0, 120), label: T(t.label, 120), url: /^\/[^\s]*$/.test(String(t.url || '')) ? String(t.url).slice(0, 300) : '/planes', meta: (t.meta && typeof t.meta === 'object' && !Array.isArray(t.meta)) ? t.meta : {}, at: new Date().toISOString() });
    if (act === 'subscribe' || act === 'unsubscribe') {
      const sub = b.subscription || {}, endpoint = String(sub.endpoint || ''), keys = sub.keys || {};
      let host = ''; try { host = new URL(endpoint).hostname; } catch (e) { }
      if (!/^https:\/\//.test(endpoint) || endpoint.length > 1000 || !host.includes('.')) return res.status(400).json({ ok: false, why: 'Suscripción no válida.' });
      if (act === 'subscribe' && (!/^[A-Za-z0-9_-]{80,100}$/.test(String(keys.p256dh || '')) || !/^[A-Za-z0-9_-]{20,40}$/.test(String(keys.auth || ''))))
        return res.status(400).json({ ok: false, why: 'Suscripción sin claves.' });
      if (!sbU() || !sbK()) return res.status(503).json({ ok: false, why: 'Sin base de datos.' });
      const cur = await sb('GET', 'push_subscriptions?select=endpoint,topics,device_id&endpoint=eq.' + encodeURIComponent(endpoint) + '&limit=1');
      if (!cur.ok) return res.status(503).json({ ok: false, why: 'Falta ejecutar actualizacion-facil.sql (push_subscriptions).' });
      const row = Array.isArray(cur.j) && cur.j[0];
      let topics = row && Array.isArray(row.topics) ? row.topics : [];
      const nuevos = (Array.isArray(b.topics) ? b.topics : []).filter(topicOk).map(topicClean);
      if (act === 'subscribe') { for (const t of nuevos) { topics = topics.filter(z => !(z.kind === t.kind && String(z.id) === t.id)); topics.push(t); } topics = topics.slice(-30); }
      else if (nuevos.length) topics = topics.filter(z => !nuevos.some(t => z.kind === t.kind && String(z.id) === t.id));
      else topics = [];
      if (act === 'unsubscribe' && !topics.length) { const y = await sb('DELETE', 'push_subscriptions?endpoint=eq.' + encodeURIComponent(endpoint), null, 'return=minimal'); return res.status(200).json({ ok: !!y.ok, topics: 0 }); }
      const device = /^[a-z0-9-]{8,64}$/i.test(String(b.device_id || '')) ? String(b.device_id) : (row && row.device_id) || null;
      const y = await sb('POST', 'push_subscriptions?on_conflict=endpoint',
        { endpoint, p256dh: String(keys.p256dh || ''), auth: String(keys.auth || ''), device_id: device, topics, fail_count: 0, updated_at: new Date().toISOString() },
        'resolution=merge-duplicates,return=minimal');
      return res.status(y.ok ? 200 : 503).json({ ok: !!y.ok, topics: topics.length, configured: vapidOk(), why: y.ok ? '' : 'Falta ejecutar actualizacion-facil.sql (push_subscriptions).' });
    }
    if (act === 'test') { // prueba a tu propia suscripción: demuestra el push con la app cerrada
      const endpoint = String((b.subscription && b.subscription.endpoint) || b.endpoint || '');
      if (!endpoint) return res.status(400).json({ ok: false, why: 'Falta tu suscripción.' });
      const r = await pushNotify({ endpoint, title: 'Avisos activados', body: 'Así te avisaremos: bus que llega, sello que falta o reto que empieza.', url: '/planes', tag: 'cv-test' });
      return res.status(200).json({ ok: r.sent > 0, ...r, why: r.sent ? '' : (r.why || 'No se ha podido enviar. ¿Están las claves VAPID en Vercel?') });
    }
    if (act === 'send' || act === 'due') { // solo administrador o token de cron: nadie puede spamear avisos
      const tok = String(process.env.PUSH_SEND_TOKEN || process.env.CRON_SECRET || '');
      const given = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
      let adm = false; try { const a = await require('./_org').auth(req); adm = !!(a && a.org && a.org.all_data); } catch (e) { }
      const tokOk = tok.length >= 16 && given.length === tok.length && timingSafeEqual(Buffer.from(given), Buffer.from(tok));
      if (!adm && !tokOk) return res.status(401).json({ ok: false, why: 'Solo administrador o token.' });
      if (act === 'send') {
        const kind = ['area', 'reto', 'plan', 'passport', 'sitio', 'ciudad'].includes(b.kind) ? b.kind : null;
        if (!kind || !b.id || !T(b.title, 80)) return res.status(400).json({ ok: false, why: 'Falta kind, id o title.' });
        const r = await pushNotify({ kind, id: String(b.id), title: T(b.title, 80), body: T(b.body, 180), url: /^\/[^\s]*$/.test(String(b.url || '')) ? b.url : '/planes', tag: 'cv-' + kind + '-' + String(b.id).slice(0, 40), dedupe: b.dedupe ? 'send:' + T(b.dedupe, 80) : null });
        return res.status(200).json({ ok: true, ...r });
      }
      // due (cron cada minuto): retos/planes que empiezan ahora, a quien pidió aviso
      let sent = 0;
      const x = await sb('GET', 'push_subscriptions?select=endpoint,p256dh,auth,device_id,topics&limit=1000');
      if (!x.ok) return res.status(503).json({ ok: false, why: 'Falta SQL push_subscriptions.' });
      const now = Date.now();
      for (const sub of (Array.isArray(x.j) ? x.j : [])) {
        for (const t of (Array.isArray(sub.topics) ? sub.topics : [])) {
          if (!['reto', 'plan'].includes(t.kind)) continue;
          const ts = Date.parse(t.meta && t.meta.starts_at || '');
          if (!isFinite(ts) || ts > now + 60e3 || ts < now - 10 * 60e3) continue;
          const r = await pushNotify({ endpoint: sub.endpoint, dedupe: 'start:' + t.kind + ':' + t.id + ':' + ts,
            title: t.kind === 'reto' ? 'Tu reto empieza ahora' : 'Tu plan empieza ahora',
            body: t.label || '', url: t.url || '/planes', tag: 'cv-start-' + t.id, urgency: 'high' });
          sent += r.sent || 0;
        }
      }
      return res.status(200).json({ ok: true, sent });
    }
    return res.status(400).json({ ok: false, why: 'Acción no conocida: key|subscribe|unsubscribe|test|send|due' });
  }

  if (q.plan === 'areaact' || q.plan === 'arealive') { // Activación ligada (cliente+código+QR→área) + área viva: conductor con enlace/QR CV-XXXXXX + PIN de 3 números, caduca a las 4 h, sin historial
    let b = {}; if (req.method === 'POST') { b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b) } catch (e) { b = {} } } b = b || {}; }
    const uuid = x => /^[0-9a-f-]{32,40}$/i.test(String(x || ''));
    const ICONOS = ['bus', 'trenet', 'running', 'andar', 'limpieza', 'policia', 'quedada', 'bici', 'servicios', 'reparto', 'comercio'];
    const vistaViva = async (id) => { // una viva por id de área (o null si no hay fila)
      let x = await sb('GET', 'area_live?select=area_id,lat,lng,updated_at,expires_at,icono&area_id=eq.' + id + '&limit=1');
      if (!x.ok) x = await sb('GET', 'area_live?select=area_id,lat,lng,updated_at,expires_at&area_id=eq.' + id + '&limit=1');
      const r = Array.isArray(x.j) && x.j[0];
      const a = await sb('GET', 'area_props?select=nombre,lat,lng,lugar,city,texto,f&status=eq.approved&id=eq.' + id + '&limit=1'), ap = Array.isArray(a.j) && a.j[0], f = (ap && ap.f) || {}, m = f.cvmeta || {}, p1 = m.paso1 || {};
      const paradas0 = m.paradas || p1.paradas || [];
      const paradas = (Array.isArray(paradas0) ? paradas0 : []).map((z, i) => ({ ...z, id: z.id || z.parada_id || (id + ':' + i), nombre: z.nombre || z.n || z.name || ('Parada ' + (i + 1)), lat: z.lat != null ? z.lat : z.la, lng: z.lng != null ? z.lng : z.lo }));
      const salida0 = m.salida || p1.salida || paradas.find(z => z.lat != null) || (ap && ap.lat != null ? { nombre: ap.lugar || ap.city || 'Salida', lat: ap.lat, lng: ap.lng } : null);
      return { area_id: id, id, nombre: ap ? ap.nombre : null, viva: !!(r && Date.parse(r.expires_at) > Date.now()), en_marcha: !!(r && Date.parse(r.expires_at) > Date.now()), estado: (r && Date.parse(r.expires_at) > Date.now()) ? 'en_marcha' : 'sin_arrancar', lat: r ? r.lat : null, lng: r ? r.lng : null, salida: salida0, lugar: ap ? (ap.lugar || ap.city || '') : '', tipo: p1.tipo || m.tipo || '', desc: m.descripcion || p1.descripcion || '', hora_salida: p1.hora || m.hora_salida || '', icono: (r && r.icono) || p1.icono || m.icono || null, updated_at: r ? r.updated_at : null, expires_at: r ? r.expires_at : null, paradas };
    };
    if (q.plan === 'arealive' && req.method !== 'POST') {
      if (q.a === 'list' || q.list) { // vivas ahora (para pintarlas en el mapa); con lat/lng filtra por cercanía
        let x = await sb('GET', 'area_live?select=area_id,lat,lng,updated_at,expires_at,icono&expires_at=gt.' + new Date().toISOString() + '&limit=100');
        if (!x.ok) x = await sb('GET', 'area_live?select=area_id,lat,lng,updated_at,expires_at&expires_at=gt.' + new Date().toISOString() + '&limit=100');
        let rows = Array.isArray(x.j) ? x.j : [];
        const la = +q.lat, lo = +q.lng, kmMax = Math.min(15, Math.max(1, +q.km || 15));
        if (isFinite(la) && isFinite(lo)) rows = rows.filter(r => kmd(la, lo, +r.lat, +r.lng) <= kmMax);
        const vivas = [];
        for (const r of rows.slice(0, 60)) { const v = await vistaViva(r.area_id); if (v.viva) vivas.push(v); }
        // También las móviles aprobadas aún sin arrancar: se ven en Áreas en su salida.
        const ap = await sb('GET', 'area_props?select=id,nombre,lat,lng,lugar,city,texto,f&status=eq.approved&limit=200');
        for (const a of (Array.isArray(ap.j) ? ap.j : [])) {
          if (vivas.some(v => v.area_id === a.id)) continue;
          const f = a.f || {}, m = f.cvmeta || {}, p1 = m.paso1 || {};
          const movil = p1.movil || p1.viva || m.movil || m.viva || (Array.isArray(m.paradas) && m.paradas.length > 1) || (Array.isArray(p1.paradas) && p1.paradas.length > 1) || /viva|movil|móvil/.test(String(p1.modo || m.modo || '').toLowerCase()) || ['bus','trenet','tren','running','andar','limpieza','policia','quedada','bici','servicios','reparto','comercio'].includes(String(p1.icono || m.icono || '').toLowerCase());
          if (!movil) continue;
          const v = await vistaViva(a.id), pos = v.salida || {};
          if (isFinite(la) && isFinite(lo) && !(isFinite(+pos.lat) && isFinite(+pos.lng) && kmd(la, lo, +pos.lat, +pos.lng) <= kmMax)) continue;
          vivas.push(v);
        }
        return res.status(200).json({ ok: true, vivas });
      }
      let id = String(q.id || '');
      if (!uuid(id) && /^CV-[A-Z0-9]{6}$/i.test(String(q.codigo || ''))) { const x = await sb('GET', 'qr_puntos?select=area_id&codigo=eq.' + String(q.codigo).toUpperCase() + '&limit=1'); id = (Array.isArray(x.j) && x.j[0] && x.j[0].area_id) || ''; }
      if (!uuid(id)) return res.status(400).json({ ok: false, why: 'Falta id de área o codigo CV-XXXXXX.' });
      const v = await vistaViva(id);
      return res.status(200).json({ ok: true, ...v });
    }
    if (q.plan === 'arealive') { // POST del conductor: {codigo, pin(3 números), lat, lng, icono} arranca/mueve · {a:'stop', codigo, pin} para
      if (db.limited(req, 60)) return res.status(429).json({ ok: false, why: 'Vas muy rápido.' });
      const codigo = String(b.codigo || '').toUpperCase(), pin = String(b.pin || ''), parar = ['stop', 'parar', 'fin'].includes(String(b.a || ''));
      const la = +b.lat, lo = +b.lng;
      if (!/^CV-[A-Z0-9]{6}$/.test(codigo) || !/^\d{3}$/.test(pin)) return res.status(400).json({ ok: false, why: 'Código CV-XXXXXX y PIN de 3 números, por favor.' });
      if (!parar && (!isFinite(la) || !isFinite(lo) || Math.abs(la) > 90 || Math.abs(lo) > 180)) return res.status(400).json({ ok: false, why: 'Falta tu ubicación.' });
      let x = await sb('GET', 'qr_puntos?select=area_id,pin,estado,pin_fallos,pin_bloqueado_hasta&codigo=eq.' + codigo + '&limit=1');
      if (!x.ok) x = await sb('GET', 'qr_puntos?select=area_id,pin,estado&codigo=eq.' + codigo + '&limit=1'); // sin columnas de bloqueo (SQL antiguo): sigue funcionando
      const r = Array.isArray(x.j) && x.j[0];
      if (!r || !r.area_id) return res.status(403).json({ ok: false, why: 'Ese código no está ligado a ningún área.' });
      if (r.pin_bloqueado_hasta && Date.parse(r.pin_bloqueado_hasta) > Date.now()) return res.status(429).json({ ok: false, why: 'Demasiados intentos. Espera 10 minutos.' });
      if (String(r.pin || '') !== pin || ['revocado', 'rechazado'].includes(String(r.estado || ''))) {
        const n = (r.pin_fallos || 0) + 1; // PIN de 3 números = 1.000 combinaciones: 5 fallos y 10 min de bloqueo
        try { await sb('PATCH', 'qr_puntos?codigo=eq.' + codigo, n >= 5 ? { pin_fallos: 0, pin_bloqueado_hasta: new Date(Date.now() + 6e5).toISOString() } : { pin_fallos: n }, 'return=minimal'); } catch (e) { }
        return res.status(403).json({ ok: false, why: 'Código o PIN incorrecto.' });
      }
      if (r.pin_fallos) { try { await sb('PATCH', 'qr_puntos?codigo=eq.' + codigo, { pin_fallos: 0, pin_bloqueado_hasta: null }, 'return=minimal'); } catch (e) { } }
      if (parar) { const y = await sb('DELETE', 'area_live?area_id=eq.' + r.area_id, null, 'return=minimal'); return res.status(y.ok ? 200 : 503).json({ ok: !!y.ok, area_id: r.area_id, viva: false }); }
      const prev = await sb('GET', 'area_live?select=expires_at&area_id=eq.' + r.area_id + '&limit=1');
      const yaViva = !!(Array.isArray(prev.j) && prev.j[0] && Date.parse(prev.j[0].expires_at) > Date.now());
      const exp = new Date(Date.now() + 4 * 36e5).toISOString(); // cada envío renueva: caduca 4 h después del último
      const icono = ICONOS.includes(String(b.icono || '')) ? String(b.icono) : null;
      let y = await sb('POST', 'area_live?on_conflict=area_id', { area_id: r.area_id, lat: la, lng: lo, icono, updated_at: new Date().toISOString(), expires_at: exp }, 'resolution=merge-duplicates,return=minimal');
      if (!y.ok) y = await sb('POST', 'area_live?on_conflict=area_id', { area_id: r.area_id, lat: la, lng: lo, updated_at: new Date().toISOString(), expires_at: exp }, 'resolution=merge-duplicates,return=minimal');
      if (y.ok) { // push a quien pidió «Avísame»: arranque y llegada a su parada (sin repetir)
        const v = await vistaViva(r.area_id).catch(() => ({}));
        const nombre = v.nombre || 'Tu área viva';
        if (!yaViva) await pushNotify({ kind: 'area', id: r.area_id, dedupe: 'viva-start:' + r.area_id + ':' + Math.floor(Date.now() / 72e5),
          title: nombre + ' ya está en marcha', body: 'Síguelo en directo y mira cuánto falta para tu parada.', url: '/planes?t=vivas&seguir=' + r.area_id, tag: 'cv-viva-' + r.area_id, urgency: 'high' });
        await pushNotify({ kind: 'area', id: r.area_id,
          filter: (sub, t) => { const p = t && t.meta && t.meta.parada; return !!(p && isFinite(+p.lat) && isFinite(+p.lng) && kmd(la, lo, +p.lat, +p.lng) <= 0.7); },
          dedupe: (sub, t) => 'viva-llega:' + r.area_id + ':' + Math.floor(Date.now() / 72e5),
          msg: (sub, t) => ({ title: nombre + ' llega a tu parada', body: ((t.meta.parada.nombre || 'Tu parada') + ': sal ya, está a menos de 700 m.'), url: '/planes?t=vivas&seguir=' + r.area_id, tag: 'cv-viva-' + r.area_id, urgency: 'high', ttl: 900 }) });
      }
      return res.status(y.ok ? 200 : 503).json({ ok: !!y.ok, area_id: r.area_id, viva: !!y.ok, expires_at: exp, seguir: 'https://www.citizenvoice.es/planes?viva=' + r.area_id, why: y.ok ? '' : 'Falta ejecutar actualizacion-facil.sql (area_live).' });
    }
    // areaact: Joan o responsable con rol «activar» en su organización/ciudad/zona/área.
    const infoA = await authInfo(req);
    if (!infoA.email && !infoA.admin) return res.status(401).json({ ok: false, why: 'Inicia sesión en el panel' });
    const puedeActivar = async areaId => {
      if (infoA.admin) return true;
      if (!/^[0-9a-f-]{32,40}$/i.test(String(areaId || ''))) return false;
      const x = await sb('GET', 'area_props?select=id,org_id,city,lugar,responsable_email&id=eq.' + areaId + '&limit=1');
      const r = Array.isArray(x.j) && x.j[0];
      const ctx = r ? { org_id: r.org_id, city: r.city, zona: r.lugar, lugar: r.lugar, area_id: areaId, responsable_email: r.responsable_email }
        : { area_id: areaId };
      return (await permiso(req, ctx, 'activar')).ok;
    };
    if (req.method !== 'POST') return res.status(405).json({ ok: false });
    const nuevoPin = () => String(require('crypto').randomInt(0, 1000)).padStart(3, '0');
    if (b.a === 'revocar' || b.a === 'pin' || b.a === 'stop') { // revocar QR+PIN · regenerar PIN · parar la viva
      const codigo = String(b.codigo || '').toUpperCase(), id = String(b.id || '');
      let qr = null;
      if (/^CV-[A-Z0-9]{6}$/.test(codigo)) { const x = await sb('GET', 'qr_puntos?select=codigo,area_id&codigo=eq.' + codigo + '&limit=1'); qr = Array.isArray(x.j) && x.j[0]; }
      else if (uuid(id)) { const x = await sb('GET', 'qr_puntos?select=codigo,area_id&area_id=eq.' + id + '&limit=1'); qr = Array.isArray(x.j) && x.j[0]; }
      if (b.a === 'stop') { const aid = (qr && qr.area_id) || (uuid(id) ? id : ''); if (!aid) return res.status(404).json({ ok: false }); if (!(await puedeActivar(aid))) return res.status(403).json({ ok: false, why: 'Fuera de tu zona o sin rol activar.' }); const y = await sb('DELETE', 'area_live?area_id=eq.' + aid, null, 'return=minimal'); return res.status(200).json({ ok: !!y.ok, area_id: aid, viva: false }); }
      if (!qr) return res.status(404).json({ ok: false, why: 'QR no encontrado.' }); if (!(await puedeActivar(qr.area_id))) return res.status(403).json({ ok: false, why: 'Fuera de tu zona o sin rol activar.' });
      if (b.a === 'pin') { const pin = nuevoPin(); const y = await sb('PATCH', 'qr_puntos?codigo=eq.' + qr.codigo, { pin, estado: 'activo', pin_fallos: 0, pin_bloqueado_hasta: null }, 'return=minimal'); return res.status(y.ok ? 200 : 503).json({ ok: !!y.ok, codigo: qr.codigo, pin_conductor: pin, pin, conductor: 'https://www.citizenvoice.es/planes?conductor=' + qr.codigo }); }
      const y = await sb('PATCH', 'qr_puntos?codigo=eq.' + qr.codigo, { estado: 'revocado', pin: null }, 'return=minimal');
      if (qr.area_id) { try { await sb('DELETE', 'area_live?area_id=eq.' + qr.area_id, null, 'return=minimal'); } catch (e) { } }
      return res.status(200).json({ ok: !!y.ok, codigo: qr.codigo, estado: 'revocado' });
    }
    const id = String(b.id || ''); if (!uuid(id)) return res.status(400).json({ ok: false, why: 'Falta el id de la propuesta.' });
    const x = await sb('GET', 'area_props?select=*&id=eq.' + id + '&limit=1'), r = Array.isArray(x.j) && x.j[0];
    if (!r) return res.status(404).json({ ok: false, why: 'Propuesta no encontrada.' });
    if (!(await puedeActivar(id))) return res.status(403).json({ ok: false, why: 'Fuera de tu zona o sin rol activar.' });
    const AL = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let codigo = String(b.codigo || r.codigo || (r.f && r.f.cvmeta && r.f.cvmeta.paso3 && r.f.cvmeta.paso3.qr && r.f.cvmeta.paso3.qr.codigo) || '').toUpperCase();
    if (!/^CV-[A-Z0-9]{6}$/.test(codigo)) { codigo = 'CV-'; for (let i = 0; i < 6; i++) codigo += AL[require('crypto').randomInt(AL.length)]; }
    const pin = nuevoPin();
    const cliente = T(b.cliente || r.cliente || (r.f && r.f.cvmeta && r.f.cvmeta.paso3 && r.f.cvmeta.paso3.cliente && r.f.cvmeta.paso3.cliente.nombre) || r.email || '', 160), org_id = uuid(b.org_id) ? b.org_id : (uuid(r.org_id) ? r.org_id : null);
    const qr = await sb('POST', 'qr_puntos?on_conflict=codigo', { codigo, area_id: id, tipo: 'place', nombre: r.nombre, lugar: r.lugar || r.city || '', email: r.email || '', lat: r.lat, lng: r.lng, estado: 'activo', pin, pin_fallos: 0, pin_bloqueado_hasta: null }, 'resolution=merge-duplicates,return=minimal');
    if (!qr.ok) return res.status(503).json({ ok: false, why: 'Falta ejecutar actualizacion-facil.sql (qr_puntos.area_id/pin).' });
    const patch = { status: 'approved', decided_at: new Date().toISOString(), codigo, cliente }; if (org_id) patch.org_id = org_id;
    const y = await sb('PATCH', 'area_props?id=eq.' + id, patch, 'return=minimal');
    return res.status(y.ok ? 200 : 503).json({ ok: !!y.ok, id, nombre: r.nombre, tipo: (String(r.texto || '').match(/^\[([^\]]+)\]/) || [])[1] || (r.f && r.f.cvmeta && r.f.cvmeta.paso1 && r.f.cvmeta.paso1.tipo) || '', lat: r.lat, lng: r.lng, radio: r.radio, funciones: Object.keys(canonF(r.f || {})).filter(k => k !== 'cvmeta'), codigo, pin_conductor: pin, pin, cliente, org_id, conductor: 'https://www.citizenvoice.es/planes?conductor=' + codigo, seguir: 'https://www.citizenvoice.es/planes?viva=' + id, why: y.ok ? '' : 'QR creado, pero falta actualizacion-facil.sql (area_props.codigo/cliente/org_id).' });
  }

  if (q.plan === 'passport') { // Pasaporte QR integrado: campaña = ruta de comercios (áreas), sello = escanear el QR CV-XXXXXX del comercio, sorteo al completar
    res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Allow-Headers', 'content-type,x-api-key');
    if (req.method === 'OPTIONS') return res.status(204).end();
    let b = {}; if (req.method === 'POST') { b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b) } catch (e) { b = {} } } b = b || {}; }
    const uuid = x => /^[0-9a-f-]{32,40}$/i.test(String(x || '')), devOk = x => /^[a-z0-9-]{8,64}$/i.test(String(x || ''));
    const act0 = String(b.a || q.a || ''); const act = ({ sellar: 'stamp', crear: 'create' })[act0] || act0 || (q.anon || q.device_id ? 'mine_any' : 'list');
    const authOrg = async () => { try { return await require('./_org').auth(req) } catch (e) { return {}; } };
    const campPub = c => c && ({ id: c.id, name: c.name, description: c.description || '', city: c.city || '', area_ids: c.area_ids || [], comercios: (c.area_ids || []).length, stamps_needed: c.stamps_needed, prize: c.prize || '', starts_at: c.starts_at, ends_at: c.ends_at, draw_at: c.draw_at || null, status: c.status });
    const getCamp = async id => { if (!uuid(id)) return null; const x = await sb('GET', 'passport_campaigns?select=*&id=eq.' + id + '&limit=1'); return (Array.isArray(x.j) && x.j[0]) || null; };
    const comerciosDe = async c => { // nombre + código QR de cada comercio de la campaña
      const ids = (c.area_ids || []).filter(uuid); if (!ids.length) return [];
      const inL = 'in.(' + ids.join(',') + ')';
      const [qr, ap, pl] = await Promise.all([sb('GET', 'qr_puntos?select=codigo,nombre,area_id&area_id=' + inL + '&limit=200'), sb('GET', 'area_props?select=id,nombre,lugar,lat,lng&id=' + inL + '&limit=200'), sb('GET', 'places?select=id,name,lat,lng&id=' + inL + '&limit=200')]);
      const m = {}; ids.forEach(id => { m[id] = { area_id: id, nombre: '', codigo: null, lat: null, lng: null }; });
      (Array.isArray(ap.j) ? ap.j : []).forEach(r => { if (m[r.id]) { m[r.id].nombre = r.nombre || ''; m[r.id].lat = r.lat; m[r.id].lng = r.lng; } });
      (Array.isArray(pl.j) ? pl.j : []).forEach(r => { if (m[r.id] && !m[r.id].nombre) { m[r.id].nombre = r.name || ''; m[r.id].lat = r.lat; m[r.id].lng = r.lng; } });
      (Array.isArray(qr.j) ? qr.j : []).forEach(r => { if (m[r.area_id]) { m[r.area_id].codigo = r.codigo; if (!m[r.area_id].nombre) m[r.area_id].nombre = r.nombre || ''; } });
      return ids.map(id => m[id]);
    };
    const progreso = async (c, device) => {
      const x = await sb('GET', 'passports?select=*&campaign_id=eq.' + c.id + '&device_id=eq.' + encodeURIComponent(device) + '&limit=1');
      const p = Array.isArray(x.j) && x.j[0]; if (!p) return { sellos: 0, area_ids: [], completado: false, draw_entry: null, faltan: c.area_ids || [] };
      const s = await sb('GET', 'passport_stamps?select=area_id,qr_codigo,created_at&passport_id=eq.' + p.id + '&order=created_at.asc&limit=200');
      const stamps = Array.isArray(s.j) ? s.j : [], got = stamps.map(z => z.area_id);
      return { passport_id: p.id, sellos: stamps.length, stamps, area_ids: got, completado: !!p.completed_at, completed_at: p.completed_at || null, draw_entry: p.draw_entry || null, contacto: !!p.contact, faltan: (c.area_ids || []).filter(id => !got.includes(id)) };
    };
    try {
      if (req.method !== 'POST' && act === 'list') { // campañas vivas (y próximas) para /planes
        const x = await sb('GET', 'passport_campaigns?select=*&status=eq.live&ends_at=gte.' + new Date().toISOString() + '&order=starts_at.asc&limit=50');
        if (!x.ok) return res.status(503).json({ ok: false, why: 'Falta ejecutar actualizacion-facil.sql (passport_campaigns).' });
        let rows = Array.isArray(x.j) ? x.j : []; if (q.city) rows = rows.filter(c => String(c.city || '').toLowerCase() === String(q.city).toLowerCase());
        return res.status(200).json({ ok: true, campaigns: rows.map(campPub) });
      }
      if (req.method !== 'POST' && act === 'get') { const c = await getCamp(q.id || q.campaign_id); if (!c) return res.status(404).json({ ok: false, why: 'Campaña no encontrada.' }); return res.status(200).json({ ok: true, campaign: campPub(c), comercios: await comerciosDe(c) }); }
      if (req.method !== 'POST' && act === 'mine_any') { const device = String(q.device_id || q.anon || ''); if (!devOk(device)) return res.status(400).json({ ok: false }); const x = await sb('GET', 'passport_campaigns?select=*&status=eq.live&starts_at=lte.' + new Date().toISOString() + '&ends_at=gte.' + new Date().toISOString() + '&order=starts_at.asc&limit=1'); if (!x.ok) return res.status(503).json({ ok: false, why: 'Falta ejecutar actualizacion-facil.sql (passport_campaigns).' }); const c = Array.isArray(x.j) && x.j[0]; if (!c) return res.status(200).json({ ok: true, campaign: null, total: 0, hechos: 0, sellos: [] }); const prog = await progreso(c, device), com = await comerciosDe(c); return res.status(200).json({ ok: true, campaign: { ...campPub(c), nombre: c.name, premio: c.prize || '', descripcion: c.description || '' }, total: c.stamps_needed, hechos: prog.sellos, sellos: com.map(z => ({ nombre: z.nombre || z.codigo || 'Comercio', ok: prog.area_ids.includes(z.area_id) })), ...prog }); }
      if (req.method !== 'POST' && act === 'mine') { const c = await getCamp(q.campaign_id || q.id), device = String(q.device_id || q.anon || ''); if (!c || !devOk(device)) return res.status(400).json({ ok: false }); return res.status(200).json({ ok: true, campaign: campPub(c), ...(await progreso(c, device)) }); }
      if (req.method !== 'POST' && act !== 'stats') return res.status(405).json({ ok: false });
      if (act === 'stamp' || act === 'contact') { // público: sellar escaneando el QR del comercio / dejar contacto para el premio
        if (db.limited(req, 30)) return res.status(429).json({ ok: false, why: 'Vas muy rápido.' });
        const device = String(b.device_id || b.anon || ''); if (!devOk(device)) return res.status(400).json({ ok: false, why: 'Falta el identificador del dispositivo.' });
        const contact = T(b.contact || b.email || '', 160);
        if (act === 'contact') { const c = await getCamp(b.campaign_id); if (!c || !contact) return res.status(400).json({ ok: false }); const y = await sb('PATCH', 'passports?campaign_id=eq.' + c.id + '&device_id=eq.' + encodeURIComponent(device), { contact }, 'return=minimal'); return res.status(200).json({ ok: !!y.ok, ...(await progreso(c, device)) }); }
        const codigo = String(b.codigo || b.code || '').toUpperCase();
        if (!/^CV-[A-Z0-9]{6}$/.test(codigo)) return res.status(400).json({ ok: false, why: 'Escanea el QR del comercio (código CV-XXXXXX).' });
        const qx = await sb('GET', 'qr_puntos?select=codigo,nombre,area_id,estado&codigo=eq.' + codigo + '&limit=1'), qr = Array.isArray(qx.j) && qx.j[0];
        if (!qr || !qr.area_id) return res.status(404).json({ ok: false, why: 'Ese QR no está ligado a ningún comercio.' });
        if (['revocado', 'rechazado'].includes(String(qr.estado || ''))) return res.status(403).json({ ok: false, why: 'Ese QR ya no está activo.' });
        let c = await getCamp(b.campaign_id);
        if (!c) { // sin campaña indicada: la viva que contiene este comercio (si hay varias, que elija)
          const x = await sb('GET', 'passport_campaigns?select=*&status=eq.live&area_ids=cs.{' + qr.area_id + '}&limit=10');
          const rows = (Array.isArray(x.j) ? x.j : []).filter(z => Date.parse(z.starts_at) <= Date.now() && Date.parse(z.ends_at) >= Date.now());
          if (rows.length > 1) return res.status(200).json({ ok: false, elegir: rows.map(campPub), why: 'Este comercio está en varias campañas: elige una.' });
          c = rows[0] || null;
        }
        if (!c) return res.status(404).json({ ok: false, why: 'No hay campaña activa para este comercio.' });
        if (c.status !== 'live') return res.status(200).json({ ok: false, why: 'La campaña no está activa.' });
        if (Date.parse(c.starts_at) > Date.now()) return res.status(200).json({ ok: false, why: 'La campaña aún no ha empezado.' });
        if (Date.parse(c.ends_at) < Date.now()) return res.status(200).json({ ok: false, why: 'La campaña ya ha terminado.' });
        if (!(c.area_ids || []).includes(qr.area_id)) return res.status(200).json({ ok: false, why: 'Este comercio no forma parte de la campaña.' });
        let px = await sb('POST', 'passports?on_conflict=campaign_id,device_id', { campaign_id: c.id, device_id: device, ...(contact ? { contact } : {}) }, 'resolution=merge-duplicates,return=representation');
        let p = Array.isArray(px.j) && px.j[0];
        if (!p) { const g = await sb('GET', 'passports?select=*&campaign_id=eq.' + c.id + '&device_id=eq.' + encodeURIComponent(device) + '&limit=1'); p = Array.isArray(g.j) && g.j[0]; }
        if (!p) return res.status(503).json({ ok: false, why: 'Falta ejecutar actualizacion-facil.sql (passports).' });
        if (contact && !p.contact) { try { await sb('PATCH', 'passports?id=eq.' + p.id, { contact }, 'return=minimal'); } catch (e) { } }
        const sx = await sb('POST', 'passport_stamps?on_conflict=passport_id,area_id', { campaign_id: c.id, passport_id: p.id, area_id: qr.area_id, qr_codigo: codigo }, 'resolution=ignore-duplicates,return=representation');
        if (!sx.ok) return res.status(503).json({ ok: false, why: 'Falta ejecutar actualizacion-facil.sql (passport_stamps).' });
        const nuevo = Array.isArray(sx.j) && sx.j.length > 0;
        let prog = await progreso(c, device);
        if (prog.sellos >= c.stamps_needed && !prog.completado) { // completar = entrada en el sorteo, en la misma operación
          for (let i = 0; i < 3 && !prog.completado; i++) {
            const entry = 'CV-P-' + require('crypto').randomBytes(4).toString('hex').toUpperCase().slice(0, 6);
            const y = await sb('PATCH', 'passports?id=eq.' + p.id + '&completed_at=is.null', { completed_at: new Date().toISOString(), draw_entry: entry, ...(contact ? { contact } : {}) }, 'return=representation');
            if (y.ok && Array.isArray(y.j) && y.j[0]) prog = await progreso(c, device);
            else if (y.ok) prog = await progreso(c, device); // otro sello simultáneo ya lo completó
          }
        }
        if (nuevo && (prog.completado || c.stamps_needed - prog.sellos === 1)) // push solo en el momento que importa
          await pushNotify({ device_id: device, dedupe: 'passport:' + c.id + ':' + prog.sellos,
            title: prog.completado ? '¡Pasaporte completo!' : 'Te falta un sello',
            body: prog.completado ? ('Ya estás en el sorteo de ' + c.name + '.') : ('Un sello más y completas ' + c.name + '.'),
            url: '/planes?t=ruta', tag: 'cv-passport-' + c.id, urgency: 'high' });
        return res.status(200).json({ ok: true, nuevo, comercio: qr.nombre || '', campaign: campPub(c), ...prog, why: nuevo ? (prog.completado ? '¡Pasaporte completo! Ya estás en el sorteo.' : 'Sello conseguido.') : 'Ya tienes el sello de este comercio.' });
      }
      // organizador / administrador
      const au = await authOrg(), isAdm = !!(au && au.org && au.org.all_data), oid = au && au.org && au.org.id ? String(au.org.id) : '';
      if (!isAdm && !oid) return res.status(401).json({ ok: false, why: 'Solo organizador o administrador.' });
      const puede = c => isAdm || (c && c.org_id && String(c.org_id) === oid);
      if (act === 'create' || act === 'update') {
        let areaIds = (Array.isArray(b.area_ids) ? b.area_ids : []).filter(uuid);
        const codigos = (Array.isArray(b.codigos) ? b.codigos : []).map(x => String(x).toUpperCase()).filter(x => /^CV-[A-Z0-9]{6}$/.test(x)).slice(0, 100);
        if (codigos.length) { const x = await sb('GET', 'qr_puntos?select=codigo,area_id&codigo=in.(' + codigos.join(',') + ')&limit=200'); (Array.isArray(x.j) ? x.j : []).forEach(r => { if (uuid(r.area_id) && !areaIds.includes(r.area_id)) areaIds.push(r.area_id); }); }
        const starts = Date.parse(b.starts_at), ends = Date.parse(b.ends_at);
        const fields = {};
        if (b.name != null) fields.name = T(b.name, 120); if (b.description != null) fields.description = T(b.description, 500); if (b.city != null) fields.city = T(b.city, 80);
        if (b.prize != null) fields.prize = T(b.prize, 200); if (areaIds.length) fields.area_ids = areaIds;
        if (b.stamps_needed != null) fields.stamps_needed = Math.max(1, Math.min(100, Math.round(+b.stamps_needed) || 1));
        if (isFinite(starts)) fields.starts_at = new Date(starts).toISOString(); if (isFinite(ends)) fields.ends_at = new Date(ends).toISOString();
        if (b.draw_at != null) fields.draw_at = isFinite(Date.parse(b.draw_at)) ? new Date(Date.parse(b.draw_at)).toISOString() : null;
        if (uuid(b.route_id)) fields.route_id = b.route_id;
        if (['draft', 'live', 'closed'].includes(String(b.status || ''))) fields.status = String(b.status);
        if (act === 'create') {
          if (!fields.name || !areaIds.length || !isFinite(starts) || !isFinite(ends) || ends <= starts) return res.status(400).json({ ok: false, why: 'Faltan nombre, comercios (area_ids o codigos QR) o ventana de fechas válida.' });
          const row = { name: fields.name, description: fields.description || '', city: fields.city || '', area_ids: areaIds, stamps_needed: fields.stamps_needed || Math.min(areaIds.length, 3), starts_at: fields.starts_at, ends_at: fields.ends_at, prize: fields.prize || '', draw_at: fields.draw_at || null, route_id: fields.route_id || null, status: fields.status || 'draft', org_id: isAdm && uuid(b.org_id) ? b.org_id : (uuid(oid) ? oid : null) };
          const x = await sb('POST', 'passport_campaigns', row, 'return=representation'), r0 = Array.isArray(x.j) && x.j[0];
          return res.status(r0 ? 200 : 503).json(r0 ? { ok: true, campaign: campPub(r0), comercios: await comerciosDe(r0) } : { ok: false, why: 'Falta ejecutar actualizacion-facil.sql (passport_campaigns).' });
        }
        const c = await getCamp(b.id || b.campaign_id); if (!c) return res.status(404).json({ ok: false }); if (!puede(c)) return res.status(403).json({ ok: false, why: 'No es tu campaña.' });
        if (!Object.keys(fields).length) return res.status(400).json({ ok: false, why: 'Nada que actualizar.' });
        fields.updated_at = new Date().toISOString();
        const x = await sb('PATCH', 'passport_campaigns?id=eq.' + c.id, fields, 'return=representation'), r0 = Array.isArray(x.j) && x.j[0];
        return res.status(200).json({ ok: !!r0, campaign: r0 ? campPub(r0) : null });
      }
      if (act === 'stats' || act === 'draw') {
        const c = await getCamp(b.id || b.campaign_id || q.id || q.campaign_id); if (!c) return res.status(404).json({ ok: false, why: 'Campaña no encontrada.' });
        if (!puede(c)) return res.status(403).json({ ok: false, why: 'No es tu campaña.' });
        const [pp, ss] = await Promise.all([sb('GET', 'passports?select=id,contact,completed_at,draw_entry,created_at&campaign_id=eq.' + c.id + '&order=created_at.asc&limit=5000'), sb('GET', 'passport_stamps?select=area_id,qr_codigo,created_at&campaign_id=eq.' + c.id + '&limit=20000')]);
        const pasaportes = Array.isArray(pp.j) ? pp.j : [], sellos = Array.isArray(ss.j) ? ss.j : [];
        const completados = pasaportes.filter(p => p.completed_at && p.draw_entry);
        const porComercio = {}; sellos.forEach(s => { porComercio[s.area_id] = (porComercio[s.area_id] || 0) + 1; });
        const stats = { pasaportes: pasaportes.length, sellos: sellos.length, completados: completados.length, en_sorteo: completados.length, sellos_por_comercio: porComercio, nota: 'Muestra de hasta 5000 pasaportes y 20000 sellos; los intentos duplicados no se guardan.' };
        if (act === 'stats') return res.status(200).json({ ok: true, campaign: campPub(c), comercios: await comerciosDe(c), stats, participantes: completados.map(p => ({ draw_entry: p.draw_entry, contact: p.contact || '', completed_at: p.completed_at })) });
        if (c.status === 'drawn' && c.winner_passport_id && !(isAdm && b.force)) { const w = pasaportes.find(p => p.id === c.winner_passport_id); return res.status(200).json({ ok: true, ya_sorteado: true, winner: w ? { draw_entry: w.draw_entry, contact: w.contact || '' } : null, stats }); }
        if (Date.now() < Date.parse(c.ends_at) && !b.force) return res.status(200).json({ ok: false, why: 'La campaña aún no ha terminado (force:true para sortear antes).', stats });
        if (!completados.length) return res.status(200).json({ ok: false, why: 'Nadie ha completado el pasaporte todavía.', stats });
        const w = completados[require('crypto').randomInt(completados.length)];
        const y = await sb('PATCH', 'passport_campaigns?id=eq.' + c.id, { status: 'drawn', winner_passport_id: w.id, drawn_at: new Date().toISOString(), updated_at: new Date().toISOString() }, 'return=minimal');
        return res.status(y.ok ? 200 : 503).json({ ok: !!y.ok, winner: { draw_entry: w.draw_entry, contact: w.contact || '', completed_at: w.completed_at }, stats });
      }
      if (act === 'list_admin') { const x = await sb('GET', 'passport_campaigns?select=*' + (isAdm ? '' : '&org_id=eq.' + encodeURIComponent(oid)) + '&order=created_at.desc&limit=100'); return res.status(200).json({ ok: !!x.ok, campaigns: (Array.isArray(x.j) ? x.j : []).map(c => ({ ...campPub(c), org_id: c.org_id || null })) }); }
      return res.status(400).json({ ok: false, why: 'Acción no conocida: list|get|mine|stamp|contact|create|update|stats|draw|list_admin' });
    } catch (e) { console.error('passport', e); return res.status(500).json({ ok: false, why: 'error servidor' }); }
  }
  if (q.plan === 'events') { // actividades que publican organizaciones en su panel
    const la = +q.lat, lo = +q.lng, r = Math.min(60, Math.max(1, +q.r || 10));
    if (!isFinite(la) || !isFinite(lo)) return res.status(400).json({ ok: false });
    const x = await sb('GET', 'kids_events?select=id,org_id,title,description,place_name,lat,lng,starts_at,ends_at,url,ages,price&active=eq.true&starts_at=gte.' + new Date(Date.now() - 2 * 36e5).toISOString() + '&order=starts_at.asc&limit=300');
    const rows = Array.isArray(x.j) ? x.j.filter(e => e.lat != null && kmd(la, lo, e.lat, e.lng) <= r) : [];
    const names = {}; if (rows.length) { const o = await sb('GET', 'organizations?select=id,name&id=in.(' + [...new Set(rows.map(e => e.org_id))].filter(i => /^[0-9a-f-]{8,40}$/i.test(i)).join(',') + ')'); (Array.isArray(o.j) ? o.j : []).forEach(z => { names[z.id] = z.name; }); }
    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
    return res.status(200).json({ ok: true, events: rows.slice(0, 60).map(e => ({ titulo: e.title, fecha: '', ts: Date.parse(e.starts_at), fin: Date.parse(e.ends_at || ''), lugar: e.place_name || '', la: e.lat, lo: e.lng, url: e.url || '', ages: e.ages || '', price: e.price || '', desc: e.description || '', org: names[e.org_id] || '', src: 'org', ver: true, cat: classify(e.title + ' ' + (e.description || '')), gratis: /gratis|gratuit|libre/i.test(e.price || '') ? true : null })) });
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
    if (q.ia) { const t1 = await gemx({ contents: [{ role: 'user', parts: [{ text: 'Responde solo: ok' }] }] }); out.gemini = t1.err ? t1.err : 'ok (' + t1.model + ')'; } else out.gemini = 'no se consulta (añade &ia=1 para probarlo; solo se usa en el chat con Roi)';
    if (q.ia) { const g1 = await groqx([{ role: 'user', content: 'Responde en JSON: {"ok":true}' }], { t: 8000, max: 20 }); out.groq = g1.err ? g1.err : 'ok'; } else out.groq = process.env.GROQ_API_KEY ? 'clave presente (añade &ia=1 para probarlo)' : 'sin clave GROQ_API_KEY';
    out.openrouter = process.env.OPENROUTER_API_KEY ? 'clave presente · modelos free en cadena (gemma-4-31b → glm-5.3 → openrouter/free)' : 'sin clave OPENROUTER_API_KEY';
    if (q.ia && process.env.OPENROUTER_API_KEY) { try { const o1 = await orx('Responde solo JSON {"ok":true}', 'ok', 9000); out.openrouter_prueba = o1.o ? 'ok' : o1.err } catch (e) { out.openrouter_prueba = String(e.message || e).slice(0, 80) } }
    out.buscador = process.env.SERPER_API_KEY ? 'serper' : process.env.BRAVE_API_KEY ? 'brave' : (process.env.GOOGLE_CSE_KEY && process.env.GOOGLE_CSE_CX) ? 'google-cse' : 'ninguno (solo fuentes curadas de kids_sources; opcional: SERPER_API_KEY gratis)';
    if (sbU() && sbK()) {
      const s1 = await sb('GET', 'kids_sources?select=url,lat,lng&active=eq.true&limit=500'), S1 = Array.isArray(s1.j) ? s1.j : [];
      out.fuentes_total = s1.ok ? S1.length : 'error leyendo kids_sources (¿SQL v21 ejecutado?)'; out.fuentes_cerca_de_valencia = S1.filter(x => kmd(39.47, -0.38, +x.lat, +x.lng) <= 40).length;
      const s2 = await sb('GET', 'kids_agenda?select=cell,updated_at,fail_at,why,data&cell=not.like.sites*&cell=not.like.venue*&order=updated_at.desc&limit=15'); out.agenda_guardada = Array.isArray(s2.j) ? s2.j.map(x => ({ zona: x.cell, eventos: Array.isArray(x.data) ? x.data.length : 0, actualizada: x.updated_at, fallo: x.why || null })) : 'error leyendo kids_agenda (¿SQL v21 ejecutado?)';
    }
    return res.status(200).json(out);
  }
  if (q.plan === 'presencia') { // usuarios en el mapa: una sola fila por persona en chat_msgs (sala presencia), zona ~100 m, visible 90 s
    const cleanP = (t, n) => String(t || '').replace(/[<>"']/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
    if (req.method === 'POST') {
      let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b) } catch (e) { b = {} } } b = b || {};
      const lat = Math.round(Number(b.lat) * 1000) / 1000, lng = Math.round(Number(b.lng) * 1000) / 1000, mi = Math.min(4, Math.max(0, Math.round(Number(b.mi)) || 0));
      if (!/^[a-z0-9-]{8,64}$/i.test(String(b.anon || '')) || !isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return res.status(400).json({ ok: false });
      await sb('DELETE', 'chat_msgs?sala=eq.presencia&anon=eq.' + encodeURIComponent(String(b.anon)), null, 'return=minimal'); // sin historial de ubicaciones: solo el latido actual
      const x = await sb('POST', 'chat_msgs', { sala: 'presencia', anon: String(b.anon), nick: cleanP(b.nick, 14) || 'Vecino', texto: lat + ',' + lng + ',' + mi }, 'return=minimal');
      return res.status(x.ok ? 200 : 500).json({ ok: x.ok });
    }
    const la = Number(q.lat), lo = Number(q.lng), yo = String(q.anon || '');
    if (!isFinite(la) || !isFinite(lo)) return res.status(400).json({ ok: false });
    const desde = new Date(Date.now() - 90000).toISOString();
    const x = await sb('GET', 'chat_msgs?select=anon,nick,texto,created_at&sala=eq.presencia&created_at=gte.' + encodeURIComponent(desde) + '&order=created_at.desc&limit=200');
    const vistos = {}, usuarios = [];
    (Array.isArray(x.j) ? x.j : []).forEach(r => { if (r.anon === yo || vistos[r.anon]) return; vistos[r.anon] = 1; const p = String(r.texto || '').split(','); const ula = Number(p[0]), ulo = Number(p[1]); if (isFinite(ula) && isFinite(ulo) && kmd(la, lo, ula, ulo) <= 3) usuarios.push({ nick: r.nick, mi: Math.min(4, Math.max(0, Math.round(Number(p[2])) || 0)), lat: ula, lng: ulo }); });
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ ok: true, usuarios });
  }
  if (q.plan === 'areact') { // Área activa real: check con puntos (por cercanía) y muro, guardados por area_id (SQL: area_checks y area_wall)
    res.setHeader('Cache-Control', 'no-store');
    const uuid = x => /^[0-9a-f-]{32,40}$/i.test(String(x || '')), anonOk = x => /^[a-z0-9-]{8,64}$/i.test(String(x || ''));
    const clean = (t, n) => String(t || '').replace(/[<>\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
    const bad = t => /https?:|www\.|@|\b\d[\d ().-]{7,}\d\b|t\.me|whats/i.test(t);
    let b = {}; if (req.method === 'POST') { b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b) } catch (e) { b = {} } } b = b || {}; }
    const id = String(b.id || q.id || '').replace(/^pl-/, ''); if (!uuid(id)) return res.status(400).json({ ok: false }); // pl-<uuid> = área del panel en el mapa: mismo id real
    const day = todayMad();
    const me = String(b.anon || q.anon || ''), eqd = '&area_id=eq.' + id + '&day=eq.' + day;
    const cfgArea = async () => { let ap = await sb('GET', 'area_props?select=nombre,f,cliente,org_id,responsable_email,city,lat,lng,lugar&status=eq.approved&id=eq.' + id + '&limit=1'); if (!Array.isArray(ap.j)) ap = await sb('GET', 'area_props?select=nombre,f&status=eq.approved&id=eq.' + id + '&limit=1'); const r0 = Array.isArray(ap.j) && ap.j[0]; if (r0) return { nombre: r0.nombre, cliente: r0.cliente || '', org_id: r0.org_id || null, responsable_email: r0.responsable_email || '', city: r0.city || '', area_id: id, lat: r0.lat, lng: r0.lng, lugar: r0.lugar || '', f: canonF(r0.f || {}) }; let pl = await sb('GET', 'places?select=name,info,cliente,org_id,responsable_email,city,lat,lng&id=eq.' + id + '&limit=1'); if (!Array.isArray(pl.j)) pl = await sb('GET', 'places?select=name,info&id=eq.' + id + '&limit=1'); const p0 = Array.isArray(pl.j) && pl.j[0]; if (p0) { const z = zvOf(p0.info), v = z.v2 || {}; return { nombre: p0.name, cliente: p0.cliente || '', org_id: p0.org_id || null, responsable_email: p0.responsable_email || '', city: p0.city || '', area_id: id, lat: p0.lat, lng: p0.lng, lugar: '', f: canonF({ ...(v.f || {}), ...(v.pay && v.pay.u ? { pago: { link: v.pay.u, concepto: v.pay.concepto || '', precio: v.pay.precio } } : {}) }) }; } return { nombre: null, cliente: '', org_id: null, f: {} }; };
    const resCfg = f => { const r = (f && f.reserva) || {}, horas = String(r.horas || '').split(/[ ,;]+/).map(x => x.trim()).filter(x => /^([01]\d|2[0-3]):[0-5]\d$/.test(x)).slice(0, 24), dias = String(r.dias == null || r.dias === '' ? '1,2,3,4,5,6,0' : r.dias).split(/[ ,;]+/).map(x => +x).filter(x => x >= 0 && x <= 6), bloqueos = String(r.bloqueos || '').split(/[ ,;]+/).map(x => x.trim()).filter(x => /^\d{4}-\d\d-\d\d$/.test(x)).slice(0, 60);
      return { que: String(r.que || '').slice(0, 80), acceso_que: String(r.acceso_que || '').slice(0, 80), acceso_minutos: Math.max(0, Math.min(240, Math.round(+r.acceso_minutos) || 30)), modo: r.modo || 'Cola', dias: [...new Set(dias)], horas: [...new Set(horas)].sort(), duracion: Math.max(5, Math.min(720, Math.round(+r.duracion) || 60)), plazas: +r.plazas > 0 ? Math.round(+r.plazas) : null, bloqueos }; };
    const fechaMas = (base, n) => { const d = new Date(base + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
    const horaMad = () => new Date().toLocaleTimeString('sv-SE', { timeZone: 'Europe/Madrid' }).slice(0, 5);
    const puedeGestionar = async cfg => (await permiso(req, { org_id: cfg && cfg.org_id, city: cfg && cfg.city, zona: cfg && cfg.lugar, lugar: cfg && cfg.lugar, area_id: id, responsable_email: cfg && cfg.responsable_email }, 'editar')).ok;
    const salaRows = async (sala, desde) => { const x = await sb('GET', 'chat_msgs?select=anon,texto,created_at&sala=eq.' + encodeURIComponent(sala) + (desde ? '&created_at=gte.' + encodeURIComponent(desde) : '') + '&order=created_at.desc&limit=1000'); return Array.isArray(x.j) ? x.j : null; };
    const resumen = async () => { const hasta7 = fechaMas(day, 6);
      const [c, w, o, qd, qa, qm, cfg, wz, en, rs, vd, rb, vl] = await Promise.all([sb('GET', 'area_checks?select=anon' + eqd + '&limit=1000'), sb('GET', 'area_wall?select=nick,body,created_at&hidden=eq.false&area_id=eq.' + id + '&order=created_at.desc&limit=20'), sb('GET', 'area_opinions?select=v' + eqd + '&limit=2000'), sb('GET', 'area_queue?select=num' + eqd + '&order=num.desc&limit=1'), sb('GET', 'area_queue_cur?select=actual,nota,updated_at' + eqd + '&limit=1'), anonOk(me) ? sb('GET', 'area_queue?select=num' + eqd + '&anon=eq.' + me + '&limit=1') : Promise.resolve({ j: null }), cfgArea(), salaRows('waze:' + id, new Date(Date.now() - 2 * 36e5).toISOString()), salaRows('encuesta:' + id + ':' + day), salaRows('reserva:' + id + ':' + day), salaRows('vida:' + id, new Date(Date.now() - 7 * 864e5).toISOString()), sb('GET', 'area_reservas?select=code,device_id,nombre,fecha,hora,duracion,estado,asistencia,pago_estado,pago_concepto,pago_precio&area_id=eq.' + id + '&estado=eq.reservada&fecha=gte.' + day + '&fecha=lte.' + hasta7 + '&order=fecha.asc,hora.asc&limit=1000'), sb('GET', 'agent_validations?select=id,status,que,donde,urgencia,recompensa,nota,checked_at,expires_at&area_id=eq.' + id + '&status=in.(open,done)&order=created_at.desc&limit=1')]);
      if (!Array.isArray(c.j) || !Array.isArray(w.j)) return null;
      const ov = Array.isArray(o.j) ? o.j.map(x => +x.v) : null, f = cfg.f || {};
      const waze = {}; (wz || []).forEach(x => { if (['cola', 'abierto', 'cerrado', 'incidencia', 'tranquilo'].includes(x.texto)) waze[x.texto] = (waze[x.texto] || 0) + 1; });
      const ops = f.encuesta ? String(f.encuesta.ops || '').split(/[\n|]/).map(x => x.trim()).filter(Boolean).slice(0, 6) : [], votos = ops.map(() => 0); let miVoto = null;
      (en || []).forEach(x => { const i = +x.texto; if (i >= 0 && i < ops.length) { votos[i]++; if (x.anon === me) miVoto = i; } });
      const rc = resCfg(f), plazas = rc.plazas, rows = Array.isArray(rb.j) ? rb.j : null, hm = horaMad();
      const min = h => { const p = String(h).slice(0, 5).split(':'); return (+p[0]) * 60 + (+p[1]); };
      const dias7 = rows && rc.horas.length ? Array.from({ length: 7 }, (_, i) => { const fecha = fechaMas(day, i), ds = new Date(fecha + 'T12:00:00Z').getUTCDay(), bloqueado = rc.bloqueos.includes(fecha) || !rc.dias.includes(ds);
        return { fecha, dia_semana: ds, bloqueado, horas: rc.horas.map(hora => { const ini = min(hora), ocupadas = rows.filter(x => String(x.fecha).slice(0, 10) === fecha && min(x.hora) < ini + rc.duracion && min(x.hora) + (+x.duracion || 60) > ini).length, pasada = fecha === day && hora <= hm;
          return { hora, ocupadas, quedan: plazas ? Math.max(0, plazas - ocupadas) : null, lleno: !!(plazas && ocupadas >= plazas), pasada }; }) }; }) : [];
      const mis = rows ? rows.filter(x => x.device_id === me).map(x => ({ code: x.code, nombre: x.nombre, fecha: String(x.fecha).slice(0, 10), hora: String(x.hora).slice(0, 5), duracion: x.duracion, asistencia: x.asistencia, pago_estado: x.pago_estado, pago_concepto: x.pago_concepto || '', pago_precio: x.pago_precio })) : [];
      const ocupadasHoy = rows ? rows.filter(x => String(x.fecha).slice(0, 10) === day).length : (rs ? rs.length : 0);
      let dominio = ''; try { dominio = f.pago ? new URL(f.pago.link).hostname : ''; } catch (e) { }
      const vida = (vd || []).map(x => { try { const v = JSON.parse(x.texto); return { id: v.id || '', tipo: v.tipo || 'info', titulo: v.titulo || '', txt: v.txt || '', pista: v.pista || '', premio: v.premio || '', puntos: +v.puntos || 0, hasta: v.hasta || null, cupon: v.cupon !== false, bono: !!v.clave_h, bono_importe: +v.bono_importe||0, at: x.created_at }; } catch (e) { return null; } }).filter(v => v && v.txt && (!v.hasta || Date.parse(v.hasta) > Date.now())).slice(0, 5);
      const valRow = Array.isArray(vl && vl.j) && vl.j[0] && (vl.j[0].status !== 'open' || !vl.j[0].expires_at || Date.parse(vl.j[0].expires_at) > Date.now()) ? vl.j[0] : null;
      return { hoy: c.j.length, nombre: cfg.nombre, vida, validacion: valRow ? { id: valRow.id, estado: valRow.status, que: valRow.que, donde: valRow.donde || '', urgencia: valRow.urgencia || 'normal', recompensa: valRow.recompensa || '', nota: valRow.status === 'done' ? (valRow.nota || '') : '', comprobado_en: valRow.checked_at || null, caduca: valRow.expires_at || null } : null, cliente: cfg.cliente || '', funciones: [...FCANON, 'muro'].filter(k => f[k]), muro: w.j.map(x => ({ n: x.nick || 'Vecino', t: x.body, at: x.created_at })), opin: ov ? { n: ov.length, avg: ov.length ? Math.round(ov.reduce((a, v) => a + v, 0) / ov.length * 10) / 10 : null } : null,
        cola: Array.isArray(qd.j) ? { ultimo: qd.j[0] ? qd.j[0].num : 0, actual: Array.isArray(qa.j) && qa.j[0] ? qa.j[0].actual : 0, nota: Array.isArray(qa.j) && qa.j[0] ? (qa.j[0].nota || '') : '', actualizado: Array.isArray(qa.j) && qa.j[0] ? (qa.j[0].updated_at || null) : null, mi: Array.isArray(qm.j) && qm.j[0] ? qm.j[0].num : null } : null,
        waze: wz ? { ...waze, total: Object.values(waze).reduce((a, v) => a + v, 0), ventana_h: 2 } : null,
        encuesta: f.encuesta ? { preg: f.encuesta.preg, ops, votos, total: votos.reduce((a, v) => a + v, 0), mi: miVoto } : null,
        reserva: f.reserva ? { configurada: !!(rc.horas.length && rc.plazas), que: rc.que, modo: rc.modo, duracion: rc.duracion, plazas, ocupadas: ocupadasHoy, quedan: plazas ? Math.max(0, plazas - ocupadasHoy) : null, lleno: !!(plazas && ocupadasHoy >= plazas), mi: mis.length > 0 || (rs ? rs.some(x => x.anon === me) : false), dias: dias7, mis, corta: !!(rows && rc.horas.length && plazas), acceso: rc.acceso_que ? { que: rc.acceso_que, minutos_antes: rc.acceso_minutos } : null } : null,
        agenda: f.agenda ? { titulo: f.agenda.titulo || '', dia: f.agenda.dia, hora: f.agenda.hora, plazas: f.agenda.plazas || null, txt: f.agenda.txt || '' } : null,
        pago: f.pago ? { link: f.pago.link, concepto: f.pago.concepto || '', precio: f.pago.precio, quien: cfg.cliente || cfg.nombre || '', dominio } : null }; };
    if (req.method !== 'POST') { const d = await resumen(); return d ? res.status(200).json({ ok: true, ...d }) : res.status(503).json({ ok: false, why: 'Faltan las tablas area_checks y area_wall.' }); }
    if (db.limited(req, 60)) return res.status(429).json({ ok: false, why: 'Un momento, por favor.' });
    if (!anonOk(b.anon)) return res.status(400).json({ ok: false });
    if (b.a === 'espera') { // «Estoy esperando» en una parada fija: se guarda en sala efímera, sin ubicación
      const sala = 'espera:' + id, ya = await sb('GET', 'chat_msgs?select=anon&sala=eq.' + encodeURIComponent(sala) + '&anon=eq.' + encodeURIComponent(b.anon) + '&created_at=gte.' + new Date(Date.now() - 3 * 36e5).toISOString() + '&limit=1');
      if (Array.isArray(ya.j) && ya.j.length) return res.status(200).json({ ok: true, duplicado: true });
      const r = await sb('POST', 'chat_msgs', { sala, anon: b.anon, nick: clean(b.nick, 24) || 'Vecino', texto: 'esperando' }, 'return=minimal');
      return res.status(r.ok ? 200 : 503).json({ ok: !!r.ok, why: r.ok ? '' : 'No se pudo guardar.' });
    }
    if (b.a === 'check') {
      const pl = await sb('GET', 'places?select=lat,lng,radius_m&active=eq.true&id=eq.' + id + '&limit=1'); let p = Array.isArray(pl.j) && pl.j[0];
      if (!p) { const ap = await sb('GET', 'area_props?select=lat,lng,radio&status=eq.approved&id=eq.' + id + '&limit=1'), r0 = Array.isArray(ap.j) && ap.j[0]; if (r0) p = { lat: r0.lat, lng: r0.lng, radius_m: r0.radio }; } // áreas aprobadas desde una propuesta
      if (!p) return res.status(404).json({ ok: false, why: 'Área no encontrada.' });
      const la = +b.lat, lo = +b.lng; if (!isFinite(la) || !isFinite(lo)) return res.status(200).json({ ok: false, why: 'Activa tu ubicación para hacer check.' });
      const m = Math.round(km(la, lo, +p.lat, +p.lng) * 1000), max = Math.max(60, Math.min(+p.radius_m || 100, 300)) + 50;
      if (m > max) return res.status(200).json({ ok: false, why: 'Estás a ' + m + ' m. Acércate a menos de ' + max + ' m.' });
      const r = await sb('POST', 'area_checks?on_conflict=area_id,anon,day', { area_id: id, anon: b.anon, day }, 'resolution=ignore-duplicates,return=representation');
      if (!r.ok) return res.status(503).json({ ok: false, why: 'No se pudo guardar el check.' });
      const nuevo = Array.isArray(r.j) && r.j.length > 0;
      let pasaporte = null;
      try { // un solo Check completa también el pasaporte si el área está en una campaña viva
        const cx = await sb('GET', 'passport_campaigns?select=*&status=eq.live&area_ids=cs.{' + id + '}&limit=5');
        const camp = (Array.isArray(cx.j) ? cx.j : []).find(z => Date.parse(z.starts_at) <= Date.now() && Date.parse(z.ends_at) >= Date.now());
        if (camp) {
          let px = await sb('POST', 'passports?on_conflict=campaign_id,device_id', { campaign_id: camp.id, device_id: b.anon }, 'resolution=merge-duplicates,return=representation');
          let pp = Array.isArray(px.j) && px.j[0];
          if (!pp) { const g = await sb('GET', 'passports?select=*&campaign_id=eq.' + camp.id + '&device_id=eq.' + encodeURIComponent(b.anon) + '&limit=1'); pp = Array.isArray(g.j) && g.j[0]; }
          if (pp) {
            const sx = await sb('POST', 'passport_stamps?on_conflict=passport_id,area_id', { campaign_id: camp.id, passport_id: pp.id, area_id: id, qr_codigo: 'CHECK-GPS' }, 'resolution=ignore-duplicates,return=representation');
            const st = await sb('GET', 'passport_stamps?select=area_id&passport_id=eq.' + pp.id + '&limit=200');
            const sellos = Array.isArray(st.j) ? st.j.length : 0;
            let completado = !!pp.completed_at;
            if (sellos >= camp.stamps_needed && !completado) {
              const entry = 'CV-P-' + require('crypto').randomBytes(4).toString('hex').toUpperCase().slice(0, 6);
              const y = await sb('PATCH', 'passports?id=eq.' + pp.id + '&completed_at=is.null', { completed_at: new Date().toISOString(), draw_entry: entry }, 'return=representation');
              completado = !!(y.ok && Array.isArray(y.j) && y.j[0]) || completado;
            }
            pasaporte = { campaign_id: camp.id, nombre: camp.name, sellos, total: camp.stamps_needed, nuevo_sello: !!(sx.ok && Array.isArray(sx.j) && sx.j.length), completado };
          }
        }
      } catch (e) { }
      const d = await resumen();
      return res.status(200).json({ ok: true, nuevo, pts: nuevo ? 15 : 0, hoy: d ? d.hoy : null, pasaporte });
    }
    if (b.a === 'darvida') { // cliente da vida en 10 segundos: turno, descuento, obras, nueva info
      const cfg = await cfgArea(); if (!(await puedeGestionar(cfg))) return res.status(401).json({ ok: false, why: 'Solo el responsable del área' });
      const tipo = ['turno', 'descuento', 'obras', 'info', 'reserva', 'cofre'].includes(String(b.tipo || '')) ? String(b.tipo) : 'info';
      const txt = clean(b.txt, 180); if (txt.length < 3) return res.status(400).json({ ok: false, why: 'Escribe el aviso en una frase.' });
      const horas = Math.max(1, Math.min(168, Math.round(+b.horas) || 24));
      const vida = { id: require('crypto').randomBytes(8).toString('hex'), tipo, titulo: clean(b.titulo, 90), txt, pista: tipo === 'cofre' ? clean(b.pista || txt, 180) : '', premio: tipo === 'cofre' ? clean(b.premio, 140) : '', puntos: tipo === 'cofre' ? Math.max(0, Math.min(500, Math.round(+b.puntos) || 50)) : 0, hasta: new Date(Date.now() + horas * 36e5).toISOString(), cupon: (tipo === 'descuento' || tipo === 'cofre') && b.cupon !== false, clave_h: tipo === 'descuento' && clean(b.clave, 40) ? require('crypto').createHash('sha256').update(clean(b.clave, 40).toUpperCase()).digest('hex') : '', bono_importe: tipo === 'descuento' ? Math.max(0, Math.min(1000, Math.round((+b.bono_importe||0)*100)/100)) : 0 };
      const r = await sb('POST', 'chat_msgs', { sala: 'vida:' + id, anon: b.anon, nick: clean(cfg.cliente || cfg.nombre || 'El sitio', 24), texto: JSON.stringify(vida) }, 'return=minimal');
      if (!r.ok) return res.status(503).json({ ok: false, why: 'No se pudo publicar.' });
      const u = new URLSearchParams({ t: 'vivas', k: 'area', id, n: cfg.nombre || 'Área activa' });
      if (cfg.lat != null && cfg.lng != null) { u.set('lat', (+cfg.lat).toFixed(5)); u.set('lng', (+cfg.lng).toFixed(5)); }
      try { await pushNotify({ kind: 'area', id, title: (cfg.nombre || 'Tu área') + ': ' + (vida.titulo || txt), body: txt, url: '/planes?' + u.toString(), tag: 'cv-vida-' + id, urgency: 'high' }); } catch (e) { }
      return res.status(200).json({ ok: true, vida, ...(await resumen()) });
    }
    if (b.a === 'cupon_reclamar') { // descuento Dar vida -> QR/código único por persona, caduca con el aviso
      const vd = await salaRows('vida:' + id, new Date(Date.now() - 7 * 864e5).toISOString());
      const v = (vd || []).map(x => { try { return JSON.parse(x.texto); } catch (e) { return null; } }).find(z => z && z.tipo === 'descuento' && z.cupon !== false && (!b.vida_id || z.id === b.vida_id) && (!z.hasta || Date.parse(z.hasta) > Date.now()));
      if (!v) return res.status(200).json({ ok: false, why: 'Ese descuento ya no está activo.' });
      if (v.clave_h && require('crypto').createHash('sha256').update(String(b.clave || '').trim().toUpperCase()).digest('hex') !== v.clave_h) return res.status(200).json({ ok: false, why: 'Este bono necesita el código de compra que te da el comercio al pagar.' });
      const vidaKey = v.id || ('legacy-' + Buffer.from(String(v.titulo || '') + '|' + String(v.txt || '')).toString('hex').slice(0, 24));
      const code = 'CV-D-' + require('crypto').randomBytes(4).toString('hex').toUpperCase().slice(0, 6);
      const row = { area_id: id, vida_key: vidaKey, anon: b.anon, code, titulo: clean(v.titulo, 90), txt: clean(v.txt, 180), expires_at: v.hasta || new Date(Date.now() + 24 * 36e5).toISOString() };
      let r = await sb('POST', 'area_cupones?on_conflict=area_id,vida_key,anon', row, 'resolution=ignore-duplicates,return=representation');
      let cupon = Array.isArray(r.j) && r.j[0];
      if (!cupon) { const g = await sb('GET', 'area_cupones?select=code,titulo,txt,expires_at,redeemed_at&area_id=eq.' + id + '&vida_key=eq.' + encodeURIComponent(vidaKey) + '&anon=eq.' + encodeURIComponent(b.anon) + '&limit=1'); cupon = Array.isArray(g.j) && g.j[0]; }
      if (!cupon) return res.status(503).json({ ok: false, why: 'Falta ejecutar el SQL de cupones.' });
      const movs = v.bono_importe ? await salaRows('bono:' + id + ':' + cupon.code, new Date(0).toISOString()) : [];
      const gastado = (movs||[]).reduce((t,x)=>{try{return t+(+JSON.parse(x.texto).importe||0)}catch(e){return t}},0);
      return res.status(200).json({ ok: true, cupon: { code: cupon.code, titulo: cupon.titulo, txt: cupon.txt, expires_at: cupon.expires_at, redeemed_at: cupon.redeemed_at || null, saldo: v.bono_importe ? Math.max(0, Math.round((v.bono_importe-gastado)*100)/100) : null, gastado } });
    }
    if (b.a === 'cupon_canjear') { // solo responsable: un código, un canje
      const cfg = await cfgArea(); if (!(await puedeGestionar(cfg))) return res.status(401).json({ ok: false, why: 'Solo el responsable del área' });
      const code = String(b.code || '').trim().toUpperCase(); if (!/^CV-[DC]-[A-Z0-9]{6}$/.test(code)) return res.status(400).json({ ok: false, why: 'Código no válido.' });
      const g = await sb('GET', 'area_cupones?select=code,titulo,txt,expires_at,redeemed_at&area_id=eq.' + id + '&code=eq.' + encodeURIComponent(code) + '&limit=1');
      const c0 = Array.isArray(g.j) && g.j[0]; if (!c0) return res.status(200).json({ ok: false, why: 'Código no encontrado en esta área.' });
      if (c0.redeemed_at) return res.status(200).json({ ok: false, why: 'Ya estaba canjeado / saldo agotado.', cupon: c0 });
      if (Date.parse(c0.expires_at) <= Date.now()) return res.status(200).json({ ok: false, why: 'Cupón caducado.', cupon: c0 });
      const importe = Math.round((+b.importe || 0) * 100) / 100;
      if (importe > 0) { // bono parcial simple: el comercio informa el importe, queda registrado; pagos/liquidación por fuera
        const vd = await salaRows('vida:' + id, new Date(Date.now() - 30 * 864e5).toISOString());
        const v = (vd || []).map(x => { try { return JSON.parse(x.texto); } catch (e) { return null; } }).find(z => z && z.tipo === 'descuento' && +z.bono_importe > 0);
        const total = v ? +v.bono_importe : 0;
        if (!total) return res.status(200).json({ ok: false, why: 'Este cupón no es un bono con saldo. Canjéalo sin importe.' });
        const movs = await salaRows('bono:' + id + ':' + code, new Date(0).toISOString());
        const gastado = (movs || []).reduce((t, x) => { try { return t + (+JSON.parse(x.texto).importe || 0); } catch (e) { return t; } }, 0);
        const saldo = Math.round((total - gastado) * 100) / 100;
        if (importe > saldo) return res.status(200).json({ ok: false, why: 'Solo quedan ' + saldo.toFixed(2) + ' € de saldo.', saldo });
        const ins = await sb('POST', 'chat_msgs', { sala: 'bono:' + id + ':' + code, anon: clean(b.anon, 40), nick: clean(cfg.cliente || cfg.nombre || 'Comercio', 24), texto: JSON.stringify({ importe, at: new Date().toISOString(), area_id: id, code }) }, 'return=minimal');
        if (!ins.ok) return res.status(503).json({ ok: false, why: 'No se pudo registrar el importe.' });
        const queda = Math.round((saldo - importe) * 100) / 100;
        if (queda <= 0) await sb('PATCH', 'area_cupones?area_id=eq.' + id + '&code=eq.' + encodeURIComponent(code) + '&redeemed_at=is.null', { redeemed_at: new Date().toISOString(), redeemed_by: clean(b.anon, 40) }, 'return=minimal');
        return res.status(200).json({ ok: true, importe, saldo: queda, cupon: c0 });
      }
      const r = await sb('PATCH', 'area_cupones?area_id=eq.' + id + '&code=eq.' + encodeURIComponent(code) + '&redeemed_at=is.null', { redeemed_at: new Date().toISOString(), redeemed_by: clean(b.anon, 40) }, 'return=representation');
      const c1 = Array.isArray(r.j) && r.j[0];
      return c1 ? res.status(200).json({ ok: true, cupon: c1 }) : res.status(200).json({ ok: false, why: 'Ya estaba canjeado.' });
    }

    if (b.a === 'cofre_abrir') { // juego de cofres: pista en el área/reto, Check GPS o QR del sitio abre, premio/puntos/cupón una sola vez por persona
      const cfg = await cfgArea(), vd = await salaRows('vida:' + id, new Date(Date.now() - 7 * 864e5).toISOString());
      const v = (vd || []).map(x => { try { return JSON.parse(x.texto); } catch (e) { return null; } }).find(z => z && z.tipo === 'cofre' && (!b.vida_id || z.id === b.vida_id) && (!z.hasta || Date.parse(z.hasta) > Date.now()));
      if (!v) return res.status(200).json({ ok: false, why: 'Ese cofre ya no está activo.' });
      let dentro = false, dist = null;
      const la = +b.lat, lo = +b.lng;
      if (isFinite(la) && isFinite(lo) && cfg.lat != null && cfg.lng != null) { dist = Math.round(km(la, lo, +cfg.lat, +cfg.lng) * 1000); dentro = dist <= 180; }
      if (!dentro && b.qr) { const qx = await sb('GET', 'qr_puntos?select=codigo&area_id=eq.' + id + '&codigo=eq.' + encodeURIComponent(String(b.qr).trim().toUpperCase()) + '&limit=1'); dentro = Array.isArray(qx.j) && qx.j.length > 0; }
      if (!dentro) return res.status(200).json({ ok: false, why: dist != null ? 'Estás a ' + dist + ' m del cofre. Acércate o escanea el QR del sitio.' : 'Activa tu ubicación o escanea el QR del sitio para abrir el cofre.' });
      const vidaKey = 'cofre:' + (v.id || 'legacy'), code = 'CV-C-' + require('crypto').randomBytes(4).toString('hex').toUpperCase().slice(0, 6);
      const row = { area_id: id, vida_key: vidaKey, anon: b.anon, code, titulo: clean(v.titulo || 'Cofre abierto', 90), txt: clean(v.premio || v.txt, 180), expires_at: v.hasta || new Date(Date.now() + 24 * 36e5).toISOString() };
      const r = await sb('POST', 'area_cupones?on_conflict=area_id,vida_key,anon', row, 'resolution=ignore-duplicates,return=representation');
      let cupon = Array.isArray(r.j) && r.j[0]; const nuevo = !!cupon;
      if (!cupon) { const g = await sb('GET', 'area_cupones?select=code,titulo,txt,expires_at,redeemed_at&area_id=eq.' + id + '&vida_key=eq.' + encodeURIComponent(vidaKey) + '&anon=eq.' + encodeURIComponent(b.anon) + '&limit=1'); cupon = Array.isArray(g.j) && g.j[0]; }
      if (!cupon) return res.status(503).json({ ok: false, why: 'Falta ejecutar el SQL de cupones/cofres.' });
      return res.status(200).json({ ok: true, nuevo, pts: nuevo ? (+v.puntos || 50) : 0, premio: v.premio || '', cupon: { code: cupon.code, titulo: cupon.titulo, txt: cupon.txt, expires_at: cupon.expires_at, redeemed_at: cupon.redeemed_at || null } });
    }
    if (b.a === 'acceso') { // código temporal para cosa/sala/taquilla ligado a tu reserva: solo en su ventana, caduca solo
      const cfg = await cfgArea(), rc = resCfg(cfg.f), codeR = String(b.code || '').trim().toUpperCase();
      if (!rc.acceso_que) return res.status(200).json({ ok: false, why: 'Esta área no tiene acceso con código.' });
      if (!/^CV-R-[A-Z0-9]{6}$/.test(codeR)) return res.status(400).json({ ok: false, why: 'Código de reserva no válido.' });
      const g = await sb('GET', 'area_reservas?select=code,fecha,hora,duracion,estado&area_id=eq.' + id + '&code=eq.' + encodeURIComponent(codeR) + '&device_id=eq.' + encodeURIComponent(b.anon) + '&estado=eq.reservada&limit=1');
      const rv = Array.isArray(g.j) && g.j[0]; if (!rv) return res.status(200).json({ ok: false, why: 'Esa reserva no está activa en este móvil.' });
      const fecha = String(rv.fecha).slice(0, 10), min = h => { const p = String(h).slice(0, 5).split(':'); return (+p[0]) * 60 + (+p[1]); };
      if (fecha !== day) return res.status(200).json({ ok: false, why: fecha > day ? 'Tu código saldrá el día de la reserva, ' + (rc.acceso_minutos || 30) + ' min antes.' : 'Esa reserva ya pasó.' });
      const ahora = min(horaMad()), ini = min(rv.hora), fin = ini + (+rv.duracion || rc.duracion || 60);
      if (ahora < ini - (rc.acceso_minutos || 30)) return res.status(200).json({ ok: false, why: 'Aún no: tu código sale ' + (rc.acceso_minutos || 30) + ' min antes de las ' + String(rv.hora).slice(0, 5) + '.' });
      if (ahora > fin + 15) return res.status(200).json({ ok: false, why: 'Tu ventana de acceso ya terminó.' });
      const ex = await sb('GET', 'area_accesos?select=code,que,expires_at,used_at&area_id=eq.' + id + '&reserva_code=eq.' + encodeURIComponent(codeR) + '&limit=1');
      let ac = Array.isArray(ex.j) && ex.j[0];
      if (!ac) {
        const expires = new Date(Date.now() + Math.max(5, fin + 15 - ahora) * 60000).toISOString();
        for (let i = 0; i < 5 && !ac; i++) {
          const code = String(Math.floor(100000 + Math.random() * 900000));
          const r = await sb('POST', 'area_accesos?on_conflict=area_id,reserva_code', { area_id: id, reserva_code: codeR, anon: b.anon, code, que: rc.acceso_que, expires_at: expires }, 'resolution=ignore-duplicates,return=representation');
          ac = Array.isArray(r.j) && r.j[0];
          if (!ac && r.ok) { const g2 = await sb('GET', 'area_accesos?select=code,que,expires_at,used_at&area_id=eq.' + id + '&reserva_code=eq.' + encodeURIComponent(codeR) + '&limit=1'); ac = Array.isArray(g2.j) && g2.j[0]; }
          if (!r.ok && !ac) return res.status(503).json({ ok: false, why: 'Falta ejecutar el SQL de accesos (sección 11).' });
        }
      }
      if (!ac) return res.status(503).json({ ok: false, why: 'No se pudo generar tu código. Inténtalo otra vez.' });
      return res.status(200).json({ ok: true, acceso: { code: ac.code, que: ac.que || rc.acceso_que, expires_at: ac.expires_at, used_at: ac.used_at || null } });
    }
    if (b.a === 'muro') {
      const t = clean(b.t, 200); if (t.length < 2) return res.status(400).json({ ok: false, why: 'Escribe algo.' });
      if (bad(t)) return res.status(200).json({ ok: false, why: 'Sin enlaces, correos ni teléfonos, por favor.' });
      const r = await sb('POST', 'area_wall', { area_id: id, anon: b.anon, nick: clean(b.nick, 24) || 'Vecino', body: t }, 'return=minimal');
      if (!r.ok) return res.status(503).json({ ok: false, why: 'No se pudo publicar.' });
      return res.status(200).json({ ok: true, ...(await resumen()) });
    }
    if (b.a === 'opinar') {
      const v = Math.round(+b.v); if (!(v >= 1 && v <= 5)) return res.status(400).json({ ok: false });
      const r = await sb('POST', 'area_opinions?on_conflict=area_id,anon,day', { area_id: id, anon: b.anon, day, v }, 'resolution=ignore-duplicates,return=representation');
      if (!r.ok) return res.status(503).json({ ok: false, why: 'No se pudo guardar tu opinión.' });
      return res.status(200).json({ ok: true, nuevo: Array.isArray(r.j) && r.j.length > 0, ...(await resumen()) });
    }
    if (b.a === 'turno') { // número de turno por área y día; si ya tienes uno, te devuelve el mismo
      for (let i = 0; i < 4; i++) {
        const d0 = await resumen(); if (d0 && d0.cola && d0.cola.mi) return res.status(200).json({ ok: true, nuevo: false, ...d0 });
        const n = ((d0 && d0.cola && d0.cola.ultimo) || 0) + 1;
        const r = await sb('POST', 'area_queue', { area_id: id, anon: b.anon, day, num: n }, 'return=minimal');
        if (r.ok) return res.status(200).json({ ok: true, nuevo: true, ...(await resumen()) });
      }
      return res.status(503).json({ ok: false, why: 'Ahora mismo hay mucha cola. Inténtalo otra vez.' });
    }
    if (b.a === 'siguiente' || b.a === 'cola_pos') { // el cliente informa por qué número va la cola; el vecino lo ve en la ficha
      const cfg = await cfgArea(); if (!(await puedeGestionar(cfg))) return res.status(401).json({ ok: false, why: 'Solo el responsable del área' });
      const d0 = await resumen(); if (!d0 || !d0.cola) return res.status(503).json({ ok: false });
      const actual = b.a === 'cola_pos' ? Math.max(0, Math.min(d0.cola.ultimo, Math.round(+b.actual) || 0)) : Math.min(d0.cola.ultimo, d0.cola.actual + 1);
      const nota = b.nota != null ? clean(b.nota, 90) : (d0.cola.nota || '');
      let r = await sb('POST', 'area_queue_cur?on_conflict=area_id,day', { area_id: id, day, actual, nota, updated_at: new Date().toISOString() }, 'resolution=merge-duplicates,return=minimal');
      if (!r.ok) r = await sb('POST', 'area_queue_cur?on_conflict=area_id,day', { area_id: id, day, actual }, 'resolution=merge-duplicates,return=minimal'); // SQL aún sin nota
      return r.ok ? res.status(200).json({ ok: true, ...(await resumen()) }) : res.status(503).json({ ok: false });
    }
    if (b.a === 'waze') { // info dinámica tipo Waze: botones fijos, caduca a las 2 h, 1 aviso por persona y media hora
      const tipo = String(b.tipo || ''); if (!['cola', 'abierto', 'cerrado', 'incidencia', 'tranquilo'].includes(tipo)) return res.status(400).json({ ok: false, why: 'Tipo de aviso no válido.' });
      const sala = 'waze:' + id, ya = await sb('GET', 'chat_msgs?select=anon&sala=eq.' + encodeURIComponent(sala) + '&anon=eq.' + encodeURIComponent(b.anon) + '&created_at=gte.' + new Date(Date.now() - 18e5).toISOString() + '&limit=1');
      if (Array.isArray(ya.j) && ya.j.length) return res.status(200).json({ ok: true, duplicado: true, ...(await resumen()) });
      const r = await sb('POST', 'chat_msgs', { sala, anon: b.anon, nick: clean(b.nick, 24) || 'Vecino', texto: tipo }, 'return=minimal');
      return r.ok ? res.status(200).json({ ok: true, ...(await resumen()) }) : res.status(503).json({ ok: false, why: 'No se pudo guardar el aviso.' });
    }
    if (b.a === 'encuesta') { // 1 voto por persona y día
      const cfg = await cfgArea(), ops = cfg.f.encuesta ? String(cfg.f.encuesta.ops || '').split(/[\n|]/).filter(x => x.trim()) : [], op = Math.round(+b.op);
      if (!ops.length || !(op >= 0 && op < ops.length)) return res.status(400).json({ ok: false, why: 'Esta área no tiene encuesta activa.' });
      const sala = 'encuesta:' + id + ':' + day, ya = await sb('GET', 'chat_msgs?select=anon&sala=eq.' + encodeURIComponent(sala) + '&anon=eq.' + encodeURIComponent(b.anon) + '&limit=1');
      if (Array.isArray(ya.j) && ya.j.length) return res.status(200).json({ ok: true, duplicado: true, ...(await resumen()) });
      const r = await sb('POST', 'chat_msgs', { sala, anon: b.anon, nick: clean(b.nick, 24) || 'Vecino', texto: String(op) }, 'return=minimal');
      return r.ok ? res.status(200).json({ ok: true, ...(await resumen()) }) : res.status(503).json({ ok: false, why: 'No se pudo guardar el voto.' });
    }
    if (b.a === 'reserva_cancel') {
      const code = String(b.code || '').toUpperCase(); if (!/^CV-R-[A-Z0-9]{6}$/.test(code)) return res.status(400).json({ ok: false, why: 'Código no válido.' });
      const r = await sb('PATCH', 'area_reservas?code=eq.' + encodeURIComponent(code) + '&device_id=eq.' + encodeURIComponent(b.anon) + '&area_id=eq.' + id + '&estado=eq.reservada', { estado: 'cancelada' }, 'return=representation');
      if (!r.ok) return res.status(503).json({ ok: false, why: 'No se pudo cancelar. ¿SQL de reservas ejecutado?' });
      if (!Array.isArray(r.j) || !r.j.length) return res.status(200).json({ ok: false, why: 'Esa reserva no está activa en este móvil.' });
      return res.status(200).json({ ok: true, cancelada: code, ...(await resumen()) });
    }
    if (b.a === 'reserva') {
      const cfg = await cfgArea(), rc = resCfg(cfg.f);
      if (!cfg.f.reserva) return res.status(400).json({ ok: false, why: 'Esta área no acepta reservas.' });
      if (b.fecha || b.hora) { // reserva corta: día, hora, nombre y listo, sin cuenta
        const fecha = String(b.fecha || ''), hora = String(b.hora || ''), nombre = clean(b.nombre, 60), email = String(b.email || '').trim().slice(0, 120);
        if (!/^\d{4}-\d\d-\d\d$/.test(fecha) || fecha < day || fecha > fechaMas(day, 6)) return res.status(400).json({ ok: false, why: 'Elige un día de los próximos 7.' });
        if (!rc.horas.includes(hora)) return res.status(400).json({ ok: false, why: 'Esa hora no está disponible.' });
        if (!rc.plazas) return res.status(400).json({ ok: false, why: 'Falta configurar las plazas por hora en el panel.' });
        const ds = new Date(fecha + 'T12:00:00Z').getUTCDay();
        if (rc.bloqueos.includes(fecha) || !rc.dias.includes(ds)) return res.status(200).json({ ok: false, why: 'Ese día está cerrado.' });
        if (fecha === day && hora <= horaMad()) return res.status(200).json({ ok: false, why: 'Esa hora ya ha pasado.' });
        if (nombre.length < 2) return res.status(400).json({ ok: false, why: 'Pon tu nombre.' });
        if (email && !/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ ok: false, why: 'Ese correo no parece válido.' });
        const pago = cfg.f.pago || null, pagoEstado = pago ? 'pendiente' : 'sin_pago';
        let rpc = null, code = '';
        for (let i = 0; i < 5; i++) {
          code = 'CV-R-' + Array.from({ length: 6 }, () => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 31)]).join('');
          const r = await sb('POST', 'rpc/cv_reservar', { p_area: id, p_device: b.anon, p_nombre: nombre, p_email: email, p_fecha: fecha, p_hora: hora, p_duracion: rc.duracion, p_plazas: rc.plazas, p_code: code, p_pago_estado: pagoEstado, p_concepto: pago ? (pago.concepto || rc.que || cfg.nombre || '') : '', p_precio: pago ? pago.precio : null });
          rpc = r.j; if (r.ok && rpc && rpc.why !== 'codigo_repetido') break;
          if (!r.ok) return res.status(503).json({ ok: false, why: 'Reservas aún no activas: falta ejecutar el SQL nuevo (area_reservas).' });
        }
        if (!rpc || !rpc.ok) return res.status(200).json({ ok: false, why: rpc && rpc.why === 'completo' ? 'Esa hora se acaba de llenar. Elige otra.' : rpc && rpc.why === 'max_2' ? 'Ya tienes 2 reservas activas. Cancela una para reservar otra.' : 'No se pudo reservar.', ...(await resumen()) });
        let emailEnviado = false;
        if (email && process.env.RESEND_API_KEY && process.env.RESEND_FROM) { // dominio verificado en Resend o no sale
          try { const e2 = x => String(x || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
            const rr = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: 'Bearer ' + process.env.RESEND_API_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ from: process.env.RESEND_FROM, to: [email], subject: 'Reserva ' + code + ' · ' + (cfg.nombre || 'CitizenVoice'), html: '<p><b>' + e2(cfg.nombre || '') + '</b>' + (rc.que ? ' · ' + e2(rc.que) : '') + '</p><p>' + fecha + ' · ' + hora + ' · ' + e2(nombre) + '</p><p>Código: <b>' + code + '</b></p>' + (pago ? '<p>Pago pendiente: se paga en el enlace oficial, no aquí.</p>' : '') }) });
            emailEnviado = rr.ok; } catch (e) { }
        }
        return res.status(200).json({ ok: true, reserva_hecha: { code, fecha, hora, duracion: rc.duracion, nombre, que: rc.que, area: cfg.nombre, pago_estado: pagoEstado, pago: pago ? { link: pago.link, concepto: pago.concepto || '', precio: pago.precio, quien: cfg.cliente || cfg.nombre || '' } : null }, email_enviado: emailEnviado, ...(await resumen()) });
      }
      const plazas = rc.plazas; // compatibilidad: plaza del día sin hora (versión anterior)
      const sala = 'reserva:' + id + ':' + day, rows = await salaRows(sala);
      if (!rows) return res.status(503).json({ ok: false, why: 'No se pudo comprobar el aforo.' });
      if (rows.some(x => x.anon === b.anon)) return res.status(200).json({ ok: true, duplicado: true, ...(await resumen()) });
      if (plazas && rows.length >= plazas) return res.status(200).json({ ok: false, why: 'Completo: no quedan plazas hoy.', ...(await resumen()) });
      const r = await sb('POST', 'chat_msgs', { sala, anon: b.anon, nick: clean(b.nick, 24) || 'Vecino', texto: 'plaza' }, 'return=minimal');
      return r.ok ? res.status(200).json({ ok: true, ...(await resumen()) }) : res.status(503).json({ ok: false, why: 'No se pudo reservar.' });
    }
    return res.status(400).json({ ok: false });
  }
  if (q.plan === 'reservas') { // panel del cliente: reservas, asistencia, pago manual, cola y configuración de su área
    res.setHeader('Cache-Control', 'no-store');
    let b = {}; if (req.method === 'POST') { b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b) } catch (e) { b = {} } } b = b || {}; }
    const id = String(b.id || q.id || '').replace(/^pl-/, '');
    if (!/^[0-9a-f-]{32,40}$/i.test(id)) return res.status(400).json({ ok: false, why: 'id de área' });
    const infoR = await authInfo(req);
    if (!infoR.email && !infoR.admin) return res.status(401).json({ ok: false, why: 'Inicia sesión en el panel' });
    let ap = await sb('GET', 'area_props?select=id,nombre,f,cliente,org_id,responsable_email,city,lugar,status&id=eq.' + id + '&limit=1');
    if (!Array.isArray(ap.j)) ap = await sb('GET', 'area_props?select=id,nombre,f,status&id=eq.' + id + '&limit=1');
    const area = Array.isArray(ap.j) && ap.j[0];
    if (!area) return res.status(404).json({ ok: false, why: 'Área no encontrada (las reservas se gestionan sobre áreas del panel)' });
    const puede = (await permiso(req, { org_id: area.org_id, city: area.city, zona: area.lugar, lugar: area.lugar, area_id: id, responsable_email: area.responsable_email }, req.method === 'POST' ? 'editar' : 'ver')).ok;
    if (!puede) return res.status(403).json({ ok: false, why: 'Esta área no es de tu organización' });
    const day = todayMad(), fechaMas2 = (base, n) => { const d = new Date(base + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
    const clean2 = (t, n) => String(t || '').replace(/[<>\u0000-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
    if (req.method === 'POST') {
      if (b.a === 'asistencia' || b.a === 'pago' || b.a === 'cancelar') {
        const code = String(b.code || '').toUpperCase(); if (!/^CV-R-[A-Z0-9]{6}$/.test(code)) return res.status(400).json({ ok: false });
        const patch = b.a === 'asistencia' ? { asistencia: ['vino', 'no_vino', 'pendiente'].includes(b.v) ? b.v : 'pendiente' }
          : b.a === 'pago' ? { pago_estado: b.v === 'pagado' ? 'pagado' : 'pendiente' } : { estado: 'cancelada' };
        const r = await sb('PATCH', 'area_reservas?code=eq.' + encodeURIComponent(code) + '&area_id=eq.' + id, patch, 'return=representation');
        return res.status(r.ok && Array.isArray(r.j) && r.j.length ? 200 : 503).json({ ok: !!(r.ok && Array.isArray(r.j) && r.j.length), why: r.ok ? '' : 'Falta el SQL de reservas' });
      }

      if (b.a === 'acceso_verificar') { // responsable comprueba el código temporal de sala/taquilla/cosa: un uso y caduca
        const code = String(b.code || '').trim(); if (!/^\d{6}$/.test(code)) return res.status(400).json({ ok: false, why: 'Código de 6 números' });
        const g = await sb('GET', 'area_accesos?select=code,que,reserva_code,expires_at,used_at&area_id=eq.' + id + '&code=eq.' + code + '&limit=1');
        const ac = Array.isArray(g.j) && g.j[0]; if (!ac) return res.status(200).json({ ok: false, why: 'Código no encontrado en esta área.' });
        if (ac.used_at) return res.status(200).json({ ok: false, why: 'Ya se usó.', acceso: ac });
        if (Date.parse(ac.expires_at) <= Date.now()) return res.status(200).json({ ok: false, why: 'Código caducado.', acceso: ac });
        const r = await sb('PATCH', 'area_accesos?area_id=eq.' + id + '&code=eq.' + code + '&used_at=is.null', { used_at: new Date().toISOString() }, 'return=representation');
        const ok = Array.isArray(r.j) && r.j[0];
        return res.status(200).json({ ok: !!ok, why: ok ? '' : 'Ya se usó.', acceso: ok || ac });
      }
      if (b.a === 'cola') { // informar posición de la cola de hoy
        const actual = Math.max(0, Math.round(+b.actual) || 0), nota = clean2(b.nota, 90);
        let r = await sb('POST', 'area_queue_cur?on_conflict=area_id,day', { area_id: id, day, actual, nota, updated_at: new Date().toISOString() }, 'resolution=merge-duplicates,return=minimal');
        if (!r.ok) r = await sb('POST', 'area_queue_cur?on_conflict=area_id,day', { area_id: id, day, actual }, 'resolution=merge-duplicates,return=minimal');
        return res.status(r.ok ? 200 : 503).json({ ok: !!r.ok });
      }
      if (b.a === 'config') { // qué/días/horas/duración/plazas/bloqueos + pago (solo https; sin enlace no hay botón)
        const f = canonF(area.f || {}), r0 = b.reserva || {}, p0 = b.pago || {};
        const horas = String(r0.horas || '').split(/[ ,;]+/).map(x => x.trim()).filter(x => /^([01]\d|2[0-3]):[0-5]\d$/.test(x)).slice(0, 24);
        const dias = String(r0.dias == null ? '' : r0.dias).split(/[ ,;]+/).map(x => +x).filter(x => x >= 0 && x <= 6);
        const bloqueos = String(r0.bloqueos || '').split(/[ ,;]+/).map(x => x.trim()).filter(x => /^\d{4}-\d\d-\d\d$/.test(x)).slice(0, 60);
        const plazas = Math.round(+r0.plazas) || 0;
        if (horas.length && plazas < 1) return res.status(400).json({ ok: false, why: 'Pon las plazas por hora.' });
        f.reserva = { modo: horas.length ? 'Reserva de plaza' : (r0.modo === 'Reserva de plaza' ? 'Reserva de plaza' : 'Cola'), que: clean2(r0.que, 80), acceso_que: clean2(r0.acceso_que, 80), acceso_minutos: Math.max(0, Math.min(240, Math.round(+r0.acceso_minutos) || 30)), dias: [...new Set(dias.length ? dias : [1,2,3,4,5])].join(','), horas: [...new Set(horas)].sort().join(','), duracion: Math.max(5, Math.min(720, Math.round(+r0.duracion) || 60)), plazas: plazas || undefined, bloqueos: bloqueos.join(',') };
        if (!f.reserva.plazas) delete f.reserva.plazas;
        const link = String(p0.link || '').trim();
        if (link) { if (!/^https:\/\/\S+$/i.test(link)) return res.status(400).json({ ok: false, why: 'El enlace de pago debe empezar por https://' });
          const precio = parseFloat(String(p0.precio == null ? '' : p0.precio).replace(',', '.'));
          f.pago = { concepto: clean2(p0.concepto, 80), precio: isFinite(precio) && precio > 0 ? Math.round(precio * 100) / 100 : null, link }; }
        else delete f.pago;
        const r = await sb('PATCH', 'area_props?id=eq.' + id, { f }, 'return=minimal');
        return res.status(r.ok ? 200 : 503).json({ ok: !!r.ok, f });
      }
      return res.status(400).json({ ok: false });
    }
    await sb('POST', 'rpc/cv_purge_reservas', {}).catch(() => null);
    const [rb, qd, qa] = await Promise.all([
      sb('GET', 'area_reservas?select=code,nombre,email,fecha,hora,duracion,estado,asistencia,pago_estado,pago_concepto,pago_precio,created_at&area_id=eq.' + id + '&fecha=gte.' + day + '&fecha=lte.' + fechaMas2(day, 13) + '&order=fecha.asc,hora.asc&limit=500'),
      sb('GET', 'area_queue?select=num&area_id=eq.' + id + '&day=eq.' + day + '&order=num.desc&limit=1'),
      sb('GET', 'area_queue_cur?select=actual,nota,updated_at&area_id=eq.' + id + '&day=eq.' + day + '&limit=1')]);
    const f = canonF(area.f || {});
    return res.status(200).json({ ok: Array.isArray(rb.j), why: Array.isArray(rb.j) ? '' : 'Falta ejecutar el SQL nuevo (area_reservas)', area: { id, nombre: area.nombre, cliente: area.cliente || '' },
      config: { reserva: f.reserva || null, pago: f.pago || null },
      reservas: Array.isArray(rb.j) ? rb.j : [],
      cola: { ultimo: Array.isArray(qd.j) && qd.j[0] ? qd.j[0].num : 0, actual: Array.isArray(qa.j) && qa.j[0] ? qa.j[0].actual : 0, nota: Array.isArray(qa.j) && qa.j[0] ? (qa.j[0].nota || '') : '', actualizado: Array.isArray(qa.j) && qa.j[0] ? (qa.j[0].updated_at || null) : null } });
  }
  if (q.plan === 'retocom') { // Retos de la comunidad: se crean en un toque, se comparten con enlace corto y se validan en el panel
    res.setHeader('Cache-Control', 'no-store');
    const clean = (t, n) => String(t || '').replace(/[<>\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
    const bad = t => /https?:|www\.|@|\b\d[\d ().-]{7,}\d\b|t\.me|whats/i.test(t);
    const isAdm = async () => { let ad; try { ad = await require('./_org').auth(req) } catch (e) { ad = {} } return !!(ad && ad.org && ad.org.all_data) };
    const COLS = 'id,code,title,nick,city,tipo,stops,status,created_at';
    if (req.method !== 'POST') {
      if (q.adm) { if (!(await isAdm())) return res.status(401).json({ ok: false, why: 'Solo administrador' }); const r = await sb('GET', 'retos_com?select=' + COLS + '&order=created_at.desc&limit=100'); return res.status(Array.isArray(r.j) ? 200 : 503).json({ ok: Array.isArray(r.j), retos: Array.isArray(r.j) ? r.j : [] }); }
      if (q.code) { const code = String(q.code).toLowerCase(); if (!/^[a-z0-9]{6}$/.test(code)) return res.status(400).json({ ok: false }); const r = await sb('GET', 'retos_com?select=' + COLS + '&code=eq.' + code + '&status=neq.hidden&limit=1'); const x = Array.isArray(r.j) && r.j[0]; if (!x) return res.status(404).json({ ok: false, why: 'Reto no encontrado' }); delete x.id; return res.status(200).json({ ok: true, reto: x }); }
      const r = await sb('GET', 'retos_com?select=code,title,nick,city,tipo,stops&status=eq.approved&order=created_at.desc&limit=30');
      return res.status(200).json({ ok: Array.isArray(r.j), retos: Array.isArray(r.j) ? r.j : [] });
    }
    let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b) } catch (e) { b = {} } } b = b || {};
    if (b.a === 'crear') {
      if (db.limited(req, 6)) return res.status(429).json({ ok: false, why: 'Vas muy rápido, espera un minuto.' });
      const title = clean(b.title, 60), nick = clean(b.nick, 24) || 'Vecino', city = clean(b.city, 60), tipo = ['correr', 'andar', 'quedada', 'ocio', 'comida', 'cultura'].includes(b.tipo) ? b.tipo : 'quedada';
      const stops = (Array.isArray(b.stops) ? b.stops : []).slice(0, 12).map(x => ({ n: clean(x && x.n, 80), la: +(x && x.la), lo: +(x && x.lo) })).filter(x => x.n && isFinite(x.la) && isFinite(x.lo) && Math.abs(x.la) <= 90 && Math.abs(x.lo) <= 180);
      if (title.length < 3 || stops.length < 2) return res.status(400).json({ ok: false, why: 'Pon un nombre y al menos 2 paradas.' });
      if (bad(title) || bad(nick) || stops.some(x => bad(x.n))) return res.status(200).json({ ok: false, why: 'Sin enlaces, correos ni teléfonos, por favor.' });
      for (let i = 0; i < 4; i++) {
        const code = Array.from({ length: 6 }, () => 'abcdefghjkmnpqrstuvwxyz23456789'[Math.floor(Math.random() * 31)]).join('');
        const r = await sb('POST', 'retos_com', { code, title, nick, city, tipo, stops, status: 'pending' }, 'return=minimal');
        if (r.ok) return res.status(200).json({ ok: true, code });
      }
      return res.status(503).json({ ok: false, why: 'No se pudo guardar el reto.' });
    }
    if (b.a === 'estado') {
      if (!(await isAdm())) return res.status(401).json({ ok: false, why: 'Solo administrador' });
      if (!/^[0-9a-f-]{32,40}$/i.test(String(b.id || '')) || !['approved', 'pending', 'hidden'].includes(b.status)) return res.status(400).json({ ok: false });
      const r = await sb('PATCH', 'retos_com?id=eq.' + b.id, { status: b.status }, 'return=minimal');
      return res.status(r.ok ? 200 : 503).json({ ok: r.ok });
    }
    return res.status(400).json({ ok: false });
  }
  if (q.plan === 'cofre' || q.plan === 'sala') { // cofres del tesoro (con QR o por cercanía) y chat de sala de reto; todo opt-in y sin guardar ubicaciones
    const uuid = x => /^[0-9a-f-]{32,40}$/i.test(String(x || '')), anonOk = x => /^[a-z0-9-]{8,64}$/i.test(String(x || ''));
    const bad = t => /https?:|www\.|\.(com|es|net|org|io)\b|@|\b\d[\d ().-]{7,}\d\b|t\.me|whats/i.test(t);
    const clean = (t, n) => String(t || '').replace(/[<>\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
    let b = {}; if (req.method === 'POST') { if (db.limited(req, 60)) return res.status(429).json({ ok: false, error: 'Un momento, por favor.' }); b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b) } catch (e) { b = {} } } b = b || {}; }
    if (q.plan === 'sala') {
      const sala = String(req.method === 'POST' ? b.sala : q.sala || ''), an = String(req.method === 'POST' ? b.anon : q.anon || '');
      if (!/^[a-z0-9:_.-]{3,90}$/i.test(sala) || !anonOk(an)) return res.status(400).json({ ok: false });
      const zona = /^(zona|priv):[a-z0-9:_.-]{4,84}$/i.test(sala); // zona activa de un cofre: el cliente comprueba los 50 m; aquí solo límite de ritmo y filtro de texto
      const m = zona ? { j: [1] } : await sb('GET', 'reto_checks?select=anon&reto=eq.' + encodeURIComponent(sala) + '&anon=eq.' + encodeURIComponent(an) + '&limit=1');
      if (!(Array.isArray(m.j) && m.j.length)) return res.status(403).json({ ok: false, error: 'sella una parada del reto para unirte al chat' });
      if (req.method === 'POST') {
        const texto = clean(b.texto, 140), nick = clean(b.nick, 14).replace(/[^\p{L}\p{N} ._-]/gu, '');
        if (texto.length < 2 || bad(texto)) return res.status(400).json({ ok: false, error: 'sin enlaces, teléfonos ni correos' });
        const x = await sb('POST', 'chat_msgs', { sala, anon: an, nick: nick || 'Vecino', texto }, 'return=minimal'); if (!x.ok) console.error('sala: chat_msgs', x.status, JSON.stringify(x.j)); return res.status(x.ok ? 200 : 500).json(x.ok ? { ok: true } : { ok: false, error: 'No se ha podido guardar el mensaje. Prueba otra vez.' });
      }
      const x = await sb('GET', 'chat_msgs?select=nick,texto,anon,created_at&sala=eq.' + encodeURIComponent(sala) + '&order=created_at.desc&limit=30');
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json({ ok: true, msgs: (Array.isArray(x.j) ? x.j : []).reverse().map(r => ({ n: r.nick, t: r.texto, yo: r.anon === an, ts: Date.parse(r.created_at) })) });
    }
    { // áreas activas (cofres de la semana, sin fila propia): notas abiertas, guardadas como mensajes de la sala «nota:<id>»
      const aid = String(req.method === 'POST' ? b.id : q.id || ''), isA = /^sd:[a-z0-9:_.-]{4,90}$/i.test(aid);
      if (isA && req.method === 'GET' && q.a === 'slist') { const x = await sb('GET', 'chat_msgs?select=nick,texto,created_at&sala=eq.' + encodeURIComponent('nota:' + aid) + '&order=created_at.desc&limit=20'); res.setHeader('Cache-Control', 'no-store'); return res.status(200).json({ ok: true, notas: (Array.isArray(x.j) ? x.j : []).map(r => ({ n: r.nick, t: r.texto })) }); }
      if (isA && req.method === 'POST' && b.a === 'snota') {
        if (!anonOk(b.anon)) return res.status(400).json({ ok: false });
        const texto = clean(b.texto, 140), nick = clean(b.nick, 14).replace(/[^\p{L}\p{N} ._-]/gu, ''); if (texto.length < 3 || bad(texto)) return res.status(400).json({ ok: false, error: 'sin enlaces, teléfonos ni correos' });
        const x = await sb('POST', 'chat_msgs', { sala: 'nota:' + aid, anon: String(b.anon), nick: nick || 'Vecino', texto }, 'return=minimal'); return res.status(x.ok ? 200 : 500).json({ ok: x.ok });
      }
    }
    if (['pub', 'list', 'del'].includes(b.a)) { // ayuntamiento: crear cofres físicos (con QR) y retirarlos
      const au = await require('./_org').auth(req); if (!au.org) return res.status(au.status || 401).json({ ok: false, error: au.error });
      const oid = String(au.org.id);
      if (b.a === 'list') { const x = await sb('GET', 'cofres?select=id,titulo,pista,premio,lat,lng,code&org_id=eq.' + encodeURIComponent(oid) + '&active=eq.true&order=created_at.desc&limit=50'); const R = Array.isArray(x.j) ? x.j : []; const ids = R.map(r => r.id); let ab = []; if (ids.length) { const a = await sb('GET', 'cofre_abiertos?select=cofre&cofre=in.(' + ids.join(',') + ')&limit=5000'); ab = Array.isArray(a.j) ? a.j : []; } return res.status(200).json({ ok: true, cofres: R.map(r => ({ ...r, abiertos: ab.filter(z => z.cofre === r.id).length })) }); }
      if (b.a === 'del') { if (!uuid(b.id)) return res.status(400).json({ ok: false }); const x = await sb('PATCH', 'cofres?id=eq.' + b.id + '&org_id=eq.' + encodeURIComponent(oid), { active: false }, 'return=minimal'); return res.status(x.ok ? 200 : 500).json({ ok: x.ok }); }
      const titulo = clean(b.titulo, 80), pista = clean(b.pista, 140), premio = clean(b.premio, 140), la = +b.lat, lo = +b.lng;
      if (!titulo || !isFinite(la) || !isFinite(lo)) return res.status(400).json({ ok: false, error: 'faltan título y ubicación' });
      const code = Math.random().toString(36).slice(2, 8).toUpperCase();
      const x = await sb('POST', 'cofres', { org_id: oid, titulo, pista, premio, lat: la, lng: lo, code }, 'return=representation'); const row = Array.isArray(x.j) && x.j[0];
      return res.status(x.ok ? 200 : 500).json({ ok: x.ok, id: row && row.id, code });
    }
    if (req.method === 'POST') {
      if (!uuid(b.id) || !anonOk(b.anon)) return res.status(400).json({ ok: false });
      const c = await sb('GET', 'cofres?select=id,titulo,premio,lat,lng,code&active=eq.true&id=eq.' + b.id + '&limit=1'), row = Array.isArray(c.j) && c.j[0]; if (!row) return res.status(404).json({ ok: false });
      if (b.a === 'open') {
        const qr = b.code && String(b.code).toUpperCase() === String(row.code).toUpperCase(), la = +b.lat, lo = +b.lng;
        if (!qr && !(isFinite(la) && isFinite(lo) && kmd(la, lo, +row.lat, +row.lng) * 1000 <= 120)) return res.status(400).json({ ok: false, error: 'lejos' });
        await sb('POST', 'cofre_abiertos?on_conflict=cofre,anon', { cofre: row.id, anon: String(b.anon) }, 'resolution=ignore-duplicates,return=minimal');
        const n = await sb('GET', 'cofre_notas?select=nick,texto&cofre=eq.' + row.id + '&order=created_at.desc&limit=20');
        return res.status(200).json({ ok: true, titulo: row.titulo, premio: row.premio || '', notas: Array.isArray(n.j) ? n.j.map(z => ({ n: z.nick, t: z.texto })) : [] });
      }
      if (b.a === 'nota') {
        const o = await sb('GET', 'cofre_abiertos?select=cofre&cofre=eq.' + row.id + '&anon=eq.' + encodeURIComponent(b.anon) + '&limit=1'); if (!(Array.isArray(o.j) && o.j.length)) return res.status(403).json({ ok: false });
        const texto = clean(b.texto, 140), nick = clean(b.nick, 14).replace(/[^\p{L}\p{N} ._-]/gu, ''); if (texto.length < 3 || bad(texto)) return res.status(400).json({ ok: false, error: 'sin enlaces, teléfonos ni correos' });
        const x = await sb('POST', 'cofre_notas?on_conflict=cofre,anon', { cofre: row.id, anon: String(b.anon), nick: nick || 'Vecino', texto }, 'resolution=merge-duplicates,return=minimal'); return res.status(x.ok ? 200 : 500).json({ ok: x.ok });
      }
      return res.status(400).json({ ok: false });
    }
    const la = +q.lat, lo = +q.lng; if (!isFinite(la) || !isFinite(lo)) return res.status(400).json({ ok: false });
    const x = await sb('GET', 'cofres?select=id,titulo,pista,lat,lng&active=eq.true&limit=300');
    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
    return res.status(200).json({ ok: true, cofres: (Array.isArray(x.j) ? x.j : []).filter(r => kmd(la, lo, +r.lat, +r.lng) <= 15).sort((a,b)=>kmd(la,lo,+a.lat,+a.lng)-kmd(la,lo,+b.lat,+b.lng)).slice(0, 30).map(r => ({ id: r.id, t: r.titulo, p: r.pista || '', la: +r.lat, lo: +r.lng })) });
  }
  if (q.plan === 'reto') { // retos del vecindario: sellos verificados por cercanía + contador colectivo (solo se guarda un id anónimo, el reto y la parada; nunca la ubicación)
    const idOk = s => /^[a-z0-9:_.-]{3,90}$/i.test(String(s || ''));
    const slugs = x => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30);
    if (req.method !== 'POST' && q.a === 'org') { // retos que ha creado un ayuntamiento u organización cerca de ti
      const la = +q.lat, lo = +q.lng; if (!isFinite(la) || !isFinite(lo)) return res.status(400).json({ ok: false });
      const x = await sb('GET', 'retos_org?select=id,org_id,titulo,pregunta,stops,hasta&active=eq.true&order=created_at.desc&limit=100');
      const rows = (Array.isArray(x.j) ? x.j : []).filter(r => Array.isArray(r.stops) && r.stops.length === 3 && (!r.hasta || Date.parse(r.hasta) > Date.now()) && kmd(la, lo, +r.stops[0].la, +r.stops[0].lo) <= 40).slice(0, 3);
      const names = {}; if (rows.length) { const o = await sb('GET', 'organizations?select=id,name&id=in.(' + [...new Set(rows.map(r => r.org_id))].filter(i => /^[0-9a-f-]{8,40}$/i.test(i)).join(',') + ')'); (Array.isArray(o.j) ? o.j : []).forEach(z => { names[z.id] = z.name; }); }
      res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
      return res.status(200).json({ ok: true, retos: rows.map(r => ({ id: 'o:' + r.id, ty: 'org', titulo: r.titulo, t: r.titulo, q: r.pregunta || '', org: names[r.org_id] || '', hasta: r.hasta, stops: r.stops.map((s, i) => ({ id: slugs(s.n) + '_' + i, n: String(s.n).slice(0, 80), la: +s.la, lo: +s.lo, k: null })) })) });
    }
    if (req.method === 'POST') {
      if (db.limited(req, 20)) return res.status(429).json({ ok: false });
      let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b) } catch (e) { b = {} } } b = b || {};
      if (b.a === 'face') { // carita puesta justo después de sellar (para que el ayuntamiento mida)
        const f = +b.face; if (!idOk(b.reto) || !idOk(b.stop) || !/^[a-z0-9-]{8,64}$/i.test(String(b.anon || '')) || !(f >= 0 && f <= 4)) return res.status(400).json({ ok: false });
        const x = await sb('PATCH', 'reto_checks?anon=eq.' + encodeURIComponent(b.anon) + '&reto=eq.' + encodeURIComponent(b.reto) + '&stop=eq.' + encodeURIComponent(b.stop), { face: Math.round(f) }, 'return=minimal');
        return res.status(x.ok ? 200 : 500).json({ ok: x.ok });
      }
      if (['pub', 'list', 'del', 'stats'].includes(b.a)) { // panel del ayuntamiento: crear y medir sus retos
        const au = await require('./_org').auth(req); if (!au.org) return res.status(au.status || 401).json({ ok: false, error: au.error });
        const oid = String(au.org.id);
        if (b.a === 'list') { const x = await sb('GET', 'retos_org?select=id,titulo,pregunta,stops,hasta&org_id=eq.' + encodeURIComponent(oid) + '&active=eq.true&order=created_at.desc&limit=30'); return res.status(200).json({ ok: true, retos: Array.isArray(x.j) ? x.j : [] }); }
        if (b.a === 'del') { if (!/^[0-9a-f-]{32,40}$/i.test(String(b.id))) return res.status(400).json({ ok: false }); const x = await sb('PATCH', 'retos_org?id=eq.' + b.id + '&org_id=eq.' + encodeURIComponent(oid), { active: false }, 'return=minimal'); return res.status(x.ok ? 200 : 500).json({ ok: x.ok }); }
        if (b.a === 'stats') {
          const x = await sb('GET', 'retos_org?select=id,titulo,stops&org_id=eq.' + encodeURIComponent(oid) + '&active=eq.true&order=created_at.desc&limit=20'); const R = Array.isArray(x.j) ? x.j : []; if (!R.length) return res.status(200).json({ ok: true, retos: [] });
          const ids = R.map(r => 'o:' + r.id), c = await sb('GET', 'reto_checks?select=anon,reto,stop,face&reto=in.(' + encodeURIComponent(ids.map(i => '"' + i + '"').join(',')) + ')&limit=5000'), rows = Array.isArray(c.j) ? c.j : [];
          return res.status(200).json({ ok: true, retos: R.map(r => { const mine = rows.filter(z => z.reto === 'o:' + r.id); return { id: r.id, titulo: r.titulo, vecinos: new Set(mine.map(z => z.anon)).size, paradas: (r.stops || []).map((s, i) => { const k = slugs(s.n) + '_' + i, z = mine.filter(m => m.stop === k), fs = z.filter(m => m.face != null).map(m => m.face + 1); return { n: s.n, sellos: z.length, caras: fs.length, media: fs.length ? Math.round(fs.reduce((p, v) => p + v, 0) / fs.length * 10) / 10 : null }; }) }; }) });
        }
        const titulo = T(b.titulo, 90), pregunta = T(b.pregunta, 120), st = (Array.isArray(b.stops) ? b.stops : []).slice(0, 3).map(s => ({ n: T(s.n, 80), la: +s.la, lo: +s.lo }));
        if (!titulo || st.length !== 3 || st.some(s => !s.n || !isFinite(s.la) || !isFinite(s.lo))) return res.status(400).json({ ok: false, error: 'faltan datos: título y 3 lugares' });
        const hasta = b.hasta && isFinite(Date.parse(b.hasta)) ? new Date(b.hasta).toISOString() : null;
        const x = await sb('POST', 'retos_org', { org_id: oid, titulo, pregunta, stops: st, hasta }, 'return=minimal'); return res.status(x.ok ? 200 : 500).json({ ok: x.ok });
      }
      const la = +b.lat, lo = +b.lng, sa = +b.slat, so = +b.slng;
      if (!idOk(b.reto) || !idOk(b.stop) || !/^[a-z0-9-]{8,64}$/i.test(String(b.anon || '')) || ![la, lo, sa, so].every(isFinite)) return res.status(400).json({ ok: false });
      if (kmd(la, lo, sa, so) * 1000 > 300) return res.status(400).json({ ok: false, error: 'lejos' });
      const nick = String(b.nick || '').replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 14);
      let x = await sb('POST', 'reto_checks?on_conflict=anon,reto,stop', { anon: String(b.anon), reto: String(b.reto), stop: String(b.stop), ...(nick ? { nick } : {}) }, 'resolution=ignore-duplicates,return=minimal');
      if (!x.ok && nick) x = await sb('POST', 'reto_checks?on_conflict=anon,reto,stop', { anon: String(b.anon), reto: String(b.reto), stop: String(b.stop) }, 'resolution=ignore-duplicates,return=minimal'); // sin la columna nick (SQL v26 pendiente)
      return res.status(x.ok ? 200 : 500).json({ ok: x.ok });
    }
    if (q.a === 'room') { // sala de amigos: cuántas paradas lleva cada persona en un reto compartido (solo apodo y recuento)
      if (!idOk(q.reto)) return res.status(400).json({ ok: false });
      let x = await sb('GET', 'reto_checks?select=anon,stop,nick&reto=eq.' + encodeURIComponent(q.reto) + '&limit=400'); if (!x.ok) x = await sb('GET', 'reto_checks?select=anon,stop&reto=eq.' + encodeURIComponent(q.reto) + '&limit=400');
      const g = {}; (Array.isArray(x.j) ? x.j : []).forEach(r => { const o = g[r.anon] = g[r.anon] || { n: 0, nick: '' }; o.n++; if (r.nick) o.nick = r.nick; });
      const me = String(q.anon || ''), L = Object.entries(g).map(([a, o]) => ({ nick: o.nick || 'Amig@', n: Math.min(3, o.n), yo: a === me })).sort((p, r) => r.n - p.n).slice(0, 12);
      res.setHeader('Cache-Control', 's-maxage=10'); return res.status(200).json({ ok: true, sala: L });
    }
    const ids = String(q.ids || '').split(',').filter(idOk).slice(0, 6); if (!ids.length) return res.status(400).json({ ok: false });
    const x = await sb('GET', 'reto_checks?select=anon,reto&reto=in.(' + encodeURIComponent(ids.map(i => '"' + i + '"').join(',')) + ')&limit=5000');
    const C = {}; ids.forEach(i => { C[i] = { v: new Set(), n: 0 }; });
    (Array.isArray(x.j) ? x.j : []).forEach(r => { if (C[r.reto]) { C[r.reto].v.add(r.anon); C[r.reto].n++; } });
    res.setHeader('Cache-Control', 's-maxage=30, stale-while-revalidate=120');
    return res.status(200).json({ ok: true, retos: Object.fromEntries(ids.map(i => [i, { vecinos: C[i].v.size, sellos: C[i].n }])) });
  }
  const sitesH = async (res, q) => { // sitios de OpenStreetMap desde el servidor y guardados 7 días (el navegador a veces no llega a Overpass)
    const la = +q.lat, lo = +q.lng, eat = q.k === 'eat', shops = q.k === 'shops', r = shops ? Math.min(Math.max(+q.r || 2, 1), 3) : eat ? Math.min(Math.max(+q.r || 3, 1), 4) : Math.min(Math.max(+q.r || 6, 1), 8); if (!isFinite(la) || !isFinite(lo) || Math.abs(la) > 85 || Math.abs(lo) > 180) return res.status(400).json({ ok: false });
    const gl = Math.round(la * 50) / 50, go = Math.round(lo * 50) / 50, cell = (shops ? 'sitesc:' : eat ? 'sitese:' : 'sites:') + r + ':' + gl.toFixed(2) + ':' + go.toFixed(2); let row = null;
    if (sbU() && sbK()) { const x = await sb('GET', 'kids_agenda?select=data,updated_at&cell=eq.' + encodeURIComponent(cell) + '&limit=1'); row = Array.isArray(x.j) && x.j[0] || null; }
    const have = row && Array.isArray(row.data) && row.data.length;
    if (have && Date.now() - Date.parse(row.updated_at) < 7 * 864e5) { res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400'); return res.status(200).json({ ok: true, els: row.data, cache: true }); }
    const deadline = Date.now() + 42000, errs = [];
    const SQ = shops ? ['["shop"]["name"]', '["amenity"~"^(bar|pub|fast_food|pharmacy|bank|post_office|dentist|clinic|doctors|veterinary|marketplace|townhall)$"]["name"]', '["leisure"~"^(fitness_centre|sports_centre)$"]["name"]', '["railway"~"^(station|tram_stop|subway_entrance)$"]["name"]', '["amenity"="bus_station"]["name"]'] : eat ? ['["amenity"~"^(restaurant|cafe)$"]["name"]'] : ['["leisure"="playground"]', '["leisure"~"^(park|nature_reserve|garden)$"]["name"]', '["amenity"="library"]', '["tourism"~"^(museum|gallery)$"]', '["leisure"="swimming_pool"]["access"!~"private|customers"]["name"]', '["tourism"~"^(zoo|aquarium|theme_park)$"]', '["amenity"~"^(cinema|theatre)$"]', '["leisure"~"^(amusement_arcade|trampoline_park|bowling_alley|miniature_golf|water_park|escape_game|indoor_play)$"]', '["amenity"="ice_cream"]', '["tourism"~"^(attraction|viewpoint)$"]'];
    const ar = '(around:' + (r + 1) * 1000 + ',' + gl + ',' + go + ')', body = '[out:json][timeout:15];(' + SQ.map(z => 'nwr' + z + ar + ';').join('') + ');out center ' + (shops ? 1200 : eat ? 600 : 400) + ';';
    const MIR = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.openstreetmap.fr/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];
    const f = async u => { const ac = new AbortController(), tm = setTimeout(() => ac.abort(), 14000); try { const rs = await fetch(u, { method: 'POST', body: 'data=' + encodeURIComponent(body), signal: ac.signal, headers: { 'User-Agent': 'CitizenVoiceBot/1.0 (+https://www.citizenvoice.es)', Accept: '*/*', 'Content-Type': 'application/x-www-form-urlencoded' } }); if (!rs.ok) throw new Error(new URL(u).host + ' http ' + rs.status); const j = await rs.json(); if (!j.elements) throw new Error(new URL(u).host + ' vacío'); return j.elements; } catch (e) { errs.push(String(e && e.message || e).slice(0, 60)); throw e; } finally { clearTimeout(tm); } };
    let els = null; for (let i = 0; i < 2 && !els; i++) { try { els = await Promise.any(MIR.map(f)); } catch (e) { els = null; if (!i) await new Promise(z => setTimeout(z, 2000)); } }
    let fuente = 'overpass';
    if (!els) { // plan B: Nominatim (el buscador de OpenStreetMap), una categoría por segundo
      fuente = 'nominatim'; els = []; const d = r / 111, dl = r / (111 * Math.max(.2, Math.cos(la * Math.PI / 180))), vb = [(go - dl).toFixed(4), (gl + d).toFixed(4), (go + dl).toFixed(4), (gl - d).toFixed(4)].join(',');
      const NQ = shops ? ['supermercado', 'farmacia', 'panadería', 'bar', 'banco', 'frutería'] : eat ? ['restaurante', 'cafetería'] : ['parque infantil', 'parque', 'biblioteca', 'museo', 'piscina', 'zoo', 'cine', 'teatro', 'heladería', 'mirador'], OK = shops ? { shop: /./, amenity: /^(pharmacy|bar|pub|fast_food|bank|marketplace)$/ } : { leisure: /^(playground|park|nature_reserve|garden|swimming_pool|amusement_arcade|trampoline_park|bowling_alley|miniature_golf|water_park)$/, amenity: /^(library|cinema|theatre|ice_cream|restaurant|cafe)$/, tourism: /^(museum|gallery|zoo|aquarium|theme_park|attraction|viewpoint)$/ }, seen = new Set();
      for (const term of NQ) {
        if (Date.now() > deadline) break;
        try { const ac = new AbortController(), tm = setTimeout(() => ac.abort(), 7000); const rs = await fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=40&bounded=1&extratags=1&namedetails=1&accept-language=es&viewbox=' + vb + '&q=' + encodeURIComponent(term), { signal: ac.signal, headers: { 'User-Agent': 'CitizenVoiceBot/1.0 (+https://www.citizenvoice.es)' } }); clearTimeout(tm); if (!rs.ok) throw new Error('nominatim http ' + rs.status); const j = await rs.json();
          (Array.isArray(j) ? j : []).forEach(x => { if (!OK[x.category] || !OK[x.category].test(x.type) || seen.has(x.osm_type + x.osm_id)) return; seen.add(x.osm_type + x.osm_id); const tg = { [x.category]: x.type }, nm = (x.namedetails && (x.namedetails['name:es'] || x.namedetails.name)) || ''; if (nm) tg.name = nm; if (x.extratags) ['website', 'opening_hours', 'fee', 'min_age', 'max_age'].forEach(k => { if (x.extratags[k]) tg[k] = x.extratags[k]; }); els.push({ lat: +x.lat, lon: +x.lon, tags: tg }); }); } catch (e) { errs.push(String(e && e.message || e).slice(0, 60)); }
        await new Promise(z => setTimeout(z, 1100));
      }
      if (!els.length) els = null;
    }
    if (!els) { if (have) return res.status(200).json({ ok: true, els: row.data, cache: true, viejo: true }); return res.status(502).json({ ok: false, error: 'sin datos de OpenStreetMap', detail: [...new Set(errs)].slice(0, 8) }); }
    const K = ['shop', 'phone', 'contact:phone', 'railway', 'public_transport', 'healthcare', 'cuisine', 'name', 'leisure', 'amenity', 'tourism', 'access', 'website', 'contact:website', 'opening_hours', 'fee', 'min_age', 'max_age'];
    const out = els.map(x => { const tg = x.tags || {}, o = {}; K.forEach(k => { if (tg[k] != null) o[k] = String(tg[k]).slice(0, 120); }); return { la: x.lat != null ? x.lat : x.center && x.center.lat, lo: x.lon != null ? x.lon : x.center && x.center.lon, t: o, ts: x.timestamp || '' }; }).filter(x => x.la != null && x.lo != null);
    if (sbU() && sbK() && out.length) await sb('POST', 'kids_agenda?on_conflict=cell', { cell, data: out, updated_at: new Date().toISOString(), fail_at: null, why: null }, 'resolution=merge-duplicates,return=minimal');
    res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400'); return res.status(200).json({ ok: true, els: out, fuente });
  };
  if (q.plan === 'sites') return sitesH(res, q);
  if (q.plan === 'agenda') return agenda(req, res, q, T);
  if (q.plan === 'warm') { // cron diario: deja la agenda de las ciudades principales ya cargada (sin gastar IA)
    const H = (process.env.WARM_HUBS || 'Valencia,39.47,-0.38;Alicante,38.35,-0.48;Elche,38.27,-0.70;Castellón de la Plana,39.99,-0.05;Torrevieja,37.98,-0.68;Orihuela,38.08,-0.94;Gandía,38.97,-0.18;Benidorm,38.54,-0.13;Sagunto,39.68,-0.28;Alcoy,38.70,-0.47;Vila-real,39.94,-0.10;Elda,38.48,-0.79;Dénia,38.84,0.11').split(';').map(x => x.split(','));
    if (q.s) { // ?plan=warm&s=1 → deja guardados los sitios (radios 2 y 6 km) de las ciudades, rotando según el día
      const out = [], t0 = Date.now(), off = (+q.off || 0) % H.length;
      for (let k = 0; k < H.length && Date.now() - t0 < 40000; k++) {
        const h = H[(off + k) % H.length];
        for (const r of [2, 6]) { if (Date.now() - t0 > 40000) break; let j = null; const fake = { setHeader() {}, status() { return this; }, json(x) { j = x; return this; } }; try { await sitesH(fake, { lat: h[1], lng: h[2], r }); } catch (e) { j = { error: String(e && e.message || e).slice(0, 60) }; } out.push({ zona: h[0], r, sitios: j && j.els ? j.els.length : 0, cache: !!(j && j.cache), fuente: j && j.fuente || '', error: j && (j.error || '') || '' }); }
      }
      return res.status(200).json({ ok: true, sitios: out, sigue: 'añade &off=' + (off + Math.floor(out.length / 2)) + ' para continuar' });
    }
    if (q.only) { const o = String(q.only).toLowerCase(); const f = H.filter(h => String(h[0]).toLowerCase().includes(o)); H.length = 0; H.push(...f); }
    const out = [], t0 = Date.now(); // escalonado: tandas de 3 ciudades con pausa, para no chocar con límites de las webs/APIs
    for (let i = 0; i < H.length && Date.now() - t0 < 45000; i += 3) {
      out.push(...await Promise.all(H.slice(i, i + 3).map(async h => { let r = null; const fake = { setHeader() {}, status() { return this; }, json(j) { r = j; return this; } }; try { await agenda(req, fake, { city: h[0], prov: '', cell: (+h[1]).toFixed(3) + ',' + (+h[2]).toFixed(3), warm: '1', force: q.force }, T); } catch (e) { r = { error: String(e && e.message || e).slice(0, 80) }; } return { zona: h[0], eventos: r && r.events ? r.events.length : 0, cache: !!(r && r.cache), ia: (r && r.ia) || '', why: (r && (r.why || r.error)) || '' }; })));
      await new Promise(r => setTimeout(r, 1500));
    }
    return res.status(200).json({ ok: true, zonas: out });
  }
  if (q.plan === 'ip') { // ubicación aproximada por IP (cabeceras de Vercel): plan B cuando el navegador no da la posición
    res.setHeader('Cache-Control', 'no-store'); const h = req.headers || {}, la = parseFloat(h['x-vercel-ip-latitude']), lo = parseFloat(h['x-vercel-ip-longitude']);
    let city = ''; try { city = decodeURIComponent(String(h['x-vercel-ip-city'] || '')) } catch (e) { }
    return res.status(200).json(isFinite(la) && isFinite(lo) ? { ok: true, lat: la, lng: lo, city, approx: true } : { ok: false });
  }
  if (q.plan === 'contacto' && req.method === 'POST') { // formulario «Activa tu ciudad o tu negocio» → tabla leads + correo (Resend)
    let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b) } catch (e) { b = {} } } b = b || {};
    if (db.limited(req, 8)) return res.status(429).json({ ok: false, why: 'Demasiados envíos. Prueba en unos minutos.' });
    const nombre = T(b.nombre || b.name, 80), org = T(b.org, 100), email = T(b.email, 120), tel = T(b.tel || b.phone, 25), rol = T(b.rol || b.kind, 60), msg = T(b.msg || b.message, 800), inter = T(b.interest, 120);
    if (!nombre || !org || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ ok: false, why: 'Revisa nombre, entidad y email.' });
    if (tel.replace(/\D/g, '').length < 6) return res.status(400).json({ ok: false, why: 'Añade un teléfono o WhatsApp para poder llamarte.' });
    if (+b.elapsed > 0 && +b.elapsed < 1500) return res.status(200).json({ ok: true }); // robot: lo damos por bueno sin guardarlo
    let saved = false; try { const x = await sb('POST', 'leads', { name: nombre, org, email, phone: tel, kind: rol, interest: inter, message: msg, consent: !!b.consent }, 'return=minimal'); saved = !!x.ok } catch (e) { }
    const key = process.env.RESEND_API_KEY, to = process.env.CONTACT_TO; let sent = false;
    if (key && to) {
      const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
      try { const r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify({ from: process.env.RESEND_FROM || 'CitizenVoice <onboarding@resend.dev>', to: [to], reply_to: email, subject: 'Nuevo contacto CitizenVoice · ' + org, html: `<p><b>${esc(nombre)}</b> · ${esc(org)} (${esc(rol)})</p><p>${esc(email)} ${esc(tel)}</p><p>Interés: ${esc(inter)}</p><p>${esc(msg)}</p>` }) }); sent = r.ok } catch (e) { }
    }
    return res.status(200).json(saved || sent ? { ok: true } : { ok: false, why: 'No se pudo enviar. Escríbenos por email.' });
  }
  if (q.plan === 'inbox') { // bandeja del administrador: contactos, QR pendientes y áreas propuestas (solo cuenta all_data del panel)
    res.setHeader('Cache-Control', 'no-store');
    let a; try { a = await require('./_org').auth(req) } catch (e) { a = {} }
    if (!a || !a.org || !a.org.all_data) return res.status(401).json({ ok: false });
    const sig = (id, k) => require('crypto').createHmac('sha256', String(process.env.ADMIN_SIGN || process.env.SUPABASE_SERVICE_KEY || 'cv')).update(id + '|' + k).digest('hex').slice(0, 24);
    if (req.method === 'POST') {
      let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b) } catch (e) { b = {} } } b = b || {};
      const id = String(b.id || '');
      if (b.kind === 'lead' && /^[0-9a-f-]{36}$/.test(id)) { if (b.a === 'del') { const x = await sb('DELETE', 'leads?id=eq.' + id, null, 'return=minimal'); return res.status(200).json({ ok: !!x.ok }) } const x = await sb('PATCH', 'leads?id=eq.' + id, { status: b.a === 'done' ? 'hecho' : 'nuevo' }, 'return=minimal'); return res.status(200).json({ ok: !!x.ok }) }
      if (b.kind === 'qr' && /^CV-[A-Z0-9]{6}$/.test(id)) {
        if (b.a === 'del') { const x = await sb('DELETE', 'qr_puntos?codigo=eq.' + id, null, 'return=minimal'); return res.status(200).json({ ok: !!x.ok }) }
        if (b.a === 'ok') { const pin = String(1000 + Math.floor(Math.random() * 9000)); const x = await sb('PATCH', 'qr_puntos?codigo=eq.' + id, { estado: 'activo', pin, activado_at: new Date().toISOString() }, 'return=minimal'); return res.status(200).json({ ok: !!x.ok, pin }) }
        const x = await sb('PATCH', 'qr_puntos?codigo=eq.' + id, { estado: 'rechazado' }, 'return=minimal'); return res.status(200).json({ ok: !!x.ok })
      }
      if (b.kind === 'prop' && /^[0-9a-f-]{32,40}$/i.test(id) && (b.a === 'del' || b.a === 'no')) { // bandeja del panel: borrar/rechazar sin salir a otra URL (aprobar va por areaact, que liga QR+cliente)
        const x = b.a === 'del' ? await sb('DELETE', 'area_props?id=eq.' + id, null, 'return=minimal') : await sb('PATCH', 'area_props?id=eq.' + id, { status: 'rejected', decided_at: new Date().toISOString() }, 'return=minimal');
        return res.status(200).json({ ok: !!x.ok });
      }
      return res.status(400).json({ ok: false });
    }
    const g = async path => { try { const x = await sb('GET', path); return Array.isArray(x.j) ? x.j : [] } catch (e) { return [] } };
    const [leads, qr, props, validaciones] = await Promise.all([
      g('leads?select=id,created_at,name,org,email,phone,kind,interest,message,status&status=eq.nuevo&order=created_at.desc&limit=50'),
      g('qr_puntos?select=num,codigo,tipo,nombre,lugar,url,email,tel,lat,lng,estado,created_at&estado=eq.pendiente&order=created_at.desc&limit=50'),
      g('area_props?select=id,created_at,origin,nombre,lugar,city,texto,email&status=eq.pending&order=created_at.desc&limit=50'),
      g('agent_validations?select=id,area_id,status,que,donde,city,urgencia,recompensa,agente,cliente,email,nota,foto,checked_at,distancia_m,created_at&status=in.(pending_ok,open,done)&order=created_at.desc&limit=50')]);
    const base = 'https://' + (req.headers.host || 'www.citizenvoice.es') + '/api/public?plan=propdec';
    props.forEach(p => { p.ok = base + '&id=' + p.id + '&a=ok&sig=' + sig(p.id, 'ok'); p.no = base + '&id=' + p.id + '&a=no&sig=' + sig(p.id, 'no') });
    return res.status(200).json({ ok: true, leads, qr, props, validaciones });
  }
  if (q.plan === 'go') { // enlaces cortos /s/<código>: guardan la URL larga y sirven una vista previa atractiva (Open Graph) para WhatsApp
    const esc = x => String(x == null ? '' : x).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    if (req.method === 'POST') {
      if (db.limited(req, 30)) return res.status(429).json({ ok: false });
      let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b) } catch (e) { b = {} } } b = b || {};
      const u = String(b.u || ''); if (!/^\/planes\?(mr|sala|rt)=[A-Za-z0-9_%=.~,;+:-]+$/.test(u) || u.length > 3800) return res.status(400).json({ ok: false });
      const code = require('crypto').createHash('sha1').update(u).digest('base64url').replace(/[-_]/g, 'x').slice(0, 7);
      const x = await sb('POST', 'enlaces?on_conflict=code', { code, u, t: T(b.t, 90), d: T(b.d, 200) + (['og-ruta.jpg','og-plan.jpg'].includes(b.img) ? '|' + b.img : '') }, 'resolution=ignore-duplicates,return=minimal');
      return res.status(200).json({ ok: !!x.ok, code, url: 'https://www.citizenvoice.es/s/' + code });
    }
    const c = String(q.c || ''); let r = null;
    if (/^[A-Za-z0-9]{7}$/.test(c)) { const x = await sb('GET', 'enlaces?select=u,t,d&code=eq.' + c + '&limit=1'); r = Array.isArray(x.j) && x.j[0]; }
    const dest = r ? r.u : '/planes', t = (r && r.t) || 'Una ruta para hacer juntos', dd = String((r && r.d) || 'Ábrela y sella cada parada al llegar.'), d = dd.split('|')[0], img = 'https://www.citizenvoice.es/' + (dd.split('|')[1] || (/reto/i.test(t) ? 'og-ruta.jpg' : 'og-plan.jpg'));
    res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
    return res.status(200).send(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${esc(t)}</title><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="description" content="${esc(d)}"><meta property="og:type" content="website"><meta property="og:site_name" content="CitizenVoice"><meta property="og:title" content="${esc(t)}"><meta property="og:description" content="${esc(d)}"><meta property="og:image" content="${img}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:url" content="https://www.citizenvoice.es/s/${esc(c)}"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(t)}"><meta name="twitter:description" content="${esc(d)}"><meta name="twitter:image" content="${img}"><meta http-equiv="refresh" content="0;url=${esc(dest)}"></head><body style="font-family:system-ui;background:#F7F6F0;color:#234E36;text-align:center;padding:40px"><p>Abriendo tu ruta…</p><p><a href="${esc(dest)}">Si no se abre, pulsa aquí</a></p><script>location.replace(${JSON.stringify(dest).replace(/</g, '\\u003c')})</script></body></html>`);
  }
  if (q.plan === 'qr') { // registro de QR: «Activa tu zona con QR en 3 pasos». Estado pendiente hasta que lo validamos
    if (req.method === 'GET') {
      const c = String(q.code || '').toUpperCase(); if (!/^CV-[A-Z0-9]{6}$/.test(c)) return res.status(400).json({ ok: false });
      const x = await sb('GET', 'qr_puntos?select=num,tipo,nombre,estado&codigo=eq.' + c + '&limit=1'); const r = Array.isArray(x.j) && x.j[0];
      res.setHeader('Cache-Control', 'no-store'); return res.status(200).json(r ? { ok: true, num: r.num, tipo: r.tipo, nombre: r.nombre, estado: r.estado } : { ok: false });
    }
    if (req.method !== 'POST') return res.status(405).json({ ok: false });
    if (db.limited(req, 6)) return res.status(429).json({ ok: false, why: 'Demasiados intentos. Prueba en unos minutos.' });
    let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b) } catch (e) { b = {} } } b = b || {};
    const nombre = T(b.nombre, 80), tipo = ['place', 'project', 'org', 'web'].includes(b.tipo) ? b.tipo : 'place', lugar = T(b.lugar, 120), url = /^https?:\/\//i.test(String(b.url || '')) ? String(b.url).slice(0, 300) : '', email = T(b.email, 120), tel = T(b.tel, 20), la = +b.lat, lo = +b.lng;
    if (!nombre) return res.status(400).json({ ok: false, why: 'Falta el nombre.' });
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ ok: false, why: 'Revisa el email.' });
    const AL = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let codigo = 'CV-'; for (let i = 0; i < 6; i++) codigo += AL[Math.floor(Math.random() * AL.length)];
    const x = await sb('POST', 'qr_puntos', { codigo, tipo, nombre, lugar, url, email, tel, lat: isFinite(la) && b.lat != null ? la : null, lng: isFinite(lo) && b.lng != null ? lo : null }, 'return=representation');
    const row = Array.isArray(x.j) && x.j[0];
    const key = process.env.RESEND_API_KEY, to = process.env.CONTACT_TO;
    if (x.ok && key && to) { const e2 = s0 => String(s0 || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); try { await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify({ from: process.env.RESEND_FROM || 'CitizenVoice <onboarding@resend.dev>', to: [to], reply_to: email || undefined, subject: 'Nuevo QR pendiente · ' + nombre + ' · ' + codigo, html: `<p><b>${e2(nombre)}</b> (${e2(tipo)}) · ${e2(lugar)}</p><p>${e2(email)} ${e2(tel)} ${e2(url)}</p><p>Código <b>${codigo}</b> · estado pendiente. Actívalo en Supabase (tabla qr_puntos).</p>` }) }) } catch (e) { } }
    return res.status(200).json({ ok: true, codigo, num: row ? row.num : null, estado: 'pendiente', reg: !!x.ok });
  }
  if (q.plan === 'pulso' && req.method === 'POST') { // traductor de pulso ciudadano: resume opiniones en prioridades para el ayuntamiento
    let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b) } catch (e) { b = {} } } b = b || {};
    const tx = (Array.isArray(b.textos) ? b.textos : []).map(x => T(x, 240)).filter(Boolean).slice(0, 80), zona = T(b.zona, 80);
    if (tx.length < 3) return res.status(200).json({ ok: false, why: 'Hacen falta al menos 3 opiniones.' });
    const sys = `Eres el traductor de pulso ciudadano de CitizenVoice para el ayuntamiento de ${zona || 'un municipio'}. Recibes opiniones anónimas de vecinos (texto libre, a veces con faltas o enfado). Devuelve SOLO JSON: {"resumen":"2 frases neutrales","prioridades":[{"tema":"","por_que":"","accion":"acción concreta y barata","urgencia":"alta|media|baja"}],"tono":"positivo|mixto|negativo","positivo":"lo que funciona"}. Máximo 4 prioridades. No cites datos personales ni inventes cifras.`;
    const a = await aiJson(sys, JSON.stringify(tx), { t: 12000, max: 1500, temp: 0.2 });
    if (!a.o || Array.isArray(a.o)) return res.status(200).json({ ok: false, why: 'La IA no ha podido resumirlo ahora.' });
    const o = a.o; return res.status(200).json({ ok: true, motor: a.motor, pulso: { resumen: T(o.resumen, 400), tono: T(o.tono, 12), positivo: T(o.positivo, 200), prioridades: (Array.isArray(o.prioridades) ? o.prioridades : []).slice(0, 4).map(x => ({ tema: T(x.tema, 80), por_que: T(x.por_que, 200), accion: T(x.accion, 200), urgencia: T(x.urgencia, 8) })) } });
  }
  if (q.plan === 'areaai' && req.method === 'POST') { // «Crea mi área escribiendo»: la IA convierte una frase en la configuración de un Área Digital (el cliente la revisa antes de guardar)
    if (db.limited(req, 10)) return res.status(429).json({ ok: false, why: 'Demasiadas peticiones. Espera un minuto.' });
    let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b) } catch (e) { b = {} } } b = b || {};
    const text = T(b.text, 800); if (text.length < 8) return res.status(200).json({ ok: false, why: 'Cuéntame un poco más qué quieres montar.' });
    const now = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Madrid' }).slice(0, 16).replace(' ', 'T');
    const sys = AREA_SYS.replace('{{now}}', now);
    const a = await aiJson(sys, text, { t: 12000, max: 1400, temp: 0.2 });
    if (!a.o || Array.isArray(a.o)) return res.status(200).json({ ok: false, why: 'La IA no ha podido ahora' + (a.err ? ' (' + String(a.err).slice(0, 120) + ')' : '') + '. Inténtalo de nuevo o crea el área a mano.' });
    const o = a.o, f = cleanF(o.funciones), on = Object.keys(f);
    if (!on.length) return res.status(200).json({ ok: false, why: 'No he visto ninguna función clara. Prueba con algo como «check con puntos, encuesta y pago con este enlace».' });
    return res.status(200).json({ ok: true, motor: a.motor, area: { nombre: T(o.nombre, 120), lugar: T(o.lugar, 160), radio: Math.min(500, Math.max(5, Math.round(+o.radio) || 30)), f, sch: cleanSch(o.bloques, on), faltan: missing(f) } });
  }
  // ---- Servidor MCP (Streamable HTTP, sin estado): los agentes de IA usan CitizenVoice como herramienta ----
  if (q.plan === 'mcp') {
    res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Allow-Headers', 'content-type,x-api-key,mcp-session-id,mcp-protocol-version'); res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
    if (req.method === 'OPTIONS') return res.status(204).end();
    if (req.method !== 'POST') return res.status(405).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Usa POST con JSON-RPC (MCP Streamable HTTP).' }, id: null });
    let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b) } catch (e) { b = null } }
    if (!b) return res.status(400).json({ jsonrpc: '2.0', error: { code: -32700, message: 'JSON no válido' }, id: null });
    const O = { type: 'object' }, num = d => ({ type: 'number', description: d });
    const TOOLS = [
      { name: 'find_areas', description: 'Áreas Digitales activas (lugares reales con funciones: promos, retos, votaciones, turnos, muros, avisos, accesos, SOS) cerca de un punto.', inputSchema: { ...O, properties: { lat: num('Latitud'), lng: num('Longitud'), radius_km: num('Radio en km (por defecto 10)') } }, plan: 'v1', r: 'areas' },
      { name: 'find_events', description: 'Planes reales próximos (agenda) de una ciudad española.', inputSchema: { ...O, properties: { city: { type: 'string' }, lat: num('Latitud'), lng: num('Longitud') }, required: ['city', 'lat', 'lng'] }, plan: 'v1', r: 'events' },
      { name: 'find_routes', description: 'Rutas y retos con sellos y recompensas.', inputSchema: { ...O, properties: {} }, plan: 'v1', r: 'routes' },
      { name: 'community_reports', description: 'Sitios que varias personas han marcado como «ya no está así» cerca de un punto.', inputSchema: { ...O, properties: { lat: num('Latitud'), lng: num('Longitud'), radius_km: num('Radio en km') }, required: ['lat', 'lng'] }, plan: 'v1', r: 'community' },
      { name: 'coverage', description: 'Cuánta gente y áreas activas hay cerca de un punto (level: none|low|medium|high) y en cuánto se suele validar algo. Úsala antes de proponer un área.', inputSchema: { ...O, properties: { lat: num('Latitud'), lng: num('Longitud'), radius_km: num('Radio en km (por defecto 5)') }, required: ['lat', 'lng'] }, plan: 'v1', r: 'coverage' },
      { name: 'approved_proposals', description: 'Áreas propuestas por personas, IA o agentes que ya han sido aprobadas, cerca de un punto.', inputSchema: { ...O, properties: { lat: num('Latitud'), lng: num('Longitud'), km: num('Radio en km') }, required: ['lat', 'lng'] }, plan: 'props' },
      { name: 'create_area', description: 'Crea un Área Digital COMPLETA y lista para publicar en un lugar real. Queda pendiente hasta que CitizenVoice la apruebe. Usa solo datos comprobados: no inventes horarios, premios ni precios. Todas las áreas incluyen check con puntos y valoración.', inputSchema: { ...O, properties: { nombre: { type: 'string', description: 'Titular corto, máx. 80' }, descripcion: { type: 'string', description: 'Lo que leerá el ciudadano, máx. 300' }, lat: num('Latitud exacta'), lng: num('Longitud exacta'), tipo: { type: 'string', enum: ['Gastronomía', 'Ocio', 'Transporte', 'Comercio', 'Cultura', 'Ayuntamiento'] }, lugar: { type: 'string', description: 'Dirección o nombre del sitio' }, city: { type: 'string' }, radio: num('Metros, 10-300 (40 por defecto)'), funciones: { type: 'array', items: { type: 'string', enum: ['info', 'waze', 'check', 'pasaporte', 'reserva', 'pago', 'valorar', 'encuesta', 'muro'] }, description: 'Funciones fijas Información/Acción/Interacción. pago y encuesta necesitan configuración: usa propose_area_full para esas.' }, avisos: { type: 'array', maxItems: 3, items: { type: 'object', properties: { txt: { type: 'string' }, hora: { type: 'string', description: 'HH:MM desde la que se muestra' }, hasta: { type: 'string', description: 'AAAA-MM-DD' } }, required: ['txt'] } }, email: { type: 'string', description: 'Opcional, de quien propone' } }, required: ['nombre', 'descripcion', 'lat', 'lng', 'tipo'] }, plan: 'propose', post: true, extra: { completa: true } },
      { name: 'propose_area', description: 'Propone crear un Área Digital en un punto (p. ej. validar algo físico, una feria, un aviso). Queda pendiente: CitizenVoice la revisa antes de publicarla.', inputSchema: { ...O, properties: { texto: { type: 'string', description: 'Qué activar, en una frase' }, lat: num('Latitud'), lng: num('Longitud'), city: { type: 'string' }, email: { type: 'string', description: 'Opcional' }, tareas: { type: 'array', items: { type: 'string' }, description: 'Hasta 6 tareas concretas que los usuarios cercanos deben hacer o validar (p. ej. "Confirma que el cartel sigue ahí", "Deja una foto del menú")' } }, required: ['texto', 'lat', 'lng'] }, plan: 'propose', post: true }
    ];
  // ---- Agentes IA a tope (añadido sin tocar lo anterior): guía, área completa en 3 pasos, ruta/reto y estado. TODO nace pending de OK humano; nada se publica solo. ----
    TOOLS.push(
      { name: 'agent_guide', description: 'Guía para agentes IA: usa CitizenVoice a tope para tus clientes y entra proactivamente: crea áreas/rutas que les traigan gente y pide validación física (request_validation) cuando necesites ojos en la calle. Cómo usar CitizenVoice a tope para tus clientes. Configura áreas en 3 pasos (1 Lugar: nombre, dónde, tipo, logo según tipo, fija o viva/móvil bus/running/limpieza/quedada con icono/día/hora/duración y paradas; 2 Qué pasa aquí: Información (info, waze) · Acción (check, pasaporte, reserva, pago con link) · Interacción (valorar, encuesta); 3 Dar vida y QR: avisos por hora, acción principal, cliente y QR pendiente). Propón con propose_area_full o propose_route; todo queda pending del OK de Joan, nada se publica solo. Consulta después con proposal_status.', inputSchema: { ...O, properties: {} }, plan: 'agents', post: true },
      { name: 'propose_area_full', description: 'Propone un área activa COMPLETA en 3 pasos para un cliente (comercio, ayuntamiento, empresa, evento, bus/trenet vivo, running, quedada). Queda pending del OK de Joan; no se publica sola. Solo activa funciones reales y configuradas: sin link no hay pago, sin horarios no hay reserva. Devuelve id para proposal_status y código QR pendiente.', inputSchema: { ...O, properties: {
        paso1: { ...O, description: 'Lugar', properties: { nombre: { type: 'string' }, lugar: { type: 'string' }, city: { type: 'string' }, lat: num('Latitud'), lng: num('Longitud'), radio: num('Radio en metros 10-300'), tipo: { type: 'string', description: 'comercio|ayuntamiento|empresa|mercado|parada|evento|deporte|barrio|otro' }, logo: { type: 'string', description: 'Icono o URL https del logo según tipo' }, modo: { type: 'string', description: 'fija | viva' }, icono: { type: 'string', description: 'Si viva: bus|trenet|limpieza|policia|running|andar|quedada' }, dia: { type: 'string' }, hora: { type: 'string', description: 'HH:MM' }, duracion: { type: 'string' }, paradas: { type: 'array', description: 'Paradas si viva: [{nombre,lat,lng}]', items: { ...O, properties: { nombre: { type: 'string' }, lat: num('Latitud'), lng: num('Longitud') } } } }, required: ['nombre', 'lat', 'lng'] },
        paso2: { ...O, description: 'Qué pasa aquí, solo funciones activadas y configuradas', properties: {
          informacion: { ...O, properties: { info: { ...O, properties: { desc: { type: 'string' }, link: { type: 'string' } } }, waze: { ...O, properties: {}, description: 'Info dinámica: la gente avisa cola/abierto/cerrado/incidencia; caduca a las 2 h' } } },
          accion: { ...O, properties: { check: { ...O, properties: {} }, pasaporte: { ...O, properties: { premio: { type: 'string' } } }, reserva: { ...O, properties: { modo: { type: 'string', description: 'Cola | Reserva de plaza' }, plazas: num('Plazas/aforo') } }, pago: { ...O, properties: { concepto: { type: 'string' }, link: { type: 'string', description: 'Link https de pago; sin link no se activa' } } } } },
          interaccion: { ...O, properties: { valorar: { ...O, properties: {} }, encuesta: { ...O, properties: { preg: { type: 'string' }, ops: { type: 'string', description: 'Opciones, una por línea (2-6)' } } } } } } },
        paso3: { ...O, description: 'Dar vida y QR', properties: { accion_principal: { type: 'string' }, cliente: { ...O, properties: { nombre: { type: 'string' }, email: { type: 'string' }, web: { type: 'string' } } }, avisos_programados: { type: 'array', description: '[{hora HH:MM, txt, fn}]', items: { ...O, properties: { hora: { type: 'string' }, txt: { type: 'string' }, fn: { type: 'string' } } } } } },
        texto: { type: 'string', description: 'Por qué aporta valor a tu cliente, en una frase' }, email: { type: 'string', description: 'Email del agente o cliente para avisar' }, agente: { type: 'string', description: 'Nombre de tu agente/agencia' }
      }, required: ['paso1'] }, plan: 'propose_full', post: true },
      { name: 'propose_route', description: 'Propone una ruta/reto como cadena de paradas/áreas en orden, cada parada un check, con fecha, premio y cliente si lo hay. Queda pending del OK de Joan; no se publica sola. Devuelve id para proposal_status.', inputSchema: { ...O, properties: { nombre: { type: 'string' }, city: { type: 'string' }, fecha: { type: 'string', description: 'YYYY-MM-DDTHH:MM' }, premio: { type: 'string' }, texto: { type: 'string', description: 'Por qué divertirá/ayudará a tu cliente' }, email: { type: 'string' }, agente: { type: 'string' }, cliente: { ...O, properties: { nombre: { type: 'string' }, email: { type: 'string' }, web: { type: 'string' } } }, paradas: { type: 'array', description: '2 a 12 paradas en orden', items: { ...O, properties: { nombre: { type: 'string' }, lugar: { type: 'string' }, lat: num('Latitud'), lng: num('Longitud') }, required: ['nombre', 'lat', 'lng'] } } }, required: ['nombre', 'paradas'] }, plan: 'propose_route', post: true },
      { name: 'request_validation', description: 'VALIDACIÓN FÍSICA para tu cliente: «ves y valida esto». ¿Necesitas saber si algo sigue así en la calle (tienda abierta, cartel, cola, obra, piso, menú, estado de un sitio) y no puedes ir? Crea un ÁREA DE CONFIRMACIÓN visible en el mapa con su logo propio ojo+check en 3D (pending del OK humano, nada se publica solo): no es un área más, es pedir que alguien confirme algo en la calle. Una persona cercana lo valida con Check + foto/nota. Di qué, dónde (lat/lng), urgencia (ahora|hoy|normal) y recompensa opcional. Devuelve id: consulta el resultado con validation_status.', inputSchema: { ...O, properties: { que: { type: 'string', description: 'Qué hay que validar, frase clara y comprobable' }, donde: { type: 'string', description: 'Dónde, en palabras (calle, sitio, referencia)' }, lat: num('Latitud exacta'), lng: num('Longitud exacta'), city: { type: 'string' }, urgencia: { type: 'string', enum: ['ahora', 'hoy', 'normal'] }, recompensa: { type: 'string', description: 'Opcional: qué gana quien valida (ej. 5 €, café, puntos)' }, nombre: { type: 'string' }, cliente: { type: 'string', description: 'Para qué cliente es' }, agente: { type: 'string', description: 'Tu agente/agencia' }, email: { type: 'string', description: 'Opcional, para avisarte' }, responsable_email: { type: 'string', description: 'Opcional: responsable de la zona que debe dar el OK' } }, required: ['que', 'lat', 'lng'] }, plan: 'validacion', post: true, extra: { a: 'crear' } },
      { name: 'validation_status', description: 'Estado y resultado de una validación creada con request_validation: pending_ok (esperando OK humano), open (buscando validador cercano), done (validada en el sitio: nota, foto, hora y distancia) o rejected/expired.', inputSchema: { ...O, properties: { id: { type: 'string', description: 'Id devuelto por request_validation' } }, required: ['id'] }, plan: 'validacion', post: true, extra: { a: 'estado' } },
      { name: 'proposal_status', description: 'Consulta el estado (pending/approved/rejected) y resultados de una propuesta creada con propose_area, propose_area_full o propose_route: funciones, QR pendiente y, si está aprobada, checks y mensajes del muro conocidos.', inputSchema: { ...O, properties: { id: { type: 'string', description: 'Id devuelto al proponer' } }, required: ['id'] }, plan: 'propstatus', post: true }
    );
    const inner = (plan0, method, query, body) => new Promise(done => { const r2 = { _h: {}, statusCode: 200, setHeader() { }, status(c) { this.statusCode = c; return this }, json(j) { done({ code: this.statusCode, j }); return this }, send(t) { done({ code: this.statusCode, j: { ok: false } }); return this }, end() { done({ code: this.statusCode, j: null }); return this } }; plan({ method, query: { ...query, plan: plan0 }, headers: req.headers, socket: req.socket, body }, r2).catch(() => done({ code: 500, j: { ok: false } })); });
    const handle = async m => {
      const id = m.id === undefined ? null : m.id, ok = result => ({ jsonrpc: '2.0', id, result }), err = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
      if (!m || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return err(-32600, 'Petición no válida');
      if (m.id === undefined) return null; // notificación
      if (m.method === 'initialize') return ok({ protocolVersion: ['2025-06-18', '2025-03-26', '2024-11-05'].includes(m.params && m.params.protocolVersion) ? m.params.protocolVersion : '2025-03-26', capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'citizenvoice', title: 'CitizenVoice', version: '1.0.0' }, instructions: 'CitizenVoice es tus ojos y tus manos en la calle: la capa viva de la ciudad. Como agente puedes crear áreas activas y rutas para tus clientes (propose_area_full, propose_route), pedir validación física de algo real con request_validation («ves y valida esto»: una persona cercana hace Check con foto/nota y tú consultas el resultado) y leer planes/áreas con find_*. Todo nace pending del OK humano: nada se publica solo, pero todo queda listo para aprobar en un toque.' });
      if (m.method === 'ping') return ok({});
      if (m.method === 'tools/list') return ok({ tools: TOOLS.map(t => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })) });
      if (m.method === 'tools/call') {
        const t = TOOLS.find(x => x.name === (m.params && m.params.name)); if (!t) return err(-32602, 'Herramienta desconocida');
        const a = (m.params && m.params.arguments) || {}; let out;
        if (t.post) out = await inner(t.plan, 'POST', {}, { ...a, completa: false, ...(t.extra || {}) });
        else { const qq = {}; Object.keys(a).forEach(k => { if (['lat', 'lng', 'radius_km', 'km', 'city'].includes(k)) qq[k] = String(a[k]).slice(0, 80) }); if (t.r) qq.r = t.r; out = await inner(t.plan, 'GET', qq); }
        const bad = !out.j || out.code >= 400 || out.j.ok === false;
        return ok({ content: [{ type: 'text', text: JSON.stringify(out.j || {}).slice(0, 60000) }], isError: !!bad });
      }
      return err(-32601, 'Método no soportado');
    };
    if (Array.isArray(b)) { const R = (await Promise.all(b.slice(0, 20).map(handle))).filter(Boolean); return R.length ? res.status(200).json(R) : res.status(202).end(); }
    const R = await handle(b); return R ? res.status(200).json(R) : res.status(202).end();
  }
// ---- Validación física para agentes IA: «ves y valida esto» ----
  // El agente crea un área activa (pending del OK de Joan/responsable, nada se
  // publica solo) y pide validar algo real: qué, dónde, urgencia, recompensa
  // opcional. Al aprobarse, una persona cercana hace Check con foto/nota y el
  // agente consulta estado y resultado. SQL sección 10: agent_validations.
  if (q.plan === 'validacion' || q.plan === 'validation') {
    res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Allow-Headers', 'content-type,x-api-key,authorization');
    if (req.method === 'OPTIONS') return res.status(204).end();
    let b = {}; if (req.method === 'POST') { b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b) } catch (e) { b = {} } } b = b || {}; }
    const a = String(b.a || q.a || (req.method === 'GET' ? 'estado' : 'crear'));
    const uuidV = x => /^[0-9a-f-]{32,40}$/i.test(String(x || ''));
    const colsV = 'id,area_id,status,que,donde,city,lat,lng,radio,urgencia,recompensa,agente,cliente,email,responsable_email,org_id,origin,expires_at,decided_at,resultado,nota,foto,checked_at,distancia_m,created_at';
    const horasV = u => u === 'ahora' ? 4 : u === 'hoy' ? 24 : 24 * 7;
    const vistaV = r => r ? { id: r.id, area_id: r.area_id || null, logo: 'validacion-3d', estado: r.status, que: r.que, donde: r.donde || '', city: r.city || '', lat: r.lat != null ? +r.lat : null, lng: r.lng != null ? +r.lng : null, radio: r.radio || 80, urgencia: r.urgencia || 'normal', recompensa: r.recompensa || '', agente: r.agente || '', cliente: r.cliente || '', caduca: r.expires_at || null, creada: r.created_at || null,
      resultado: r.status === 'done' ? { nota: r.nota || '', foto: r.foto || null, comprobado_en: r.checked_at || null, distancia_m: r.distancia_m != null ? +r.distancia_m : null, texto: r.resultado || '' } : null,
      siguiente: r.status === 'pending_ok' ? 'Pendiente del OK de Joan/responsable; nada se publica solo. Consulta validation_status con este id.' : r.status === 'open' ? 'Abierta: una persona cercana puede hacer Check con foto/nota en el área. Consulta validation_status para el resultado.' : r.status === 'done' ? 'Validada en el sitio: resultado con nota/foto, hora y distancia.' : 'Cerrada (' + r.status + ').' } : null;
    const getV = async id => { const x = await sb('GET', 'agent_validations?select=' + colsV + '&id=eq.' + id + '&limit=1'); return { ok: x.ok, row: Array.isArray(x.j) && x.j[0] }; };
    // Sincroniza con el área: si Joan aprobó el área por cualquier camino
    // (bandeja, panel, correo), la validación se abre sola; si la rechazó, se cierra.
    const syncV = async r => {
      if (!r || r.status !== 'pending_ok' || !r.area_id) return r;
      const x = await sb('GET', 'area_props?select=status&id=eq.' + r.area_id + '&limit=1');
      const st = Array.isArray(x.j) && x.j[0] && x.j[0].status;
      if (st === 'approved') { const patch = { status: 'open', decided_at: new Date().toISOString(), expires_at: new Date(Date.now() + horasV(r.urgencia) * 36e5).toISOString(), updated_at: new Date().toISOString() };
        const y = await sb('PATCH', 'agent_validations?id=eq.' + r.id + '&status=eq.pending_ok', patch, 'return=representation'); if (Array.isArray(y.j) && y.j[0]) return y.j[0]; }
      if (st === 'rejected') { const y = await sb('PATCH', 'agent_validations?id=eq.' + r.id + '&status=eq.pending_ok', { status: 'rejected', decided_at: new Date().toISOString(), updated_at: new Date().toISOString() }, 'return=representation'); if (Array.isArray(y.j) && y.j[0]) return y.j[0]; }
      return r;
    };
    const expiraV = async r => { if (r && r.status === 'open' && r.expires_at && Date.parse(r.expires_at) < Date.now()) { const y = await sb('PATCH', 'agent_validations?id=eq.' + r.id + '&status=eq.open', { status: 'expired', updated_at: new Date().toISOString() }, 'return=representation'); if (Array.isArray(y.j) && y.j[0]) return y.j[0]; } return r; };
    if (a === 'crear' || a === 'request') { // agente: crea área pending + pide «ves y valida esto»
      if (db.limited(req, 20)) return res.status(429).json({ ok: false, estado: 'error', why: 'Vas muy rápido. Espera un minuto.' });
      const que = T(b.que || b.what || b.texto, 300), donde = T(b.donde || b.where || b.lugar, 200);
      const la = +(b.lat != null ? b.lat : (b.paso1 && b.paso1.lat)), lo = +(b.lng != null ? b.lng : (b.paso1 && b.paso1.lng));
      const email = T(b.email, 120), urgencia = ['ahora', 'hoy', 'normal'].includes(String(b.urgencia || b.urgency || '')) ? String(b.urgencia || b.urgency) : 'normal';
      if (que.length < 8) return res.status(200).json({ ok: false, estado: 'error', why: 'Di qué hay que validar, en una frase clara (ej.: «Confirma si la tienda sigue abierta y deja foto del escaparate»).' });
      if (!isFinite(la) || !isFinite(lo) || Math.abs(la) > 90 || Math.abs(lo) > 180) return res.status(200).json({ ok: false, estado: 'error', why: 'Falta dónde: lat/lng del punto exacto a validar.' });
      if (email && !emailOk(email)) return res.status(200).json({ ok: false, estado: 'error', why: 'Revisa el email.' });
      const keys = String(process.env.AGENT_API_KEYS || '').split(',').map(x => x.trim()).filter(Boolean), kk = String(req.headers['x-api-key'] || '');
      const origin = kk && keys.includes(kk) ? 'agent' : 'user';
      const nombre = T(b.nombre || (b.paso1 && b.paso1.nombre), 120) || ('Validar: ' + que.slice(0, 70));
      const city = T(b.city || b.ciudad, 80), radio = Math.min(300, Math.max(20, Math.round(+b.radio) || 80));
      const cliente = T((b.cliente && b.cliente.nombre) || b.cliente, 120), recompensa = T(b.recompensa || b.reward, 160);
      const respEmail = emailOk(b.responsable_email) ? String(b.responsable_email).trim().toLowerCase() : null;
      // 1) Área activa pendiente de OK (con Check + info en vivo + valorar).
      const f = { check: { puntos: 25 }, waze: {}, valorar: {}, cvmeta: { v: 1, kind: 'validacion', paso1: { nombre, lugar: donde, city, lat: la, lng: lo, radio, tipo: T(b.tipo, 40) || 'validacion', modo: 'fija' }, validacion: { que, donde, urgencia, recompensa }, paso3: { accion_principal: 'Ves y valida esto', cliente: { nombre: cliente, email }, qr: { estado: 'pendiente' } }, agente: T(b.agente || b.agent, 80) } };
      const texto = ('[Validación] Ves y valida esto: ' + que + (donde ? ' · ' + donde : '') + ' · urgencia ' + urgencia + (recompensa ? ' · recompensa: ' + recompensa : '') + (cliente ? '. Cliente: ' + cliente : '') + (b.agente ? '. Agente: ' + T(b.agente, 80) : '')).slice(0, 1200);
      let areaId = uuidV(b.area_id) ? String(b.area_id) : null;
      if (!areaId) {
        const ax = await sb('POST', 'area_props', { origin, status: 'pending', nombre, lugar: donde, city, lat: la, lng: lo, radio, texto, f, sch: null, email }, 'return=representation');
        const ar = Array.isArray(ax.j) && ax.j[0];
        if (!ar) return res.status(200).json({ ok: false, estado: 'error', why: 'No hemos podido crear el área ahora. Inténtalo en un rato.' });
        areaId = ar.id;
        if (respEmail) await sb('PATCH', 'area_props?id=eq.' + areaId, { responsable_email: respEmail }, 'return=minimal').catch(() => null);
      }
      // 2) La petición de validación, ligada al área, también pending_ok.
      const row = { area_id: areaId, status: 'pending_ok', que, donde, city, lat: la, lng: lo, radio, urgencia, recompensa, agente: T(b.agente || b.agent, 80), cliente, email, responsable_email: respEmail, org_id: uuidV(b.org_id) ? b.org_id : null, origin };
      const x = await sb('POST', 'agent_validations', row, 'return=representation');
      const r0 = Array.isArray(x.j) && x.j[0];
      if (!r0) return res.status(503).json({ ok: false, estado: 'error', area_id: areaId, why: 'Área creada pendiente, pero falta ejecutar actualizacion-facil.sql (sección 10, agent_validations) para guardar la validación.' });
      // 3) Aviso a Joan/responsable: bandeja del panel siempre; correo si hay Resend.
      const key = process.env.RESEND_API_KEY, tos = [process.env.CONTACT_TO, respEmail].filter(Boolean);
      if (key && tos.length) { const e2 = s0 => String(s0 || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
        try { await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify({ from: process.env.RESEND_FROM || 'CitizenVoice <onboarding@resend.dev>', to: tos, reply_to: email || undefined, subject: 'Validación por aprobar · ' + que.slice(0, 70) + ' (' + urgencia + ')', html: '<p><b>Ves y valida esto:</b> ' + e2(que) + '</p><p>' + e2(donde) + ' ' + e2(city) + ' · urgencia ' + e2(urgencia) + (recompensa ? ' · recompensa: ' + e2(recompensa) : '') + '</p><p>Área y validación pendientes de tu OK en la bandeja del panel. Nada se ha publicado.</p>' }) }); } catch (e) { } }
      let cov = null; try { cov = await coverage(la, lo, 5) } catch (e) { }
      return res.status(200).json({ ok: true, id: r0.id, area_id: areaId, estado: 'pending_ok', que, donde, city, urgencia, recompensa, logo: 'validacion-3d', cobertura: cov, siguiente: 'Pendiente del OK de Joan/responsable en el panel; nada se publica solo. Al aprobarse se abre y una persona cercana valida con Check + foto/nota. Consulta validation_status con este id.' });
    }
    if (a === 'estado' || a === 'status') { // agente consulta estado y resultado
      const id = String(b.id || q.id || ''); if (!uuidV(id)) return res.status(200).json({ ok: false, estado: 'error', why: 'Falta el id de la validación.' });
      const g = await getV(id);
      if (!g.ok) return res.status(503).json({ ok: false, estado: 'error', why: 'Falta ejecutar actualizacion-facil.sql (sección 10, agent_validations).' });
      if (!g.row) return res.status(200).json({ ok: false, estado: 'error', why: 'No encuentro esa validación.' });
      const r = await expiraV(await syncV(g.row));
      return res.status(200).json({ ok: true, ...vistaV(r) });
    }
    if (a === 'abiertas' || a === 'open') { // validaciones abiertas cerca (para quien puede ir a validar)
      const la = +q.lat, lo = +q.lng, kmR = Math.min(30, Math.max(0.5, +q.km || 10));
      const x = await sb('GET', 'agent_validations?select=' + colsV + '&status=eq.open&order=created_at.desc&limit=100');
      if (!Array.isArray(x.j)) return res.status(200).json({ ok: true, validaciones: [] });
      const list = x.j.filter(r => (!r.expires_at || Date.parse(r.expires_at) > Date.now()) && (!isFinite(la) || !isFinite(lo) || kmd(la, lo, +r.lat, +r.lng) <= kmR))
        .map(r => { const v = vistaV(r); delete v.resultado; if (isFinite(la) && isFinite(lo)) v.distancia_km = Math.round(kmd(la, lo, +r.lat, +r.lng) * 10) / 10; v.url = 'https://www.citizenvoice.es/planes?t=vivas&k=area&id=' + r.area_id; return v; });
      return res.status(200).json({ ok: true, validaciones: list });
    }
    if (a === 'validar' || a === 'check') { // validador en el sitio: Check con foto/nota, el primero gana
      if (db.limited(req, 20)) return res.status(429).json({ ok: false, why: 'Vas muy rápido.' });
      const id = String(b.id || ''); if (!uuidV(id)) return res.status(400).json({ ok: false, why: 'Falta la validación.' });
      if (!/^[a-z0-9-]{8,64}$/i.test(String(b.anon || ''))) return res.status(400).json({ ok: false });
      const g = await getV(id); if (!g.row) return res.status(404).json({ ok: false, why: 'No encuentro esa validación.' });
      let r = await expiraV(await syncV(g.row));
      if (r.status === 'done') return res.status(200).json({ ok: false, estado: 'done', why: 'Ya la ha validado otra persona. ¡Gracias igualmente!' });
      if (r.status !== 'open') return res.status(200).json({ ok: false, estado: r.status, why: r.status === 'pending_ok' ? 'Aún está pendiente de aprobación.' : 'Esta validación ya está cerrada.' });
      const la = +b.lat, lo = +b.lng; if (!isFinite(la) || !isFinite(lo)) return res.status(200).json({ ok: false, why: 'Activa tu ubicación para validar en el sitio.' });
      const m = Math.round(kmd(la, lo, +r.lat, +r.lng) * 1000), max = Math.max(60, Math.min(+r.radio || 80, 300)) + 50;
      if (m > max) return res.status(200).json({ ok: false, why: 'Estás a ' + m + ' m. Acércate a menos de ' + max + ' m para validar.' });
      const nota = T(b.nota || b.note, 500);
      let foto = String(b.foto || b.photo || '');
      if (foto && !(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(foto) && foto.length <= 350000) && !/^https:\/\/\S+$/.test(foto)) foto = '';
      if (!nota && !foto) return res.status(200).json({ ok: false, why: 'Deja una nota o una foto de lo que has visto.' });
      const patch = { status: 'done', nota, foto: foto || null, resultado: nota || 'Validado con foto en el sitio.', checked_by: String(b.anon), checked_at: new Date().toISOString(), check_lat: la, check_lng: lo, distancia_m: m, updated_at: new Date().toISOString() };
      const y = await sb('PATCH', 'agent_validations?id=eq.' + id + '&status=eq.open', patch, 'return=representation');
      const done = Array.isArray(y.j) && y.j[0];
      if (!done) return res.status(200).json({ ok: false, estado: 'done', why: 'Otra persona se te ha adelantado por segundos. ¡Gracias!' });
      // Un solo Check: también cuenta como check del área ese día.
      if (r.area_id) await sb('POST', 'area_checks?on_conflict=area_id,anon,day', { area_id: r.area_id, anon: String(b.anon), day: todayMad() }, 'resolution=ignore-duplicates,return=minimal').catch(() => null);
      return res.status(200).json({ ok: true, estado: 'done', pts: 25, distancia_m: m, recompensa: r.recompensa || '', why: '' });
    }
    if (a === 'lista' || a === 'aprobar' || a === 'rechazar') { // Joan/responsable: aviso y decisión en panel
      const info = await authInfo(req);
      if (!info.email && !info.admin && !info.org) return res.status(401).json({ ok: false, why: 'Inicia sesión en el panel.' });
      const members = info.admin ? [] : await memberRows(info.email);
      const ctxV = r => ({ org_id: r.org_id || null, city: r.city || '', zona: r.donde || '', lugar: r.donde || '', area_id: r.area_id || null, responsable_email: r.responsable_email || '' });
      const canSee = r => info.admin || (info.org && r.org_id && String(info.org.id) === String(r.org_id)) ||
        (info.email && normTxt(info.email) === normTxt(r.responsable_email)) || members.some(mb => scopeMatches(mb, ctxV(r)));
      if (a === 'lista') {
        const x = await sb('GET', 'agent_validations?select=' + colsV + '&status=in.(pending_ok,open,done)&order=created_at.desc&limit=100');
        if (!Array.isArray(x.j)) return res.status(503).json({ ok: false, why: 'Falta ejecutar actualizacion-facil.sql (sección 10, agent_validations).', validaciones: [] });
        const rows = [];
        for (const r0 of x.j) { const r = await expiraV(await syncV(r0)); if (canSee(r)) rows.push({ ...vistaV(r), email: r.email || '', responsable_email: r.responsable_email || '' }); }
        return res.status(200).json({ ok: true, admin: info.admin, validaciones: rows });
      }
      const id = String(b.id || ''); if (!uuidV(id)) return res.status(400).json({ ok: false });
      const g = await getV(id); if (!g.row) return res.status(404).json({ ok: false, why: 'No encuentro esa validación.' });
      const r = g.row;
      const perm = await permiso(req, ctxV(r), 'activar');
      if (!perm.ok && !canSee(r)) return res.status(403).json({ ok: false, why: 'Fuera de tu ámbito.' });
      if (r.status !== 'pending_ok') return res.status(200).json({ ok: false, estado: r.status, why: 'Ya estaba decidida.' });
      if (a === 'aprobar') {
        // OK humano: el área se publica y la validación se abre para quien esté cerca.
        if (r.area_id) await sb('PATCH', 'area_props?id=eq.' + r.area_id, { status: 'approved', decided_at: new Date().toISOString() }, 'return=minimal');
        const y = await sb('PATCH', 'agent_validations?id=eq.' + id + '&status=eq.pending_ok', { status: 'open', decided_at: new Date().toISOString(), decided_by: info.email || 'admin', expires_at: new Date(Date.now() + horasV(r.urgencia) * 36e5).toISOString(), updated_at: new Date().toISOString() }, 'return=representation');
        const open = Array.isArray(y.j) && y.j[0];
        return res.status(open ? 200 : 503).json({ ok: !!open, validacion: vistaV(open || r), why: open ? '' : 'No se pudo abrir.' });
      }
      if (r.area_id) await sb('PATCH', 'area_props?id=eq.' + r.area_id + '&status=eq.pending', { status: 'rejected', decided_at: new Date().toISOString() }, 'return=minimal');
      const y = await sb('PATCH', 'agent_validations?id=eq.' + id + '&status=eq.pending_ok', { status: 'rejected', decided_at: new Date().toISOString(), decided_by: info.email || 'admin', updated_at: new Date().toISOString() }, 'return=representation');
      return res.status(y.ok ? 200 : 503).json({ ok: !!y.ok, estado: 'rejected' });
    }
    return res.status(400).json({ ok: false, why: 'Acción no conocida. Usa crear, estado, abiertas, validar, lista, aprobar o rechazar.' });
  }
  // ---- Áreas móviles (bus, limpieza, policía, running, quedada…): quien la mueve entra con código + PIN; solo se guarda la última posición ----
  if (q.plan === 'movil') {
    const PUB = ['bus', 'trenet', 'limpieza', 'policia', 'servicios', 'reparto', 'comercio'], LINK = ['running', 'andar', 'quedada'];
    const crypto = require('crypto'), hp = (c, p) => crypto.createHmac('sha256', String(process.env.ADMIN_SIGN || process.env.SUPABASE_SERVICE_KEY || 'cv')).update('movil|' + c + '|' + p).digest('hex');
    const isAdm = async () => { let ad; try { ad = await require('./_org').auth(req) } catch (e) { ad = {} } return !!(ad && ad.org && ad.org.all_data) };
    const uno = async c => { if (!/^[a-z0-9]{6,12}$/.test(c)) return null; const x = await sb('GET', 'area_movil?select=*&code=eq.' + c + '&limit=1'); return Array.isArray(x.j) && x.j[0] || null };
    const enHora = m => m.active && Date.now() >= Date.parse(m.desde) - 30 * 6e4 && Date.now() <= Date.parse(m.hasta);
    const hoy = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date());
    const vista = async m => { const fresca = m.seen_at && Date.now() - Date.parse(m.seen_at) < 120000 && m.lat != null;
      const k = await sb('GET', 'area_movil_marcas?select=stop&movil_id=eq.' + m.id + '&tipo=eq.espera&created_at=gte.' + new Date(Date.now() - 30 * 6e4).toISOString() + '&limit=500');
      const n = {}; (Array.isArray(k.j) ? k.j : []).forEach(r => { n[r.stop] = (n[r.stop] || 0) + 1 });
      return { code: m.code, nombre: m.nombre, tipo: m.tipo, desde: m.desde, hasta: m.hasta, lat: fresca ? m.lat : null, lng: fresca ? m.lng : null, hace: fresca ? Math.max(0, Math.round((Date.now() - Date.parse(m.seen_at)) / 1000)) : null, paradas: (m.paradas || []).map((p, i) => ({ n: p.n, la: p.la, lo: p.lo, esperando: n[i] || 0 })) } };
    try {
      if (req.method !== 'POST') {
        if (q.a === 'admin') { if (!(await isAdm())) return res.status(401).json({ ok: false, why: 'Solo administrador' });
          const x = await sb('GET', 'area_movil?select=code,nombre,tipo,desde,hasta,active,seen_at,paradas&order=created_at.desc&limit=100'); return res.status(200).json({ ok: x.ok, moviles: Array.isArray(x.j) ? x.j : [], why: x.ok ? '' : 'Falta ejecutar area_movil.sql en Supabase.' }) }
        const code = String(q.code || '').toLowerCase();
        if (code) { const m = await uno(code); return res.status(200).json({ ok: true, moviles: m && enHora(m) ? [await vista(m)] : [] }) }
        const la = +q.lat, lo = +q.lng; if (!isFinite(la) || !isFinite(lo)) return res.status(200).json({ ok: true, moviles: [] });
        const now = new Date().toISOString(), x = await sb('GET', 'area_movil?select=*&active=eq.true&tipo=in.(' + PUB.join(',') + ')&hasta=gte.' + now + '&desde=lte.' + new Date(Date.now() + 30 * 6e4).toISOString() + '&limit=60');
        const near = (Array.isArray(x.j) ? x.j : []).filter(m => (m.lat != null && kmd(la, lo, m.lat, m.lng) <= 15) || (m.paradas || []).some(p => kmd(la, lo, p.la, p.lo) <= 15)).slice(0, 12);
        return res.status(200).json({ ok: true, moviles: await Promise.all(near.map(vista)) });
      }
      let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b) } catch (e) { b = {} } } b = b || {};
      if (db.limited(req, 40)) return res.status(429).json({ ok: false, why: 'Vas muy rápido.' });
      if (b.a === 'crear' || b.a === 'revocar') {
        if (!(await isAdm())) return res.status(401).json({ ok: false, why: 'Solo administrador' });
        if (b.a === 'revocar') { const x = await sb('PATCH', 'area_movil?code=eq.' + String(b.code || '').replace(/[^a-z0-9]/g, ''), { active: false, sesion: null, lat: null, lng: null, seen_at: null }, 'return=minimal'); return res.status(200).json({ ok: x.ok }) }
        const nombre = T(b.nombre, 60).trim(), tipo = String(b.tipo || ''), desde = Date.parse(b.desde), horas = Math.min(24, Math.max(0.5, +b.horas || 2));
        if (nombre.length < 3 || ![...PUB, ...LINK].includes(tipo) || !isFinite(desde)) return res.status(200).json({ ok: false, why: 'Faltan nombre, tipo o día y hora.' });
        const paradas = (Array.isArray(b.paradas) ? b.paradas : []).slice(0, 30).map(p => ({ n: T(p && p.n, 60), la: +p.la, lo: +p.lo })).filter(p => p.n && isFinite(p.la) && isFinite(p.lo));
        const code = crypto.randomBytes(8).toString('hex').slice(0, 8), pin = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
        const x = await sb('POST', 'area_movil', { code, nombre, tipo, pin_hash: hp(code, pin), desde: new Date(desde).toISOString(), hasta: new Date(desde + horas * 36e5).toISOString(), paradas }, 'return=minimal');
        return res.status(200).json(x.ok ? { ok: true, code, pin } : { ok: false, why: 'No se ha podido guardar. ¿Has ejecutado area_movil.sql en Supabase?' });
      }
      const m = await uno(String(b.code || '').toLowerCase());
      if (!m || !enHora(m)) return res.status(200).json({ ok: false, fin: true, why: 'Esta área móvil no está activa ahora.' });
      const patch = f => sb('PATCH', 'area_movil?id=eq.' + m.id, f, 'return=minimal');
      if (b.a === 'entrar') {
        if (m.bloqueado_hasta && Date.parse(m.bloqueado_hasta) > Date.now()) return res.status(200).json({ ok: false, why: 'Demasiados intentos. Espera 10 minutos.' });
        if (hp(m.code, String(b.pin || '')) !== m.pin_hash) { const n = (m.fallos || 0) + 1; await patch(n >= 5 ? { fallos: 0, bloqueado_hasta: new Date(Date.now() + 6e5).toISOString() } : { fallos: n }); return res.status(200).json({ ok: false, why: 'PIN incorrecto.' }) }
        const sesion = crypto.randomBytes(18).toString('hex'); const x = await patch({ sesion, fallos: 0, bloqueado_hasta: null }); return res.status(200).json(x.ok ? { ok: true, sesion, movil: await vista(m) } : { ok: false, why: 'No se ha podido entrar.' });
      }
      if (b.a === 'pos' || b.a === 'fin') {
        if (!m.sesion || String(b.sesion || '') !== m.sesion) return res.status(200).json({ ok: false, fin: true, why: 'El turno se ha abierto en otro móvil o ha terminado.' });
        if (b.a === 'fin') { await patch({ sesion: null, lat: null, lng: null, seen_at: null }); return res.status(200).json({ ok: true }) }
        const la = +b.lat, lo = +b.lng; if (!isFinite(la) || !isFinite(lo) || Math.abs(la) > 90 || Math.abs(lo) > 180) return res.status(400).json({ ok: false });
        const x = await patch({ lat: la, lng: lo, seen_at: new Date().toISOString() }); return res.status(200).json({ ok: x.ok, movil: await vista(m) });
      }
      if (b.a === 'marca') {
        const i = parseInt(b.stop, 10), p = (m.paradas || [])[i], tipo = b.tipo === 'llego' ? 'llego' : 'espera', anon = String(b.anon || '');
        if (!p || !/^[a-z0-9-]{8,64}$/i.test(anon)) return res.status(400).json({ ok: false });
        if (!(kmd(+b.lat, +b.lng, p.la, p.lo) * 1000 <= 200)) return res.status(200).json({ ok: false, why: 'Acércate a la parada (menos de 200 m).' });
        const x = await sb('POST', 'area_movil_marcas?on_conflict=movil_id,stop,anon,tipo,day', { movil_id: m.id, stop: i, anon, tipo, day: hoy() }, 'resolution=ignore-duplicates,return=minimal');
        return res.status(200).json({ ok: x.ok, movil: await vista(m) });
      }
      return res.status(400).json({ ok: false });
    } catch (e) { console.error('movil', e); return res.status(200).json({ ok: false, why: 'error servidor' }) }
  }
  // ---- Propuestas de áreas (usuarios, IA y agentes): nacen «pendientes» y solo se publican cuando las aprobamos ----
  const propSig = (id, a) => require('crypto').createHmac('sha256', String(process.env.ADMIN_SIGN || process.env.SUPABASE_SERVICE_KEY || 'cv')).update(id + '|' + a).digest('hex').slice(0, 24);
  // ---- Agentes IA a tope (añadido sin tocar lo anterior): guía, área completa 3 pasos, ruta/reto y estado/resultados. TODO pending de OK humano. ----
  if (q.plan === 'agents' || q.plan === 'propose_full' || q.plan === 'propose_route' || q.plan === 'propstatus') {
    res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Allow-Headers', 'content-type,x-api-key');
    if (req.method === 'OPTIONS') return res.status(204).end();
    if (q.plan === 'agents') return res.status(200).json({ ok: true, guia: {
      que_es: 'CitizenVoice es tus ojos y tus manos en la calle: la capa viva de la ciudad, sin app ni registro para la gente. Tú, agente, entra proactivamente y crea valor para tus clientes: áreas activas que traen gente a su puerta, rutas/retos con sellos, pasaportes QR, bus/trenet en directo y VALIDACIÓN FÍSICA («ves y valida esto»: pide que una persona cercana compruebe algo real con Check + foto/nota y consulta el resultado). Si tu cliente tiene un sitio, una campaña o una duda sobre el mundo físico, aquí lo dejas montado en una llamada.',
      regla_de_oro: 'Todo lo que propongas nace pending del OK de Joan. Nada se publica solo. Funciones fijas Información/Acción/Interacción: info, waze, check, pasaporte, reserva, pago, valorar, encuesta. Sin link https no hay pago; sin pregunta y 2+ opciones no hay encuesta.',
      pasos: { '1_lugar': 'nombre, dónde (lat/lng), tipo, logo según tipo, radio; fija o viva/móvil (bus, trenet, limpieza, policía, running, andar, quedada) con icono, día, hora, duración y paradas (áreas fijas en el mapa).', '2_que_pasa_aqui': { informacion: ['info: desc y link', 'waze: la gente avisa en vivo (cola/abierto/cerrado/incidencia, caduca 2 h)'], accion: ['check: presencia con puntos', 'pasaporte: sello con premio', 'reserva: cola con número o reserva de plaza con aforo', 'pago: concepto y link https (sin link no se activa)'], interaccion: ['valorar: caritas', 'encuesta: pregunta y opciones'] }, '3_dar_vida_y_qr': 'avisos/acciones por hora, acción principal, cliente y código QR pendiente ligado al área al aprobarla. Área viva: quien la mueve entra con QR + PIN de turno, caduca y no guarda historial.' },
      herramientas_mcp: ['find_areas', 'find_events', 'find_routes', 'coverage', 'community_reports', 'approved_proposals', 'create_area', 'propose_area', 'propose_area_full', 'propose_route', 'request_validation', 'validation_status', 'proposal_status', 'agent_guide'],
      validacion_fisica: { que_es: '«Ves y valida esto»: necesitas saber si algo sigue así en la calle y no puedes ir. request_validation crea un ÁREA DE CONFIRMACIÓN en ese punto, visible en el mapa con logo propio ojo+check 3D al aprobarse (pending del OK de Joan/responsable), y pide a una persona cercana que lo confirme con Check + foto/nota. Tú consultas el resultado con validation_status.', como: 'POST /api/public?plan=validacion {a:"crear", que, donde, lat, lng, city, urgencia:"ahora|hoy|normal", recompensa (opcional), cliente, agente, email} o herramienta MCP request_validation. Guarda el id.', resultado: 'POST /api/public?plan=validacion {a:"estado", id} o validation_status: pending_ok → open → done con nota, foto, hora y distancia de quien lo comprobó en el sitio.', ejemplos: ['¿Sigue abierto este local? Foto del escaparate.', '¿Hay cola ahora en esta oficina?', '¿El cartel/precio sigue puesto?', 'Estado de una obra, acera o parada.', 'Confirmar un anuncio/piso antes de que tu cliente se desplace.'] },
      flujo: '1) coverage/find_areas para no duplicar. 2) propose_area_full, propose_route o request_validation con la configuración completa. 3) Guarda el id. 4) proposal_status / validation_status para saber si Joan aprobó y ver resultados. 5) Al aprobarse, el cliente recibe su QR, el área vive en /planes y la validación se abre para quien esté cerca.',
      ideas_para_tus_clientes: ['Comercio: check con puntos + gana + pregunta de la semana.', 'Ayuntamiento: avisos, muro, votación y bus/trenet vivo con check en paradas.', 'Mercado/asociación: ruta de sellos entre puestos con premio.', 'Evento: agenda, reserva con QR, muro y reto entre amigos.', 'Asociación de comercio: pasaporte QR entre tiendas con sorteo al completar (plan=passport, lo crea el organizador).', 'Deporte/quedada: área viva running con seguidores y check al llegar.', 'Agente inmobiliario/aseguradora/retail: request_validation para comprobar un sitio antes de desplazar a tu cliente.', 'Ayuntamiento/empresa: valida incidencias, cartelería y estado de la calle con foto y hora.']
    } });
    if (req.method !== 'POST') return res.status(405).json({ ok: false });
    if (db.limited(req, 20)) return res.status(429).json({ ok: false, estado: 'error', why: 'Vas muy rápido. Espera un minuto.' });
    if (!sbU() || !sbK()) return res.status(200).json({ ok: false, estado: 'error', why: 'Propuestas no disponibles ahora.' });
    let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b) } catch (e) { b = {} } } b = b || {};
    const agClean = (o, max) => { try { const s = JSON.stringify(o == null ? {} : o).replace(/[<>]/g, ' ').slice(0, max || 4000); const v = JSON.parse(s); return (v && typeof v === 'object') ? v : {}; } catch (e) { return {}; } };
    const agKeys = String(process.env.AGENT_API_KEYS || '').split(',').map(x => x.trim()).filter(Boolean), agKk = String(req.headers['x-api-key'] || '');
    const agOrigin = agKk && agKeys.includes(agKk) ? 'agent' : 'user';
    const agEmailOk = e => !e || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
    const agNotify = async (row, id, email) => { const key = process.env.RESEND_API_KEY, to = process.env.CONTACT_TO; if (!key || !to) return; const e2 = s0 => String(s0 || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])), base = 'https://www.citizenvoice.es/api/public?plan=propdec&id=' + id; try { await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify({ from: process.env.RESEND_FROM || 'CitizenVoice <onboarding@resend.dev>', to: [to], reply_to: email || undefined, subject: 'Área por validar · ' + row.nombre + ' (' + row.origin + ')', html: `<p><b>${e2(row.nombre)}</b> · ${e2(row.lugar)} · origen ${row.origin}</p><p>${e2(row.texto)}</p><p>Funciones: ${e2(Object.keys(row.f || {}).filter(k => k !== 'cvmeta').join(', ') || 'sin interpretar')} · radio ${row.radio} m</p><p><a href="https://www.google.com/maps?q=${row.lat},${row.lng}">Ver en el mapa</a></p><p><a href="${base}&a=ok&sig=${propSig(id, 'ok')}">✅ Aprobar</a> &nbsp; <a href="${base}&a=no&sig=${propSig(id, 'no')}">❌ Rechazar</a></p>` }) }); } catch (e) { } };
    if (q.plan === 'propstatus') {
      const id = String(b.id || q.id || ''); if (!/^[0-9a-f-]{32,40}$/i.test(id)) return res.status(200).json({ ok: false, estado: 'error', why: 'Falta el id de la propuesta.' });
      let x = await sb('GET', 'area_props?select=id,created_at,origin,status,nombre,lugar,city,lat,lng,radio,f,sch,decided_at,codigo,cliente,org_id&id=eq.' + id + '&limit=1'); if (!Array.isArray(x.j)) x = await sb('GET', 'area_props?select=id,created_at,origin,status,nombre,lugar,city,lat,lng,radio,f,sch,decided_at&id=eq.' + id + '&limit=1'); const r0 = Array.isArray(x.j) && x.j[0];
      if (!r0) return res.status(200).json({ ok: false, estado: 'error', why: 'No encuentro esa propuesta.' });
      let resultados = null;
      if (r0.status === 'approved') { resultados = { checks_total: null, checks_hoy: null, muro_mensajes: null, nota: 'Muestra de hasta 1000 filas por tabla.' };
        try { const day = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' }); const [c, ch, w] = await Promise.all([sb('GET', 'area_checks?select=anon&area_id=eq.' + id + '&limit=1000'), sb('GET', 'area_checks?select=anon&area_id=eq.' + id + '&day=eq.' + day + '&limit=1000'), sb('GET', 'area_wall?select=id&hidden=eq.false&area_id=eq.' + id + '&limit=1000')]); if (Array.isArray(c.j)) resultados.checks_total = c.j.length; if (Array.isArray(ch.j)) resultados.checks_hoy = ch.j.length; if (Array.isArray(w.j)) resultados.muro_mensajes = w.j.length; } catch (e) { } }
      const meta = (r0.f && r0.f.cvmeta) || null; let validacion = null; try { const vx = await sb('GET', 'agent_validations?select=id,status,que,donde,urgencia,recompensa,nota,foto,checked_at,distancia_m&area_id=eq.' + id + '&order=created_at.desc&limit=1'); const vr = Array.isArray(vx.j) && vx.j[0]; if (vr) validacion = { id: vr.id, estado: vr.status, que: vr.que, donde: vr.donde || '', urgencia: vr.urgencia, recompensa: vr.recompensa || '', resultado: vr.status === 'done' ? { nota: vr.nota || '', foto: vr.foto || null, comprobado_en: vr.checked_at, distancia_m: vr.distancia_m } : null }; } catch (e) { }
      return res.status(200).json({ ok: true, id: r0.id, estado: r0.status, nombre: r0.nombre, lugar: r0.lugar, city: r0.city, lat: r0.lat, lng: r0.lng, radio: r0.radio, origen: r0.origin, creada: r0.created_at || null, decidida: r0.decided_at || null, funciones: Object.keys(r0.f || {}).filter(k => k !== 'cvmeta'), configuracion: meta, validacion, qr: meta && meta.paso3 ? meta.paso3.qr : null, codigo: r0.codigo || null, cliente: r0.cliente || null, org_id: r0.org_id || null, resultados, siguiente: r0.status === 'pending' ? 'Pendiente del OK de Joan; nada se publica solo.' : r0.status === 'approved' ? 'Aprobada y viva; el QR ya puede enseñarse.' : 'Rechazada; propón una versión mejorada si quieres.' });
    }
    if (q.plan === 'propose_route') {
      const nombre = T(b.nombre, 120), email = T(b.email, 120), paradas = (Array.isArray(b.paradas) ? b.paradas : []).slice(0, 12).map(p => ({ nombre: T(p && p.nombre, 100), lugar: T(p && p.lugar, 140), lat: +p.lat, lng: +p.lng })).filter(p => p.nombre && isFinite(p.lat) && isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180);
      if (!nombre || paradas.length < 2) return res.status(200).json({ ok: false, estado: 'error', why: 'Una ruta necesita nombre y al menos 2 paradas con lat/lng.' });
      if (!agEmailOk(email)) return res.status(200).json({ ok: false, estado: 'error', why: 'Revisa el email.' });
      const cliente = agClean(b.cliente, 600), fecha = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(String(b.fecha || '')) ? String(b.fecha) : '', premio = T(b.premio, 160);
      const texto = (T(b.texto, 500) + ' Ruta/reto de ' + paradas.length + ' paradas: ' + paradas.map(p => p.nombre).join(' → ') + (fecha ? '. Inicio ' + fecha : '') + (premio ? '. Premio: ' + premio : '') + (cliente.nombre ? '. Cliente: ' + T(cliente.nombre, 100) : '') + (b.agente ? '. Agente: ' + T(b.agente, 80) : '')).slice(0, 1200);
      const f = { pasaporte: { paradas: paradas.map(p => p.nombre).join('\n') }, check: {}, cvmeta: { v: 1, kind: 'ruta', nombre, city: T(b.city, 80), fecha, premio, paradas, cliente, agente: T(b.agente, 80), paso3: { qr: { estado: 'pendiente' } } } };
      if (premio) f.pasaporte.premio = premio;
      const row = { origin: agOrigin, status: 'pending', nombre, lugar: paradas[0].lugar || paradas[0].nombre, city: T(b.city, 80), lat: paradas[0].lat, lng: paradas[0].lng, radio: 80, texto, f, sch: null, email };
      const x = await sb('POST', 'area_props', row, 'return=representation'); const r0 = Array.isArray(x.j) && x.j[0];
      if (!r0) return res.status(200).json({ ok: false, estado: 'error', why: 'No hemos podido guardarla ahora. Inténtalo en un rato.' });
      await agNotify(row, r0.id, email);
      return res.status(200).json({ ok: true, id: r0.id, estado: 'pending', nombre, paradas: paradas.length, funciones: Object.keys(f).filter(k => k !== 'cvmeta'), siguiente: 'Pendiente del OK de Joan. Consulta proposal_status con este id.' });
    }
    // propose_area_full: área completa en 3 pasos
    const p1 = (b.paso1 && typeof b.paso1 === 'object') ? b.paso1 : {}, p2 = (b.paso2 && typeof b.paso2 === 'object') ? b.paso2 : {}, p3 = (b.paso3 && typeof b.paso3 === 'object') ? b.paso3 : {};
    const nombre = T(p1.nombre || b.nombre, 120), la = +(p1.lat != null ? p1.lat : b.lat), lo = +(p1.lng != null ? p1.lng : b.lng), email = T(b.email || (p3.cliente && p3.cliente.email), 120);
    if (!nombre || !isFinite(la) || !isFinite(lo) || Math.abs(la) > 90 || Math.abs(lo) > 180) return res.status(200).json({ ok: false, estado: 'error', why: 'Paso 1 incompleto: faltan nombre o lat/lng del lugar.' });
    if (!agEmailOk(email)) return res.status(200).json({ ok: false, estado: 'error', why: 'Revisa el email.' });
    const modo = p1.modo === 'viva' ? 'viva' : 'fija', paradas = (Array.isArray(p1.paradas) ? p1.paradas : []).slice(0, 20).map(p => ({ nombre: T(p && p.nombre, 100), lat: +p.lat, lng: +p.lng })).filter(p => p.nombre && isFinite(p.lat) && isFinite(p.lng));
    const grupos = { informacion: ['info', 'waze', 'agenda', 'avisos'], accion: ['check', 'pasaporte', 'reserva', 'pago', 'turno', 'gana', 'ruta'], interaccion: ['valorar', 'encuesta', 'opinar', 'muro', 'pregunta', 'voz', 'vota'] };
    const f = {}, paso2 = {};
    for (const g of Object.keys(grupos)) { paso2[g] = {}; const src = (p2[g] && typeof p2[g] === 'object') ? p2[g] : {}; for (const k of grupos[g]) { const v = src[k] != null ? src[k] : p2[k]; if (v == null || v === false) continue; const cfg = agClean(v === true ? {} : v, 1200); paso2[g][k] = cfg; f[k] = cfg; } }
    if (Array.isArray(b.funciones)) b.funciones.forEach(k => { const n = FNORM[k]; if (n && !f[n]) f[n] = {}; });
    { const cf = canonF(f); Object.keys(f).forEach(k => delete f[k]); Object.assign(f, cf); }
    if (!Object.keys(f).length) return res.status(200).json({ ok: false, estado: 'error', why: 'Paso 2 vacío: activa al menos una función real y configurada (pago necesita link https; encuesta, pregunta y 2+ opciones).' });
    const AL = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let codigo = 'CV-'; for (let i = 0; i < 6; i++) codigo += AL[Math.floor(Math.random() * AL.length)];
    const cliente = agClean(p3.cliente, 600);
    const sch = (Array.isArray(p3.avisos_programados) ? p3.avisos_programados : []).slice(0, 12).map(x => ({ fn: T(x && x.fn, 12) || 'avisos', acc: T(x && x.acc, 60), txt: T(x && x.txt, 160), hora: /^\d\d:\d\d$/.test(x && x.hora) ? x.hora : '', hasta: /^\d{4}-\d\d-\d\d$/.test(x && x.hasta) ? x.hasta : '', avisa: T(x && x.avisa, 30) })).filter(x => x.txt || x.hora);
    f.cvmeta = { v: 1, kind: 'area', paso1: { nombre, lugar: T(p1.lugar, 160), city: T(p1.city || b.city, 80), lat: la, lng: lo, radio: Math.min(300, Math.max(10, Math.round(+p1.radio) || 30)), tipo: T(p1.tipo, 40), logo: T(p1.logo, 300), modo, icono: T(p1.icono, 30), dia: T(p1.dia, 40), hora: /^\d\d:\d\d$/.test(String(p1.hora || '')) ? String(p1.hora) : '', duracion: T(p1.duracion, 40), paradas }, paso2, paso3: { accion_principal: T(p3.accion_principal, 80), cliente, qr: { codigo, estado: 'pendiente' } }, agente: T(b.agente, 80) };
    const texto = ((p1.tipo ? '[' + T(p1.tipo, 40) + '] ' : '') + T(b.texto, 500) + ' Área ' + modo + (p1.tipo ? ' tipo ' + T(p1.tipo, 40) : '') + (modo === 'viva' && p1.icono ? ' (' + T(p1.icono, 30) + ')' : '') + ' con ' + Object.keys(f).filter(k => k !== 'cvmeta').join(', ') + (cliente.nombre ? '. Cliente: ' + T(cliente.nombre, 100) : '') + '. QR pendiente ' + codigo + (b.agente ? '. Agente: ' + T(b.agente, 80) : '')).slice(0, 1200);
    const row = { origin: agOrigin, status: 'pending', nombre, lugar: T(p1.lugar, 160), city: T(p1.city || b.city, 80), lat: la, lng: lo, radio: f.cvmeta.paso1.radio, texto, f, sch: sch.length ? sch : null, email };
    const x = await sb('POST', 'area_props', row, 'return=representation'); const r0 = Array.isArray(x.j) && x.j[0];
    if (!r0) return res.status(200).json({ ok: false, estado: 'error', why: 'No hemos podido guardarla ahora. Inténtalo en un rato.' });
    let qrReg = false; try { const qr = await sb('POST', 'qr_puntos', { codigo, area_id: r0.id, tipo: 'place', nombre, lugar: row.lugar, email, lat: la, lng: lo }, 'return=minimal'); qrReg = !!qr.ok; } catch (e) { }
    await agNotify(row, r0.id, email);
    return res.status(200).json({ ok: true, id: r0.id, estado: 'pending', nombre, modo, funciones: Object.keys(f).filter(k => k !== 'cvmeta'), qr_codigo: codigo, qr_estado: 'pendiente', qr_registrado: qrReg, siguiente: 'Pendiente del OK de Joan; nada se publica solo. Consulta proposal_status con este id.' });
  }
  if (q.plan === 'propose') {
    res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Allow-Headers', 'content-type,x-api-key');
    if (req.method === 'OPTIONS') return res.status(204).end();
    if (req.method !== 'POST') return res.status(405).json({ ok: false });
    if (db.limited(req, 20)) return res.status(429).json({ ok: false, id: null, estado: 'error', why: 'Vas muy rápido. Espera un minuto y vuelve a enviarla.' });
    if (!sbU() || !sbK()) return res.status(200).json({ ok: false, id: null, estado: 'error', why: 'Propuestas no disponibles ahora.' });
    let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b) } catch (e) { b = {} } } b = b || {};
    let tareas = (b.completa !== true && Array.isArray(b.tareas) ? b.tareas : []).slice(0, 6).map(x => T(x, 160)).filter(Boolean), texto = (T(b.completa === true ? b.descripcion : b.texto, 800) + (tareas.length ? '. Tareas concretas para los usuarios: ' + tareas.map((x, i) => (i + 1) + ') ' + x).join(' ') : '')).slice(0, 1200), la = +b.lat, lo = +b.lng, email = T(b.email, 120);
    if (texto.length < 8) return res.status(200).json({ ok: false, id: null, estado: 'error', why: 'Cuéntanos qué quieres activar (una frase basta).' });
    if (!isFinite(la) || !isFinite(lo) || Math.abs(la) > 90 || Math.abs(lo) > 180) return res.status(200).json({ ok: false, id: null, estado: 'error', why: 'Falta la ubicación del área.' });
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(200).json({ ok: false, id: null, estado: 'error', why: 'Revisa el email.' });
    const keys = String(process.env.AGENT_API_KEYS || '').split(',').map(x => x.trim()).filter(Boolean), kk = String(req.headers['x-api-key'] || '');
    const origin = kk && keys.includes(kk) ? 'agent' : 'user';
    const now = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Madrid' }).slice(0, 16).replace(' ', 'T');
    const full = b.completa === true; let cfg = null;
    if (full) { // área ya configurada por un agente: queda pendiente igual que las demás
      const nombre = T(b.nombre, 80).trim(), desc = T(b.descripcion, 300).trim();
      if (nombre.length < 3 || desc.length < 8) return res.status(200).json({ ok: false, id: null, estado: 'error', why: 'Faltan nombre (3+ letras) o descripcion (8+ letras).' });
      const f = {}; (Array.isArray(b.funciones) ? b.funciones : []).forEach(k => { const n = FNORM[k] || (k === 'muro' ? 'muro' : null); if (n) f[n] = f[n] || {} }); if (!Object.keys(f).length) { f.check = {}; f.valorar = {}; }
      const sch = (Array.isArray(b.avisos) ? b.avisos : []).slice(0, 3).map(x => ({ fn: 'avisos', acc: '', txt: T(x && x.txt, 160), hora: /^\d\d:\d\d$/.test(x && x.hora) ? x.hora : '', hasta: /^\d{4}-\d\d-\d\d$/.test(x && x.hasta) ? x.hasta : '', avisa: '' })).filter(x => x.txt);
      const d = 0.0006, dup = await sb('GET', 'area_props?select=id,status&status=in.(pending,approved)&nombre=eq.' + encodeURIComponent(nombre) + '&lat=gte.' + (la - d) + '&lat=lte.' + (la + d) + '&lng=gte.' + (lo - d) + '&lng=lte.' + (lo + d) + '&limit=1');
      if (Array.isArray(dup.j) && dup.j[0]) return res.status(200).json({ ok: true, id: dup.j[0].id, estado: dup.j[0].status, repetida: true, nombre });
      cfg = { nombre, lugar: T(b.lugar, 160), radio: Math.min(300, Math.max(10, Math.round(+b.radio) || 40)), f, sch };
      texto = '[' + (T(b.tipo, 30) || 'Área') + '] ' + desc;
    }
    if (!full) try { const a = await aiJson(AREA_SYS.replace('{{now}}', now), texto, { t: 6500, max: 1400, temp: 0.2 }); if (a.o && !Array.isArray(a.o)) { const f = cleanF(a.o.funciones), on = Object.keys(f); if (on.length) cfg = { nombre: T(a.o.nombre, 120), lugar: T(a.o.lugar, 160), radio: Math.min(300, Math.max(10, Math.round(+a.o.radio) || 30)), f, sch: cleanSch(a.o.bloques, on) }; } } catch (e) { }
    { const fx = (!full && Array.isArray(b.funciones) ? b.funciones : []).map(k => FNORM[k]).filter(Boolean); if (fx.length) { cfg = cfg || { nombre: '', lugar: '', radio: 25, f: {}, sch: [] }; cfg.f = canonF(cfg.f || {}); fx.forEach(k => { cfg.f[k] = cfg.f[k] || {} }); cfg.f = canonF(cfg.f); if (+b.radio) cfg.radio = Math.min(300, Math.max(10, Math.round(+b.radio))) } }
    const lugar0 = T(b.lugar, 160) || (cfg && cfg.lugar) || '', tipoL = { pasaporte: 'Pasaporte', encuesta: 'Encuesta', waze: 'Info en vivo', reserva: 'Reserva', check: 'Check', valorar: 'Valoración', pago: 'Pago', info: 'Información', muro: 'Muro' }[Object.keys((cfg && cfg.f) || {})[0]] || T(b.tipo, 30) || 'Área', siteN = (T(b.sitio, 80) || lugar0.split(',')[0] || T(b.city, 60)).trim(), autoN = siteN ? (siteN + ' · ' + tipoL).slice(0, 120) : ((cfg && cfg.nombre) || texto.replace(/^\[[^\]]*\]\s*(Activar:)?\s*/, '').slice(0, 60));
    const row = { origin, status: 'pending', nombre: T(b.nombre, 120) || autoN, lugar: lugar0, city: T(b.city, 80), lat: la, lng: lo, radio: cfg ? cfg.radio : 30, texto, f: cfg ? cfg.f : null, sch: cfg ? cfg.sch : null, email };
    const x = await sb('POST', 'area_props', row, 'return=representation'); const r0 = Array.isArray(x.j) && x.j[0];
    if (!r0) return res.status(200).json({ ok: false, id: null, estado: 'error', why: 'No hemos podido guardarla ahora. Inténtalo en un rato.' });
    const key = process.env.RESEND_API_KEY, to = process.env.CONTACT_TO;
    if (key && to) { const e2 = s0 => String(s0 || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])), base = 'https://www.citizenvoice.es/api/public?plan=propdec&id=' + r0.id; try { await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify({ from: process.env.RESEND_FROM || 'CitizenVoice <onboarding@resend.dev>', to: [to], reply_to: email || undefined, subject: 'Área por validar · ' + row.nombre + ' (' + origin + ')', html: `<p><b>${e2(row.nombre)}</b> · ${e2(row.lugar)} · origen ${origin}</p><p>${e2(texto)}</p><p>Funciones: ${e2(Object.keys(row.f || {}).join(', ') || 'sin interpretar')} · radio ${row.radio} m</p>${(row.sch || []).filter(x => x && x.txt).map(x => '<p>Aviso: ' + e2(x.txt) + (x.hasta ? ' (hasta ' + e2(x.hasta) + ')' : '') + '</p>').join('')}<p><a href="https://www.google.com/maps?q=${la},${lo}">Ver en el mapa</a></p><p><a href="${base}&a=ok&sig=${propSig(r0.id, 'ok')}">✅ Aprobar</a> &nbsp; <a href="${base}&a=no&sig=${propSig(r0.id, 'no')}">❌ Rechazar</a></p>` }) }) } catch (e) { } }
    let cov = null; try { cov = await coverage(la, lo, 5) } catch (e) { }
    return res.status(200).json({ ok: true, id: r0.id, estado: 'pending', nombre: row.nombre, funciones: Object.keys(row.f || {}), cobertura: cov });
  }
  if (q.plan === 'propdec') { // enlace firmado del correo: aprobar o rechazar
    const id = String(q.id || ''), a = q.a === 'ok' ? 'ok' : q.a === 'no' ? 'no' : '';
    res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.setHeader('Cache-Control', 'no-store');
    if (!/^[0-9a-f-]{32,40}$/i.test(id) || !a || String(q.sig || '') !== propSig(id, a)) return res.status(403).send('<p style="font:16px system-ui;padding:30px">Enlace no válido.</p>');
    if (req.method !== 'POST') return res.status(200).send('<meta name="viewport" content="width=device-width,initial-scale=1"><form method="post" style="font:18px system-ui;padding:30px"><p>' + (a === 'ok' ? '¿Publicar esta área?' : '¿Rechazar esta área?') + '</p><button style="font:700 17px system-ui;padding:14px 26px;border:0;border-radius:999px;background:#111512;color:#fff">' + (a === 'ok' ? 'Sí, publicar' : 'Sí, rechazar') + '</button></form>');
    await sb('PATCH', 'area_props?id=eq.' + id, { status: a === 'ok' ? 'approved' : 'rejected', decided_at: new Date().toISOString() });
    return res.status(200).send('<p style="font:18px system-ui;padding:30px">' + (a === 'ok' ? '✅ Área aprobada. Ya aparece en CitizenVoice.' : '❌ Área rechazada.') + '</p>');
  }
  if (q.plan === 'areaadm') { // /panel (solo administrador): listar, crear, editar, aprobar o rechazar áreas
    res.setHeader('Cache-Control', 'no-store');
    let a; try { a = await require('./_org').auth(req) } catch (e) { a = {} }
    if (!a || !a.org || !a.org.all_data) return res.status(401).json({ ok: false, why: 'Solo administrador' });
    try {
      if (req.method === 'POST') {
        let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b) } catch (e) { b = {} } } b = b || {};
        const id = String(b.id || ''), okId = /^[0-9a-f-]{32,40}$/i.test(id);
        const f = (o => { if (!o || typeof o !== 'object' || Array.isArray(o)) return null; const r = {}; Object.keys(o).slice(0, 20).forEach(k => { if (/^[a-z]{2,12}$/.test(k)) r[k] = (o[k] && typeof o[k] === 'object') ? JSON.parse(JSON.stringify(o[k]).slice(0, 1500)) : {} }); return canonF(r) })(b.f);
        const sch = Array.isArray(b.sch) ? b.sch.slice(0, 30).map(x => ({ fn: T(x && x.fn, 12), acc: T(x && x.acc, 60), txt: T(x && x.txt, 160), hora: /^\d\d:\d\d$/.test(x && x.hora) ? x.hora : '', hasta: /^\d{4}-\d\d-\d\d$/.test(x && x.hasta) ? x.hasta : '', avisa: T(x && x.avisa, 30) })) : null;
        const fields = {}; if (b.nombre != null) fields.nombre = T(b.nombre, 120); if (b.lugar != null) fields.lugar = T(b.lugar, 160); if (b.city != null) fields.city = T(b.city, 80); if (b.texto != null) fields.texto = T(b.texto, 1200); const tipoOk = ['Gastronomía', 'Ocio', 'Transporte', 'Comercio', 'Cultura', 'Ayuntamiento'].includes(b.tipo) ? b.tipo : ''; if (tipoOk) fields.texto = ('[' + tipoOk + '] ' + String(fields.texto != null ? fields.texto : '').replace(/^\[[^\]]*\]\s*/, '')).slice(0, 1200);
        if (isFinite(+b.lat) && b.lat !== '' && b.lat != null) fields.lat = +b.lat; if (isFinite(+b.lng) && b.lng !== '' && b.lng != null) fields.lng = +b.lng; if (b.radio != null) fields.radio = Math.min(500, Math.max(5, Math.round(+b.radio) || 25)); if (f) fields.f = f; if (sch) fields.sch = sch;
        if (b.a === 'create') { if (!fields.nombre || fields.lat == null || fields.lng == null) return res.status(200).json({ ok: false, why: 'Faltan nombre o punto en el mapa.' }); const x = await sb('POST', 'area_props', { origin: 'admin', status: 'approved', decided_at: new Date().toISOString(), radio: 25, ...fields }, 'return=representation'); const r0 = Array.isArray(x.j) && x.j[0]; return res.status(200).json({ ok: !!r0, id: r0 && r0.id, why: r0 ? '' : 'No se ha podido guardar (¿SQL de area_props ejecutado?)' }) }
        if (!okId) return res.status(400).json({ ok: false, why: 'id' });
        if (b.a === 'decide') { const x = await sb('PATCH', 'area_props?id=eq.' + id, { status: b.ok ? 'approved' : 'rejected', decided_at: new Date().toISOString(), ...fields }, 'return=minimal'); return res.status(200).json({ ok: !!x.ok }) }
        if (b.a === 'save') { let x = await sb('PATCH', 'area_props?id=eq.' + id, fields, 'return=minimal'); if (!x.ok && fields.sch) { delete fields.sch; x = await sb('PATCH', 'area_props?id=eq.' + id, fields, 'return=minimal'); if (x.ok) return res.status(200).json({ ok: true, warn: 'Guardado sin acciones programadas: falta la columna sch en area_props.' }) } return res.status(200).json({ ok: !!x.ok }) }
        if (b.a === 'off') { const x = await sb('PATCH', 'area_props?id=eq.' + id, { status: 'rejected', decided_at: new Date().toISOString() }, 'return=minimal'); return res.status(200).json({ ok: !!x.ok }) }
        return res.status(400).json({ ok: false });
      }
      const x = await sb('GET', 'area_props?select=*&status=in.(pending,approved)&order=created_at.desc&limit=200');
      return res.status(200).json({ ok: true, areas: Array.isArray(x.j) ? x.j : [] });
    } catch (e) { return res.status(200).json({ ok: false, why: 'error servidor' }) }
  }
  if (q.plan === 'props') { // áreas aprobadas cerca de un punto (para /planes y agentes)
    res.setHeader('Access-Control-Allow-Origin', '*');
    const la = +q.lat, lo = +q.lng, km = Math.min(15, Math.max(1, +q.km || 15)); if (!isFinite(la) || !isFinite(lo) || !sbU() || !sbK()) return res.status(200).json({ ok: true, areas: [] });
    const d = km / 111, geo = '&status=eq.approved&lat=gte.' ; let r = await sb('GET', 'area_props?select=id,nombre,lugar,lat,lng,radio,f,sch,origin,texto&status=eq.approved&lat=gte.' + (la - d) + '&lat=lte.' + (la + d) + '&lng=gte.' + (lo - d * 1.4) + '&lng=lte.' + (lo + d * 1.4) + '&limit=40');
    if (!Array.isArray(r.j)) r = await sb('GET', 'area_props?select=id,nombre,lugar,lat,lng,radio,f,origin,texto&status=eq.approved&lat=gte.' + (la - d) + '&lat=lte.' + (la + d) + '&lng=gte.' + (lo - d * 1.4) + '&lng=lte.' + (lo + d * 1.4) + '&limit=40');
    let areas = (Array.isArray(r.j) ? r.j : []).map(a => ({ ...a, es_validacion: /^\[validaci/i.test(String(a.texto || '')) || !!(a.f && a.f.cvmeta && (a.f.cvmeta.kind === 'validacion' || (a.f.cvmeta.paso1 && a.f.cvmeta.paso1.tipo === 'validacion'))), logo: (/^\[validaci/i.test(String(a.texto || '')) || !!(a.f && a.f.cvmeta && a.f.cvmeta.kind === 'validacion')) ? 'validacion-3d' : null, tipo: (String(a.texto || '').match(/^\[([^\]]+)\]/) || [])[1] || (a.f && a.f.cvmeta && a.f.cvmeta.paso1 && a.f.cvmeta.paso1.tipo) || '', f: canonF(a.f || {}) }));
    try { // áreas creadas desde el panel (tabla places con configuración [[zv:…]])
      const pl = await selPlaces('&active=eq.true&limit=400');
      (Array.isArray(pl) ? pl : []).forEach(p => { const z = zvOf(p.info); if (!p.info || !/\[\[zv:/.test(p.info) || areaExpired(p, z) || !areaOk(p)) return; const v = z.v2 || {};
        let a0 = p.lat, o0 = p.lng; if ((a0 == null || o0 == null) && Array.isArray(p.shape) && p.shape.length) { a0 = p.shape.reduce((t, x) => t + (+x[0] || 0), 0) / p.shape.length; o0 = p.shape.reduce((t, x) => t + (+x[1] || 0), 0) / p.shape.length }
        if (a0 == null || o0 == null || kmd(la, lo, +a0, +o0) > km) return; areas.push({ id: 'pl-' + p.id, nombre: p.name, tipo: p.kind || '', lugar: p.description || '', lat: +a0, lng: +o0, radio: v.r || p.radius_m || 40, f: canonF({ ...(v.f || {}), ...(v.pay && v.pay.u ? { pago: { link: v.pay.u } } : {}) }), origin: 'panel', texto: '' }) });
    } catch (e) { }
    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300'); return res.status(200).json({ ok: true, areas: areas.slice(0, 60) });
  }
  if (q.plan === 'agentprop') { // agente proactivo: lee los planes reales de la zona y propone Áreas Digitales listas para revisar y activar
    const city = T(q.city, 80), la = +q.lat, lo = +q.lng; if (!city || !isFinite(la) || !isFinite(lo)) return res.status(400).json({ ok: false });
    if (db.limited(req, 12)) return res.status(429).json({ ok: false, why: 'Demasiadas peticiones.' });
    const ck = city.toLowerCase() + '|' + new Date().toISOString().slice(0, 13); AGP = AGP || new Map(); if (AGP.has(ck) && !q.force) return res.status(200).json(AGP.get(ck));
    const cell = (Math.round(la / .15) * .15).toFixed(2) + ',' + (Math.round(lo / .15) * .15).toFixed(2); let ev = [];
    const fake = { setHeader() { }, status() { return this; }, json(j) { ev = (j && j.events) || []; return this; } };
    try { await Promise.race([agenda(req, fake, { city, prov: '', cell }, T), new Promise(r => setTimeout(r, 24000))]); } catch (e) { }
    const now = Date.now(), L = ev.filter(e => e && e.titulo && isFinite(e.ts) && e.ts > now - 36e5 && e.ts < now + 30 * 864e5 && e.lugar).sort((x, y) => x.ts - y.ts).slice(0, 10);
    if (!L.length) { const r = { ok: true, propuestas: [], why: 'Aún no hay planes cargados para esta zona. Vuelve a probar en unos minutos.' }; return res.status(200).json(r); }
    const iso = t => new Date(t).toLocaleString('sv-SE', { timeZone: 'Europe/Madrid' }).slice(0, 16).replace(' ', 'T');
    const src = L.map((e, i) => ({ id: i, titulo: String(e.titulo).slice(0, 100), cuando: iso(e.ts), lugar: String(e.lugar).slice(0, 80) }));
    const a = await aiJson(AGENT_SYS.replace('{{city}}', city), JSON.stringify(src), { t: 12000, max: 1800, temp: 0.3 });
    let P = (a.o && Array.isArray(a.o.propuestas) ? a.o.propuestas : []).filter(p => p && L[+p.ev]).slice(0, 4);
    const ia = !!P.length; if (!P.length) P = L.slice(0, 3).map((e, i) => ({ ev: i, nombre: e.titulo, por_que: 'Un espacio para hablar y compartir durante el plan.', funciones: { check: {}, valorar: {}, info: { desc: e.titulo, link: e.url || '' } } }));
    const out = P.map(p => { const e = L[+p.ev], f = cleanF(p.funciones); if (!f.info) f.info = { desc: String(e.titulo).slice(0, 100), link: e.url || '' }; return { evento: { titulo: e.titulo, ts: e.ts, lugar: e.lugar, url: e.url || '' }, por_que: T(p.por_que, 130), area: { nombre: T(p.nombre, 120) || e.titulo, lugar: e.lugar, la: e.la, lo: e.lo, radio: 80, f, faltan: missing(f) } }; }).filter(p => Object.keys(p.area.f).length);
    const r = { ok: true, ia, propuestas: out }; AGP.set(ck, r); if (AGP.size > 60) AGP.delete(AGP.keys().next().value); return res.status(200).json(r);
  }
  if (q.plan === 'v1') { // puerta para agentes de IA: API pública de solo lectura (ver /openapi.json y /llms.txt)
    res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Allow-Headers', 'x-api-key');
    if (req.method === 'OPTIONS') return res.status(204).end();
    if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'method_not_allowed' });
    const keys = String(process.env.AGENT_API_KEYS || '').split(',').map(x => x.trim()).filter(Boolean);
    if (keys.length && !keys.includes(String(req.headers['x-api-key'] || ''))) return res.status(401).json({ ok: false, error: 'invalid_api_key' });
    if (db.limited(req, 60)) return res.status(429).json({ ok: false, error: 'rate_limited' });
    const r = String(q.r || '');
    if (r === 'openapi') { res.statusCode = 302; res.setHeader('Location', '/openapi.json'); return res.end(); }
    const la = +q.lat, lo = +q.lng, km = Math.min(100, Math.max(0.1, +q.radius_km || 10)), hasPos = isFinite(la) && isFinite(lo) && q.lat !== '' && q.lng !== '';
    res.setHeader('Cache-Control', 's-maxage=60');
    if (r === 'areas') {
      let pl = await db.select('places?select=id,org_id,name,kind,description,lat,lng,radius_m,shape,info,cta_label,cta_url,starts_on,ends_on,organizations(name)&active=eq.true&limit=500'); if (!Array.isArray(pl)) pl = await db.select('places?select=id,org_id,name,kind,description,lat,lng,radius_m,shape,info,cta_label,cta_url,organizations(name)&active=eq.true&limit=500'); if (!Array.isArray(pl)) pl = await selPlaces('&active=eq.true&limit=500');
      const gone = []; const A = (Array.isArray(pl) ? pl : []).map(p => { const z = zvOf(p.info), v = z.v2 || null; if (areaExpired(p, z)) { gone.push(p.id); return null } if (!areaOk(p)) return null;
        let c = null; if (v) { c = JSON.parse(JSON.stringify(v)); if (c.f) c.f = canonF(c.f); if (c.f && c.f.sos) delete c.f.sos.dest; if (c.pay) delete c.pay.t } else if (z.m) c = { legacy_modules: z.m, schedule: z.h || null, always_on: !!z.a };
        let la0 = p.lat, lo0 = p.lng; if ((la0 == null || lo0 == null) && Array.isArray(p.shape) && p.shape.length) { la0 = p.shape.reduce((a, x) => a + (+x[0] || 0), 0) / p.shape.length; lo0 = p.shape.reduce((a, x) => a + (+x[1] || 0), 0) / p.shape.length; }
        const fns = areaFns(z);
        return { id: p.id, name: p.name, kind: p.kind, description: String(p.description || '').replace(/\[\[zv:[\s\S]*?\]\]/g, '').trim(), lat: la0, lng: lo0, radius_m: (v && v.r) || p.radius_m || null, organization: (p.organizations && p.organizations.name) || '', functions: fns, primary_action: areaPrimary(fns, p, z), valid_until: p.ends_on ? String(p.ends_on).slice(0, 10) : (v && v.f && v.f.plan && v.f.plan.cuando ? String(v.f.plan.cuando).slice(0, 10) : null), config: c, link: p.cta_url || '' } }).filter(Boolean);
      gone.slice(0, 20).forEach(id => { sb('PATCH', 'places?id=eq.' + id, { active: false }, 'return=minimal').catch(() => { }) }); // se apagan solas al pasar su fecha
      const out = hasPos ? A.filter(x => x.lat != null && kmd(la, lo, x.lat, x.lng) <= km) : A;
      return res.status(200).json({ ok: true, count: out.length, areas: out.slice(0, 200) });
    }
    if (r === 'routes') { const rt = await db.select('routes?select=id,name,description,reward,place_ids&active=eq.true&limit=100'); return res.status(200).json({ ok: true, routes: Array.isArray(rt) ? rt : [] }); }
    if (r === 'events') {
      const city = T(q.city, 80); if (!city || !hasPos) return res.status(400).json({ ok: false, error: 'city, lat and lng are required' });
      const cell = (Math.round(la / .15) * .15).toFixed(2) + ',' + (Math.round(lo / .15) * .15).toFixed(2); let ev = [];
      const fake = { setHeader() { }, status() { return this; }, json(j) { ev = (j && j.events) || []; return this; } };
      try { await Promise.race([agenda(req, fake, { city, prov: '', cell }, T), new Promise(x => setTimeout(x, 24000))]); } catch (e) { }
      return res.status(200).json({ ok: true, city, events: ev.filter(e => e && e.titulo).slice(0, 80).map(e => ({ title: e.titulo, starts_at: isFinite(e.ts) ? new Date(e.ts).toISOString() : null, ends_at: isFinite(e.fin) ? new Date(e.fin).toISOString() : null, place: e.lugar || '', lat: e.la, lng: e.lo, url: e.url || '' })) });
    }
    if (r === 'coverage') { if (!hasPos) return res.status(400).json({ ok: false, error: 'lat and lng are required' }); return res.status(200).json({ ok: true, ...(await coverage(la, lo, Math.min(20, km))) }); }
    if (r === 'community') { if (!hasPos) return res.status(400).json({ ok: false, error: 'lat and lng are required' }); const x = await sb('GET', 'kids_reports?select=name,lat,lng,kind,created_at&created_at=gte.' + new Date(Date.now() - 60 * 864e5).toISOString() + '&limit=2000'); const C = {}; (Array.isArray(x.j) ? x.j : []).forEach(z => { if (z.lat != null && kmd(la, lo, z.lat, z.lng) <= km) { const k = z.name; C[k] = C[k] || { name: k, lat: z.lat, lng: z.lng, reports: 0, last: z.created_at }; C[k].reports++; if (z.created_at > C[k].last) C[k].last = z.created_at; } }); return res.status(200).json({ ok: true, flagged_places: Object.values(C).sort((a, b) => b.reports - a.reports).slice(0, 100) }); }
    return res.status(404).json({ ok: false, error: 'unknown_resource', resources: ['areas', 'routes', 'events', 'community', 'coverage', 'openapi'] });
  }
  if (q.plan === 'chat' && req.method === 'POST') {
    let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b) } catch (e) { b = {} } }
    const msg = T(b && b.msg, 400), c = (b && b.ctx) || {};
    if (!msg) return res.status(400).json({ ok: false });
    const nowM = new Date(), hmM = nowM.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Madrid' });
    const lugares = (Array.isArray(c.lugares) ? c.lugares : []).slice(0, 25).map(x => { const h = T(x.horario, 120); return { nombre: T(x.nombre, 80), tipo: T(x.tipo, 30), metros: +x.m || 0, interior: !!x.interior, horario: h, abierto: openNow(h, nowM) } });
    const eventos = (Array.isArray(c.eventos) ? c.eventos : []).slice(0, 8).map(x => ({ titulo: T(x.titulo, 120), fecha: T(x.fecha, 60), lugar: T(x.lugar, 80) }));
    const sys = `Eres Roi, la guía local de CitizenVoice. Tuteas, eres cercano, breve y concreto. Ahora son las ${hmM} (hora de Madrid) del ${T(c.dia, 12)} ${T(c.fecha, 12)} en ${T(c.ciudad, 60)} ${T(c.provincia, 60)}. Tiempo: ${T(c.tiempo, 40)}${c.lluvia ? ' (llueve: prioriza sitios interiores)' : ''}.
REGLAS: usa SOLO sitios de la lista "lugares" (campo "lugar" = nombre exacto) o actividades de "eventos"; no inventes sitios, precios ni horarios. Cada lugar trae "abierto": true (abierto ahora), false (cerrado ahora) o null (sin horario fiable: di que lo confirmen). Si la persona pide algo «ahora» (comer, almorzar, café…), propón primero lugares con abierto=true y mira la hora: almuerzo 13:00-16:00, cena a partir de las 20:00; no recomiendes lugares cerrados salvo que pida otra hora, y entonces avisa del horario. Respeta presupuesto, edades, duración y «sin coche». Ordena por cercanía y encaje. Máximo 5 pasos con hora aproximada. Si no puedes cubrirlo con la lista, dilo en "resumen" y ofrece lo más parecido.
Devuelve SOLO JSON: {"titulo":"","resumen":"","pasos":[{"hora":"14:00","titulo":"","lugar":"","motivo":""}],"consejos":[""]}`;
    const user = 'Petición: ' + msg + '\n\nlugares: ' + JSON.stringify(lugares) + '\neventos: ' + JSON.stringify(eventos);
    const okP = r => { const o = r && r.o && (r.o.plan || r.o); if (o && !Array.isArray(o.pasos) && Array.isArray(o.steps)) o.pasos = o.steps; if (o && Array.isArray(o.pasos) && o.pasos.length) { r.o = o; return r } return Promise.reject(new Error((r && r.err) || 'respuesta no válida (' + String(JSON.stringify(o || null)).slice(0, 60) + ')')) };
    let ai; const ers = [];
    try { ai = await okP(await orx(sys, user, 15000)); } catch (e1) { ers.push('openrouter: ' + String(e1 && e1.message || e1).slice(0, 90));
      try { ai = await okP(await aiJson(sys, user, { t: 12000, max: 900, temp: 0.4 })); } catch (e2) { ers.push('respaldo: ' + String(e2 && e2.message || e2).slice(0, 90)); ai = { o: null, err: ers.join(' | ') } } }
    const p = ai.o;
    if (!p || !Array.isArray(p.pasos)) { const e = ai.err || ''; const why = /sin clave/i.test(e) && !/openrouter/i.test(e) ? 'falta la clave de IA' : /tiempo agotado|abort|timeout/i.test(e) ? 'la IA tardó demasiado' : /429|quota/i.test(e) ? 'cuota de IA agotada' : /401|403|API key/i.test(e) ? 'clave de IA no válida' : 'respuesta no válida'; const hs = ['Ahora', 'Después', 'Más tarde', 'Al final'], base = lugares.filter(x => x.abierto !== false).slice(0, 4);
      if (!base.length && !eventos.length) return res.status(200).json({ ok: false, why });
      const pasos = (eventos.length ? eventos.slice(0, 1).map(x => ({ hora: '', titulo: x.titulo, lugar: x.lugar, motivo: x.fecha })) : []).concat(base.map((x, i) => ({ hora: hs[i], titulo: x.nombre, lugar: x.nombre, motivo: (x.abierto === true ? 'Abierto ahora · ' : '') + (x.metros ? 'a ' + x.metros + ' m' : x.tipo) }))).slice(0, 5);
      return res.status(200).json({ ok: true, ia: false, why, dbg: String(ai.err || '').slice(0, 200), plan: { titulo: 'Plan cerca de ti', resumen: 'La IA no ha respondido (' + why + '). Te dejo un plan básico con sitios reales cercanos.', pasos, consejos: ['Confirma horarios antes de salir.'] } }); }
    const names = new Set(lugares.map(x => x.nombre));
    p.pasos = p.pasos.slice(0, 6).map(s => ({ hora: T(s.hora, 8), titulo: T(s.titulo, 90), lugar: names.has(s.lugar) ? s.lugar : T(s.lugar, 80), motivo: T(s.motivo, 220) }));
    return res.status(200).json({ ok: true, plan: { titulo: T(p.titulo, 90), resumen: T(p.resumen, 300), pasos: p.pasos, consejos: (Array.isArray(p.consejos) ? p.consejos : []).slice(0, 4).map(x => T(x, 160)) } });
  }
  return res.status(400).json({ ok: false });
}

// ───── IA: Groq (rápido, principal) con Gemini de respaldo ─────

// ---- Áreas Digitales con IA: esquema de funciones y saneado ----
let AGP = null;
const AF = { info: [['desc', 't'], ['link', 'u']], agenda: [['titulo', 't'], ['dia', 't'], ['hora', 't'], ['plazas', 'n'], ['txt', 't']], check: [], pasaporte: [['premio', 't']], reserva: [['modo', 's', 'Cola|Reserva de plaza'], ['que', 't'], ['dias', 't'], ['horas', 't'], ['duracion', 'n'], ['plazas', 'n'], ['bloqueos', 't']], pago: [['concepto', 't'], ['precio', 't'], ['link', 'u']], valorar: [], encuesta: [['preg', 't'], ['ops', 'l']] };
const AFL = { desc: 'Descripción', link: 'Enlace', premio: 'Premio', preg: 'Pregunta', modo: 'Modo', plazas: 'Plazas', concepto: 'Concepto', ops: 'Opciones' };
function cleanF(f) {
  const o = {}; if (!f || typeof f !== 'object') return o; const rawEnc = f.encuesta || f.voz || f.vota || f.pregunta; f = canonF(f); if (!f.encuesta && rawEnc && (rawEnc.preg || rawEnc.prop)) f.encuesta = { preg: rawEnc.preg || rawEnc.prop, ops: rawEnc.ops || '' }; if (!f.pago && f.pay) delete f.pay;
  for (const k of Object.keys(AF)) {
    const v = f[k]; if (!v || typeof v !== 'object') continue; o[k] = {};
    for (const [c, t, opt] of AF[k]) {
      let x = v[c]; if (x == null) { o[k][c] = ''; continue; }
      x = String(x).replace(/\r/g, '').replace(t === 'l' ? /[\u0000-\u0009\u000b-\u001f<>]/g : /[\u0000-\u001f<>]/g, ' ').trim().slice(0, 300);
      if (t === 'n') x = /^\d{1,6}$/.test(x) ? x : ''; if (t === 's') x = opt.split('|').find(z => z.toLowerCase() === x.toLowerCase()) || '';
      if (t === 'u') x = /^https?:\/\/\S+$/i.test(x) ? x : ''; if (t === 'e') x = /^\S+@\S+\.\S+$/.test(x) ? x : ''; if (t === 'd') x = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(x) ? x : '';
      o[k][c] = x;
    }
  }
  return o;
}
function missing(f) { const m = []; for (const k of Object.keys(f)) for (const [c, t, opt] of AF[k]) if (!f[k][c] && t !== 's') m.push(k + '.' + c); return m; }
function cleanSch(b, on) { return (Array.isArray(b) ? b : []).slice(0, 4).map(x => ({ n: String((x && x.n) || 'Bloque').replace(/[\u0000-\u001f<>]/g, ' ').slice(0, 30), a: /^\d\d:\d\d$/.test(x && x.a) ? x.a : '09:00', z: /^\d\d:\d\d$/.test(x && x.z) ? x.z : '21:00', d: ['Todos los días', 'Lunes a viernes', 'Fin de semana'].includes(x && x.d) ? x.d : 'Todos los días', f: (Array.isArray(x && x.f) ? x.f : []).filter(k => on.includes(k)) })); }
const FDOC = 'Información: info{desc,link}, waze{} (la gente avisa en vivo: cola/abierto/cerrado/incidencia); Acción: check{} (presencia con puntos), pasaporte{premio} (sello), reserva{modo:Cola|Reserva de plaza,que,dias(1,2,3,4,5),horas(09:00,10:00),duracion(min),plazas,bloqueos(fechas)}, pago{concepto,precio,link https} (sin link no lo actives); Interacción: valorar{} (caritas), encuesta{preg,ops(una por línea, 2-6)}';
const AREA_SYS = 'Eres el asistente de CitizenVoice que convierte la descripción de un comercio, ayuntamiento o empresa en la configuración de un Área Digital (un lugar con funciones que se activan al escanear un QR o pasar por allí). Devuelve SOLO JSON: {"nombre":"","lugar":"","radio":30,"funciones":{...},"bloques":[...]}. Funciones y campos posibles: ' + FDOC + '. REGLAS: enciende SOLO las funciones que el texto pide o implica claramente (incluye la clave solo si se enciende). Usa las palabras del usuario. Si un dato NO lo ha dado (enlace, email, teléfono, nº de cupones, aforo, fecha, importe) deja "" — NUNCA lo inventes. "lugar" = la dirección o sitio que menciona, tal cual (si no menciona, ""). "radio" en metros 5-500 (30 por defecto; plaza o parque 80-150). "bloques" solo si pide horarios distintos: {"n":"Día","a":"09:00","z":"21:00","d":"Todos los días|Lunes a viernes|Fin de semana","f":["claves de funciones"]}. Hoy es {{now}} (hora de Madrid): úsalo solo para fechas relativas como «el sábado». No añadas texto fuera del JSON.';
const AGENT_SYS = 'Eres el agente proactivo de CitizenVoice en {{city}}. Recibes planes reales próximos de la zona (JSON con id, titulo, cuando, lugar). Propón hasta 4 Áreas Digitales que un ayuntamiento o comercio podría activar para esos planes (ferias, fiestas, mercados, conciertos, exposiciones…): un espacio donde la gente pueda hablar, compartir, votar, avisar o ganar un reto. Prioriza los planes grandes o con más gente. Devuelve SOLO JSON: {"propuestas":[{"ev":<id>,"nombre":"≤60 caracteres","por_que":"≤110 caracteres, qué se gana","funciones":{...}}]}. Funciones y campos posibles: ' + FDOC + '. REGLAS: 2 o 3 funciones por propuesta, usando solo hechos del plan; NO inventes enlaces, emails, importes, aforos ni premios: déjalos "". En plan{} usa el titulo y cuando del plan. No añadas texto fuera del JSON.';
async function groqx(messages, opt) {
  const key = process.env.GROQ_API_KEY; if (!key) return { err: 'sin clave GROQ_API_KEY' };
  opt = opt || {}; const ac = new AbortController(), tm = setTimeout(() => ac.abort(), opt.t || 9000);
  try {
    const r = await fetch('https://api.groq.com/openai/v1/chat/completions', { method: 'POST', signal: ac.signal, headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile', messages, temperature: opt.temp == null ? 0.1 : opt.temp, max_tokens: opt.max || 2500, response_format: { type: 'json_object' } }) });
    if (!r.ok) { let tx = ''; try { tx = (await r.text()).slice(0, 140) } catch (e) { } return { err: 'groq ' + r.status + ' ' + tx }; }
    const j = await r.json(); return { text: (((j.choices || [])[0] || {}).message || {}).content || '' };
  } catch (e) { return { err: /abort/i.test(String(e)) ? 'groq: tiempo agotado' : 'groq: ' + String(e.message || e).slice(0, 80) }; } finally { clearTimeout(tm); }
}
// Pide JSON a Groq y, si falla, a Gemini. Devuelve el objeto o null.
async function aiJson(system, user, opt) {
  opt = opt || {};
  const g = await groqx([{ role: 'system', content: system }, { role: 'user', content: user }], opt);
  if (g.text) { const o = jparse(g.text, /[\[{][\s\S]*[\]}]/); if (o) return { o, motor: 'groq' }; }
  const m = await gemx({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: user }] }], generationConfig: { maxOutputTokens: 700, temperature: opt.temp == null ? 0.1 : opt.temp, responseMimeType: 'application/json' } }, null, { t: opt.t || 9000, max: 1 });
  if (m.j) { const o = jparse(gtext(m.j), /[\[{][\s\S]*[\]}]/); if (o) return { o, motor: 'gemini' }; }
  return { o: null, err: m.err || g.err || 'sin respuesta' };
}
// «Redactor jefe»: deja solo planes reales (con sitio y hora), titula en ≤6 palabras y descarta artículos/listicles.
async function redactor(ev, city, hoy) {
  if (!ev.length || !(process.env.GROQ_API_KEY || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY)) return { ev, ia: '' };
  const src = ev.slice(0, 70).map((e, i) => ({ i, t: String(e.titulo).slice(0, 140), l: String(e.lugar || '').slice(0, 80), d: String((e.desc || '') + ' ' + (e._t || '')).replace(/\s+/g, ' ').trim().slice(0, 700), p: e.price || '', f: new Date(e.ts).toLocaleString('sv-SE', { timeZone: 'Europe/Madrid' }).slice(0, 16), c: e.la != null })); 
  const sys = `Eres el redactor jefe de la agenda de planes de ${city} (hoy es ${hoy}). Recibes candidatos extraídos de webs. Para cada uno decide si es un PLAN REAL: una actividad concreta con una fecha y un sitio físico identificable. DESCARTA (ok:false): titulares de artículos o listas ("10 planes para…", "qué hacer en…"), páginas de categorías, noticias, ofertas, cursos sin fecha concreta, eventos online, cosas ya pasadas. Para los válidos reescribe "t" en como máximo 6 palabras, sin mayúsculas gritadas, sin emojis ni nombre de la web, y "l" con el nombre del sitio (lugar o dirección) tal cual aparezca, sin inventarlo. Si no hay sitio físico claro, ok:false. Para cada válido añade también: "r" (descripción de valor en 1 o 2 líneas, máximo 28 palabras: qué es, quién lo hace o protagoniza y precio si consta en el texto, p. ej. "Monólogo de Jorge y Alexis, con 20 años en audiovisual. Entrada 14 €."; sin repetir el título, sin frases genéricas tipo "plan de cultura" y sin inventar nada que no esté en el texto; cadena vacía solo si el texto no dice nada), "c" (una sola de: cuentos, teatro, taller, cine, musica, expo, aire, deporte, fiesta, otros) y "g" (true si el texto dice gratis o entrada libre, false si indica precio o entradas de pago, null si no se sabe). Devuelve SOLO JSON: {"r":[{"i":0,"ok":true,"t":"Taller de cerámica","l":"Mercado de Colón","r":"Modelado en barro para familias con niños","c":"taller","g":false}]}`;
  const a = await aiJson(sys, JSON.stringify(src), { t: 11000, max: 3500 });
  const arr = a.o && (Array.isArray(a.o) ? a.o : a.o.r);
  if (!Array.isArray(arr) || !arr.length) return { ev, ia: a.err || '' };
  const keep = new Map(); arr.forEach(x => { if (x && Number.isInteger(x.i) && x.ok === true && x.t) keep.set(x.i, x); });
  const out = [];
  ev.forEach((e, i) => { if (i >= 70) { out.push(e); return; } const k = keep.get(i); if (!k) return; const t = String(k.t).replace(/\s+/g, ' ').trim().split(' ').slice(0, 6).join(' '); if (t.length < 4) return; const l = String(k.l || e.lugar || '').trim().slice(0, 80); if (!l && e.la == null) return; const CATS_OK = ['cuentos','teatro','taller','cine','musica','expo','aire','deporte','fiesta','otros']; const res = String(k.r || '').replace(/\s+/g, ' ').trim().slice(0, 220); out.push({ ...e, titulo: t, lugar: l || e.lugar || '', ia: 1, ...(res.length >= 8 ? { res } : {}), ...(CATS_OK.includes(k.c) ? { cat: k.c } : {}), ...(k.g === true ? { gratis: true } : (k.g === false && e.gratis == null ? { gratis: false } : {})) }); });
  return { ev: out, ia: a.motor };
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
async function gemx(body, models, opt) {
  const t0 = Date.now(), lim = (opt && opt.t) || 0;
  const key = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY; if (!key) return { err: 'sin clave GEMINI_API_KEY en Vercel' };
  const errs = [];
  for (const m of (models || await pickModels(key)).slice(0, (opt && opt.max) || 99)) {
    if (lim && Date.now() - t0 > lim - 1500) { errs.push('tiempo agotado'); break; }
    try {
      const ac = new AbortController(), tm = lim ? setTimeout(() => ac.abort(), Math.max(1500, lim - (Date.now() - t0))) : null;
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + m + ':generateContent?key=' + key, { method: 'POST', signal: ac.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); if (tm) clearTimeout(tm);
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
  return base - off * 36e5 + (s.length === 10 ? 1 : 0); // +1 ms = fecha sin hora conocida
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
  return out.slice(0, 40).map(o => { const l = Array.isArray(o.location) ? o.location[0] : o.location || {}, g = l.geo || {}; return { titulo: String(o.name || '').slice(0, 140), ts: /^\d{4}-\d\d-\d\dT[\d:.]+$/.test(String(o.startDate)) ? madridTs(o.startDate) : Date.parse(o.startDate), fin: Date.parse(o.endDate || ''), lugar: String(l.name || (l.address && l.address.addressLocality) || '').slice(0, 100), la: +g.latitude || null, lo: +g.longitude || null, url: typeof o.url === 'string' && pubUrl(o.url) ? o.url : url, desc: String(o.description || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 600), price: (() => { const f = [].concat(o.offers || [])[0] || {}; const v = f.price != null ? f.price : (f.lowPrice != null ? f.lowPrice : ''); return v !== '' ? String(v) + ' €' : ''; })() }; }).filter(e => e.titulo && isFinite(e.ts));
}
const htmlText = h => h.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<nav[\s\S]*?<\/nav>|<footer[\s\S]*?<\/footer>|<!--[\s\S]*?-->/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

// ---- Extracción SIN IA: clasificación por palabras clave, fechas en español y lectura del HTML ----
const CATK = [['musica', /concierto|candlelight|tributo|\bjazz\b|flamenco|orquesta|sinf[oó]nic|\brock\b|\bpop\b|festival de m[uú]sica|\bdj\b|en directo|live music|m[uú]sica en vivo/i], ['expo', /exposici[oó]n|museo|inmersiv|galer[ií]a|muestra de|instalaci[oó]n/i], ['cuentos', /cuentacuentos|cuenta cuentos|cuentos|narraci[oó]n|lectura/i], ['teatro', /teatro|comedia|mon[oó]logo|ballet|[oó]pera|\bmusical\b|stand ?up|t[ií]teres|marionet|circo|magia|espect[aá]culo|clown|payas/i], ['taller', /taller|manualid|obrador|workshop|ludoteca|creativ|robot|scratch|cer[aá]mica|pintura/i], ['cine', /\bcine\b|pel[ií]cula|proyecci[oó]n/i], ['musica', /m[uú]sica|concierto|\bcoro\b|baile|danza|canci[oó]n/i], ['aire', /excursi[oó]n|senderis|naturaleza|granja|huerto|playa|bici|\bruta\b|paseo|campo|geocaching|gincana/i], ['deporte', /deport|torneo|nataci[oó]n|f[uú]tbol|baloncesto|gimnasia|\byoga\b|carrera|patinaje|ping/i], ['fiesta', /fiesta|feria|mercad|navidad|bel[eé]n|reyes|carnaval|halloween|fallas|verbena|cabalgata|castillo hinchable/i]];
const classify = t => { for (const [k, re] of CATK) if (re.test(t)) return k; return 'otros'; };
// Solo planes: fuera noticias, publicidad y trámites aunque traigan fecha (p. ej. «saca a subasta 125 viviendas»).
// Ojo: la subasta de pescado de la lonja sí es un plan y no se toca.
const NO_PLAN = /saca a subasta|subasta de (viviendas?|inmuebles?|solares?|terrenos?|locales?)|\bviviendas?\b|inmobiliari|se vende|se alquila|alquileres? asequibles?|ayuda al alquiler|licitaci[oó]n|adjudicaci[oó]n|contrataci[oó]n p[uú]blica|pliego de condiciones|subvenciones|solicitud de ayudas|ayudas? (para|a|al) |plazo de solicitud|requisitos y c[oó]mo inscribirse|tr[aá]mites?|padr[oó]n|empadronamiento|impuestos?|tasas municipales|presupuestos? municipales|pleno municipal|oposiciones|bolsa de empleo|ofertas? de empleo|nota de prensa|comunicado oficial|patrocinado|publicidad|elecciones|campa[nñ]a electoral|fallece|detenid[oa]s?|accidente de tr[aá]fico/i;
const esPlan = e => !NO_PLAN.test(String((e && e.titulo) || '') + ' ' + String((e && e.desc) || ''));
const FAM = /oceanogr|hemisf|bioparc|granja|cabalgata|ni[ñn]o|ni[ñn]a|infantil|familia|peque|beb[eé]|juvenil|ludoteca|cuentacuentos|t[ií]teres|escolar|junior|dinos|castillo/i;
const MES = { ene: 1, feb: 2, mar: 3, abr: 4, may: 5, jun: 6, jul: 7, ago: 8, sep: 9, set: 9, oct: 10, nov: 11, dic: 12 };
function parseEs(text, ref) { // «sábado 6 de diciembre · 11:30», «06/12/2026», «6 dic»
  const y0 = new Date(ref || Date.now()).getFullYear(); let d = null, m = null, y = null;
  let r = text.match(/(\d{1,2})\s*(?:de\s+)?(ene|feb|mar|abr|may|jun|jul|ago|sep|set|oct|nov|dic)[a-z]*\.?(?:\s*(?:de\s+|del\s+)?(20\d\d))?/i);
  if (r) { d = +r[1]; m = MES[r[2].toLowerCase()]; y = r[3] ? +r[3] : null; }
  else { r = text.match(/\b(\d{1,2})[\/.\-](\d{1,2})(?:[\/.\-](\d{2,4}))?\b/); if (r) { d = +r[1]; m = +r[2]; y = r[3] ? (+r[3] < 100 ? 2000 + +r[3] : +r[3]) : null; } }
  if (!d || !m || d > 31 || m > 12) return NaN;
  if (!y) { y = y0; if (Date.UTC(y, m - 1, d) < Date.now() - 45 * 864e5) y += 1; }
  const t = text.match(/(?<!\d)([01]?\d|2[0-3])\s*[:h.]\s*([0-5]\d)(?!\d)/);
  return madridTs(y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0') + (t ? 'T' + String(t[1]).padStart(2, '0') + ':' + t[2] : ''));
}
function telegramEvents(html, url) { // canales públicos t.me/s/NOMBRE: cada mensaje con fecha = un plan
  const out = [];
  for (const m of [...html.matchAll(/data-post="([^"]+)"[\s\S]*?<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/gi)].slice(-40)) {
    const txt = htmlText(m[2].replace(/<br\s*\/?>/gi, ' \n ')); if (txt.length < 25) continue;
    const ts = parseEs(txt.slice(0, 500)); if (!isFinite(ts) || ts < Date.now() - 36e5) continue;
    const first = ent(m[2].replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').split('\n').map(x => x.trim()).find(x => x.length >= 8) || '').replace(/[#*_]+/g, '').slice(0, 110);
    const lm = txt.match(/(?:📍|d[oó]nde|lugar)\s*[:：-]?\s*([^.|\n]{4,60})/i);
    out.push({ titulo: first, ts, fin: NaN, lugar: lm ? lm[1].trim() : '', la: null, lo: null, url: 'https://t.me/' + m[1], desc: txt.slice(0, 200), _t: txt });
  }
  return out;
}
// agenda365.es (La Safor, Gandia, Oliva…): el listado son enlaces /ciudad/evento/ID (o /experiencia/ID) con título, fecha, lugar y categorías en líneas.
function a365Events(html, url) {
  const out = [], seen = new Set(); let base = 'https://agenda365.es'; try { base = new URL(url).origin; } catch (e) { /* url rota */ }
  const DT = /(\d{1,2}\s*(?:de\s+)?(?:ene|feb|mar|abr|may|jun|jul|ago|sep|set|oct|nov|dic)|\d{1,2}:\d\d|varios d[ií]as|en curso|hasta el|hoy|ma[nñ]ana)/i;
  for (const m of [...html.matchAll(/<a\b[^>]*href="((?:https?:\/\/agenda365\.es)?\/[a-z0-9-]+\/(?:evento|experiencia)\/[0-9a-f]{16,40})"[^>]*>([\s\S]*?)<\/a>/gi)].slice(0, 150)) {
    const lines = ent(m[2].replace(/<\/(div|p|h\d|span|li|small|time)>/gi, '\n').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')).split('\n').map(x => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
    if (lines.length < 2) continue;
    const titulo = lines[0].slice(0, 140); if (titulo.length < 4) continue;
    const dl = lines.slice(1).find(x => DT.test(x)) || '';
    if (!dl) continue;
    const rest = lines.slice(1).filter(x => x !== dl);
    let ts = parseEs(dl), fin = NaN;
    if (!isFinite(ts)) { if (!/varios d[ií]as|en curso/i.test(dl)) continue; ts = Math.floor(Date.now() / 864e5) * 864e5; fin = ts + 14 * 864e5; }
    const cats = rest.find(x => x.includes('·')) || rest[1] || '', lugar = (rest.find(x => x !== cats && !x.includes('·')) || '').slice(0, 80);
    let link = m[1]; if (!/^https?:/i.test(link)) link = base + link;
    const k = titulo.toLowerCase() + '|' + (isFinite(ts) ? Math.floor(ts / 864e5) : ''); if (seen.has(k)) continue; seen.add(k);
    out.push({ titulo, ts, fin, lugar, la: null, lo: null, url: link, desc: '', _t: titulo + ' ' + dl + ' ' + rest.join(' ') });
  }
  return out;
}
const TICKET = /enterticket|feverup|ticketmaster|entradas\.com|ticketea|eventbrite|atrapalo|vivalaentrada/i;
function domEvents(html, url) {
  const out = [], seen = new Set();
  for (const b of [...html.matchAll(/<(article|li|div)\b[^>]*(?:class|id)="[^"]*(?:event|evento|agenda|actividad|programa|item|card|post)[^"]*"[^>]*>([\s\S]*?)<\/\1>|<(article)\b[^>]*>([\s\S]*?)<\/article>/gi)].slice(0, 400)) {
    const inner = b[2] || b[4] || ''; if (inner.length > 4000 || inner.length < 20) continue;
    const text = htmlText(inner); const tm = inner.match(/<time[^>]*datetime="([^"]+)"/i);
    let ts = tm ? (/^\d{4}-\d\d-\d\dT[\d:.]+$/.test(tm[1]) ? madridTs(tm[1]) : Date.parse(tm[1])) : NaN; if (!isFinite(ts)) ts = parseEs(text);
    const JUNK = /^(leer m[aá]s|ver m[aá]s|m[aá]s info(rmaci[oó]n)?|\+ ?info|details?|read more|saber m[aá]s|comprar|entradas?|reservar|ver (evento|detalles?|todo)|compartir|share|inicio|agenda|eventos?|siguiente|anterior)\.?$/i;
    const cand = [...inner.matchAll(/<h[1-4][^>]*>([\s\S]*?)<\/h[1-4]>/gi), ...inner.matchAll(/<(?:a|strong|b)\b[^>]*>([\s\S]*?)<\/(?:a|strong|b)>/gi)].map(m => htmlText(m[1]).trim()).filter(x => x.length >= 8 && !JUNK.test(x) && /[a-záéíóúñ]{3}/i.test(x) && !/^\d+([\/.:-]\d+)*$/.test(x));
    const titulo = (cand[0] || '').slice(0, 140);
    if (!isFinite(ts) || titulo.length < 5) continue;
    const hr = inner.match(/<a\b[^>]*href="([^"#][^"]*)"/i); let link = url; try { if (hr) link = new URL(hr[1], url).href; } catch (e) { /* enlace roto */ }
    const k = titulo.toLowerCase() + ts; if (seen.has(k)) continue; seen.add(k);
    let fin = NaN; const dts = [...text.slice(0, 400).matchAll(/(\d{1,2})\s*(?:de\s+)?(?:ene|feb|mar|abr|may|jun|jul|ago|sep|set|oct|nov|dic)[a-z]*\.?(?:\s*(?:de\s+|del\s+)?(?:20\d\d))?/gi)];
    if (dts.length > 1) { const f = parseEs(dts[dts.length - 1][0]); if (isFinite(f) && f >= ts - 864e5) fin = f + 864e5 - 2; } // «del 28 nov al 6 ene»: sigue activo hasta el final
    if (!isFinite(fin)) { const nf = numFin(text.slice(0, 400)); if (isFinite(nf) && nf >= ts) fin = nf; } // «02/10/2026 - 07/02/2027»
    out.push({ titulo, ts, fin, lugar: '', la: null, lo: null, url: pubUrl(link) ? link : url, desc: text.replace(titulo, '').replace(/\s+/g, ' ').trim().slice(0, 600), _t: text.slice(0, 900) });
  }
  return out.slice(0, 60);
}
// Artículos recopilatorios («Planes de diciembre»): cada h2/h3 es un plan; la fecha, el lugar y un resumen salen del texto que le sigue.
function sectionEvents(html, url) {
  const body = (html.match(/<article[\s\S]*?<\/article>/i) || [html])[0].replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<nav[\s\S]*?<\/nav>|<footer[\s\S]*?<\/footer>|<aside[\s\S]*?<\/aside>|<form[\s\S]*?<\/form>|<!--[\s\S]*?-->/gi, ' ');
  const parts = body.split(/(?=<h[23][\s>])/i); if (parts.length < 4) return [];
  const GEN = /^(qu[eé] hacer|d[oó]nde|c[oó]mo|por qu[eé]|te puede interesar|art[ií]culos? relacionados?|comparte|compartir|newsletter|suscr|comentarios?|m[aá]s planes|ver tambi[eé]n|sobre |contacto|aviso|pol[ií]tica|etiquetas|categor)/i, out = [], seen = new Set();
  parts.slice(1).forEach(p => {
    const hm = p.match(/^<h[23]([^>]*)>([\s\S]*?)<\/h[23]>/i); if (!hm) return;
    const title = htmlText(hm[2]).replace(/^\d+[.)]\s*/, '').trim(); if (title.length < 6 || title.length > 140 || GEN.test(title)) return;
    const rest = p.slice(hm[0].length), txt = htmlText(rest).slice(0, 800), head = txt.slice(0, 400);
    const ts = parseEs(head); if (!isFinite(ts)) return;
    let fin = NaN; const dts = [...head.matchAll(/(\d{1,2})\s*(?:de\s+)?(?:ene|feb|mar|abr|may|jun|jul|ago|sep|set|oct|nov|dic)[a-z]*\.?(?:\s*(?:de\s+|del\s+)?(?:20\d\d))?/gi)];
    if (dts.length > 1) { const f = parseEs(dts[dts.length - 1][0]); if (isFinite(f) && f >= ts - 864e5) fin = f + 864e5 - 2; }
    if (!isFinite(fin)) { const nf = numFin(head); if (isFinite(nf) && nf >= ts) fin = nf; }
    if (isFinite(fin) ? fin < Date.now() : ts < Date.now() - 864e5) return;
    const lm = txt.match(/(?:d[oó]nde|lugar|ubicaci[oó]n|📍)\s*[:：-]?\s*([^.|\n]{4,70}?)(?=\s{2,}|\.|\||$| Cu[aá]ndo| Precio| Horario)/i);
    let desc = txt.replace(/^(cu[aá]ndo|fecha|d[oó]nde|lugar)\s*[:：-]?[^.]{0,80}\.?\s*/i, '').replace(/\s+/g, ' ').trim();
    const dot = desc.indexOf('. ', 60); desc = (dot > 0 && dot < 190 ? desc.slice(0, dot + 1) : desc.slice(0, 170)).trim();
    const idm = (hm[1] || '').match(/\bid="([^"]+)"/i) || p.slice(0, 300).match(/\bid="([^"]+)"/i);
    const k = title.toLowerCase().slice(0, 40) + ts; if (seen.has(k)) return; seen.add(k);
    out.push({ titulo: title, ts, fin, lugar: lm ? lm[1].trim() : '', la: null, lo: null, url: pubUrl(url + (idm ? '#' + idm[1] : '')) ? url + (idm ? '#' + idm[1] : '') : url, desc, _t: title + ' ' + txt.slice(0, 300) });
  });
  return out.slice(0, 40);
}
// Respaldo para webs sin marcado reconocible: lee el texto por líneas; una línea con fecha toma como título la línea anterior (o la siguiente).
function textEvents(html, url) {
  const lines = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<nav[\s\S]*?<\/nav>|<footer[\s\S]*?<\/footer>|<!--[\s\S]*?-->/gi, ' ').replace(/<\/?(p|div|li|ul|h[1-6]|tr|td|article|section|br|span|time)\b[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').split('\n').map(x => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const JUNK = /^(leer m[aá]s|ver m[aá]s|m[aá]s info(rmaci[oó]n)?|\+ ?info|details?|read more|saber m[aá]s|comprar|entradas?|reservar|ver (evento|detalles?|todo)|compartir|share|inicio|agenda|eventos?|siguiente|anterior|imagen relacionada|exposiciones|teatro y cine|cursos y talleres|m[uú]sica|danza|infantil|otros)\.?$/i;
  const DT = /(\d{1,2})\s*(?:de\s+)?(ene|feb|mar|abr|may|jun|jul|ago|sep|set|oct|nov|dic)[a-z]*\.?(?:\s*(?:de\s+|del\s+)?(20\d\d))?/gi;
  const okT = x => x && x.length >= 8 && x.length <= 120 && !JUNK.test(x) && /[a-záéíóúñ]{3}/i.test(x) && !isFinite(parseEs(x));
  const out = [], seen = new Set();
  lines.forEach((l, i) => {
    if (l.length > 90) return; const ds = [...l.matchAll(DT)], nd = /\b\d{1,2}[\/.\-]\d{1,2}[\/.\-]20\d\d\b/.test(l); if (!ds.length && !nd) return;
    let ts = parseEs(l); if (!isFinite(ts)) return; let fin = NaN;
    if (ds.length > 1) { const f = parseEs(ds[1][0]); if (isFinite(f)) fin = f + 864e5 - 1; }
    if (!isFinite(fin)) { const nf = numFin(l); if (isFinite(nf) && nf >= ts) fin = nf; }
    if (isFinite(fin) && fin < Date.now()) return;
    let t = ''; for (const k of [i - 1, i - 2, i + 1]) { const c = lines[k]; if (c && okT(c) && !DT.test(c)) { t = c; break; } DT.lastIndex = 0; }
    DT.lastIndex = 0; if (!t) return;
    const key = t.toLowerCase() + ts; if (seen.has(key)) return; seen.add(key);
    let link = url; const m = html.indexOf(t.slice(0, 30)); if (m > -1) { const a = html.slice(Math.max(0, m - 250), m + 10).match(/<a\b[^>]*href="([^"#][^"]*)"[^>]*>(?:(?!<\/a>)[\s\S])*$/i); try { if (a) link = new URL(a[1], url).href; } catch (e) { } }
    out.push({ titulo: t, ts, fin, lugar: '', la: null, lo: null, url: pubUrl(link) ? link : url, _t: l });
  });
  return out.slice(0, 40);
}
// Descubre las páginas que Google pone arriba para esa zona: Serper, Brave o Google CSE (la que tengas configurada).
async function discover(city, prov) {
  const mes = new Date().toLocaleString('es-ES', { month: 'long', year: 'numeric', timeZone: 'Europe/Madrid' });
  const Qs = [`agenda actividades infantiles familias ${city} ${mes}`, `qué hacer con niños ${city} ${prov} este fin de semana`];
  const out = [];
  for (const q of Qs) {
    try {
      let r;
      if (process.env.SERPER_API_KEY) { r = await fetch('https://google.serper.dev/search', { method: 'POST', headers: { 'X-API-KEY': process.env.SERPER_API_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ q, gl: 'es', hl: 'es', num: 6 }) }); if (r.ok) (await r.json()).organic?.forEach(x => out.push(x.link)); }
      else if (process.env.BRAVE_API_KEY) { r = await fetch('https://api.search.brave.com/res/v1/web/search?count=6&country=es&search_lang=es&q=' + encodeURIComponent(q), { headers: { 'X-Subscription-Token': process.env.BRAVE_API_KEY, Accept: 'application/json' } }); if (r.ok) (await r.json()).web?.results?.forEach(x => out.push(x.url)); }
      else if (process.env.GOOGLE_CSE_KEY && process.env.GOOGLE_CSE_CX) { r = await fetch('https://www.googleapis.com/customsearch/v1?num=6&gl=es&lr=lang_es&key=' + process.env.GOOGLE_CSE_KEY + '&cx=' + process.env.GOOGLE_CSE_CX + '&q=' + encodeURIComponent(q)); if (r.ok) (await r.json()).items?.forEach(x => out.push(x.link)); }
      else return { urls: [], motor: '' };
    } catch (e) { /* sigue con la siguiente búsqueda */ }
  }
  return { urls: [...new Set(out)].filter(pubUrl).slice(0, 8), motor: process.env.SERPER_API_KEY ? 'serper' : process.env.BRAVE_API_KEY ? 'brave' : 'google-cse' };
}

// Agenda: se prepara UNA vez por zona y día (caché en Supabase) y se sirve al instante.
// 1) páginas de agenda que las organizaciones dan de alta + búsqueda de Google (Gemini) → 2) las leemos nosotros
// (marcado de eventos y texto) → 3) la IA extrae solo lo que la página dice, con fecha. Si la IA no tiene cuota, se sirve lo último guardado.
const ent = x => String(x == null ? '' : x).replace(/&(quot|#34);/g, '"').replace(/&(apos|#39|#x27);/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&#(\d+);/g, (m, n) => String.fromCharCode(+n)).replace(/&[a-z]{2,8};/gi, ' ');
const DESC_MALA_SRV=/sin (carta|horario|descripci[oó]n|informaci[oó]n)|no (publica|hay|consta|aparece)[^.]{0,40}(descripci[oó]n|horario|carta|precio)|la agenda no|confirma(r)?[^.]{0,50}antes de ir|comprueba[^.]{0,50}antes de ir|consulta (la )?(cartelera|horario|disponibilidad)|toca la ficha|cerca de ti|para apuntarte|plan de (cultura|ocio|gastronom[ií]a|comercio|transporte|ayuntamiento)|entrada y detalles|m[aá]s informaci[oó]n en|ver (m[aá]s|detalles)|leer m[aá]s/i;
function resumenValor(e, titulo) {
  // 1-2 líneas de valor desde la fuente: qué es, quién y precio. Sin repetir
  // título/lugar/fecha/tipo y sin frases de relleno. Si no hay valor, ''.
  const nrm2 = x => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w ]/g, ' ').replace(/\s+/g, ' ').trim();
  const precio = (() => { const m = String(e.price || '').match(/\d+(?:[.,]\d+)?\s*(?:€|euros?)/i) || String((e.desc || '') + ' ' + (e._t || '')).match(/(?:precio|entradas?|cuesta|desde)\s*(?:de\s*)?(\d+(?:[.,]\d+)?\s*(?:€|euros?))/i); return m ? (m[1] || m[0]).replace(/euros?/i, '€').trim() : ''; })();
  const fuente = ent(e.res || '') || ent(e.desc || '') || ent(e._t || '');
  const evitar = [titulo, e.lugar].map(nrm2).filter(Boolean);
  const frases = fuente.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
    .split(/(?<=[.!?])\s+|(?<=\.)(?=[A-ZÁÉÍÓÚÑ])/).map(x => x.trim()).filter(Boolean);
  const VALOR = /protagoniz|mon[oó]logo|concierto|espect[aá]culo|teatro|taller|exposici[oó]n|cuentacuentos|visita guiada|ruta|feria|mercado|fiesta|familia|ni[ñn]os|gratis|entrada libre|a[ñn]os de experiencia|guionistas|realizadores|creadores|presenta|interpreta|dirigid|autor|compa[ñn][ií]a|orquesta|coro|banda|dj\b|magia|circo|danza|ballet|cine|pel[ií]cula|charla|conferencia|degustaci[oó]n|paella|arroces|tapas|deporte|carrera|torneo/i;
  const candidatas = [];
  frases.forEach((f0, i) => {
    let f = f0.replace(/^[·,.\-–\s]+/, '').trim();
    if (f.length < 18 || DESC_MALA_SRV.test(f)) return;
    const nf = nrm2(f);
    if (evitar.some(x => nf === x)) return;
    if (evitar.some(x => x && nf.includes(x)) && f.includes(',')) { const cola = f.slice(f.indexOf(',') + 1).trim(); if (cola.length >= 18) f = cola.charAt(0).toUpperCase() + cola.slice(1); }
    if (/^(cultura|ocio|comercio|gastronom[ií]a|transporte|ayuntamiento|teatro|m[uú]sica|exposici[oó]n|taller|fiesta|deporte)( hoy| ma[ñn]ana)?[ ·.,-]*\d{0,2}:?\d{0,2}\.?$/i.test(f)) return;
    // fuera coletillas de lugar/fecha/hora que ya salen en la ficha
    if (e.lugar) f = f.replace(new RegExp('\\s+en\\s+(la\\s+|el\\s+|los\\s+|las\\s+)?' + String(e.lugar).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?=[.,]|$)', 'gi'), '');
    f = f.replace(/\b(a las|desde las|hasta las)\s*\d{1,2}[:.]\d{2}\s*(h|horas?)?\b/gi, '').replace(/\s+/g, ' ').replace(/\s+\./g, '.').trim();
    if (f.length < 18) return;
    candidatas.push({ f: f.replace(/\.?$/, '.'), i, v: (VALOR.test(f) ? 2 : 0) + (/\d+\s*a[ñn]os/.test(f) ? 1 : 0) + (i === 0 ? 1 : 0) });
  });
  candidatas.sort((a, b) => b.v - a.v || a.i - b.i);
  const elegidas = []; candidatas.slice(0, 2).sort((a, b) => a.i - b.i).forEach(x => { if (!elegidas.length || elegidas.join(' ').length + x.f.length <= 205) elegidas.push(x.f); });
  let d = elegidas.join(' ').trim(); if (d.length > 220) d = d.slice(0, 220).replace(/\s+\S*$/, '').replace(/[,;:]?$/, '.');
  if (precio && !d.includes(precio.replace(' €', ''))) d = (d ? d.replace(/\.?\s*$/, '') + '. ' : '') + 'Entrada ' + precio + '.';
  return d.length >= 14 ? d.charAt(0).toUpperCase() + d.slice(1) : '';
}
const cleanT = e => { let t = ent(e.titulo).replace(/\b(leer m[aá]s|read more|ver m[aá]s|m[aá]s informaci[oó]n|details?|saber m[aá]s)\b/gi, ' ').replace(/\s+/g, ' ').trim();
  if (t.length < 6) { try { const seg = new URL(e.url).pathname.split('/').filter(x => x && !/^\d+$/.test(x)).pop() || ''; const w = seg.replace(/\.\w+$/, '').split('-').filter(Boolean); if (w.length >= 2) t = w.join(' ').replace(/^./, c => c.toUpperCase()); } catch (x) { } }
  let d = ent(e.desc).replace(/\b\d{1,2}[\/.]\d{1,2}[\/.]20\d\d\s*[-–a]\s*\d{1,2}[\/.]\d{1,2}[\/.]20\d\d/g, ' ').replace(/\s+/g, ' ').trim(); const t0 = t.toLowerCase(); if (d.toLowerCase().startsWith(t0)) d = d.slice(t0.length).replace(/^[\s:.\-–]+/, '');
  const res = resumenValor({ ...e, desc: d }, t);
  return { ...e, titulo: t.slice(0, 140), desc: DESC_MALA_SRV.test(d) ? '' : d.slice(0, 220), res, lugar: ent(e.lugar) }; };
const numFin = text => { const m = [...String(text).matchAll(/\b(\d{1,2})[\/.\-](\d{1,2})[\/.\-](20\d\d)\b/g)]; if (m.length < 2) return NaN; const a = m[m.length - 1], f = madridTs(a[3] + '-' + a[2].padStart(2, '0') + '-' + a[1].padStart(2, '0')); return isFinite(f) ? f + 864e5 - 2 : NaN; };
const hsh = t => { let h = 0; for (const c of String(t)) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); };
function approx(e, c0, c1) { if (e.la != null && e.lo != null) return e; const h = hsh(e.titulo || ''); return { ...e, la: +(c0 + ((h % 1000) / 1000 - 0.5) * 0.006).toFixed(5), lo: +(c1 + (((h >> 10) % 1000) / 1000 - 0.5) * 0.006).toFixed(5), approx: true }; }
async function geoVenues(ev, cc) { // lugar -> coordenadas (Nominatim, con caché en kids_agenda y máx. 4 consultas por ejecución)
  const names = [...new Set(ev.filter(e => (e.la == null) && e.lugar && e.lugar.length > 3).map(e => e.lugar))].slice(0, 6), map = {}; let calls = 0;
  for (const n of names) {
    const key = 'venue:' + n.toLowerCase().replace(/\W+/g, '-').slice(0, 60) + ':' + cc[0].toFixed(1) + ',' + cc[1].toFixed(1);
    try {
      if (sbU() && sbK()) { const r = await sb('GET', 'kids_agenda?select=data&cell=eq.' + encodeURIComponent(key) + '&limit=1'); const d = Array.isArray(r.j) && r.j[0] && r.j[0].data; if (d && d.length === 2) { map[n] = d; continue; } if (d && d.length === 0) continue; }
      if (calls >= 4) continue; if (calls++) await new Promise(r => setTimeout(r, 1100));
      const v = [cc[1] - 0.25, cc[0] + 0.2, cc[1] + 0.25, cc[0] - 0.2].join(',');
      const r = await fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&bounded=1&viewbox=' + v + '&q=' + encodeURIComponent(n), { headers: { 'User-Agent': 'CitizenVoice/1.0 (citizenvoice.es)' } });
      const j = r.ok ? await r.json() : null; const p = Array.isArray(j) && j[0] ? [+j[0].lat, +j[0].lon] : [];
      if (r.ok && sbU() && sbK()) await sb('POST', 'kids_agenda?on_conflict=cell', { cell: key, data: p, updated_at: new Date().toISOString() }, 'resolution=merge-duplicates,return=minimal');
      if (p.length) map[n] = p;
    } catch (e) { }
  }
  return ev.map(e => e.la == null && map[e.lugar] ? { ...e, la: map[e.lugar][0], lo: map[e.lugar][1] } : e);
}
async function agenda(req, res, q, T) {
  const city = T(q.city, 80), prov = T(q.prov, 80), cell = String(q.cell || '').replace(/[^0-9.,-]/g, '').slice(0, 24), cc = cell.split(',').map(Number);
  if (!city || cc.length !== 2 || !isFinite(cc[0])) return res.status(400).json({ ok: false });
  const hoy = new Date().toISOString().slice(0, 10), mes = new Date().toLocaleString('es-ES', { month: 'long', year: 'numeric', timeZone: 'Europe/Madrid' });
  const upcoming = ev => (Array.isArray(ev) ? ev : []).filter(e => e && isFinite(e.ts) && (e.fin || e.ts) > Date.now() - 36e5 && e.ts < Date.now() + 38 * 864e5);
  let row = null;
  if (sbU() && sbK()) { const r = await sb('GET', 'kids_agenda?select=data,updated_at,fail_at,why&cell=eq.' + encodeURIComponent(cell) + '&limit=1'); row = Array.isArray(r.j) && r.j[0] || null; }
  const stale = row ? upcoming(row.data).map(e => approx(cleanT(e), cc[0], cc[1])).filter(e => e.titulo.length >= 6).filter(esPlan) : [];
  const age = row ? Date.now() - Date.parse(row.updated_at) : Infinity;
  if (row && !q.force && ((age < 8 * 36e5 && stale.length) || (row.fail_at && Date.now() - Date.parse(row.fail_at) < 30 * 6e4))) {
    res.setHeader('Cache-Control', 's-maxage=900, stale-while-revalidate=3600');
    return res.status(200).json({ ok: true, events: stale, cache: true, why: stale.length ? '' : (row.why || 'sin actividades por ahora') });
  }
  const why = []; let quota = false;
  const urls = [], fromSrc = new Set();
  // 1) páginas dadas de alta (organizaciones o fuentes curadas de la zona)
  if (sbU() && sbK()) { const r = await sb('GET', 'kids_sources?select=url,lat,lng&active=eq.true&limit=300'); (Array.isArray(r.j) ? r.j : []).filter(x => kmd(cc[0], cc[1], x.lat, x.lng) <= 40).sort((a, b) => kmd(cc[0], cc[1], a.lat, a.lng) - kmd(cc[0], cc[1], b.lat, b.lng)).slice(0, q.warm ? 12 : 16).forEach(x => { urls.push(x.url); fromSrc.add(x.url); }); }
  // 2) las primeras páginas de Google para esa zona (sin IA)
  const dsc = await discover(city, prov); dsc.urls.forEach(u => urls.push(u));
  // 3) respaldo con IA (búsqueda de Gemini) solo si no hay buscador configurado
  let gnd = null;
  if (false && !dsc.motor && !q.warm) { // la IA se reserva para el chat con Roi
    gnd = await gemx({ contents: [{ role: 'user', parts: [{ text: `Agenda de actividades infantiles y familiares en ${city} (${prov}) en ${new Date().toLocaleString('es-ES', { month: 'long', year: 'numeric', timeZone: 'Europe/Madrid' })}. Lista actividades concretas con fecha y fuente.` }] }], tools: [{ google_search: {} }], generationConfig: { temperature: 0.1 } });
    if (gnd.err) { why.push(gnd.err); if (/429|quota|RESOURCE_EXHAUSTED/i.test(gnd.err)) quota = true; } else gsources(gnd.j).forEach(u => urls.push(u));
  }
  { const a3 = slug(city); if (a3 && a3.length > 2) urls.unshift('https://agenda365.es/' + a3 + '/eventos', 'https://agenda365.es/' + a3 + '/kids'); } // agenda365 del propio municipio (si existe; si no, 404 y se ignora)
  { let AG = {}; try { AG = require('./agendas.json'); } catch (e) { } const mine = AG[slug(city)] || []; if (mine.length) urls.unshift(...mine); } // listado oficial de agendas por municipio (api/agendas.json)
  const pages = (await Promise.all([...new Set(urls)].slice(0, 24).map(fetchPage))).filter(Boolean);
  const seen = new Set(), pg = [];
  pages.forEach(p => { if (!seen.has(p.url)) { seen.add(p.url); pg.push(p); } });
  let ev = []; const dbg = [];
  pg.forEach(p => {
    const n0 = ev.length;
    const famUrl = /infantil|famil|ni(n|ñ)os|peques|\/kids/i.test(p.url);
    const isTg = /^https?:\/\/t\.me\/s\//i.test(p.url), isTk = TICKET.test(p.url), isA = /agenda365\.es\/[a-z0-9-]+\/(eventos|kids)/i.test(p.url);
    let L = isA ? a365Events(p.html, p.url) : isTg ? telegramEvents(p.html, p.url) : ldEvents(p.html, p.url).map(e => ({ ...e, _t: e.titulo })); // JSON-LD
    if (isTg || (isA && L.length >= 3)) { /* solo mensajes / agenda365 ya leída */ } else {
    L = L.concat(sectionEvents(p.html, p.url)); // artículos recopilatorios: un h2/h3 = un plan
    if (L.length < 3) L = L.concat(domEvents(p.html, p.url)); // si no hay marcado, lectura del HTML
    if (L.length < 2) L = L.concat(textEvents(p.html, p.url)); // y, si tampoco, lectura por líneas de texto
    }
    L.forEach(e => { const t = (e.titulo + ' ' + (e.desc || '') + ' ' + (e._t || '')), fam = famUrl || FAM.test(t), gr = /gratis|gratuit|entrada libre|entrada gratuita/i.test(t); ev.push({ titulo: e.titulo, ts: e.ts, fin: e.fin, lugar: e.lugar, la: e.la, lo: e.lo, url: e.url, ver: true, src: isTg ? 'telegram' : 'web', fam, cat: classify(e.titulo + ' ' + (e.desc || '')), desc: e.desc || '', price: e.price || '', _t: e._t || '', gratis: gr ? true : (isTk || /\d+(?:[.,]\d+)?\s*(€|euros?)/i.test(t) ? false : null) }); });
    dbg.push({ url: p.url.slice(0, 90), eventos: ev.length - n0 });
  });
  // Último recurso con IA: solo si no hemos sacado nada sin ella y hay cuota.
  if (false && !ev.length && pg.length && !quota && !q.warm) { // idem: sin IA
    const docs = pg.slice(0, 6).map((p, i) => ({ i, url: p.url, texto: htmlText(p.html).slice(0, 4500) }));
    const x = await gemx({
      systemInstruction: { parts: [{ text: `Hoy es ${hoy} (hora de Madrid). Del texto de cada página extrae SOLO actividades infantiles o familiares que el propio texto describa con fecha concreta entre hoy y los próximos 14 días, en ${city} o muy cerca. No inventes. Devuelve SOLO un array JSON: [{"titulo":"","inicio":"AAAA-MM-DDTHH:MM (o AAAA-MM-DD)","lugar":"","pagina":N}] con "pagina" = índice "i". Máximo 20.` }] },
      contents: [{ role: 'user', parts: [{ text: JSON.stringify(docs) }] }], generationConfig: { temperature: 0, responseMimeType: 'application/json' }
    });
    if (x.err) { why.push(x.err); if (/429|quota|RESOURCE_EXHAUSTED/i.test(x.err)) quota = true; }
    const arr = x.j && jparse(gtext(x.j), /\[[\s\S]*\]/);
    (Array.isArray(arr) ? arr : []).forEach(e => { const ts = madridTs(e.inicio), d = docs[+e.pagina]; if (e.titulo && d && isFinite(ts)) ev.push({ titulo: T(e.titulo, 140), ts, fin: NaN, lugar: T(e.lugar, 100), la: null, lo: null, url: d.url, ver: true, src: 'web', cat: classify(e.titulo), gratis: null }); });
  }
  ev = ev.concat(await openData(cc[0], cc[1]));
  ev = await geoVenues(ev, cc);
  const done = new Set();
  ev = ev.filter(e => isFinite(e.ts) && (e.fin || e.ts) > Date.now() - 36e5 && e.ts < Date.now() + 36 * 864e5 && pubUrl(String(e.url || '')))  .map(cleanT).filter(esPlan)
  .filter(e => { const t = e.titulo.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\b(entradas?|tickets?|comprar|oficial)\b/g, '').replace(/\W+/g, ''); let h = ''; try { h = new URL(e.url).hostname.replace(/^www\./, '').replace(/\W+/g, ''); } catch (x) { } return t.length >= 6 && !(h && h.includes(t)); }).filter(e => { const k = e.titulo.toLowerCase().replace(/\W+/g, '').slice(0, 30) ; if (done.has(k)) return false; done.add(k); return true; })
    .sort((a, b) => a.ts - b.ts).map(e => ({ titulo: e.titulo, fecha: '', ts: e.ts, fin: isFinite(e.fin) ? e.fin : null, lugar: e.lugar || '', la: e.la != null ? e.la : null, lo: e.lo != null ? e.lo : null, url: e.url, ver: true, src: e.src || 'web', fam: e.fam !== false, cat: e.cat || classify(e.titulo), desc: String(e.desc || '').slice(0, 600), res: String(e.res || '').slice(0, 220), price: e.price || '', _t: String(e._t || '').slice(0, 900), ia: e.ia ? 1 : 0, gratis: e.gratis == null ? null : e.gratis, ...((isFinite(e.fin) && e.fin - e.ts > 45 * 864e5) ? { perm: true } : {}) }));
  { const nm = ev.filter(e => !e.perm).slice(0, 175), pm = ev.filter(e => e.perm).slice(0, 25); ev = nm.concat(pm); }

  let iaMotor = ''; if (ev.length && !q.noai) { try { const rd = await redactor(ev, city, hoy); iaMotor = rd.ia; if (rd.ev.length || rd.ia) ev = rd.ev; } catch (e) { } }
  ev = ev.map(e => approx(e, cc[0], cc[1]));
  const out = ev.length ? ev : stale; // si hoy no hemos podido, servimos lo último bueno
  const motivo = out.length ? '' : (why[0] || (pg.length ? 'las páginas encontradas no traen actividades con fecha' : 'sin páginas con agenda'));
  if (sbU() && sbK()) {
    const rec = ev.length ? { cell, data: ev, updated_at: new Date().toISOString(), fail_at: null, why: null } : { cell, data: row ? row.data : [], updated_at: row ? row.updated_at : new Date(0).toISOString(), fail_at: new Date().toISOString(), why: String(why[0] || motivo).slice(0, 300) };
    await sb('POST', 'kids_agenda?on_conflict=cell', rec, 'resolution=merge-duplicates,return=minimal');
  }
  res.setHeader('Cache-Control', out.length ? 's-maxage=900, stale-while-revalidate=3600' : 'no-store');
  if (out.length && !q.force && !q.dbg) res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=3600');
  return res.status(200).json({ ok: true, events: out, paginas: pg.length, motor: dsc.motor || (gnd && !gnd.err ? 'gemini' : 'ninguno'), ia: iaMotor, cache: !ev.length && !!out.length, why: motivo, ...(q.dbg ? { fuentes: dbg, pedidas: urls.length } : {}) });
}

const PRECARGA_SLUGS = ['valencia','gandia','alicante','castello','elche','benidorm','torrevieja','sagunto','alzira','denia','cullera','xativa'];
async function handlePrecarga(req, res) {
  try {
    if (!sbU() || !sbK()) return res.status(503).json({ ok: false, why: 'sin base de datos' });
    if (req.method === 'GET') {
      const ciudad = String(req.query.ciudad || '');
      if (!PRECARGA_SLUGS.includes(ciudad)) return res.status(200).json({ ok: false });
      const fecha = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
      const cell = 'precarga:' + fecha + ':' + ciudad;
      const r = await sb('GET', 'kids_agenda?select=data,updated_at&cell=eq.' + encodeURIComponent(cell) + '&limit=1');
      const row = Array.isArray(r.j) && r.j[0] || null;
      if (!row) return res.status(200).json({ ok: false, fecha, ciudad });
      return res.status(200).json({ ok: true, fecha, ciudad, precarga: row.data });
    }
    if (req.method !== 'POST') return res.status(405).json({ ok: false, why: 'metodo' });
    const esperado = process.env.PRECARGA_TOKEN || '';
    const recibido = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!esperado || recibido.length !== esperado.length ||
        !timingSafeEqual(Buffer.from(recibido), Buffer.from(esperado))) {
      return res.status(401).json({ ok: false, why: 'sin llave' });
    }
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const fecha = String((body && body.fecha) || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || !Array.isArray(body.ciudades)) {
      return res.status(400).json({ ok: false, why: 'fecha o ciudades' });
    }
    let n = 0;
    for (const c of body.ciudades) {
      if (!c || !PRECARGA_SLUGS.includes(c.slug)) continue;
      const cell = 'precarga:' + fecha + ':' + c.slug;
      const r = await sb('POST', 'kids_agenda?on_conflict=cell',
        { cell, data: c, updated_at: new Date().toISOString(), fail_at: null, why: null },
        'resolution=merge-duplicates,return=minimal');
      if (r && r.ok !== false) n++;
    }
    if (!n) return res.status(400).json({ ok: false, why: 'ninguna ciudad valida' });
    return res.status(200).json({ ok: true, fecha, ciudades: n });
  } catch (e) {
    return res.status(500).json({ ok: false, why: String((e && e.message) || e).slice(0, 200) });
  }
}
