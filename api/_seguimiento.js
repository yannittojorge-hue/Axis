// api/_seguimiento.js
// Seguimiento por email a quienes terminaron el test y no compraron (mismo esquema que Astrotipo).
// Lo corre una vez por día /api/seguimiento (cron de Vercel).
//
// Estado de cada contacto en Brevo:
//   MIEN_FECHA  fecha en que terminó el test (la guarda /api/save_lead)
//   MIEN_PASO   último email del seguimiento que recibió (0, 1, 2, 3)
//   MIEN_ENVIO  fecha de ese último email
// Si compra (COMPRO = SI) o se da de baja, no recibe nada más.
// Contactos sin MIEN_FECHA (los que dejó la página vieja): solo entran si se crearon después de pausar la
// Automatización #1 (03/12/2026 17:04 hora argentina). Los anteriores terminan la secuencia vieja.
export const CORTE = Date.parse("2026-12-03T20:04:00Z");
import { createHash, createHmac } from "node:crypto";
import { BASE_URL, PRECIO, PRECIO_REGULAR } from "./_reporte.js";

// Interruptor general. Activado el 03/12/2026 por pedido de Jor ("rearmá todo vos"), junto con
// la pausa de la Automatización #1 de Brevo (la secuencia vieja). Con false solo simula.
export const ACTIVO = false; // PAUSADO 04/12: mieneatipo.ar venció el 02/11 y no carga. Reanudar cuando se renueve.
// Tope por corrida: el plan gratis de Brevo permite 300 emails por día EN TOTAL
// Reparto acordado con Jor el 03/12/2026: 130 Astrotipo + 130 MiEneatipo + 40 de margen para los reportes.
export const TOPE_DIARIO = 130;

