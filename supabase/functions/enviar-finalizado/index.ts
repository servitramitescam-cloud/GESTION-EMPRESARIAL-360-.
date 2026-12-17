// Envía al cliente los correos de sus trámites en el momento en que un administrador los guarda en el panel:
//   tipo "finalizado" (por defecto): "¡Listo! Terminamos tu trámite", al pasar a Finalizado.
//   tipo "iniciado": "Recibimos tu trámite", al crear un trámite En proceso.
// Solo la puede usar un administrador.
// Se despliega en Supabase → Edge Functions con el nombre "enviar-finalizado" (Verify JWT legacy: OFF).
// El panel arma el correo con scripts/plantillas-correo.mjs (la misma plantilla de la revisión diaria);
// la función decide a quién va (el correo del cliente guardado en la base) y registra el envío
// en alertas_enviadas, para que la revisión diaria de GitHub no lo repita.
// Secretos (Edge Functions → Secrets):
//   RESEND_API_KEY (o RESEND_API_KEY-1)  clave de Resend
//   ALERTA_EMAIL_DE   opcional; si no está se usa "<negocio> <avisos@servitramitescamaradecomercio.com>"
import { withSupabase } from "jsr:@supabase/server@^1";

const CORREO = /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/;

export default {
  fetch: withSupabase({ auth: "user" }, async (req, ctx) => {
    const { data: esAdmin } = await ctx.supabase.rpc("es_admin");
    if (!esAdmin) return Response.json({ error: "Solo un administrador puede enviar este correo." }, { status: 403 });

    const clave = Deno.env.get("RESEND_API_KEY") || Deno.env.get("RESEND_API_KEY-1");
    if (!clave) return Response.json({ error: "Falta configurar el envío de correos (RESEND_API_KEY) en Supabase." }, { status: 500 });

    const { tramite_id, asunto, html, texto, tipo: tipoPedido } = await req.json();
    const tipo = tipoPedido === "iniciado" ? "iniciado" : "finalizado";
    const estadoEsperado = tipo === "iniciado" ? "en_proceso" : "finalizado";
    if (!html || !asunto) return Response.json({ error: "Falta el contenido del correo." }, { status: 400 });

    const { data: aj } = await ctx.supabase.from("ajustes")
      .select("nombre_negocio, agradecer_clientes, correo_respuesta").eq("id", 1).maybeSingle();
    if (!aj?.agradecer_clientes) return Response.json({ ok: false, motivo: "apagado" });

    const { data: t } = await ctx.supabase.from("tramites")
      .select("id, estado, clientes!inner(email, recibir_avisos, activo)").eq("id", Number(tramite_id)).maybeSingle();
    if (!t) return Response.json({ error: "No se encontró el trámite." }, { status: 404 });
    if (t.estado !== estadoEsperado) return Response.json({ ok: false, motivo: "otro_estado" });
    const destino = String(t.clientes.email ?? "").trim().toLowerCase();
    if (!CORREO.test(destino)) return Response.json({ ok: false, motivo: "sin_correo" });
    if (t.clientes.recibir_avisos === false || t.clientes.activo === false) return Response.json({ ok: false, motivo: "no_acepta" });

    // Se registra ANTES de enviar: si ya estaba registrado (doble clic, o ya salió en la revisión diaria), no se repite.
    const { data: reg, error: e1 } = await ctx.supabaseAdmin.from("alertas_enviadas")
      .upsert({ tramite_id: t.id, tipo_alerta: tipo }, { onConflict: "tramite_id,tipo_alerta", ignoreDuplicates: true })
      .select("id");
    if (e1) return Response.json({ error: e1.message }, { status: 500 });
    if (!reg?.length) return Response.json({ ok: false, motivo: "ya_enviado" });

    const negocio = String(aj.nombre_negocio || "Gestión Empresarial 360").replace(/[<>"]/g, "");
    const de = Deno.env.get("ALERTA_EMAIL_DE") || `${negocio} <avisos@servitramitescamaradecomercio.com>`;
    const respuesta = CORREO.test(String(aj.correo_respuesta ?? "").trim()) ? String(aj.correo_respuesta).trim() : undefined;

    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${clave}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: de, to: [destino], ...(respuesta ? { reply_to: respuesta } : {}),
        subject: String(asunto).slice(0, 200), html: String(html), ...(texto ? { text: String(texto) } : {}),
      }),
    });
    const res = await r.json().catch(() => ({}));
    if (!r.ok) {
      // No salió: se borra el registro para que la revisión diaria lo intente de nuevo.
      await ctx.supabaseAdmin.from("alertas_enviadas").delete().eq("tramite_id", t.id).eq("tipo_alerta", tipo);
      return Response.json({ error: `No se pudo enviar el correo: ${res.message ?? r.status}` }, { status: 502 });
    }
    return Response.json({ ok: true, para: destino, id: res.id });
  }),
};
