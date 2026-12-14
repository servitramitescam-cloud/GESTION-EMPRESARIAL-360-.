#!/usr/bin/env node
// Revisa a diario los vencimientos y envía los avisos por correo según la tabla "ajustes"
// (editable en el panel, pestaña Ajustes):
//   - resumen a los administradores (si avisar_admins)
//   - un correo a cada cliente con correo que aceptó avisos (si avisar_clientes)
// "Por vencer" = faltan los días de aviso del servicio o menos (15 por defecto).
// Lo ejecuta GitHub Actions (.github/workflows/alertas-vencimientos.yml).
// No necesita dependencias: usa fetch de Node 18+.
//
// Variables de entorno:
//   SUPABASE_URL                 https://xxxx.supabase.co
//   SUPABASE_SERVICE_ROLE_KEY    clave secreta (service_role o sb_secret_...). Solo en secretos.
//   RESEND_API_KEY               clave de https://resend.com
//   ALERTA_EMAIL_PARA            (opcional) respaldo si en Ajustes no hay correos ni administradores
//   ALERTA_EMAIL_DE              remitente, p. ej. "Alertas <alertas@sudominio.com>"
//   PANEL_URL                    (opcional) enlace al panel para incluir en el correo
//   DRY_RUN=1                    (opcional) muestra los correos en consola y no envía ni registra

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
const ETIQUETA = { vencido: "Vencido", por_vencer: "Por vencer" };
const COLOR = { vencido: "#c0392b", por_vencer: "#b7950b" };
// Se avisa una vez cuando entra en "por vencer" y otra cuando vence.
const tipoAlerta = (s) => (s === "por_vencer" ? "aviso" : "vencido");

const ajustes = (await rest("ajustes?id=eq.1&select=*"))[0] ?? { avisar_admins: true };
const pendientes = await rest("v_vencimientos?semaforo=neq.al_dia&order=fecha_vencimiento.asc");
const enviadas = await rest("alertas_enviadas?select=tramite_id,tipo_alerta");
const yaAvisado = new Set(enviadas.map((a) => `${a.tramite_id}:${a.tipo_alerta}`));

const nuevos = pendientes.filter((v) => !yaAvisado.has(`${v.tramite_id}:${tipoAlerta(v.semaforo)}`));
console.log(`Pendientes: ${pendientes.length} · Avisos nuevos: ${nuevos.length}`);

if (!nuevos.length) {
  console.log("Nada nuevo que avisar hoy.");
  process.exit(0);
}

async function enviar(correo) {
  if (DRY) {
    console.log(`\n--- Para: ${correo.to.join(", ")} · Asunto: ${correo.subject}\n${correo.html}`);
    return true;
  }
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${exigir("RESEND_API_KEY")}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: exigir("ALERTA_EMAIL_DE"), ...correo }),
  });
  if (!r.ok) {
    console.error(`Resend ${r.status}: ${await r.text()}`);
    return false;
  }
  return true;
}

let fallos = 0;

// 1. Resumen para los administradores
if (ajustes.avisar_admins) {
  let para = (ajustes.correos_admins ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!para.length) para = (await rest("administradores?select=email")).map((a) => a.email);
  if (!para.length && env.ALERTA_EMAIL_PARA) para = env.ALERTA_EMAIL_PARA.split(",").map((s) => s.trim()).filter(Boolean);

  const idsNuevos = new Set(nuevos.map((v) => v.tramite_id));
  const filas = pendientes.map((v) => `
  <tr>
    <td style="padding:6px 10px;color:${COLOR[v.semaforo]};font-weight:bold">${ETIQUETA[v.semaforo]}${idsNuevos.has(v.tramite_id) ? " · NUEVO" : ""}</td>
    <td style="padding:6px 10px">${fecha(v.fecha_vencimiento)} (${v.dias_restantes} d)</td>
    <td style="padding:6px 10px">${esc(v.cliente)}</td>
    <td style="padding:6px 10px">${esc(v.linea)} · ${esc(v.servicio)}${v.referencia ? ` (${esc(v.referencia)})` : ""}</td>
    <td style="padding:6px 10px">${esc(v.telefono)}</td>
  </tr>`).join("");
  const cuenta = (s) => pendientes.filter((v) => v.semaforo === s).length;
  const html = `
  <div style="font-family:Arial,sans-serif;color:#1f2937">
    <h2 style="color:#123c69">Resumen de vencimientos</h2>
    <p>Hay <b>${nuevos.length}</b> aviso(s) nuevo(s). Esta es la lista completa de trámites que requieren atención:</p>
    <table style="border-collapse:collapse;font-size:14px" border="1" bordercolor="#e5e7eb">
      <tr style="background:#f5f7fa"><th>Estado</th><th>Vence</th><th>Cliente</th><th>Servicio</th><th>Teléfono</th></tr>
      ${filas}
    </table>
    ${env.PANEL_URL ? `<p><a href="${esc(env.PANEL_URL)}">Abrir el panel</a></p>` : ""}
  </div>`;
  if (!para.length) console.error("No hay correos de administradores para el resumen.");
  else if (await enviar({ to: para, subject: `Vencimientos: ${cuenta("vencido")} vencidos, ${cuenta("por_vencer")} por vencer`, html })) {
    console.log(`Resumen enviado a ${para.length} administrador(es).`);
  } else fallos++;
}

// 2. Un correo a cada cliente (solo avisos nuevos)
function llenar(plantilla, v) {
  const cuando = v.dias_restantes < 0 ? `venció el ${fecha(v.fecha_vencimiento)}`
    : v.dias_restantes === 0 ? "vence hoy"
    : `vence el ${fecha(v.fecha_vencimiento)} (en ${v.dias_restantes} días)`;
  const valores = { cliente: v.cliente, servicio: v.servicio, linea: v.linea,
    fecha: fecha(v.fecha_vencimiento), dias: v.dias_restantes, cuando };
  return String(plantilla ?? "").replace(/\{(\w+)\}/g, (m, k) => (k in valores ? valores[k] : m));
}
if (ajustes.avisar_clientes) {
  let n = 0;
  for (const v of nuevos) {
    if (!v.email || v.recibir_avisos === false) continue;
    const texto = llenar(ajustes.mensaje_cliente, v);
    const ok = await enviar({
      to: [v.email],
      subject: llenar(ajustes.asunto_cliente, v),
      html: `<div style="font-family:Arial,sans-serif;color:#1f2937;font-size:15px">${esc(texto).replace(/\n/g, "<br>")}</div>`,
      text: texto,
      ...(ajustes.correo_respuesta ? { reply_to: ajustes.correo_respuesta } : {}),
    });
    if (ok) n++; else fallos++;
  }
  console.log(`Correos a clientes: ${n}.`);
}

if (DRY) process.exit(0);

await rest("alertas_enviadas?on_conflict=tramite_id,tipo_alerta", {
  method: "POST",
  headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
  body: JSON.stringify(nuevos.map((v) => ({ tramite_id: v.tramite_id, tipo_alerta: tipoAlerta(v.semaforo) }))),
});
console.log("Avisos registrados.");
if (fallos) {
  console.error(`${fallos} correo(s) no se pudieron enviar.`);
  process.exit(1);
}
