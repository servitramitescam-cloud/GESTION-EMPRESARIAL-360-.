#!/usr/bin/env node
// Revisa a diario los vencimientos y envía los avisos por correo según la tabla "ajustes"
// (editable en el panel, pestaña Ajustes):
//   - resumen a los administradores (si avisar_admins)
//   - un correo a cada cliente con correo que aceptó avisos (si avisar_clientes)
//   - un correo de agradecimiento con enlace de reseña cuando se termina un trámite (si agradecer_clientes)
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
//   DRY_RUN=1                    (opcional) no envía ni registra; muestra a quién iría cada correo
//   DRY_RUN_DIR=carpeta          (opcional, con DRY_RUN) guarda cada correo como .html para verlo

import { correoAdmin, correoCliente, correoFinalizado, correoInteresados } from "./plantillas-correo.mjs";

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
  const texto = await r.text(); // con "return=minimal" Supabase responde 201 sin cuerpo
  return texto ? JSON.parse(texto) : null;
}

// Se avisa una vez cuando entra en "por vencer" y otra cuando vence.
const tipoAlerta = (s) => (s === "por_vencer" ? "aviso" : "vencido");

const ajustes = (await rest("ajustes?id=eq.1&select=*"))[0] ?? { avisar_admins: true };
const pendientes = await rest("v_vencimientos?semaforo=neq.al_dia&order=fecha_vencimiento.asc");
const enviadas = await rest("alertas_enviadas?select=tramite_id,tipo_alerta");
const yaAvisado = new Set(enviadas.map((a) => `${a.tramite_id}:${a.tipo_alerta}`));

let fallos = 0;
const lista = (t) => String(t ?? "").split(",").map((s) => s.trim()).filter(Boolean);
async function correosAdmins() {
  let para = lista(ajustes.correos_admins);
  if (!para.length) para = (await rest("administradores?select=email")).map((a) => a.email);
  if (!para.length) para = lista(env.ALERTA_EMAIL_PARA);
  return para;
}

// Interesados que llenaron el formulario de la web y nadie ha contactado (se avisa una sola vez).
// Un problema aquí no debe frenar los avisos de vencimientos.
if (ajustes.avisar_admins) {
  try {
    const interesados = await rest("interesados?estado=eq.nuevo&avisado_en=is.null&order=creado_en.asc&limit=100");
    const para = interesados.length ? await correosAdmins() : [];
    if (para.length) {
      if (!(await enviar({ to: para, ...correoInteresados(interesados, ajustes, env.PANEL_URL) }))) fallos++;
      else if (!DRY)
        await rest(`interesados?id=in.(${interesados.map((i) => i.id).join(",")})`, {
          method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ avisado_en: new Date().toISOString() }),
        });
    }
    console.log(`Interesados nuevos: ${interesados.length}.`);
  } catch (err) {
    console.error("No se pudo revisar los interesados:", err.message);
  }
}

// 0. "Terminamos tu trámite": un correo de agradecimiento por cada trámite finalizado en los
//    últimos 3 días (si agradecer_clientes está activo en Ajustes). Se envía una sola vez.
if (ajustes.agradecer_clientes) {
  const desde = new Date(Date.now() - 3 * 864e5).toISOString();
  const finalizados = await rest(
    "tramites?select=id,referencia,fecha_vencimiento,clientes!inner(nombre,nombre1,email,recibir_avisos,activo)," +
      "servicios(nombre,lineas(nombre)),establecimientos(nombre)" +
      `&estado=eq.finalizado&finalizado_en=gte.${encodeURIComponent(desde)}`);
  const agradecidos = [];
  for (const t of finalizados) {
    if (yaAvisado.has(`${t.id}:finalizado`)) continue;
    const c = t.clientes;
    if (!c.email || c.recibir_avisos === false || c.activo === false) continue;
    const correo = correoFinalizado({
      cliente: c.nombre, cliente_nombre1: c.nombre1, servicio: t.servicios.nombre, linea: t.servicios.lineas?.nombre ?? "",
      referencia: t.referencia, fecha_vencimiento: t.fecha_vencimiento, establecimiento: t.establecimientos?.nombre,
    }, ajustes);
    if (await enviar({ to: [c.email], ...correo, ...(ajustes.correo_respuesta ? { reply_to: ajustes.correo_respuesta } : {}) }))
      agradecidos.push(t.id);
  }
  console.log(`Correos de "trámite terminado": ${agradecidos.length}.`);
  if (!DRY && agradecidos.length)
    await rest("alertas_enviadas?on_conflict=tramite_id,tipo_alerta", {
      method: "POST",
      headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
      body: JSON.stringify(agradecidos.map((id) => ({ tramite_id: id, tipo_alerta: "finalizado" }))),
    });
}

const nuevos = pendientes.filter((v) => !yaAvisado.has(`${v.tramite_id}:${tipoAlerta(v.semaforo)}`));
console.log(`Pendientes: ${pendientes.length} · Avisos nuevos: ${nuevos.length}`);

if (!nuevos.length) {
  console.log("Nada nuevo que avisar hoy.");
  process.exit(fallos ? 1 : 0);
}

async function enviar(correo) {
  if (DRY) {
    console.log(`\n--- Para: ${correo.to.join(", ")} · Asunto: ${correo.subject}`);
    if (env.DRY_RUN_DIR) {
      const { writeFileSync, mkdirSync } = await import("node:fs");
      mkdirSync(env.DRY_RUN_DIR, { recursive: true });
      const archivo = `${env.DRY_RUN_DIR}/${correo.to[0].replace(/[^\w.@-]/g, "_")}-${Date.now()}.html`;
      writeFileSync(archivo, correo.html);
      console.log(`    (guardado en ${archivo})`);
    }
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


// 1. Agenda para los administradores: a quién llamar y qué más ofrecerle
if (ajustes.avisar_admins) {
  const para = await correosAdmins();

  const ids = [...new Set(nuevos.map((v) => v.cliente_id))];
  const filas = await rest(`v_sugerencias?cliente_id=in.(${ids.join(",")})&order=por_su_negocio.desc,servicio.asc`);
  const sugerencias = {};
  for (const s of filas) (sugerencias[s.cliente_id] ??= []).push(s);

  const idsNuevos = new Set(nuevos.map((v) => v.tramite_id));
  const otros = pendientes.filter((v) => !idsNuevos.has(v.tramite_id));
  const correo = correoAdmin(nuevos, otros, sugerencias, ajustes, env.PANEL_URL);

  if (!para.length) console.error("No hay correos de administradores para la agenda.");
  else if (await enviar({ to: para, ...correo })) console.log(`Agenda enviada a ${para.length} administrador(es).`);
  else fallos++;
}

// 2. Un correo a cada cliente (solo avisos nuevos)
if (ajustes.avisar_clientes) {
  let n = 0;
  for (const v of nuevos) {
    if (!v.email || v.recibir_avisos === false) continue;
    const correo = correoCliente(v, ajustes);
    const ok = await enviar({
      to: [v.email],
      ...correo,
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