const AZUL = "#1F4249", CORAL = "#FF7F66", GRIS = "#3A3A3A", FONDO = "#F4EFE9", SUAVE = "#66706E";
const esc = s => String(s || "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const emailNorm = e => String(e || "").trim().toLowerCase();

// ─── Campos en Brevo ─────────────────────────────────────────────────────────
// Crea los campos del seguimiento si todavía no existen (si ya existen, Brevo responde error y se ignora).
export async function asegurarAtributos(apiKey) {
  const campos = [["MIEN_FECHA", "date"], ["MIEN_PASO", "float"], ["MIEN_ENVIO", "date"], ["MIEN_REACT", "date"]];
  await Promise.all(campos.map(([nombre, type]) => fetch(`https://api.brevo.com/v3/contacts/attributes/normal/${nombre}`, {
    method: "POST", headers: { "Content-Type": "application/json", "api-key": apiKey }, body: JSON.stringify({ type }),
  }).catch(() => null)));
}

// ─── Baja ────────────────────────────────────────────────────────────────────
function claveBaja() { return createHash("sha256").update("baja-mieneatipo:" + (process.env.BREVO_API_KEY || "")).digest(); }
export function firmaBaja(email) { return createHmac("sha256", claveBaja()).update(emailNorm(email)).digest("base64url").slice(0, 22); }
export const linkBaja = email => `${BASE_URL}/api/baja?e=${encodeURIComponent(emailNorm(email))}&k=${firmaBaja(email)}`;

const linkDelPaso = (link, paso) => {
  try { const u = new URL(link); u.searchParams.set("utm_content", "seguimiento_" + paso); return u.toString(); } catch { return BASE_URL; }
};

// ─── Plantilla ───────────────────────────────────────────────────────────────
function plantilla({ email, previa, cuerpo, boton, link, nota }) {
  return `<!doctype html><html><body style="margin:0;padding:0;background:${FONDO};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(previa)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${FONDO};"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:14px;overflow:hidden;font-family:Arial,Helvetica,sans-serif;">
<tr><td style="background:${AZUL};padding:18px 28px;font-size:19px;font-weight:bold;color:#ffffff;">Mi Eneatipo</td></tr>
<tr><td style="padding:26px 28px 6px 28px;font-size:16px;line-height:1.65;color:${GRIS};">${cuerpo}</td></tr>
<tr><td style="padding:10px 28px 26px 28px;">
  <a href="${esc(link)}" style="display:inline-block;background:${CORAL};color:#ffffff;text-decoration:none;font-weight:bold;font-size:16px;padding:14px 26px;border-radius:999px;">${esc(boton)}</a>
  <p style="margin:14px 0 0 0;font-size:13px;line-height:1.5;color:${SUAVE};">${nota || "Pago único · Llega por email y en PDF · Si no te convence, te devolvemos el dinero"}</p>
</td></tr>
<tr><td style="padding:16px 28px 22px 28px;border-top:1px solid #EFE9E1;font-size:12px;line-height:1.6;color:${SUAVE};">
  Recibís este email porque hiciste el test en <a href="${BASE_URL}" style="color:${AZUL};">mieneatipo.ar</a>.
  Si no querés recibir más, <a href="${esc(linkBaja(email))}" style="color:${SUAVE};">date de baja acá</a>.
</td></tr>
</table></td></tr></table></body></html>`;
}

const p = t => `<p style="margin:0 0 14px 0;">${t}</p>`;
const li = t => `<li style="margin:0 0 8px 0;">${t}</li>`;
const cita = (txt, quien) => `<div style="margin:0 0 14px 0;padding:12px 16px;background:${FONDO};border-radius:10px;"><div style="font-family:Georgia,serif;font-style:italic;font-size:16px;line-height:1.55;color:${AZUL};">“${txt}”</div><div style="margin-top:6px;font-size:13px;color:${SUAVE};">${quien}</div></div>`;

const pesos = n => "$" + String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
// Cartel de precio de lanzamiento (solo en el email 3, y solo si hay precio tachado)
const lanzamiento = () => PRECIO_REGULAR > PRECIO ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:4px 0 18px 0;border:1px solid #F5C8BC;border-radius:12px;background:#FFF1EC;"><tr><td style="padding:14px 18px;">
<div style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#C2513C;font-weight:bold;">Precio de lanzamiento</div>
<div style="margin-top:4px;"><span style="font-size:18px;color:${SUAVE};text-decoration:line-through;">${pesos(PRECIO_REGULAR)}</span>&nbsp;&nbsp;<span style="font-size:30px;font-weight:bold;color:${AZUL};">${pesos(PRECIO)}</span></div></td></tr></table>` : "";

// Los emails nunca dicen el eneatipo: eso es lo que se desbloquea.
export function armarEmail(paso, { email, nombre, link }) {
  const n = esc(String(nombre || "").trim().split(/\s+/)[0] || "");
  const hola = n ? `Hola ${n},` : "Hola,";
  const url = linkDelPaso(link, paso);

  if (paso === 1) {
    return {
      asunto: n ? `${n}, tu reporte quedó listo para abrir` : "Tu reporte de Eneagrama quedó listo para abrir",
      html: plantilla({
        email, link: url, boton: "Ver mi reporte",
        previa: "Tu eneatipo, tu ala y tu instinto ya están calculados. Falta un solo paso.",
        cuerpo: p(hola) +
          p("Hace poco respondiste las 34 situaciones del test de Mi Eneatipo. Con tus respuestas ya calculamos tu eneatipo, tu ala y tu instinto.") +
          p("Lo único que falta es abrirlo. En tu reporte vas a encontrar:") +
          `<ul style="margin:0 0 14px 0;padding-left:20px;">` +
          li("Tu eneatipo, con tu deseo fundamental y tu miedo básico.") +
          li("Tu sombra: cómo reaccionás bajo estrés y por qué.") +
          li("Tu camino de crecimiento y prácticas pensadas para tu tipo.") +
          li("Cómo te relacionás con cada uno de los 9 tipos y con cuál te complementás mejor.") +
          `</ul>` +
          p("Tu resultado quedó guardado: el botón te lleva directo a él, sin repetir el test."),
      }),
    };
  }

  if (paso === 2) {
    return {
      asunto: "Lo que hacés no explica por qué lo hacés",
      html: plantilla({
        email, link: url, boton: "Abrir mi reporte",
        previa: "Dos personas pueden reaccionar igual por motivos opuestos.",
        cuerpo: p(hola) +
          p("Pensá en tres personas que se quedan calladas en una discusión. Una lo hace para no perder la paz. Otra, para no quedar mal. Otra, para no mostrarse vulnerable.") +
          p("Mismo gesto, tres motivos distintos. Eso es lo que mide el Eneagrama: no cómo te comportás, sino qué estás cuidando cuando reaccionás así.") +
          p("Tu reporte parte de tus respuestas y te explica tu motor de fondo: qué buscás sin darte cuenta, qué evitás y hacia dónde crecés. Está escrito con tu nombre y llega también por email.") +
          p("Si tenés alguna duda antes de abrirlo, respondé este email y te contestamos."),
      }),
    };
  }

  if (paso === 3) {
    return {
      asunto: n ? `${n}, tu reporte sigue guardado` : "Tu reporte sigue guardado",
      html: plantilla({
        email, link: url, boton: "Ver mi reporte",
        previa: "Lo que encontraron otras personas cuando lo abrieron.",
        cuerpo: p(hola) +
          p("Tu resultado sigue guardado. Te dejamos lo que nos contaron dos personas que hicieron el mismo test y abrieron su reporte:") +
          cita("Me describió tal cual: me guardo todo para no discutir y termino explotando. La guía de crecimiento me ayuda un montón.", "Clara, 29 años, Buenos Aires") +
          cita("Soy escéptico, pero la precisión del análisis me sorprendió. Una herramienta muy útil.", "Federico, 40 años, Mendoza") +
          lanzamiento() +
          p("Si lo abrís y no te convence, nos escribís y te devolvemos el dinero. Este es el último email que te mandamos sobre tu reporte."),
      }),
    };
  }
  return null;
}

// ─── Quién recibe qué ────────────────────────────────────────────────────────
const dia = d => (d ? String(d).slice(0, 10) : "");
const diasEntre = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

export function siguientePaso(attrs, hoy, alta) {
  const a = attrs || {};
  if (String(a.COMPRO || "").toUpperCase() === "SI") return 0;
  if (!a.LINK_REPORTE || !/[?&]r=/.test(String(a.LINK_REPORTE))) return 0;
  const fecha = dia(a.MIEN_FECHA) || (alta && Date.parse(alta) >= CORTE ? new Date(Date.parse(alta) - 3 * 3600000).toISOString().slice(0, 10) : ""), envio = dia(a.MIEN_ENVIO);
  if (!fecha) return 0; // contactos de antes del corte
  const paso = Number(a.MIEN_PASO) || 0;
  if (paso === 0) return diasEntre(fecha, hoy) >= 1 ? 1 : 0;          // el día siguiente al test
  if (paso === 1) return !envio || diasEntre(envio, hoy) >= 1 ? 2 : 0; // un día después del primero
  if (paso === 2) return !envio || diasEntre(envio, hoy) >= 2 ? 3 : 0; // dos días después
  return 0;
}

// ─── Reactivación (una sola vez) ─────────────────────────────────────────────
// Pedido de Jor el 03/12/2026: un email a quienes hicieron el test antes del sistema nuevo y no compraron,
// con el precio de lanzamiento. Sale de a tandas con lo que sobra del tope diario después del seguimiento.
// Quien lo recibe queda marcado con MIEN_REACT (fecha) y no lo vuelve a recibir.
export const REACTIVACION_ACTIVA = false; // PAUSADA 04/12: mieneatipo.ar venció el 02/11 y no carga. Reanudar cuando se renueve.
export const REACTIVACION_POR_DIA = 100;

// Contactos viejos de la lista que no están en ninguna secuencia en curso.
export function esReactivable(attrs, alta) {
  const a = attrs || {};
  if (String(a.COMPRO || "").toUpperCase() === "SI" || a.REPORTE_PAGO) return false;
  if (a.MIEN_REACT || a.MIEN_FECHA) return false;          // ya lo recibió, o está en el seguimiento nuevo
  const t = Date.parse(alta || "");
  if (!t || t >= CORTE) return false;                       // los nuevos los cubre el seguimiento
  if (CORTE - t < 7 * 86400000) return false;               // los últimos 7 días terminan la secuencia vieja
  return true;
}

export function armarReactivacion({ email, nombre, link }) {
  const n = esc(String(nombre || "").trim().split(/\s+/)[0] || "");
  const hola = n ? `Hola ${n},` : "Hola,";
  const conResultado = link && /[?&]r=/.test(String(link));
  const precio = `<strong>${pesos(PRECIO)} en vez de ${pesos(PRECIO_REGULAR)}</strong>`;
  const incluye = "Incluye tu herida de origen, tu sombra, tu camino de crecimiento, cómo te llevás con cada uno de los 9 tipos y prácticas para tu día a día. Llega al instante, por email y en PDF.";
  if (conResultado) {
    return {
      asunto: n ? `${n}, tu reporte de Eneagrama ahora a precio de lanzamiento` : "Tu reporte de Eneagrama ahora a precio de lanzamiento",
      html: plantilla({
        email, link: linkDelPaso(link, "reactivacion"), boton: "Ver mi reporte",
        previa: `Tu resultado sigue guardado. Mientras dure el lanzamiento, el reporte completo está a ${pesos(PRECIO)}.`,
        cuerpo: p(hola) +
          p("Hace un tiempo hiciste el test de Mi Eneatipo y tu resultado quedó guardado: tu eneatipo, tu ala y tu instinto ya están calculados.") +
          p(`Renovamos el reporte completo y, mientras dure el lanzamiento, está a ${precio}.`) +
          lanzamiento() + p(incluye),
      }),
    };
  }
  let url = BASE_URL; try { const u = new URL(BASE_URL); u.searchParams.set("utm_source", "brevo"); u.searchParams.set("utm_medium", "email"); u.searchParams.set("utm_campaign", "reactivacion"); url = u.toString(); } catch {}
  return {
    asunto: n ? `${n}, renovamos el test de Mi Eneatipo` : "Renovamos el test de Mi Eneatipo",
    html: plantilla({
      email, link: url, boton: "Hacer el test nuevo",
      nota: "Unos 5 minutos · Desde el celular · Sin crear cuenta",
      previa: `Ahora son 34 situaciones cotidianas. Y el reporte completo está a ${pesos(PRECIO)} durante el lanzamiento.`,
      cuerpo: p(hola) +
        p("Hace un tiempo hiciste el test de Mi Eneatipo. Lo renovamos por completo: ahora son 34 situaciones cotidianas y, para cada una, elegís la reacción que más se parece a la tuya. En unos 5 minutos ves tu adelanto.") +
        p(`Y el reporte completo, mientras dure el lanzamiento, está a ${precio}.`) +
        lanzamiento() + p(incluye),
    }),
  };
}
