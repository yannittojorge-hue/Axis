// api/seguimiento.js
// Lo llama el cron de Vercel una vez por día (ver vercel.json).
// Recorre la lista de Mi Eneatipo en Brevo y manda el email que le toca a cada uno.
// Mientras ACTIVO sea false (en _seguimiento.js) solo simula y devuelve el resumen.
import { ACTIVO, TOPE_DIARIO, armarEmail, siguientePaso, asegurarAtributos, REACTIVACION_ACTIVA, REACTIVACION_POR_DIA, esReactivable, armarReactivacion } from "./_seguimiento.js";
import { RESPONDER_A } from "./_reporte.js";

const hoyAR = () => new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10); // fecha de Argentina

async function contactosDeLaLista(apiKey, listId) {
  const todos = [];
  for (let offset = 0; offset < 20000; offset += 500) {
    const r = await fetch(`https://api.brevo.com/v3/contacts/lists/${listId}/contacts?limit=500&offset=${offset}`, { headers: { "api-key": apiKey } });
    if (!r.ok) throw new Error("Brevo no devolvió la lista: " + r.status);
    const j = await r.json();
    todos.push(...(j.contacts || []));
    if (!j.contacts || j.contacts.length < 500) break;
  }
  return todos;
}

// Emails de quienes alguna vez pagaron en Mercado Pago (para no ofrecerles el reporte de nuevo).
// Devuelve null si no se pudo leer: en ese caso no se manda la reactivación ese día.
async function emailsQuePagaron() {
  const token = process.env.MP_ACCESS_TOKEN;
  if (!token) return null;
  const set = new Set();
  try {
    for (let offset = 0; offset < 3000; offset += 100) {
      const r = await fetch(`https://api.mercadopago.com/v1/payments/search?status=approved&sort=date_created&criteria=desc&limit=100&offset=${offset}`, { headers: { Authorization: `Bearer ${token}` } });
      if (!r.ok) return null;
      const j = await r.json();
      for (const p of j.results || []) {
        if (p.payer && p.payer.email) set.add(String(p.payer.email).toLowerCase());
        try { const d = JSON.parse(Buffer.from(decodeURIComponent(p.external_reference || ""), "base64").toString("utf-8")); if (d && d.email) set.add(String(d.email).toLowerCase()); } catch {}
      }
      if (!j.results || j.results.length < 100) break;
    }
    return set;
  } catch { return null; }
}

