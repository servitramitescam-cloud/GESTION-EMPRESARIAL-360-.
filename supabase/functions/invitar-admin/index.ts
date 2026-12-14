// Invita a un nuevo administrador del panel.
// Solo la puede usar alguien que ya sea administrador.
// Se despliega en Supabase → Edge Functions con el nombre "invitar-admin".
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const responder = (cuerpo: unknown, estado = 200) =>
  new Response(JSON.stringify(cuerpo), { status: estado, headers: { ...CORS, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const usuario = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    });
    const { data: esAdmin } = await usuario.rpc("es_admin");
    if (!esAdmin) return responder({ error: "Solo un administrador puede invitar a otros." }, 403);

    const { email, nombre, redirectTo } = await req.json();
    const correo = String(email ?? "").trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(correo)) return responder({ error: "Correo no válido." }, 400);

    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { error: e1 } = await admin.from("administradores")
      .upsert({ email: correo, nombre: nombre ? String(nombre).trim() : null }, { onConflict: "email" });
    if (e1) return responder({ error: e1.message }, 500);

    const { error: e2 } = await admin.auth.admin.inviteUserByEmail(correo, { redirectTo });
    if (e2) {
      // Si la persona ya tenía cuenta, basta con que use "Olvidé mi contraseña".
      if (/already|registered|exists/i.test(e2.message)) return responder({ ok: true, yaExistia: true });
      return responder({ error: e2.message }, 500);
    }
    return responder({ ok: true });
  } catch (err) {
    return responder({ error: String((err as Error).message ?? err) }, 500);
  }
});
