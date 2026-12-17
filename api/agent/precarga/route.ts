import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
// Sustituye estas dos funciones por tu base de datos real:
// guarda y lee la precarga por fecha+ciudad.
import { guardarPrecarga, leerPrecarga } from "@/lib/precarga-store";

const SLUGS = ["valencia","gandia","alicante","castello","elche","benidorm","torrevieja","sagunto","alzira","denia","cullera","xativa"];

function tokenOk(req: NextRequest) {
  const esperado = process.env.PRECARGA_TOKEN || "";
  const recibido = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!esperado || recibido.length !== esperado.length) return false;
  return timingSafeEqual(Buffer.from(recibido), Buffer.from(esperado));
}

export async function POST(req: NextRequest) {
  if (!tokenOk(req)) return NextResponse.json({ ok: false, why: "sin llave" }, { status: 401 });
  let body: any;
  try { body = await req.json(); } catch { return NextResponse.json({ ok: false, why: "json invalido" }, { status: 400 }); }
  const fecha = String(body?.fecha || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return NextResponse.json({ ok: false, why: "fecha" }, { status: 400 });
  if (!Array.isArray(body.ciudades) || !body.ciudades.length) return NextResponse.json({ ok: false, why: "ciudades" }, { status: 400 });
  let n = 0;
  for (const c of body.ciudades) {
    if (!SLUGS.includes(c?.slug)) continue;
    await guardarPrecarga(fecha, c.slug, c); // sustituye la de ese dia+ciudad
    n++;
  }
  if (!n) return NextResponse.json({ ok: false, why: "ninguna ciudad valida" }, { status: 400 });
  return NextResponse.json({ ok: true, fecha, ciudades: n });
}

export async function GET(req: NextRequest) {
  const ciudad = req.nextUrl.searchParams.get("ciudad") || "";
  const hoy = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Madrid" });
  const data = SLUGS.includes(ciudad) ? await leerPrecarga(hoy, ciudad) : null;
  if (!data) return NextResponse.json({ ok: false });
  return NextResponse.json({ ok: true, fecha: hoy, ciudad, precarga: data });
}
Y el almacén mínimo si tu servidor tiene disco persistente (lib/precarga-store.ts); si estás en Vercel/serverless, guarda en tu base de datos o KV en vez de en archivo:
import { promises as fs } from "fs";
import path from "path";
const DIR = path.join(process.cwd(), "data", "precarga");
export async function guardarPrecarga(fecha: string, slug: string, data: any) {
  await fs.mkdir(DIR, { recursive: true });
  await fs.writeFile(path.join(DIR, `${fecha}-${slug}.json`), JSON.stringify(data));
}
export async function leerPrecarga(fecha: string, slug: string) {
  try { return JSON.parse(await fs.readFile(path.join(DIR, `${fecha}-${slug}.json`), "utf8")); }
  catch { return null; }
}
