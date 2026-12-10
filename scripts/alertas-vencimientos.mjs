#!/usr/bin/env node
// Envía un correo diario al equipo con los trámites vencidos o por vencer.
// Lo ejecuta GitHub Actions (.github/workflows/alertas-vencimientos.yml).
// No necesita dependencias: usa fetch de Node 18+.
//
// Variables de entorno:
//   SUPABASE_URL                 https://xxxx.supabase.co
//   SUPABASE_SERVICE_ROLE_KEY    clave secreta (service_role o sb_secret_...). Solo en secretos.
//   RESEND_API_KEY               clave de https://resend.com
//   ALERTA_EMAIL_PARA            uno o varios correos separados por coma
//   ALERTA_EMAIL_DE              remitente, p. ej. "Alertas <alertas@sudominio.com>"
//   PANEL_URL                    (opcional) enlace al panel para incluir en el correo
//   DRY_RUN=1                    (opcional) muestra el correo en consola y no envía ni registra

const env = process.env;
const DRY = env.DRY_RUN === "1";

function exigir(nombre) {
  if (!env[nombre]) {
    console.error(`Falta la variable ${nombre}`);
    process.exit(1);
  }
  return env[nombre];
}

const URL_SB = exigir("SUPABASE_URL").replace(/\/$/, "");
const KEY = exigir("SUPABASE_SERVICE_ROLE_KEY");
const cabeceras = { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" };

async function rest(ruta, opciones = {}) {
  const r = await fetch(`${URL_SB}/rest/v1/${ruta}`, { ...opciones, headers: { ...cabeceras, ...opciones.headers } });
  if (!r.ok) throw new Error(`Supabase ${r.status}: ${await r.text()}`);
  return r.status === 204 ? null : r.json();
}

const esc = (v) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const fecha = (iso) => iso.split("-").reverse().join("/");
const ETIQUETA = { vencido: "Vencido", vence_hoy: "Vence hoy", por_vencer: "Por vencer" };
const COLOR = { vencido: "#c0392b", vence_hoy: "#e67e22", por_vencer: "#b7950b" };
// Tipo de alerta que se registra para no repetir el aviso.
const tipoAlerta = (s) => (s === "por_vencer" ? "aviso" : s);

const pendientes = await rest("v_vencimientos?semaforo=neq.al_dia&order=fecha_vencimiento.asc");
const enviadas = await rest("alertas_enviadas?select=tramite_id,tipo_alerta");
const yaAvisado = new Set(enviadas.map((a) => `${a.tramite_id}:${a.tipo_alerta}`));

const nuevos = pendientes.filter((v) => !yaAvisado.has(`${v.tramite_id}:${tipoAlerta(v.semaforo)}`));
console.log(`Pendientes: ${pendientes.length} · Avisos nuevos: ${nuevos.length}`);

if (!nuevos.length) {
  console.log("Nada nuevo que avisar hoy.");
  process.exit(0);
}

const idsNuevos = new Set(nuevos.map((v) => v.tramite_id));
const filas = pendientes.map((v) => `
  <tr>
    <td style="padding:6px 10px;color:${COLOR[v.semaforo]};font-weight:bold">${ETIQUETA[v.semaforo]}${idsNuevos.has(v.tramite_id) ? " · NUEVO" : ""}</td>
    <td style="padding:6px 10px">${fecha(v.fecha_vencimiento)} (${v.dias_restantes} d)</td>
    <td style="padding:6px 10px">${esc(v.cliente)}${v.establecimiento ? ` · ${esc(v.establecimiento)}` : ""}</td>
    <td style="padding:6px 10px">${esc(v.tipo)}</td>
    <td style="padding:6px 10px">${esc(v.telefono)}</td>
  </tr>`).join("");

const cuenta = (s) => pendientes.filter((v) => v.semaforo === s).length;
const asunto = `Vencimientos: ${cuenta("vencido")} vencidos, ${cuenta("vence_hoy")} hoy, ${cuenta("por_vencer")} por vencer`;
const html = `
  <div style="font-family:Arial,sans-serif;color:#1f2937">
    <h2 style="color:#123c69">Resumen de vencimientos</h2>
    <p>Hay <b>${nuevos.length}</b> aviso(s) nuevo(s). Esta es la lista completa de trámites que requieren atención:</p>
    <table style="border-collapse:collapse;font-size:14px" border="1" bordercolor="#e5e7eb">
      <tr style="background:#f5f7fa"><th>Estado</th><th>Vence</th><th>Cliente</th><th>Trámite</th><th>Teléfono</th></tr>
      ${filas}
    </table>
    ${env.PANEL_URL ? `<p><a href="${esc(env.PANEL_URL)}">Abrir el panel de seguimiento</a></p>` : ""}
  </div>`;

if (DRY) {
  console.log(asunto);
  console.log(html);
  process.exit(0);
}

const r = await fetch("https://api.resend.com/emails", {
  method: "POST",
  headers: { Authorization: `Bearer ${exigir("RESEND_API_KEY")}`, "Content-Type": "application/json" },
  body: JSON.stringify({
    from: exigir("ALERTA_EMAIL_DE"),
    to: exigir("ALERTA_EMAIL_PARA").split(",").map((s) => s.trim()).filter(Boolean),
    subject: asunto,
    html,
  }),
});
if (!r.ok) throw new Error(`Resend ${r.status}: ${await r.text()}`);
console.log("Correo enviado.");

await rest("alertas_enviadas?on_conflict=tramite_id,tipo_alerta", {
  method: "POST",
  headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
  body: JSON.stringify(nuevos.map((v) => ({ tramite_id: v.tramite_id, tipo_alerta: tipoAlerta(v.semaforo) }))),
});
console.log("Alertas registradas.");