export default async function handler(req, res) {
  const secreto = process.env.CRON_SECRET;
  if (secreto && req.headers.authorization !== `Bearer ${secreto}`) return res.status(401).json({ error: "No autorizado" });

  const apiKey = process.env.BREVO_API_KEY, listId = Number(process.env.BREVO_LIST_ID || 2);
  if (!apiKey || !listId) return res.status(500).json({ error: "Falta BREVO_API_KEY o BREVO_LIST_ID" });
  const enviar = ACTIVO && !(req.query && req.query.simular);
  const hoy = hoyAR();

  try {
    await asegurarAtributos(apiKey);
    const lista = (await contactosDeLaLista(apiKey, listId)).filter(c => !c.emailBlacklisted);
    const contactos = lista
      .map(c => ({ email: c.email, attrs: c.attributes || {}, createdAt: c.createdAt, paso: siguientePaso(c.attributes, hoy, c.createdAt) }))
      .filter(c => c.paso > 0)
      // Primero los más recientes: son los que más chances tienen de comprar
      .sort((a, b) => String(b.attrs.MIEN_FECHA || b.createdAt || "").localeCompare(String(a.attrs.MIEN_FECHA || a.createdAt || "")));

    // Reactivación: contactos viejos que no compraron (se descartan también los que pagaron en Mercado Pago)
    let reactivar = [];
    if (REACTIVACION_ACTIVA) {
      const compradores = await emailsQuePagaron();
      reactivar = compradores ? lista
        .filter(c => esReactivable(c.attributes, c.createdAt) && !compradores.has(String(c.email).toLowerCase()))
        .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || ""))) : [];
      if (!compradores) console.error("Reactivación salteada hoy: no se pudo leer Mercado Pago");
    }

    const resumen = { hoy, enviar, pendientes: contactos.length, porPaso: {}, enviados: 0, errores: 0, reactivacion: { pendientes: reactivar.length, conResultado: reactivar.filter(c => /[?&]r=/.test(String((c.attributes || {}).LINK_REPORTE || ""))).length, enviados: 0 } };
    for (const c of contactos) resumen.porPaso[c.paso] = (resumen.porPaso[c.paso] || 0) + 1;
    if (!enviar) return res.status(200).json(resumen);

    const mandar = (c, mail, tags) => fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "Content-Type": "application/json", "api-key": apiKey },
      body: JSON.stringify({
        sender: { name: "Mi Eneatipo", email: "hola@mieneatipo.ar" },
        to: [{ email: c.email, name: String((c.attrs || c.attributes || {}).NOMBRE || "").slice(0, 60) || undefined }],
        replyTo: { email: RESPONDER_A, name: "Mi Eneatipo" },
        subject: mail.asunto,
        htmlContent: mail.html,
        tags,
      }),
    });

    for (const c of contactos.slice(0, TOPE_DIARIO)) {
      const mail = armarEmail(c.paso, { email: c.email, nombre: c.attrs.NOMBRE, link: c.attrs.LINK_REPORTE });
      if (!mail) continue;
      // Se marca antes de mandar: si algo falla a la mitad, nadie recibe dos veces el mismo email
      const marca = await fetch(`https://api.brevo.com/v3/contacts/${encodeURIComponent(c.email)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", "api-key": apiKey },
        body: JSON.stringify({ attributes: { MIEN_PASO: c.paso, MIEN_ENVIO: hoy } }),
      });
      if (marca.status !== 204) { resumen.errores++; console.error("No se pudo marcar el paso:", c.email, marca.status, await marca.text().catch(() => "")); continue; }
      const r = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: { "Content-Type": "application/json", "api-key": apiKey },
        body: JSON.stringify({
          sender: { name: "Mi Eneatipo", email: "hola@mieneatipo.ar" },
          to: [{ email: c.email, name: String(c.attrs.NOMBRE || "").slice(0, 60) || undefined }],
          replyTo: { email: RESPONDER_A, name: "Mi Eneatipo" },
          subject: mail.asunto,
          htmlContent: mail.html,
          tags: ["seguimiento-mieneatipo", "seguimiento-" + c.paso],
        }),
      });
      if (r.status === 201 || r.status === 200) resumen.enviados++;
      else { resumen.errores++; console.error("Brevo no mandó el seguimiento:", c.email, r.status, await r.text().catch(() => "")); }
    }
    // Lo que sobra del tope del día va a la reactivación
    const lugar = Math.min(REACTIVACION_POR_DIA, TOPE_DIARIO - resumen.enviados - resumen.errores);
    for (const c of reactivar.slice(0, Math.max(0, lugar))) {
      const at = c.attributes || {};
      const mail = armarReactivacion({ email: c.email, nombre: at.NOMBRE, link: at.LINK_REPORTE });
      const marca = await fetch(`https://api.brevo.com/v3/contacts/${encodeURIComponent(c.email)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", "api-key": apiKey },
        body: JSON.stringify({ attributes: { MIEN_REACT: hoy } }),
      });
      if (marca.status !== 204) { resumen.errores++; console.error("No se pudo marcar la reactivación:", c.email, marca.status); continue; }
      const r = await mandar(c, mail, ["reactivacion-mieneatipo"]);
      if (r.status === 201 || r.status === 200) resumen.reactivacion.enviados++;
      else { resumen.errores++; console.error("Brevo no mandó la reactivación:", c.email, r.status, await r.text().catch(() => "")); }
    }
    return res.status(200).json(resumen);
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: "Error en el seguimiento" });
  }
}
