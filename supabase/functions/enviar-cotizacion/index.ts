// Envía una cotización al cliente por correo, con el PDF adjunto. Solo la puede usar un administrador.
// Se despliega en Supabase → Edge Functions con el nombre "enviar-cotizacion".
// Secretos (Edge Functions → Secrets):
//   RESEND_API_KEY (o RESEND_API_KEY-1)  clave de Resend
//   COTIZACION_EMAIL_DE   opcional; si no está se usa cotizaciones@servitramitescamaradecomercio.com
import { withSupabase } from "jsr:@supabase/server@^1";

const CORREO = /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/;

export default {
  fetch: withSupabase({ auth: "user" }, async (req, ctx) => {
    const { data: esAdmin } = await ctx.supabase.rpc("es_admin");
    if (!esAdmin) return Response.json({ error: "Solo un administrador puede enviar cotizaciones." }, { status: 403 });

    // En Supabase el secreto quedó como "RESEND_API_KEY-1"; se aceptan ambos nombres.
    const clave = Deno.env.get("RESEND_API_KEY") || Deno.env.get("RESEND_API_KEY-1");
    if (!clave) return Response.json({ error: "Falta configurar el envío de correos (RESEND_API_KEY) en Supabase." }, { status: 500 });

    const { cotizacion_id, para, asunto, html, pdf_base64, nombre_pdf } = await req.json();
    const destino = String(para ?? "").trim().toLowerCase();
    if (!CORREO.test(destino)) return Response.json({ error: "El correo del cliente no es válido." }, { status: 400 });
    if (!html || !pdf_base64) return Response.json({ error: "Faltan el mensaje o el PDF." }, { status: 400 });

    // La cotización debe existir y el admin debe poder verla.
    const { data: cot, error: e1 } = await ctx.supabase.from("cotizaciones")
      .select("id, numero, estado").eq("id", Number(cotizacion_id)).maybeSingle();
    if (e1 || !cot) return Response.json({ error: "No se encontró la cotización." }, { status: 404 });

    const { data: aj } = await ctx.supabase.from("ajustes").select("nombre_negocio, correo_negocio").eq("id", 1).maybeSingle();
    const negocio = String(aj?.nombre_negocio || "Gestión Empresarial 360").replace(/[<>"]/g, "");
    const de = Deno.env.get("COTIZACION_EMAIL_DE") || `${negocio} <cotizaciones@servitramitescamaradecomercio.com>`;
    const respuesta = CORREO.test(String(aj?.correo_negocio ?? "").trim()) ? String(aj.correo_negocio).trim() : undefined;

    // Versión en texto plano: los correos con solo HTML parecen publicidad para Gmail.
    const textoPlano = String(html)
      .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, "")
      .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, url, t) => `${t.replace(/<[^>]+>/g, "").trim()} (${url})`)
      .replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|tr|h[1-6]|li|table)>/gi, "\n")
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#9829;/g, "♥").replace(/&[a-z#0-9]+;/gi, "")
      .split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n\n");

    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${clave}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: de,
        to: [destino],
        ...(respuesta ? { reply_to: respuesta, bcc: [respuesta] } : {}),
        subject: String(asunto || `Cotización ${cot.numero} · ${negocio}`).slice(0, 200),
        html: String(html),
        text: textoPlano,
        attachments: [{ filename: String(nombre_pdf || `Cotizacion ${cot.numero}.pdf`).replace(/[\\/:*?"<>|]/g, ""), content: String(pdf_base64) }],
      }),
    });
    const res = await r.json().catch(() => ({}));
    if (!r.ok) return Response.json({ error: `No se pudo enviar el correo: ${res.message ?? r.status}` }, { status: 502 });

    if (cot.estado === "borrador") await ctx.supabase.from("cotizaciones").update({ estado: "enviada" }).eq("id", cot.id);
    return Response.json({ ok: true, id: res.id, copia: respuesta ?? null });
  }),
};
