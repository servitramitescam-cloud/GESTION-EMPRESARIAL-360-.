// Invita a un nuevo administrador del panel. Solo la puede usar un administrador.
// Se despliega en Supabase → Edge Functions con el nombre "invitar-admin".
import { withSupabase } from "jsr:@supabase/server@^1";

export default {
  fetch: withSupabase({ auth: "user" }, async (req, ctx) => {
    const { data: esAdmin } = await ctx.supabase.rpc("es_admin");
    if (!esAdmin) return Response.json({ error: "Solo un administrador puede invitar a otros." }, { status: 403 });

    const { email, nombre, redirectTo } = await req.json();
    const correo = String(email ?? "").trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(correo)) return Response.json({ error: "Correo no válido." }, { status: 400 });

    const { error: e1 } = await ctx.supabaseAdmin.from("administradores")
      .upsert({ email: correo, nombre: nombre ? String(nombre).trim() : null }, { onConflict: "email" });
    if (e1) return Response.json({ error: e1.message }, { status: 500 });

    const { error: e2 } = await ctx.supabaseAdmin.auth.admin.inviteUserByEmail(correo, { redirectTo });
    if (e2) {
      // Si la persona ya tenía cuenta, basta con que use "Olvidé mi contraseña".
      if (/already|registered|exists/i.test(e2.message)) return Response.json({ ok: true, yaExistia: true });
      return Response.json({ error: e2.message }, { status: 500 });
    }
    return Response.json({ ok: true });
  }),
};
