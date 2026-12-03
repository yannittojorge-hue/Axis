// api/mp_create_preference.js
// Crea el pago en Mercado Pago. Se usa de dos formas:
//  - el botón "Ir a Mercado Pago" (redirige a init_point)
//  - el pago integrado (Payment Brick): el preference_id habilita la opción "Cuenta de Mercado Pago"
import { PRECIO, BASE_URL, decodificarToken } from "./_reporte.js";

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  try {
    const { token } = req.body || {};
    if (!token || String(token).length > 256) return res.status(400).json({ error: "Falta token" });

    const mpAccessToken = process.env.MP_ACCESS_TOKEN;
    if (!mpAccessToken) return res.status(500).json({ error: "Falta MP_ACCESS_TOKEN en Vercel" });

    // Email del test: Mercado Pago lo trae ya cargado
    const datos = decodificarToken(String(token)) || {};
    const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(datos.email || "")) ? String(datos.email).trim().toLowerCase() : null;

    const preferenceBody = {
      items: [{ id: "reporte-mieneatipo", title: "Reporte Mi Eneatipo", quantity: 1, currency_id: "ARS", unit_price: PRECIO, category_id: "services" }],
      ...(email ? { payer: { email } } : {}),
      external_reference: String(token),
      // Aviso de Mercado Pago: manda el reporte por email aunque la persona no vuelva al sitio
      notification_url: `${BASE_URL}/api/mp_webhook`,
      back_urls: {
        success: `${BASE_URL}/?mp_return=1`,
        failure: `${BASE_URL}/?mp_return=1`,
        pending: `${BASE_URL}/?mp_return=1`,
      },
      auto_return: "approved",
      statement_descriptor: "MIENEATIPO",
      // Sin efectivo (Pago Fácil / Rapipago / cajeros): se acreditan días después
      // y la persona no vuelve a la página.
      payment_methods: { excluded_payment_types: [{ id: "ticket" }, { id: "atm" }] },
    };

    const mpRes = await fetch("https://api.mercadopago.com/checkout/preferences", {
      method: "POST",
      headers: { Authorization: `Bearer ${mpAccessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify(preferenceBody),
    });
    const mpData = await mpRes.json();
    if (!mpRes.ok) {
      console.error("Mercado Pago no creó la preferencia:", mpRes.status, JSON.stringify(mpData).slice(0, 400));
      return res.status(500).json({ error: "Mercado Pago error" });
    }
    return res.status(200).json({ init_point: mpData.init_point, preference_id: mpData.id });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: "Error creando preferencia" });
  }
}
