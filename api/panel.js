// GET /api/panel · datos del panel de una organización. Cabecera: Authorization: Bearer <token de Supabase Auth>.
// Devuelve SOLO las valoraciones de sus objetivos. Plan «muestra»: 7 días, sin comentarios, temas, novedades ni preguntas.
const db = require('./_db'), org = require('./_org'), pub = require('./_pub');
const placesQ = async oid => { // prueba con todas las columnas y baja si el SQL nuevo aún no está ejecutado
  const base = 'id,name,kind,description,lat,lng,radius_m';
  for (const c of [`${base},shape,info,cta_label,cta_url,hitos`, `${base},shape,info,cta_label,cta_url`, `${base},shape,info`, base]) {
    const r = await db.select(`places?select=${c}&org_id=eq.${oid}&active=eq.true&order=created_at.desc&limit=100`); if (Array.isArray(r)) return r;
  } return [];
};
const list = x => Array.isArray(x) ? x : []; // si una tabla aún no existe (SQL sin ejecutar), no rompe el panel
module.exports = async (req, res) => {
  if (db.cors(req, res)) return;
  res.setHeader('Cache-Control', 'no-store');
  if (!db.ok()) return res.status(503).json({ error: 'sin configurar' });
  if (db.limited(req, 60)) return res.status(429).json({ error: 'rate' });
  try {
    const a = await org.auth(req);
    if (!a.org) return res.status(a.status).json({ error: a.error, email: a.email });
    const o = a.org, full = o.plan === 'completo' || !!o.all_data, days = full ? 90 : 7;
    const { rows, tg, sites } = await org.load(o.id, days, !!o.all_data);
    const out = org.compute(rows, tg, sites, days, full);
    out.org = { id: o.id, name: o.name, plan: o.all_data ? 'completo' : o.plan, all: !!o.all_data };
    if (o.all_data) { // escaparate: qué webs, lugares y proyectos salen en los rankings de la landing
      const hid = await db.select('landing_hide?select=value'), H = new Set(Array.isArray(hid) ? hid.map(x => String(x.value).toLowerCase()) : []), M = {}, PV = await pub();
      for (const r of rows) { const nm = r.type === 'web' ? (r.site || r.subject) : r.subject; if (!nm) continue; const k = r.type + '|' + nm.toLowerCase(), g = M[k] || (M[k] = { name: nm, kind: r.type, n: 0, s: 0 }); g.n++; g.s += r.rating; }
      out.showcase = Object.values(M).sort((a, b) => b.n - a.n).slice(0, 60).map(g => ({ name: g.name, kind: g.kind, n: g.n, avg: +(g.s / g.n).toFixed(1), hidden: H.has(g.name.toLowerCase()) || PV.has(g.name.toLowerCase()), priv: PV.has(g.name.toLowerCase()) && !H.has(g.name.toLowerCase()) }));
      out.recent = rows.slice().sort((x, y) => String(y.created_at).localeCompare(String(x.created_at))).slice(0, 40).map(r => ({ id: r.id, name: r.type === 'web' ? (r.site || r.subject) : r.subject, kind: r.type, rating: r.rating, comment: r.comment ? String(r.comment).slice(0, 120) : '', ts: r.created_at }));
    } out.email = a.email;
    out.targetList = tg.map(t => ({ kind: t.kind, value: t.value }));
    if (full) {
      const [ups, pls, pcs, rts] = await Promise.all([
        db.select(`org_updates?select=id,title,body,target,created_at,status&org_id=eq.${o.id}&published=eq.true&order=created_at.desc&limit=20`).then(r => Array.isArray(r) ? r : db.select(`org_updates?select=id,title,body,target,created_at&org_id=eq.${o.id}&published=eq.true&order=created_at.desc&limit=20`)),
        db.select(`pulses?select=id,question,subject,type,location,active,created_at&org_id=eq.${o.id}&order=created_at.desc&limit=20`),
        placesQ(o.id),
        db.select(`routes?select=id,name,description,reward,place_ids&org_id=eq.${o.id}&active=eq.true&order=created_at.desc&limit=30`)
      ]);
      const rooms = [...new Set(tg.map(t => String(t.value).toLowerCase()))].map(v => '"' + v.replace(/[\\"]/g, '\\$&') + '"');
      out.chat = rooms.length ? list(await db.select(`chat_messages?select=id,room,nick,body,created_at&hidden=eq.false&room=in.(${rooms.join(',')})&order=created_at.desc&limit=30`)) : [];
      if (o.all_data) { // administrador: todas las áreas de todos los clientes + propuestas pendientes/aprobadas
        const [allP, props] = await Promise.all([db.select('places?select=id,name,kind,lat,lng,radius_m,org_id&active=eq.true&order=created_at.desc&limit=400'), db.select('area_props?select=id,nombre,lugar,city,lat,lng,status,origin&status=in.(pending,approved)&order=created_at.desc&limit=200')]);
        const nm = {}; (a.orgs || []).forEach(x => nm[x.id] = x.name); out.allPlaces = list(allP).map(p => ({ ...p, org: nm[p.org_id] || '' })); out.props = list(props);
      }
      out.places = list(pcs); out.routes = list(rts); out.updates = list(ups); out.pulses = list(pls);
      if (out.pulses.length) {
        const rs = list(await db.select(`ratings?select=pulse_id,rating&pulse_id=in.(${out.pulses.map(p => p.id).join(',')})&limit=5000`)), S = {};
        for (const r of rs) { const s = S[r.pulse_id] || (S[r.pulse_id] = { n: 0, s: 0 }); s.n++; s.s += r.rating }
        out.pulses.forEach(p => { const s = S[p.id]; p.n = s ? s.n : 0; p.avg = s ? Math.round(s.s / s.n * 100) / 100 : null });
      }
    }
    if (a.orgs) out.orgs = a.orgs;
    res.status(200).json(out);
  } catch (e) { console.error('panel', String(e)); res.status(500).json({ error: 'server' }); }
};
