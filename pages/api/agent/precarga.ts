import type { NextApiRequest, NextApiResponse } from "next";
import { timingSafeEqual } from "crypto";
import { put, list } from "@vercel/blob";

const SLUGS = [
  "valencia", "gandia", "alicante", "castello", "elche", "benidorm",
  "torrevieja", "sagunto", "alzira", "denia", "cullera", "xativa",
];

function tokenOk(req: NextApiRequest) {
  const esperado = process.env.PRECARGA_TOKEN || "";
  const recibido = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!esperado || recibido.length !== esperado.length) return false;
  return timingSafeEqual(Buffer.from(recibido), Buffer.from(esperado));
}

function hoyMadrid() {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Madrid" });
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method === "GET") {
    const ciudad = String(req.query.ciudad || "");
    if (!SLUGS.includes(ciudad)) return res.status(200).json({ ok: false });
    const fecha = hoyMadrid();
    const { blobs } = await list({ prefix: `precarga/${fecha}-${ciudad}.json`, limit: 1 });
    if (!blobs.length) return res.status(200).json({ ok: false, fecha, ciudad });
    const r = await fetch(blobs[0].url, { cache: "no-store" } as any);
    if (!r.ok) return res.status(200).json({ ok: false, fecha, ciudad });
    const precarga = await r.json();
    return res.status(200).json({ ok: true, fecha, ciudad, precarga });
  }

  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, why: "metodo" });
  }
  if (!tokenOk(req)) {
    return res.status(401).json({ ok: false, why: "sin llave" });
  }
  const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
  const fecha = String(body?.fecha || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || !Array.isArray(body.ciudades)) {
    return res.status(400).json({ ok: false, why: "fecha o ciudades" });
  }
  let n = 0;
  for (const c of body.ciudades) {
    if (!SLUGS.includes(c?.slug)) continue;
    await put(`precarga/${fecha}-${c.slug}.json`, JSON.stringify(c), {
      access: "public",
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: "application/json",
      cacheControlMaxAge: 300,
    });
    n++;
  }
  if (!n) return res.status(400).json({ ok: false, why: "ninguna ciudad valida" });
  return res.status(200).json({ ok: true, fecha, ciudades: n });
}
