// api/save_lead.js
// Guarda en Brevo a quien terminó el test (nombre, email y resultado) y deja
// listo su seguimiento por email (ver _seguimiento.js).
import { BASE_URL } from "./_reporte.js";
import { asegurarAtributos } from "./_seguimiento.js";

const hoyAR = () => new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10); // fecha de Argentina

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  const { email, nombre, eneatipo, ala, instinto, r } = req.body || {};
  if (!email || !nombre || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email))) {
    return res.status(400).json({ error: "Faltan campos requeridos" });
  }

  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) return res.status(500).json({ error: "API key no configurada" });

  // Lista de Mi Eneatipo en Brevo ("Su primera lista", #2)
  const listId = Number(process.env.BREVO_LIST_ID || 2);
  const mail = String(email).trim().toLowerCase();

  // Link personal para los emails: vuelve a la pantalla de pago con su
  // resultado cargado, sin repetir el test. La página nueva manda "r" con los
  // puntajes; si no llega, se arma como antes ({t,a,i,n}).
  const rLimpio = /^[A-Za-z0-9_-]{10,900}$/.test(String(r || "")) ? String(r) : Buffer.from(JSON.stringify({
    t: String(eneatipo || ""), a: String(ala || ""), i: String(instinto || ""), n: String(nombre || "").trim().slice(0, 40),
  }), "utf-8").toString("base64url");
  const linkReporte = `${BASE_URL}/?r=${rLimpio}&utm_source=brevo&utm_medium=email&utm_campaign=secuencia_test`;

  const brevo = (url, method, body) => fetch(url, { method, headers: { "Content-Type": "application/json", "api-key": apiKey }, body: JSON.stringify(body) });

  try {
    const response = await brevo("https://api.brevo.com/v3/contacts", "POST", {
      email: mail,
      updateEnabled: true,
      listIds: [listId],
      attributes: {
        NOMBRE: String(nombre).trim().slice(0, 60),
        ENEATIPO: String(eneatipo || ""),
        ALA: String(ala || ""),
        INSTINTO: String(instinto || ""),
        LINK_REPORTE: linkReporte,
      },
    });
    if (response.status !== 201 && response.status !== 204) {
      const errorData = await response.json().catch(() => ({}));
      console.error("Brevo rechazó el contacto:", response.status, JSON.stringify(errorData));
      return res.status(200).json({ ok: false });
    }

    // Arranca (o reinicia) el seguimiento por email. Va aparte para que, si estos
    // atributos todavía no existen en Brevo, el contacto quede guardado igual.
    const marcar = () => brevo(`https://api.brevo.com/v3/contacts/${encodeURIComponent(mail)}`, "PUT", {
      attributes: { MIEN_FECHA: hoyAR(), MIEN_PASO: 0 },
    });
    let seg = await marcar();
    if (seg.status === 400) { await asegurarAtributos(apiKey); seg = await marcar(); } // primera vez: crea los campos
    if (seg.status !== 204) console.error("No se pudo iniciar el seguimiento:", seg.status, await seg.text().catch(() => ""));

    return res.status(200).json({ ok: true });
  } catch (err) {
    // Nunca bloquea a la persona: queda en los logs de Vercel
    console.error("Error llamando a Brevo:", err);
    return res.status(200).json({ ok: false });
  }
}
