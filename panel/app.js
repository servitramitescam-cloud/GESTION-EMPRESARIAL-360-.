import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
// Los módulos propios se cargan con la misma versión que app.js para no usar copias viejas del navegador.
const VERSION = new URL(import.meta.url).search;
const { SUPABASE_URL, SUPABASE_ANON_KEY, NEGOCIO } = await import("./config.js" + VERSION);
const { htmlCotizacion, calcularTotales, pesos, sumarDias, sumarDiasHabiles, fechaLarga, FUENTES } = await import("./cotizacion-doc.js" + VERSION);

// Si se llega desde el enlace de "olvidé mi contraseña" o de invitación, hay que pedir una clave nueva.
const vieneDeEnlace = /type=(recovery|invite)/.test(location.hash + location.search);
// La sesión vive solo en esta pestaña/navegador abierto: al cerrar el navegador se pierde.
const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  // Clave propia: así una pestaña vieja del panel (versión anterior) no comparte ni cierra esta sesión.
  auth: { storage: window.sessionStorage, storageKey: "crm-gestion360-sesion", persistSession: true, autoRefreshToken: true },
});
// Limpia sesiones viejas que quedaron guardadas de forma permanente antes de este cambio.
for (const k of Object.keys(localStorage)) if (/^sb-.*-auth-token/.test(k)) localStorage.removeItem(k);
const $ = (sel) => document.querySelector(sel);

const ESTADOS = { en_proceso: "En proceso", finalizado: "Finalizado", cancelado: "Cancelado" };
const SEMAFORO = { vencido: "Vencido", por_vencer: "Por vencer", al_dia: "Al día" };

const datos = { clientes: [], lineas: [], servicios: [], tramites: [], vencimientos: [], ajustes: {},
  tiposNegocio: [], sugerencias: [], admins: [], establecimientos: [], cotizaciones: [], cotItems: [], carpetas: [], carpetaItems: [], interesados: [] };

// ---------------------------------------------------------------- utilidades
function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function fecha(iso) {
  if (!iso) return "";
  const [a, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${a}`;
}
// Avisos emergentes con la marca: tipo = "exito" | "info" | "advertencia" | "error".
const ICONOS = { exito: "fa-circle-check", info: "fa-circle-info", advertencia: "fa-triangle-exclamation", error: "fa-circle-xmark" };
const TITULOS = { exito: "Listo", info: "Para tener en cuenta", advertencia: "Atención", error: "No se pudo completar" };
function aviso(texto, tipo = "exito") {
  const cont = $("#avisos");
  const el = document.createElement("div");
  el.className = "toast " + tipo;
  el.setAttribute("role", tipo === "error" ? "alert" : "status");
  el.innerHTML = `<i class="fa-solid ${ICONOS[tipo]}"></i>
    <div><b>${TITULOS[tipo]}</b><p></p></div>
    <button type="button" aria-label="Cerrar"><i class="fa-solid fa-xmark"></i></button>`;
  el.querySelector("p").textContent = texto;
  const cerrar = () => { el.classList.add("saliendo"); setTimeout(() => el.remove(), 250); };
  el.querySelector("button").addEventListener("click", cerrar);
  cont.append(el);
  while (cont.children.length > 4) cont.firstElementChild.remove();
  setTimeout(cerrar, tipo === "error" ? 9000 : tipo === "advertencia" ? 6500 : 4000);
}
// Mensaje fijo dentro de un formulario (ingreso, ventana): tipo = "error" | "info" | "exito".
function estado(sel, texto, tipo = "error") {
  const el = $(sel);
  el.textContent = texto || "";
  el.dataset.tipo = tipo;
}
// Error de validación propio: su texto ya es claro y se muestra tal cual.
// campos: nombres de los campos que hay que marcar en rojo.
class Validacion extends Error {
  constructor(mensaje, campos = []) { super(mensaje); this.campos = [].concat(campos).filter(Boolean); }
}
// Marca un campo en rojo con una explicación corta debajo.
function marcarCampo(el, texto) {
  if (!el) return;
  const caja = el.closest("label") || el.parentElement;
  el.classList.add("campo-error");
  el.setAttribute("aria-invalid", "true");
  caja.querySelector(":scope > .error-campo")?.remove();
  if (texto) {
    const p = document.createElement("span");
    p.className = "error-campo";
    p.innerHTML = `<i class="fa-solid fa-circle-exclamation"></i> `;
    p.append(texto);
    caja.append(p);
  }
}
function limpiarMarcas(form) {
  form.querySelectorAll(".campo-error").forEach((el) => { el.classList.remove("campo-error"); el.removeAttribute("aria-invalid"); });
  form.querySelectorAll(".error-campo").forEach((el) => el.remove());
}
// Explica en palabras simples por qué un campo no es válido.
function motivoCampo(el) {
  const v = el.validity;
  if (v.valueMissing) return el.type === "checkbox" ? "Marque esta casilla." : el.tagName === "SELECT" ? "Elija una opción." : "Este dato es obligatorio.";
  if (v.typeMismatch && el.type === "email") return "Escriba un correo válido, por ejemplo nombre@gmail.com.";
  if (v.typeMismatch && el.type === "url") return "Escriba una dirección web completa, que empiece por https://";
  if (v.rangeUnderflow) return `El valor mínimo es ${el.min}.`;
  if (v.rangeOverflow) return `El valor máximo es ${el.max}.`;
  if (v.stepMismatch || v.badInput) return "Escriba solo números.";
  if (v.tooShort) return `Escriba al menos ${el.minLength} caracteres.`;
  if (v.patternMismatch) return el.title || "El formato no es válido.";
  return "Revise este dato.";
}
function nombreCampo(el) {
  const caja = el.closest("label");
  const t = caja ? [...caja.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(" ").replace(/\s+/g, " ").trim() : "";
  return t || el.placeholder || el.name;
}
// Convierte errores técnicos en mensajes claros.
function mensajeError(err) {
  const m = String(err?.message ?? err ?? "");
  if (err?.code === "23505") return "Ya existe un registro con esos datos. No se permiten duplicados.";
  if (err?.code === "23503") return "No se puede, porque hay otros registros que dependen de este. Márquelo como inactivo.";
  if (err?.code === "23514" || err?.code === "22P02") return "Hay un dato con un formato que no es válido. Revise los campos.";
  if (/permission denied|row-level security|not authorized|42501/i.test(m + (err?.code ?? "")))
    return "No tiene permiso para hacer esto. Cierre sesión y vuelva a entrar.";
  if (/jwt|token.*expired|session/i.test(m)) return "Su sesión venció. Vuelva a entrar.";
  if (/failed to fetch|network|load failed|fetch/i.test(m)) return "No hay conexión con el servidor. Revise su internet e intente de nuevo.";
  if (/rate limit|too many|security purposes/i.test(m)) return "Demasiados intentos seguidos. Espere un minuto e intente de nuevo.";
  if (/password.*(at least|short|weak)/i.test(m)) return "La contraseña es muy corta o muy fácil. Use al menos 8 caracteres.";
  if (/same.*password|different from the old/i.test(m)) return "La contraseña nueva debe ser distinta a la anterior.";
  if (/invalid.*email|email.*invalid/i.test(m)) return "El correo no es válido.";
  if (/already (been )?registered|already exists/i.test(m)) return "Ese correo ya está registrado.";
  return "Ocurrió un problema inesperado. Intente de nuevo y, si sigue pasando, avísele a soporte.";
}
// Confirmación con la marca (reemplaza confirm() del navegador).
function confirmar(texto, { titulo = "¿Está segura?", boton = "Sí, continuar", peligro = false } = {}) {
  return new Promise((ok) => {
    const d = $("#confirmar");
    $("#confirmar-titulo").textContent = titulo;
    $("#confirmar-texto").textContent = texto;
    const si = $("#confirmar-si");
    si.textContent = boton;
    si.className = "btn " + (peligro ? "peligro" : "primario");
    d.dataset.tipo = peligro ? "peligro" : "info";
    const fin = (v) => { d.close(); si.onclick = $("#confirmar-no").onclick = null; ok(v); };
    si.onclick = () => fin(true);
    $("#confirmar-no").onclick = () => fin(false);
    d.oncancel = () => fin(false);
    d.showModal();
  });
}
function normaliza(t) {
  return String(t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}
const texto = (f, k) => (f.get(k) ?? "").trim() || null;
const linea = (id) => datos.lineas.find((l) => l.id === id);
const servicio = (id) => datos.servicios.find((s) => s.id === id);
const tipoNegocio = (id) => datos.tiposNegocio.find((t) => t.id === id);

// Qué más se le puede ofrecer: sugerencias de su tipo de negocio (o generales) de servicios que no tiene.
function sugerenciasPara(c) {
  const tiene = new Set(datos.tramites.filter((t) => t.cliente_id === c.id && t.estado !== "cancelado").map((t) => t.servicio_id));
  const vistas = new Set();
  return datos.sugerencias
    .filter((s) => s.activo && (s.tipo_negocio_id == null || s.tipo_negocio_id === c.tipo_negocio_id))
    .sort((a, b) => (b.tipo_negocio_id != null) - (a.tipo_negocio_id != null))
    .filter((s) => servicio(s.servicio_id)?.activo && !tiene.has(s.servicio_id) && !vistas.has(s.servicio_id) && vistas.add(s.servicio_id));
}
const nombreServicio = (id) => {
  const s = servicio(id);
  return s ? `${linea(s.linea_id)?.nombre ?? ""} · ${s.nombre}` : "";
};
const vigenciaTexto = (m) => (m == null ? "No vence" : m % 12 === 0 ? `${m / 12} año${m > 12 ? "s" : ""}` : `${m} meses`);

function telefonoWa(tel) {
  let d = String(tel ?? "").replace(/\D/g, "");
  if (d.length === 10 && d.startsWith("3")) d = "57" + d; // celular colombiano
  return d.length >= 11 ? d : null;
}
// Reemplaza {cliente}, {servicio}, {linea}, {fecha}, {dias} y {cuando} en un mensaje.
function llenarPlantilla(plantilla, v) {
  const cuando = v.dias_restantes < 0 ? `venció el ${fecha(v.fecha_vencimiento)}`
    : v.dias_restantes === 0 ? "vence hoy"
    : `vence el ${fecha(v.fecha_vencimiento)} (en ${v.dias_restantes} días)`;
  const valores = { cliente: v.cliente, servicio: v.servicio, linea: v.linea,
    fecha: fecha(v.fecha_vencimiento), dias: v.dias_restantes, cuando };
  return plantilla.replace(/\{(\w+)\}/g, (m, k) => (k in valores ? valores[k] : m));
}
function enlaceWhatsApp(v) {
  const num = telefonoWa(v.telefono);
  if (!num) return "";
  const msg = `Hola, ${primerNombre(v.cliente_nombre1 || v.cliente)}. ` + llenarPlantilla(datos.ajustes.mensaje_cliente ||
    `Te escribimos de ${NEGOCIO.nombre}: tu {servicio} ({linea}) {cuando}.`, v);
  return `<a class="btn mini wa" target="_blank" rel="noopener" href="https://wa.me/${num}?text=${encodeURIComponent(msg)}">WhatsApp</a>`;
}

// Supabase devuelve como máximo 1000 filas por consulta: se pide por páginas.
async function todo(consulta) {
  const filas = [];
  for (let desde = 0; ; desde += 1000) {
    const { data, error } = await consulta().range(desde, desde + 999);
    if (error) throw error;
    filas.push(...data);
    if (data.length < 1000) return filas;
  }
}

// ---------------------------------------------------------------- sesión
async function iniciar() {
  if (SUPABASE_URL.includes("SU-PROYECTO")) {
    $("#vista-login").hidden = false;
    estado("#login-error", "El panel aún no está conectado a la base de datos. Falta configurar panel/config.js.");
    return;
  }
  const { data: { session } } = await sb.auth.getSession();
  mostrar(session);
  // Supabase recomienda no llamar a la base dentro de este aviso: se difiere un instante.
  sb.auth.onAuthStateChange((evento, s) => {
    if (evento === "SIGNED_IN") ultimoUso = Date.now();
    setTimeout(() => mostrar(s), 0);
  });
}

let sesionActual; // undefined al inicio, para que también se pinte la pantalla de ingreso sin sesión
async function mostrar(session) {
  const email = session?.user?.email ?? null;
  if (email === sesionActual) return;
  sesionActual = email;
  if (session) {
    // Solo administradores: si el correo no está en la tabla, se cierra la sesión.
    const { data: esAdmin, error } = await sb.rpc("es_admin");
    if (error || !esAdmin) {
      await sb.auth.signOut({ scope: "local" });
      $("#vista-app").hidden = true;
      $("#vista-login").hidden = false;
      estado("#login-error", "Este correo no está registrado como administrador.");
      return;
    }
  }
  $("#vista-login").hidden = !!session;
  $("#vista-app").hidden = !session;
  if (session) {
    $("#usuario-email").textContent = email;
    $("#usuario-inicial").textContent = (email || "?").charAt(0).toUpperCase();
    if (vieneDeEnlace) {
      $("#vista-app").hidden = true;
      $("#vista-login").hidden = false;
      $("#form-login").hidden = true;
      $("#form-clave").hidden = false;
      return;
    }
    await recargar();
  }
}

$("#btn-olvide").addEventListener("click", async () => {
  const email = $("#form-login").email.value.trim();
  if (!email) return estado("#login-error", "Escriba su correo y vuelva a pulsar «Olvidé mi contraseña».", "info");
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
  if (error) console.error(error);
  estado("#login-error", error
    ? mensajeError(error)
    : "Si el correo es de un administrador, le llegará un enlace para crear una contraseña nueva.", error ? "error" : "exito");
});

$("#form-clave").addEventListener("submit", async (e) => {
  e.preventDefault();
  const { error } = await sb.auth.updateUser({ password: e.target.clave.value });
  if (error) return (console.error(error), estado("#clave-error", mensajeError(error)));
  history.replaceState(null, "", location.pathname);
  location.reload();
});

$("#form-login").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  estado("#login-error", "");
  const boton = e.target.querySelector("[type=submit]");
  boton.disabled = true;
  const { error } = await sb.auth.signInWithPassword({ email: f.get("email"), password: f.get("password") });
  boton.disabled = false;
  if (error) estado("#login-error", /invalid login|credentials/i.test(error.message)
    ? "El correo o la contraseña no son correctos." : mensajeError(error));
});
$("#btn-salir").addEventListener("click", () => sb.auth.signOut({ scope: "local" }));

// Cierre automático por inactividad (minutos configurables en Ajustes → Seguridad).
var ultimoUso = Date.now();
for (const ev of ["mousemove", "mousedown", "keydown", "scroll", "touchstart"])
  document.addEventListener(ev, () => (ultimoUso = Date.now()), { passive: true });
setInterval(async () => {
  if (!sesionActual || document.visibilityState !== "visible") return;
  const minutos = Number(datos.ajustes.minutos_inactividad) || 15;
  if (Date.now() - ultimoUso < minutos * 60000) return;
  await sb.auth.signOut({ scope: "local" });
  estado("#login-error", `Por seguridad cerramos la sesión tras ${minutos} minutos sin uso. Vuelva a entrar.`, "info");
}, 30000);
document.addEventListener("visibilitychange", () => {
  // Al volver a la pestaña se revisa enseguida, sin esperar al siguiente ciclo.
  if (document.visibilityState === "visible" && sesionActual &&
    Date.now() - ultimoUso >= (Number(datos.ajustes.minutos_inactividad) || 15) * 60000) {
    sb.auth.signOut({ scope: "local" });
    estado("#login-error", "Por seguridad cerramos la sesión por inactividad. Vuelva a entrar.", "info");
  }
});

// ---------------------------------------------------------------- datos
async function recargar() {
  try {
    const [clientes, lineas, servicios, tramites, vencimientos, tiposNegocio, sugerencias, admins, establecimientos,
      cotizaciones, cotItems, carpetas, carpetaItems, interesados] = await Promise.all([
      todo(() => sb.from("clientes").select("*").order("nombre")),
      todo(() => sb.from("lineas").select("*").order("orden").order("nombre")),
      todo(() => sb.from("servicios").select("*").order("nombre")),
      todo(() => sb.from("tramites").select("*").order("creado_en", { ascending: false })),
      todo(() => sb.from("v_vencimientos").select("*").order("fecha_vencimiento")),
      todo(() => sb.from("tipos_negocio").select("*").order("nombre")),
      todo(() => sb.from("sugerencias").select("*").order("id")),
      todo(() => sb.from("administradores").select("*").order("email")),
      todo(() => sb.from("establecimientos").select("*").order("nombre")),
      todo(() => sb.from("cotizaciones").select("*").order("consecutivo", { ascending: false })),
      todo(() => sb.from("cotizacion_items").select("*").order("orden")),
      todo(() => sb.from("carpetas").select("*").order("nombre")),
      todo(() => sb.from("carpeta_items").select("*").order("orden")),
      // Si la tabla aún no existe en la base, el resto del panel sigue funcionando.
      todo(() => sb.from("interesados").select("*").order("creado_en", { ascending: false }))
        .catch((err) => { if (err.code === "PGRST205" || err.code === "42P01") return []; throw err; }),
    ]);
    const { data: ajustes, error } = await sb.from("ajustes").select("*").eq("id", 1).maybeSingle();
    if (error) throw error;
    Object.assign(datos, { clientes, lineas, servicios, tramites, vencimientos, ajustes: ajustes ?? {},
      tiposNegocio, sugerencias, admins, establecimientos, cotizaciones, cotItems, carpetas, carpetaItems, interesados });
  } catch (err) {
    console.error(err);
    const { data: { session } } = await sb.auth.getSession();
    if (!session || /permission denied/i.test(err.message)) {
      sesionActual = undefined;
      $("#vista-app").hidden = true;
      $("#vista-login").hidden = false;
      estado("#login-error", "Su sesión se cerró. Vuelva a entrar.", "info");
      return;
    }
    aviso("No pudimos cargar la información. " + mensajeError(err), "error");
  }
  pintarResumen();
  pintarInteresados();
  pintarClientes();
  pintarTramites();
  pintarCotizaciones();
  pintarCatalogo();
  pintarCarpetas();
  pintarVentas();
  pintarAjustes();
  pintarAdmins();
}

// ---------------------------------------------------------------- pestañas
document.querySelectorAll(".pestana").forEach((b) => b.addEventListener("click", () => {
  document.querySelectorAll(".pestana").forEach((x) => x.classList.toggle("activa", x === b));
  $("#titulo-vista").textContent = b.dataset.titulo || b.textContent.trim();
  $("#sub-vista").textContent = b.dataset.sub || "";
  document.querySelectorAll(".vista").forEach((v) => (v.hidden = v.id !== "vista-" + b.dataset.vista));
}));

// ---------------------------------------------------------------- vencimientos
function vencimientosFiltrados() {
  const f = $("#filtro-semaforo").value;
  return datos.vencimientos.filter((v) =>
    !f ? true : f === "alerta" ? v.semaforo !== "al_dia" : v.semaforo === f);
}

function pintarResumen() {
  const cuenta = (s) => datos.vencimientos.filter((v) => v.semaforo === s).length;
  $("#kpi-vencidos").textContent = cuenta("vencido");
  $("#kpi-proximos").textContent = cuenta("por_vencer");
  $("#kpi-aldia").textContent = cuenta("al_dia");

  const filas = vencimientosFiltrados();
  $("#tabla-vencimientos").innerHTML = `
    <thead><tr><th>Estado</th><th>Vence</th><th>Días</th><th>Cliente</th><th>Servicio</th><th>Teléfono</th><th></th></tr></thead>
    <tbody>${filas.length ? filas.map((v) => `
      <tr>
        <td><span class="chip ${v.semaforo}">${SEMAFORO[v.semaforo]}</span></td>
        <td>${fecha(v.fecha_vencimiento)}</td>
        <td>${v.dias_restantes}</td>
        <td>${esc(v.cliente)}${v.establecimiento ? `<br><small class="sutil">${esc(v.establecimiento)}</small>` : ""}</td>
        <td>${esc(v.servicio)}<br><small class="sutil">${esc(v.linea)}${v.referencia ? " · " + esc(v.referencia) : ""}</small></td>
        <td>${esc(v.telefono)}</td>
        <td><div class="acciones-fila">
          ${enlaceWhatsApp(v)}
          <button class="btn mini" data-ver="${v.tramite_id}">Ver</button>
          <button class="btn mini" data-renovar="${v.tramite_id}">Renovar</button>
        </div></td>
      </tr>`).join("") : `<tr><td colspan="7" class="vacio">No hay trámites en este filtro.</td></tr>`}
    </tbody>`;
}
$("#filtro-semaforo").addEventListener("change", pintarResumen);

$("#btn-csv").addEventListener("click", () => {
  const cab = ["Estado", "Vence", "Días", "Cliente", "Línea", "Servicio", "Referencia", "Teléfono", "Correo"];
  const csv = [cab, ...vencimientosFiltrados().map((v) => [
    SEMAFORO[v.semaforo], fecha(v.fecha_vencimiento), v.dias_restantes, v.cliente,
    v.linea, v.servicio, v.referencia, v.telefono, v.email,
  ])].map((f) => f.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(";")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
  a.download = `vencimientos-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
});

// ---------------------------------------------------------------- interesados (formulario /local/ de la web)
const EST_INTERESADO = { nuevo: "Nuevo", contactado: "Contactado", cliente: "Ya es cliente", descartado: "Descartado" };
const MATRICULA_TXT = { antes: "Renovó hace más tiempo", no: "Sin Cámara de Comercio", no_se: "Cámara: no sabe" };
const BOMBEROS_TXT = { vigente: "Bomberos al día", vencido: "Bomberos de hace más de un año", no: "Sin Bomberos", no_se: "Bomberos: no sabe" };
// Qué le puede faltar según sus respuestas. Es una guía para la conversación, no un concepto definitivo.
function leFalta(i) {
  const ano = Number(hoyBogota().slice(0, 4));
  const f = [];
  if (i.matricula === "no") f.push("Matrícula mercantil");
  else if (i.matricula === "no_se") f.push("Revisar la matrícula mercantil");
  else if (i.matricula === "antes" || Number(i.matricula) < ano) f.push("Renovación de matrícula");
  if (i.musica) f.push("SAYCO y ACINPRO (confirmar si ya paga)");
  if (i.comida) f.push("Concepto sanitario (confirmar si lo tiene)");
  if (i.bomberos !== "vigente") f.push(i.bomberos === "no_se" ? "Revisar Bomberos" : "Bomberos");
  return f;
}
function pintarInteresados() {
  const nuevos = datos.interesados.filter((i) => i.estado === "nuevo").length;
  $("#nuevos-interesados").hidden = !nuevos;
  $("#nuevos-interesados").textContent = nuevos;
  const q = normaliza($("#buscar-interesado").value);
  const est = $("#filtro-interesado").value;
  const filas = datos.interesados.filter((i) =>
    (!est || (est === "abiertos" ? i.estado === "nuevo" || i.estado === "contactado" : i.estado === est)) &&
    (!q || normaliza([i.nombre, i.telefono, i.negocio, i.barrio, i.origen].join(" ")).includes(q)));
  $("#tabla-interesados").innerHTML = `
    <thead><tr><th>Llegó</th><th>Persona</th><th>Negocio</th><th>Respondió</th><th>Puede faltarle</th><th>Estado</th><th></th></tr></thead>
    <tbody>${filas.length ? filas.map((i) => `
      <tr>
        <td>${new Date(i.creado_en).toLocaleString("es-CO", { timeZone: "America/Bogota", day: "2-digit", month: "2-digit", hour: "numeric", minute: "2-digit" })}
          <small class="sutil">${i.origen ? "Por " + esc(i.origen) : "Sin origen"}</small></td>
        <td>${esc(i.nombre)}<small class="sutil">${esc(i.telefono)}</small></td>
        <td>${esc(i.negocio)}<small class="sutil">${esc(i.barrio)}</small></td>
        <td><small>${esc(MATRICULA_TXT[i.matricula] ?? "Renovó en " + i.matricula)}<br>${i.musica ? "Pone música o TV" : "Sin música ni TV"}<br>${i.comida ? "Vende comida o bebidas" : "No vende comida"}<br>${BOMBEROS_TXT[i.bomberos]}</small></td>
        <td>${leFalta(i).map((x) => `<small>• ${esc(x)}</small>`).join("") || "<small>Nada a primera vista</small>"}</td>
        <td><select class="mini" data-estado-interesado="${i.id}" aria-label="Estado de ${esc(i.nombre)}">${Object.entries(EST_INTERESADO).map(([k, t]) =>
          `<option value="${k}" ${i.estado === k ? "selected" : ""}>${t}</option>`).join("")}</select></td>
        <td><div class="acciones-fila">
          <a class="btn mini wa" target="_blank" rel="noopener" href="https://wa.me/57${esc(i.telefono)}?text=${encodeURIComponent(
            `Hola, ${primerNombre(i.nombre)}. Te escribimos de ${NEGOCIO.nombre}. Ya revisamos las respuestas de tu local y te contamos qué le falta.`)}">WhatsApp</a>
          ${i.estado === "cliente" ? "" : `<button class="btn mini" data-interesado-cliente="${i.id}">Pasar a clientes</button>`}
          <button class="btn mini" data-borrar-interesado="${i.id}">Borrar</button>
        </div></td>
      </tr>`).join("") : `<tr><td colspan="7" class="vacio">No hay interesados en este filtro.</td></tr>`}
    </tbody>`;
}
$("#buscar-interesado").addEventListener("input", pintarInteresados);
$("#filtro-interesado").addEventListener("change", pintarInteresados);
$("#tabla-interesados").addEventListener("change", async (e) => {
  const id = Number(e.target.dataset.estadoInteresado);
  if (!id) return;
  const { error } = await sb.from("interesados").update({ estado: e.target.value }).eq("id", id);
  if (error) { console.error(error); aviso(mensajeError(error), "error"); }
  else aviso("Estado actualizado");
  await recargar();
});
async function borrarInteresado(i) {
  if (!await confirmar(`Se borrarán los datos de ${i.nombre}. No se pueden recuperar.`, { titulo: "¿Borrar esta persona?", boton: "Sí, borrar", peligro: true })) return;
  const { error } = await sb.from("interesados").delete().eq("id", i.id);
  if (error) { console.error(error); return aviso(mensajeError(error), "error"); }
  aviso("Datos borrados");
  await recargar();
}
// Abre "Nuevo cliente" con lo que ya respondió; al guardar, queda marcado como cliente.
function interesadoACliente(i) {
  const p = i.nombre.trim().split(/\s+/);
  formCliente({
    interesado_id: i.id, telefono: i.telefono,
    nombre1: p[0], nombre2: p.length > 3 ? p[1] : "", apellido1: p.length > 3 ? p[2] : p[1], apellido2: p.length > 3 ? p[3] : p[2],
    tipo_negocio_id: datos.tiposNegocio.find((t) => t.nombre === i.negocio)?.id,
    notas: `Llegó por el formulario de la web. Negocio: ${i.negocio}, barrio ${i.barrio}.`,
  });
}

// ---------------------------------------------------------------- clientes
function pintarClientes() {
  const q = normaliza($("#buscar-cliente").value);
  const filas = datos.clientes.filter((c) => !q ||
    normaliza([c.nombre, c.nombre1, c.nombre2, c.apellido1, c.apellido2, c.documento, c.telefono, c.email].join(" ")).includes(q));
  const nTram = (id) => datos.tramites.filter((t) => t.cliente_id === id).length;
  $("#tabla-clientes").innerHTML = `
    <thead><tr><th>Cliente</th><th>Negocio</th><th>Documento</th><th>Teléfono</th><th>Correo</th><th>Ubicación</th><th>Establec.</th><th>Trámites</th><th></th></tr></thead>
    <tbody>${filas.length ? filas.map((c) => `
      <tr class="${c.activo ? "" : "inactivo"}">
        <td>${esc(c.nombre)}${c.razon_social && c.nombre1 ? `<small class="sutil">${esc([c.nombre1, c.nombre2, c.apellido1, c.apellido2].filter(Boolean).join(" "))}</small>` : ""}</td>
        <td>${esc(tipoNegocio(c.tipo_negocio_id)?.nombre)}</td>
        <td>${esc(c.tipo_documento)} ${esc(c.documento)}</td>
        <td>${esc(c.telefono)}</td>
        <td>${esc(c.email)}</td>
        <td>${esc([c.direccion, c.ciudad].filter(Boolean).join(", "))}</td>
        <td>${datos.establecimientos.filter((e) => e.cliente_id === c.id).length}</td>
        <td>${nTram(c.id)}</td>
        <td><div class="acciones-fila">
          <button class="btn mini" data-editar-cliente="${c.id}">Editar</button>
          <button class="btn mini" data-tramite-para="${c.id}">+ Trámite</button>
          <button class="btn mini" data-cot-para="${c.id}">Cotizar</button>
        </div></td>
      </tr>`).join("") : `<tr><td colspan="9" class="vacio">Aún no hay clientes.</td></tr>`}
    </tbody>`;
}
$("#buscar-cliente").addEventListener("input", pintarClientes);
$("#btn-nuevo-cliente").addEventListener("click", () => formCliente());

// ---------------------------------------------------------------- dirección normalizada
const TIPOS_VIA = ["Calle", "Carrera", "Avenida Calle", "Avenida Carrera", "Avenida", "Diagonal", "Transversal",
  "Autopista", "Circular", "Kilómetro"];
const LETRAS = ["", ..."ABCDEFGHIJ"];
const BIS = ["", "Bis", ...["A", "B", "C", "D"].map((l) => "Bis " + l)];
const CUADRANTES = ["", "Sur", "Este"];
const COMPLEMENTOS = ["", "Local", "Oficina", "Apartamento", "Casa", "Bodega", "Interior", "Torre", "Bloque", "Piso",
  "Manzana", "Lote", "Consultorio"];
const CIUDADES = {
  "Bogotá y Cundinamarca": ["Bogotá D.C.", "Cajicá", "Chía", "Cota", "Facatativá", "Funza", "Fusagasugá", "Gachancipá",
    "Girardot", "La Calera", "Madrid", "Mosquera", "Sibaté", "Soacha", "Sopó", "Tabio", "Tenjo", "Tocancipá", "Zipaquirá"],
  "Otras ciudades": ["Arauca", "Armenia", "Barranquilla", "Bello", "Bucaramanga", "Cali", "Cartagena", "Cúcuta",
    "Envigado", "Florencia", "Floridablanca", "Ibagué", "Inírida", "Itagüí", "Leticia", "Manizales", "Medellín", "Mitú",
    "Mocoa", "Montería", "Neiva", "Palmira", "Pasto", "Pereira", "Popayán", "Puerto Carreño", "Quibdó", "Riohacha",
    "San Andrés", "San José del Guaviare", "Santa Marta", "Sincelejo", "Soledad", "Tunja", "Valledupar",
    "Villavicencio", "Yopal"],
};
const opciones = (lista, actual, vacio = "—") =>
  lista.map((v) => `<option value="${esc(v)}" ${normaliza(v) === normaliza(actual ?? "") ? "selected" : ""}>${v ? esc(v) : vacio}</option>`).join("");

// Dígito de verificación del NIT (algoritmo de la DIAN).
function digitoVerificacion(nit) {
  const pesos = [3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71];
  const d = soloDigitos(nit).split("").reverse();
  const suma = d.reduce((acc, n, i) => acc + Number(n) * pesos[i], 0) % 11;
  return suma > 1 ? 11 - suma : suma;
}
const numeroDocumento = (doc) => String(doc ?? "").split("-")[0].toUpperCase();
function celularNormalizado(t) {
  let n = soloDigitos(t);
  if (n.length === 12 && n.startsWith("57")) n = n.slice(2);
  return n;
}

// Campos de dirección con listas (se usan en clientes y establecimientos).
function htmlDireccion(p = {}, ciudad, anterior) {
  const ciudadActual = !ciudad || normaliza(ciudad) === "bogota" ? "Bogotá D.C." : ciudad;
  return `<fieldset class="ancho direccion">
    <legend>Dirección</legend>
    ${anterior ? `<p class="sutil">Dirección anterior: ${esc(anterior)}. Vuelva a ingresarla con las listas.</p>` : ""}
    <div class="dir-fila">
      <label>Tipo de vía<select name="tipo_via">${opciones(["", ...TIPOS_VIA], p.tipo_via, "Elegir…")}</select></label>
      <label>Número<input name="numero" inputmode="numeric" maxlength="3" value="${esc(p.numero)}"></label>
      <label>Letra<select name="letra">${opciones(LETRAS, p.letra)}</select></label>
      <label>Bis<select name="bis">${opciones(BIS, p.bis)}</select></label>
      <label>Sur / Este<select name="cuadrante">${opciones(CUADRANTES, p.cuadrante)}</select></label>
    </div>
    <div class="dir-fila">
      <label># Número<input name="cruce" inputmode="numeric" maxlength="3" value="${esc(p.cruce)}"></label>
      <label>Letra<select name="letra_cruce">${opciones(LETRAS, p.letra_cruce)}</select></label>
      <label>Placa <small class="sutil">(opcional)</small><input name="placa" maxlength="4" value="${esc(p.placa)}"></label>
      <label>Sur / Este<select name="cuadrante_cruce">${opciones(CUADRANTES, p.cuadrante_cruce)}</select></label>
    </div>
    <div class="dir-fila">
      <label>Complemento<select name="complemento">${opciones(COMPLEMENTOS, p.complemento)}</select></label>
      <label>Número o nombre<input name="complemento_valor" value="${esc(p.complemento_valor)}"></label>
      <label>Ciudad<select name="ciudad">${Object.entries(CIUDADES).map(([g, l]) =>
        `<optgroup label="${esc(g)}">${opciones(l, ciudadActual)}</optgroup>`).join("")}</select></label>
    </div>
    <p class="sutil">Quedará así: <b id="dir-vista" class="mayus">${esc(armarDireccion(p) ?? "—")}</b></p>
  </fieldset>`;
}
function activarVistaDireccion() {
  const form = $("#modal-form");
  const vista = () => ($("#dir-vista").textContent = armarDireccion(partesDireccion(new FormData(form))) ?? "—");
  form.querySelector(".direccion").addEventListener("input", vista);
  form.querySelector(".direccion").addEventListener("change", vista);
}
function leerDireccion(f) {
  const partes = partesDireccion(f);
  const direccion = armarDireccion(partes);
  if (partes && !direccion) throw new Validacion("Para la dirección elija al menos el tipo de vía y escriba su número. Lo demás es opcional.", [!partes.tipo_via && "tipo_via", !partes.numero && "numero"]);
  return { direccion: direccion?.toUpperCase() ?? null, direccion_partes: partes, ciudad: (f.get("ciudad") || "").toUpperCase() || null };
}

function armarDireccion(p) {
  // Solo el tipo de vía y su número son obligatorios; lo demás se agrega si está.
  if (!p?.tipo_via || !p.numero) return null;
  const via = [p.tipo_via, p.numero + (p.letra || ""), p.bis, p.cuadrante].filter(Boolean).join(" ");
  const cruce = p.cruce
    ? ` # ${p.cruce}${p.letra_cruce || ""}${p.placa ? "-" + p.placa : ""}${p.cuadrante_cruce ? " " + p.cuadrante_cruce : ""}`
    : "";
  const comp = p.complemento && p.complemento_valor ? `, ${p.complemento} ${p.complemento_valor}` : "";
  return `${via}${cruce}${comp}`;
}
function partesDireccion(f) {
  const v = (k) => (f.get(k) ?? "").toString().trim().toUpperCase();
  const p = {
    tipo_via: f.get("tipo_via") || "", numero: v("numero").replace(/\D/g, ""), letra: f.get("letra") || "",
    bis: f.get("bis") || "", cuadrante: f.get("cuadrante") || "", cruce: v("cruce").replace(/\D/g, ""),
    letra_cruce: f.get("letra_cruce") || "", placa: v("placa").replace(/[^0-9A-Z]/g, ""),
    cuadrante_cruce: f.get("cuadrante_cruce") || "", complemento: f.get("complemento") || "",
    complemento_valor: f.get("complemento") ? v("complemento_valor").replace(/\s+/g, " ") : "",
  };
  return p.tipo_via || p.numero || p.cruce || p.placa ? p : null;
}
const soloDigitos = (t) => String(t ?? "").replace(/\D/g, "");

function formCliente(c = {}) {
  const docs = [["CC", "CC"], ["NIT", "NIT"], ["CE", "CE"], ["PPT", "PPT"], ["PAS", "Pasaporte"], ["OTRO", "Otro"]];
  const [numDoc, dvDoc] = String(c.documento ?? "").split("-");
  const ests = c.id ? datos.establecimientos.filter((e) => e.cliente_id === c.id) : [];
  abrirModal(c.id ? "Editar cliente" : "Nuevo cliente", `
    <div class="rejilla">
      <h3 class="seccion ancho">Datos del cliente</h3>
      <label class="ancho">Tipo de negocio<select name="tipo_negocio_id"><option value="">Sin definir</option>${datos.tiposNegocio
        .filter((t) => t.activo || t.id === c.tipo_negocio_id).map((t) =>
        `<option value="${t.id}" ${t.id === c.tipo_negocio_id ? "selected" : ""}>${esc(t.nombre)}</option>`).join("")}</select></label>
      <label>Tipo de documento<select name="tipo_documento">${docs.map(([k, t]) =>
        `<option value="${k}" ${(c.tipo_documento ?? "CC") === k ? "selected" : ""}>${t}</option>`).join("")}</select></label>
      <div class="doc-fila">
        <label>Número de documento<input name="documento" inputmode="numeric" placeholder="Sin puntos ni espacios" value="${esc(numDoc)}"></label>
        <label class="dv" ${(c.tipo_documento ?? "CC") === "NIT" ? "" : "hidden"}>DV<input name="dv" inputmode="numeric" maxlength="1" value="${esc(dvDoc)}"></label>
      </div>
      ${c.id && !c.nombre1 && !c.apellido1 && !c.razon_social ? `<p class="ancho nota-anterior">Nombre registrado antes: <b>${esc(c.nombre)}</b>. Repártalo en los campos de abajo.</p>` : ""}
      <label class="ancho" data-razon><span>Razón social <b class="req-nit">*</b></span><input name="razon_social" class="mayus" placeholder="Solo empresas (NIT). Ej.: PANADERÍA EL SOL S.A.S." value="${esc(c.razon_social)}"></label>
      <p class="ancho sutil etiqueta-persona" style="margin:0 0 -8px"><b>Nombre de la persona</b> <span class="solo-nit">(contacto o representante legal)</span></p>
      <label><span>Primer nombre <b class="req-persona">*</b></span><input name="nombre1" class="mayus" autocomplete="off" value="${esc(c.nombre1)}"></label>
      <label>Segundo nombre<input name="nombre2" class="mayus" autocomplete="off" value="${esc(c.nombre2)}"></label>
      <label><span>Primer apellido <b class="req-persona">*</b></span><input name="apellido1" class="mayus" autocomplete="off" value="${esc(c.apellido1)}"></label>
      <label>Segundo apellido<input name="apellido2" class="mayus" autocomplete="off" value="${esc(c.apellido2)}"></label>
      <h3 class="seccion ancho">Contacto</h3>
      <label>Celular / WhatsApp<input name="telefono" inputmode="tel" placeholder="10 dígitos, ej. 3001234567" value="${esc(c.telefono)}"></label>
      <label>Correo<input name="email" type="email" value="${esc(c.email)}"></label>
      ${htmlDireccion(c.direccion_partes ?? {}, c.ciudad, c.direccion && !c.direccion_partes ? c.direccion : null)}
      ${c.id ? `<div class="ancho establecimientos">
        <div class="est-cab"><b>Establecimientos <span class="contador">${ests.length}</span></b>
        <button type="button" class="btn mini" data-nuevo-est="${c.id}">+ Establecimiento</button></div>
        ${ests.length ? `<ul>${ests.map((e) => `<li><span><b>${esc(e.nombre)}</b>${e.direccion ? `<small>${esc(e.direccion)}</small>` : ""}${e.activo ? "" : " <em>(inactivo)</em>"}</span>
          <button type="button" class="btn mini" data-editar-est="${e.id}">Editar</button></li>`).join("")}</ul>` : `<p class="sutil">Sin establecimientos registrados.</p>`}
      </div>` : `<p class="ancho sutil">Después de guardar el cliente podrá agregarle sus establecimientos.</p>`}
      <h3 class="seccion ancho">Otros datos</h3>
      <label class="ancho">Notas<textarea name="notas">${esc(c.notas)}</textarea></label>
      <label class="check ancho"><input type="checkbox" name="recibir_avisos" ${c.recibir_avisos === false ? "" : "checked"}> Acepta recibir avisos de vencimiento por correo</label>
      <label class="check ancho"><input type="checkbox" name="activo" ${c.activo === false ? "" : "checked"}> Cliente activo</label>
      ${c.id ? ((sug) => sug.length ? `<div class="ancho oferta"><b>💡 Puede ofrecerle:</b><ul>${sug.slice(0, 5).map((s) =>
        `<li><b>${esc(servicio(s.servicio_id)?.nombre)}</b>${s.argumento ? " — " + esc(s.argumento) : ""}</li>`).join("")}</ul></div>` : "")(sugerenciasPara(c)) : ""}
    </div>`,
  async (f) => {
    const tipo = f.get("tipo_documento");
    let documento = null;
    const crudo = (f.get("documento") ?? "").toString().trim();
    if (crudo) {
      if (tipo === "PAS" || tipo === "OTRO") documento = crudo.toUpperCase().replace(/[\s.,-]/g, "");
      else {
        const num = soloDigitos(crudo.split("-")[0]);
        if (!num) throw new Validacion("El número de documento solo debe tener dígitos.", "documento");
        documento = num;
        if (tipo === "NIT") {
          const dv = soloDigitos(f.get("dv"));
          if (dv === "") throw new Validacion("Escriba el dígito de verificación (DV) del NIT.", "dv");
          if (Number(dv) !== digitoVerificacion(num))
            throw new Validacion(`El dígito de verificación no corresponde al NIT ${num} (debería ser ${digitoVerificacion(num)}).`, "dv");
          documento = `${num}-${dv}`;
        }
      }
    }
    const telefono = celularNormalizado(f.get("telefono"));
    if (telefono && telefono.length !== 10) throw new Validacion("El celular debe tener 10 dígitos, por ejemplo 3001234567.", "telefono");
    const parte = (k) => (texto(f, k) ?? "").replace(/\s+/g, " ").toUpperCase() || null;
    const partes = { nombre1: parte("nombre1"), nombre2: parte("nombre2"), apellido1: parte("apellido1"),
      apellido2: parte("apellido2"), razon_social: parte("razon_social") };
    if (tipo === "NIT" && !partes.razon_social) throw new Validacion("Escriba la razón social de la empresa.", "razon_social");
    if (tipo !== "NIT" && (!partes.nombre1 || !partes.apellido1)) throw new Validacion("Escriba al menos el primer nombre y el primer apellido.", [!partes.nombre1 && "nombre1", !partes.apellido1 && "apellido1"]);
    if ((partes.nombre1 && !partes.apellido1) || (!partes.nombre1 && partes.apellido1))
      throw new Validacion("Escriba el primer nombre y el primer apellido de la persona (o deje ambos vacíos).", [!partes.nombre1 && "nombre1", !partes.apellido1 && "apellido1"]);
    const fila = {
      ...partes,
      nombre: partes.razon_social ?? [partes.nombre1, partes.nombre2, partes.apellido1, partes.apellido2].filter(Boolean).join(" "),
      tipo_documento: tipo, documento,
      telefono: telefono || null, email: texto(f, "email")?.toLowerCase() ?? null,
      ...leerDireccion(f),
      notas: texto(f, "notas"), activo: f.get("activo") === "on",
      recibir_avisos: f.get("recibir_avisos") === "on",
      tipo_negocio_id: f.get("tipo_negocio_id") ? Number(f.get("tipo_negocio_id")) : null,
    };
    // Duplicados: un mismo número de cédula/NIT no se puede repetir (sin importar el tipo).
    if (documento) {
      const igual = datos.clientes.find((x) => x.id !== c.id && numeroDocumento(x.documento) === numeroDocumento(documento));
      if (igual) {
        const n = datos.establecimientos.filter((e) => e.cliente_id === igual.id).length;
        throw new Validacion(`Ese documento ya es de ${igual.nombre} (${n} establecimiento${n === 1 ? "" : "s"}). Si es otro local, agréguelo como establecimiento de ese cliente.`, "documento");
      }
    }
    const { error } = c.id
      ? await sb.from("clientes").update(fila).eq("id", c.id)
      : await sb.from("clientes").insert(fila);
    if (error) throw error;
    if (c.interesado_id) {
      const { error: e2 } = await sb.from("interesados").update({ estado: "cliente" }).eq("id", c.interesado_id);
      if (e2) console.error(e2); // el cliente ya quedó guardado; el estado se puede cambiar a mano
    }
    aviso("Cliente guardado");
  });
  activarVistaDireccion();
  const form = $("#modal-form");
  const porTipo = () => {
    const nit = form.tipo_documento.value === "NIT";
    form.querySelector(".dv").hidden = !nit;
    form.classList.toggle("es-nit", nit);
  };
  form.tipo_documento.addEventListener("change", porTipo);
  porTipo();
}

function formEstablecimiento(e) {
  const cli = datos.clientes.find((c) => c.id === e.cliente_id);
  abrirModal(e.id ? "Editar establecimiento" : "Nuevo establecimiento", `
    <div class="rejilla">
      <p class="ancho sutil">Cliente: <b>${esc(cli?.nombre)}</b></p>
      <label class="ancho">Nombre del establecimiento *<input name="nombre" required class="mayus" placeholder="Ej.: SEDE CENTRO" value="${esc(e.nombre)}"></label>
      ${htmlDireccion(e.direccion_partes ?? {}, e.ciudad, e.direccion && !e.direccion_partes ? e.direccion : null)}
      <label class="check ancho"><input type="checkbox" name="activo" ${e.activo === false ? "" : "checked"}> Establecimiento activo</label>
    </div>`,
  async (f) => {
    const fila = { cliente_id: e.cliente_id, nombre: (texto(f, "nombre") ?? "").replace(/\s+/g, " ").toUpperCase(),
      ...leerDireccion(f), activo: f.get("activo") === "on" };
    const { error } = e.id
      ? await sb.from("establecimientos").update(fila).eq("id", e.id)
      : await sb.from("establecimientos").insert(fila);
    if (error) throw error;
    aviso("Establecimiento guardado");
  });
  activarVistaDireccion();
}

// ---------------------------------------------------------------- trámites
function pintarTramites() {
  const q = normaliza($("#buscar-tramite").value);
  const est = $("#filtro-estado").value;
  const cli = (id) => datos.clientes.find((c) => c.id === id)?.nombre ?? "";
  const filas = datos.tramites.filter((t) => (!est || t.estado === est) && (!q ||
    normaliza([cli(t.cliente_id), nombreServicio(t.servicio_id), t.referencia].join(" ")).includes(q)));
  $("#tabla-tramites").innerHTML = `
    <thead><tr><th>Cliente</th><th>Servicio</th><th>Estado</th><th>Expedición</th><th>Vence</th><th></th></tr></thead>
    <tbody>${filas.length ? filas.map((t) => `
      <tr>
        <td>${esc(cli(t.cliente_id))}</td>
        <td>${esc(nombreServicio(t.servicio_id))}${t.referencia ? `<br><small class="sutil">${esc(t.referencia)}</small>` : ""}
          ${t.renovado_por ? ` <span class="chip estado">Renovado</span>` : ""}</td>
        <td><span class="chip estado">${ESTADOS[t.estado]}</span></td>
        <td>${fecha(t.fecha_expedicion)}</td>
        <td>${fecha(t.fecha_vencimiento)}</td>
        <td><button class="btn mini" data-ver="${t.id}">Ver</button></td>
      </tr>`).join("") : `<tr><td colspan="6" class="vacio">Aún no hay trámites.</td></tr>`}
    </tbody>`;
}
$("#buscar-tramite").addEventListener("input", pintarTramites);
$("#filtro-estado").addEventListener("change", pintarTramites);
$("#btn-nuevo-tramite").addEventListener("click", () => formTramite());

// Lista de servicios agrupada por línea
function opcionesServicio(seleccionado) {
  return datos.lineas.map((l) => {
    const ops = datos.servicios.filter((s) => s.linea_id === l.id && (s.activo || s.id === seleccionado));
    if (!ops.length || (!l.activo && !ops.some((s) => s.id === seleccionado))) return "";
    return `<optgroup label="${esc(l.nombre)}">${ops.map((s) =>
      `<option value="${s.id}" ${s.id === seleccionado ? "selected" : ""}>${esc(s.nombre)} (${vigenciaTexto(s.vigencia_meses)})</option>`).join("")}</optgroup>`;
  }).join("");
}

function formTramite(t = {}, { renuevaA = null } = {}) {
  if (!datos.clientes.length) return aviso("Primero cree un cliente.", "advertencia");
  if (!datos.servicios.length) return aviso("Primero cree un servicio en la pestaña Catálogo.", "advertencia");
  const opCli = datos.clientes.filter((c) => c.activo || c.id === t.cliente_id).map((c) =>
    `<option value="${c.id}" ${c.id === t.cliente_id ? "selected" : ""}>${esc(c.nombre)}${c.documento ? " · " + esc(c.documento) : ""}</option>`).join("");
  const opEst = Object.entries(ESTADOS).map(([k, v]) =>
    `<option value="${k}" ${k === (t.estado ?? "en_proceso") ? "selected" : ""}>${v}</option>`).join("");

  abrirModal(renuevaA ? "Renovar trámite" : t.id ? "Trámite" : "Nuevo trámite", `
    <div class="rejilla">
      <label class="ancho">Cliente *<select name="cliente_id" required>${opCli}</select></label>
      <label class="ancho">Establecimiento<select name="establecimiento_id"></select></label>
      <label class="ancho">Línea y servicio *<select name="servicio_id" required>${opcionesServicio(t.servicio_id)}</select></label>
      <label>Estado<select name="estado">${opEst}</select></label>
      <label>Referencia<input name="referencia" placeholder="Placa, radicado, matrícula…" value="${esc(t.referencia)}"></label>
      <label>Fecha de expedición<input type="date" name="fecha_expedicion" value="${esc(t.fecha_expedicion)}"></label>
      <label>Fecha de vencimiento<input type="date" name="fecha_vencimiento" value="${esc(t.fecha_vencimiento)}">
        <small>Si la deja vacía, se calcula con la vigencia del servicio.</small></label>
      <label class="ancho">Notas<textarea name="notas">${esc(t.notas)}</textarea></label>
    </div>`,
  async (f) => {
    const fila = {
      cliente_id: Number(f.get("cliente_id")), servicio_id: Number(f.get("servicio_id")),
      establecimiento_id: f.get("establecimiento_id") ? Number(f.get("establecimiento_id")) : null,
      estado: f.get("estado"), referencia: texto(f, "referencia"),
      fecha_expedicion: f.get("fecha_expedicion") || null,
      fecha_vencimiento: f.get("fecha_vencimiento") || null,
      notas: texto(f, "notas"),
    };
    let guardado;
    if (t.id) {
      const { data, error } = await sb.from("tramites").update(fila).eq("id", t.id).select("*").single();
      if (error) throw error;
      guardado = data;
    } else {
      const { data, error } = await sb.from("tramites").insert(fila).select("*").single();
      if (error) throw error;
      guardado = data;
      if (renuevaA) {
        const { error: e2 } = await sb.from("tramites").update({ renovado_por: data.id }).eq("id", renuevaA);
        if (e2) throw e2;
      }
    }
    aviso("Trámite guardado");
    // Recién pasó a «Finalizado»: el correo de "trámite terminado" sale ya, sin esperar a la revisión diaria.
    if (guardado.estado === "finalizado" && t.estado !== "finalizado") avisarCliente(guardado, "finalizado");
    // Trámite nuevo «En proceso»: correo "Recibimos tu trámite".
    else if (!t.id && guardado.estado === "en_proceso") avisarCliente(guardado, "iniciado");
  });
  const form = $("#modal-form");
  const pintarEst = () => {
    const cid = Number(form.cliente_id.value);
    form.establecimiento_id.innerHTML = `<option value="">— General del cliente —</option>` + datos.establecimientos
      .filter((e) => e.cliente_id === cid && (e.activo || e.id === t.establecimiento_id)).map((e) =>
      `<option value="${e.id}" ${e.id === t.establecimiento_id ? "selected" : ""}>${esc(e.nombre)}${e.direccion ? " · " + esc(e.direccion) : ""}</option>`).join("");
  };
  form.cliente_id.addEventListener("change", pintarEst);
  pintarEst();
}

// Correos al cliente sobre su trámite, armados con scripts/plantillas-correo.mjs y enviados por la función enviar-finalizado:
//   "finalizado": "¡Listo! Terminamos tu trámite" (reseña en Google, QR y redes sociales)
//   "iniciado":   "Recibimos tu trámite" (qué contrató, qué sigue, redes sociales)
const tiempoEstimado = (desc) => (String(desc ?? "").match(/tiempo\s+(?:estimado|aproximado)\s*:\s*([^.\n]+)/i) ?? [])[1]?.trim();
async function avisarCliente(t, tipo = "finalizado") {
  if (!datos.ajustes.agradecer_clientes) return;
  const c = datos.clientes.find((x) => x.id === t.cliente_id);
  if (!c) return;
  if (!c.email) return aviso(`${c.nombre} no tiene correo registrado: no se le envió el correo de ${tipo === "iniciado" ? "«Recibimos tu trámite»" : "trámite terminado"}.`, "advertencia");
  if (c.recibir_avisos === false) return;
  try {
    const plantillas = await import("../scripts/plantillas-correo.mjs" + (window.__v || ""));
    const armar = tipo === "iniciado" ? plantillas.correoIniciado : plantillas.correoFinalizado;
    const s = servicio(t.servicio_id);
    const est = (datos.establecimientos ?? []).find((e) => e.id === t.establecimiento_id);
    const correo = armar({
      cliente: c.nombre, cliente_nombre1: c.nombre1, servicio: s?.nombre ?? "trámite", linea: linea(s?.linea_id)?.nombre ?? "",
      referencia: t.referencia, fecha_vencimiento: t.fecha_vencimiento, establecimiento: est?.nombre,
      tiempo: tiempoEstimado(s?.descripcion),
    }, datos.ajustes);
    const { data, error } = await sb.functions.invoke("enviar-finalizado", { body: {
      tipo, tramite_id: t.id, asunto: correo.subject, html: correo.html, texto: correo.text } });
    if (error) {
      let msg = error.message;
      try { msg = (await error.context.json()).error || msg; } catch { /* sin detalle */ }
      throw new Error(msg);
    }
    if (data?.error) throw new Error(data.error);
    if (data?.ok) aviso(`Le enviamos a ${data.para} el correo de ${tipo === "iniciado" ? "«Recibimos tu trámite»" : "trámite terminado"}.`);
  } catch (e) {
    console.error(e);
    aviso(tipo === "iniciado"
      ? "No pudimos enviar el correo «Recibimos tu trámite». El trámite sí quedó guardado."
      : "No pudimos enviar ya el correo de trámite terminado. Saldrá mañana en la revisión automática.", "advertencia");
  }
}

// ---------------------------------------------------------------- catálogo
function pintarCatalogo() {
  const filas = datos.lineas.map((l) => {
    const servs = datos.servicios.filter((s) => s.linea_id === l.id);
    return `
      <tr class="grupo ${l.activo ? "" : "inactivo"}">
        <td colspan="6">${esc(l.nombre)}${l.activo ? "" : " (inactiva)"}</td>
        <td><div class="acciones-fila">
          <button class="btn mini" data-editar-linea="${l.id}">Editar</button>
          <button class="btn mini" data-servicio-en="${l.id}">+ Servicio</button>
        </div></td>
      </tr>
      ${servs.map((s) => `
      <tr class="${s.activo ? "" : "inactivo"}">
        <td style="padding-left:28px">${esc(s.nombre)}${s.activo ? "" : " (inactivo)"}</td>
        <td>${vigenciaTexto(s.vigencia_meses)}${s.precio_variable ? `<small class="sutil" title="${esc(s.precio_nota ?? "")}">Precio variable</small>` : ""}</td>
        <td>${s.vigencia_meses == null ? "—" : `${s.dias_aviso} días antes`}</td>
        <td><input class="precio" type="number" min="0" step="1" data-precio="${s.id}" data-campo="precio" aria-label="Honorarios de ${esc(s.nombre)}" placeholder="$" value="${s.precio != null ? Math.round(s.precio) : ""}"></td>
        <td><input class="precio" type="number" min="0" step="1" data-precio="${s.id}" data-campo="costo_terceros" aria-label="Tasas de ${esc(s.nombre)}" placeholder="$" value="${s.costo_terceros != null ? Math.round(s.costo_terceros) : ""}"></td>
        <td>${((n) => `${n} trámite${n === 1 ? "" : "s"}`)(datos.tramites.filter((t) => t.servicio_id === s.id).length)}</td>
        <td><button class="btn mini" data-editar-servicio="${s.id}">Editar</button></td>
      </tr>`).join("") || `<tr><td colspan="7" class="sutil" style="padding-left:28px">Sin servicios.</td></tr>`}`;
  }).join("");
  $("#tabla-catalogo").innerHTML = `
    <thead><tr><th>Línea / servicio</th><th>Duración del documento</th><th>Aviso por correo</th><th>Honorarios ($)</th><th>Tasas entidad ($)</th><th>Uso</th><th></th></tr></thead>
    <tbody>${filas || `<tr><td colspan="7" class="vacio">Aún no hay líneas.</td></tr>`}</tbody>`;
}
$("#btn-nueva-linea").addEventListener("click", () => formLinea());
// Precios editables directo en la tabla: se guardan al salir de la casilla. Son los que trae la cotización.
$("#tabla-catalogo").addEventListener("change", async (e) => {
  const el = e.target.closest("[data-precio]");
  if (!el) return;
  const valor = el.value === "" ? null : Math.round(Number(el.value));
  if (valor != null && !(valor >= 0)) return aviso("Escriba solo números, sin puntos ni signo $.", "advertencia");
  const { error } = await sb.from("servicios").update({ [el.dataset.campo]: valor }).eq("id", Number(el.dataset.precio));
  if (error) return (console.error(error), aviso(mensajeError(error), "error"));
  const s = servicio(Number(el.dataset.precio));
  if (s) s[el.dataset.campo] = valor;
  el.classList.add("guardado");
  setTimeout(() => el.classList.remove("guardado"), 1200);
  aviso(`Precio de «${s?.nombre ?? "servicio"}» guardado`);
});
$("#btn-nuevo-servicio").addEventListener("click", () => formServicio());

function formLinea(l = {}) {
  abrirModal(l.id ? "Editar línea" : "Nueva línea", `
    <div class="rejilla">
      <label class="ancho">Nombre de la línea *<input name="nombre" required placeholder="Ej.: RUNT" value="${esc(l.nombre)}"></label>
      <label>Orden en la lista<input type="number" name="orden" value="${esc(l.orden ?? datos.lineas.length + 1)}"></label>
      <label class="check"><input type="checkbox" name="activo" ${l.activo === false ? "" : "checked"}> Activa</label>
    </div>`,
  async (f) => {
    const fila = { nombre: texto(f, "nombre"), orden: Number(f.get("orden") || 0), activo: f.get("activo") === "on" };
    const { error } = l.id
      ? await sb.from("lineas").update(fila).eq("id", l.id)
      : await sb.from("lineas").insert(fila);
    if (error) throw error;
    aviso("Línea guardada");
  });
}

function formServicio(s = {}) {
  if (!datos.lineas.length) return aviso("Primero cree una línea.", "advertencia");
  const noVence = s.id ? s.vigencia_meses == null : false;
  abrirModal(s.id ? "Editar servicio" : "Nuevo servicio", `
    <div class="rejilla">
      <label class="ancho">Línea *<select name="linea_id" required>${datos.lineas.map((l) =>
        `<option value="${l.id}" ${l.id === s.linea_id ? "selected" : ""}>${esc(l.nombre)}</option>`).join("")}</select></label>
      <label class="ancho">Nombre del servicio *<input name="nombre" required placeholder="Ej.: Trámite de matrícula" value="${esc(s.nombre)}"></label>
      <label>Duración del documento (meses)<input type="number" min="1" name="vigencia_meses" value="${esc(noVence ? "" : s.vigencia_meses ?? datos.ajustes.vigencia_meses_defecto ?? 12)}">
        <small>12 = un año.</small></label>
      <label>Avisar por correo (días antes)<input type="number" min="0" name="dias_aviso" value="${esc(s.dias_aviso ?? datos.ajustes.dias_aviso_defecto ?? 15)}"></label>
      <label>Precio de nuestros honorarios ($)<input type="number" min="0" step="1" name="precio" value="${esc(s.precio != null ? Math.round(s.precio) : "")}">
        <small>Se propone al cotizar.</small></label>
      <label>Tasas o derechos de la entidad ($)<input type="number" min="0" step="1" name="costo_terceros" value="${esc(s.costo_terceros != null ? Math.round(s.costo_terceros) : "")}">
        <small>Opcional. Se cotiza aparte, sin IVA.</small></label>
      <label class="ancho">Descripción para la cotización<input name="descripcion" placeholder="Ej.: Incluye revisión de documentos y radicación" value="${esc(s.descripcion)}"></label>
      <label class="check ancho"><input type="checkbox" name="precio_variable" ${s.precio_variable ? "checked" : ""}> El precio es variable (el de arriba es una referencia y al cotizar se confirma)</label>
      <label class="ancho">¿De qué depende el precio? (opcional)<input name="precio_nota" placeholder="Ej.: Depende del número de empleados" value="${esc(s.precio_nota)}"></label>
      <label class="check"><input type="checkbox" name="no_vence" ${noVence ? "checked" : ""}> El documento no vence</label>
      <label class="check"><input type="checkbox" name="activo" ${s.activo === false ? "" : "checked"}> Activo</label>
    </div>`,
  async (f) => {
    const sinVencimiento = f.get("no_vence") === "on";
    if (!sinVencimiento && !(Number(f.get("vigencia_meses")) > 0)) {
      throw new Validacion("Escriba la duración en meses o marque «El documento no vence».");
    }
    const fila = {
      linea_id: Number(f.get("linea_id")), nombre: texto(f, "nombre"),
      vigencia_meses: sinVencimiento ? null : Number(f.get("vigencia_meses")),
      dias_aviso: f.get("dias_aviso") === "" ? (datos.ajustes.dias_aviso_defecto ?? 15) : Number(f.get("dias_aviso")), activo: f.get("activo") === "on",
      precio: f.get("precio") === "" ? null : Number(f.get("precio")),
      costo_terceros: f.get("costo_terceros") === "" ? null : Number(f.get("costo_terceros")),
      descripcion: texto(f, "descripcion"),
      precio_variable: f.get("precio_variable") === "on", precio_nota: texto(f, "precio_nota"),
    };
    const { error } = s.id
      ? await sb.from("servicios").update(fila).eq("id", s.id)
      : await sb.from("servicios").insert(fila);
    if (error) throw error;
    aviso("Servicio guardado");
  });
}

// ---------------------------------------------------------------- catálogo desde Excel
const XLSX_URL = "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/xlsx.mjs";
const COLUMNAS = [
  ["linea", "Línea"], ["servicio", "Servicio"], ["descripcion", "Descripción para la cotización"],
  ["precio", "Honorarios ($)"], ["costo_terceros", "Tasas o derechos de la entidad ($)"],
  ["vigencia_meses", "Duración del documento (meses)"], ["dias_aviso", "Avisar (días antes)"], ["activo", "Activo (SI/NO)"],
  ["precio_variable", "Precio variable (SI/NO)"], ["precio_nota", "Nota del precio variable"],
];
$("#btn-plantilla-servicios").addEventListener("click", async () => {
  try {
    const XLSX = await import(XLSX_URL);
    const filas = datos.servicios.map((s) => ({
      linea: linea(s.linea_id)?.nombre ?? "", servicio: s.nombre, descripcion: s.descripcion ?? "",
      precio: s.precio != null ? Math.round(s.precio) : "", costo_terceros: s.costo_terceros != null ? Math.round(s.costo_terceros) : "",
      vigencia_meses: s.vigencia_meses ?? "", dias_aviso: s.dias_aviso ?? "", activo: s.activo ? "SI" : "NO", precio_variable: s.precio_variable ? "SI" : "NO", precio_nota: s.precio_nota ?? "",
    }));
    const hoja = XLSX.utils.aoa_to_sheet([COLUMNAS.map((c) => c[1]), ...filas.map((f) => COLUMNAS.map(([k]) => f[k]))]);
    hoja["!cols"] = [24, 40, 50, 16, 18, 18, 14, 12, 14, 36].map((wch) => ({ wch }));
    const ayuda = XLSX.utils.aoa_to_sheet([
      ["Cómo llenar la plantilla de servicios"], [""],
      ["Línea", "Grupo del servicio (ej.: Cámara de Comercio, Bomberos, RUNT). Si no existe, se crea."],
      ["Servicio", "Nombre del servicio tal como lo verá el cliente. Si ya existe en esa línea, se actualiza; si no, se crea."],
      ["Descripción", "Opcional. Frase corta que sale debajo del servicio en la cotización."],
      ["Honorarios ($)", "Lo que cobra el negocio por el servicio. Solo números, sin puntos ni signo $ (ej.: 120000)."],
      ["Tasas o derechos ($)", "Opcional. Lo que cobra la entidad (Cámara, Bomberos…). Va aparte en la cotización y sin IVA."],
      ["Duración (meses)", "Cada cuánto vence el documento (12 = un año). Vacío = no vence."],
      ["Avisar (días antes)", "Con cuántos días de anticipación se avisa el vencimiento. Vacío = el valor de Ajustes."],
      ["Activo", "SI o NO. Los servicios en NO no salen al cotizar ni al crear trámites."],
      ["Precio variable", "SI si el precio cambia según el cliente: el valor de Honorarios queda como referencia («desde») y al cotizar se confirma."],
      ["Nota del precio", "Opcional. De qué depende el precio (ej.: número de empleados, área del local)."],
      [""], ["No cambie los títulos de la primera fila. Para borrar un servicio, márquelo NO en Activo."],
    ]);
    ayuda["!cols"] = [{ wch: 22 }, { wch: 100 }];
    const libro = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(libro, hoja, "Servicios");
    XLSX.utils.book_append_sheet(libro, ayuda, "Instrucciones");
    XLSX.writeFile(libro, "plantilla-servicios.xlsx");
  } catch (err) {
    console.error(err);
    aviso("No pudimos crear la plantilla. " + mensajeError(err), "error");
  }
});

const numeroCelda = (v) => {
  if (v === "" || v == null) return null;
  if (typeof v === "number") return Math.round(v);
  const d = String(v).replace(/[,.]\d{1,2}$/, "").replace(/\D/g, "");
  return d === "" ? NaN : Number(d);
};
$("#archivo-servicios").addEventListener("change", async (e) => {
  const archivo = e.target.files[0];
  e.target.value = "";
  if (!archivo) return;
  try {
    const XLSX = await import(XLSX_URL);
    const libro = XLSX.read(await archivo.arrayBuffer());
    const hoja = libro.Sheets["Servicios"] ?? libro.Sheets[libro.SheetNames[0]];
    const crudas = XLSX.utils.sheet_to_json(hoja, { defval: "" });
    // Cada título se reconoce por su comienzo, sin importar tildes ni mayúsculas.
    const clave = (titulo) => {
      const t = normaliza(titulo);
      return COLUMNAS.find(([k, nombre]) => t.startsWith(normaliza(nombre).split(" ")[0]) &&
        (k !== "descripcion" || t.startsWith("descrip")))?.[0];
    };
    const errores = [];
    const filas = [];
    crudas.forEach((r, n) => {
      const f = {};
      for (const [t, v] of Object.entries(r)) { const k = clave(t); if (k) f[k] = typeof v === "string" ? v.trim() : v; }
      if (!f.linea && !f.servicio) return;
      const fila = n + 2;
      if (!f.linea || !f.servicio) return errores.push(`Fila ${fila}: falta la línea o el servicio.`);
      const precio = numeroCelda(f.precio), terceros = numeroCelda(f.costo_terceros);
      const meses = numeroCelda(f.vigencia_meses), dias = numeroCelda(f.dias_aviso);
      if ([precio, terceros, meses, dias].some(Number.isNaN)) return errores.push(`Fila ${fila} (${f.servicio}): hay un valor que no es un número.`);
      if (meses === 0) return errores.push(`Fila ${fila} (${f.servicio}): la duración debe ser mayor que 0 o quedar vacía.`);
      filas.push({ linea: String(f.linea).replace(/\s+/g, " "), nombre: String(f.servicio).replace(/\s+/g, " "),
        descripcion: f.descripcion ? String(f.descripcion) : null, precio, costo_terceros: terceros, vigencia_meses: meses,
        dias_aviso: dias ?? (datos.ajustes.dias_aviso_defecto ?? 15),
        activo: !/^(no|n|0|false)$/i.test(normaliza(f.activo ?? "")),
        ...("precio_variable" in f ? { precio_variable: /^(si|s|1|true|x)$/i.test(normaliza(f.precio_variable ?? "")) } : {}),
        ...("precio_nota" in f ? { precio_nota: f.precio_nota ? String(f.precio_nota) : null } : {}) });
    });
    if (!filas.length) return aviso(errores[0] ?? "El archivo no tiene servicios. Use la plantilla descargada.", "advertencia");
    const buscaLinea = (nombre) => datos.lineas.find((l) => normaliza(l.nombre) === normaliza(nombre));
    const existente = (f) => { const l = buscaLinea(f.linea); return l && datos.servicios.find((s) => s.linea_id === l.id && normaliza(s.nombre) === normaliza(f.nombre)); };
    const lineasNuevas = [...new Map(filas.filter((f) => !buscaLinea(f.linea)).map((f) => [normaliza(f.linea), f.linea])).values()];
    const nAct = filas.filter(existente).length;
    if (!(await confirmar(`Se ${filas.length - nAct === 1 ? "creará 1 servicio" : `crearán ${filas.length - nAct} servicios`}, ` +
      `se ${nAct === 1 ? "actualizará 1" : `actualizarán ${nAct}`}` + (lineasNuevas.length ? ` y se agregarán ${lineasNuevas.length} línea(s) nueva(s): ${lineasNuevas.join(", ")}` : "") + "." +
      (errores.length ? ` ${errores.length} fila(s) no se cargarán: ${errores.slice(0, 3).join(" ")}${errores.length > 3 ? " …" : ""}` : ""),
      { titulo: "¿Cargar los servicios?", boton: "Sí, cargar" }))) return;
    let orden = Math.max(0, ...datos.lineas.map((l) => l.orden ?? 0));
    if (lineasNuevas.length) {
      const { error } = await sb.from("lineas").insert(lineasNuevas.map((nombre) => ({ nombre, orden: ++orden })));
      if (error) throw error;
      datos.lineas = await todo(() => sb.from("lineas").select("*").order("orden").order("nombre"));
    }
    for (const f of filas) {
      const { linea: nombreLinea, ...resto } = f;
      const fila = { ...resto, linea_id: buscaLinea(nombreLinea).id };
      const s = existente(f);
      const { error } = s ? await sb.from("servicios").update(fila).eq("id", s.id) : await sb.from("servicios").insert(fila);
      if (error) throw error;
    }
    aviso(`Listo: ${filas.length} servicio(s) cargado(s).` + (errores.length ? ` ${errores.length} fila(s) con errores no se cargaron.` : ""));
    if (errores.length) console.warn(errores);
  } catch (err) {
    console.error(err);
    aviso("No pudimos leer el archivo. Use la plantilla descargada (Excel .xlsx). " + mensajeError(err), "error");
  }
  await recargar();
});

// ---------------------------------------------------------------- carpetas (combos de servicios)
const itemsCarpeta = (id) => datos.carpetaItems.filter((x) => x.carpeta_id === id).sort((a, b) => a.orden - b.orden);
function valorCarpeta(id) {
  return itemsCarpeta(id).reduce((acc, x) => acc + (x.obsequio ? 0 : (Number(servicio(x.servicio_id)?.precio) || 0) * Number(x.cantidad)), 0);
}
function pintarCarpetas() {
  $("#tabla-carpetas").innerHTML = `
    <thead><tr><th>Carpeta</th><th>Servicios que incluye</th><th class="der">Suma</th><th class="der">Precio especial</th><th></th></tr></thead>
    <tbody>${datos.carpetas.length ? datos.carpetas.map((k) => `
      <tr class="${k.activo ? "" : "inactivo"}">
        <td><b>${esc(k.nombre)}</b>${k.descripcion ? `<small class="sutil">${esc(k.descripcion)}</small>` : ""}</td>
        <td>${itemsCarpeta(k.id).map((x) => `${esc(servicio(x.servicio_id)?.nombre ?? "")}${Number(x.cantidad) !== 1 ? ` ×${Number(x.cantidad)}` : ""}${x.obsequio ? " 🎁" : ""}`).join("<br>") || "—"}</td>
        <td class="dinero">${pesos(valorCarpeta(k.id))}</td>
        <td class="dinero">${k.precio_especial != null ? pesos(k.precio_especial) : "—"}</td>
        <td><button class="btn mini" data-editar-carpeta="${k.id}">Editar</button></td>
      </tr>`).join("") : `<tr><td colspan="5" class="vacio">Aún no hay carpetas. Cree la primera con «+ Nueva carpeta».</td></tr>`}
    </tbody>`;
}
$("#btn-nueva-carpeta").addEventListener("click", () => formCarpeta());

function filaCarpeta(x = {}) {
  const li = document.createElement("div");
  li.className = "item carpeta-item";
  const lin = servicio(x.servicio_id)?.linea_id;
  li.innerHTML = `
    <select name="linea_id" aria-label="Línea"><option value="">— Línea —</option>${datos.lineas.filter((l) => l.activo || l.id === lin)
      .map((l) => `<option value="${l.id}" ${l.id === lin ? "selected" : ""}>${esc(l.nombre)}</option>`).join("")}</select>
    <select name="servicio_id" required aria-label="Servicio">${opcionesServicioCot(lin, x.servicio_id)}</select>
    <input name="cantidad" type="number" min="0.01" step="any" required aria-label="Cantidad" value="${esc(x.cantidad ?? 1)}">
    <label class="check regalo"><input type="checkbox" name="obsequio" ${x.obsequio ? "checked" : ""}> 🎁 Obsequio</label>
    <button type="button" class="btn icono" data-quitar-item title="Quitar"><i class="fa-solid fa-trash-can"></i></button>`;
  return li;
}
function formCarpeta(k = {}) {
  if (!datos.servicios.length) return aviso("Primero cree servicios en el Catálogo.", "advertencia");
  abrirModal(k.id ? "Editar carpeta" : "Nueva carpeta", `
    <div class="rejilla">
      <label class="ancho">Nombre de la carpeta *<input name="nombre" required placeholder="Ej.: Carpeta apertura de negocio" value="${esc(k.nombre)}"></label>
      <label class="ancho">Descripción (opcional)<input name="descripcion" value="${esc(k.descripcion)}"></label>
      <h3 class="seccion ancho">Servicios de la carpeta</h3>
      <div class="ancho items-editor">
        <div id="carpeta-lista"></div>
        <div class="items-acciones"><button type="button" class="btn mini" id="carpeta-mas">+ Agregar servicio</button></div>
      </div>
      <label>Precio especial de la carpeta ($)<input type="number" min="0" step="1" name="precio_especial" value="${esc(k.precio_especial != null ? Math.round(k.precio_especial) : "")}">
        <small>Opcional. Si es menor que la suma, la diferencia sale como descuento en la cotización.</small></label>
      <div><p class="sutil" style="margin:0">Suma de los servicios (sin obsequios)</p><b id="carpeta-suma" style="font-size:1.2rem"></b></div>
      <label class="check ancho"><input type="checkbox" name="activo" ${k.activo === false ? "" : "checked"}> Activa (se puede usar al cotizar)</label>
    </div>`,
  async (f) => {
    const filas = [...document.querySelectorAll("#carpeta-lista .item")].map((d, n) => ({
      servicio_id: Number(d.querySelector("[name=servicio_id]").value), cantidad: Number(d.querySelector("[name=cantidad]").value) || 1,
      obsequio: d.querySelector("[name=obsequio]").checked, orden: n + 1,
    })).filter((x) => x.servicio_id);
    if (!filas.length) throw new Validacion("Agregue al menos un servicio a la carpeta.");
    const fila = { nombre: texto(f, "nombre"), descripcion: texto(f, "descripcion"), activo: f.get("activo") === "on",
      precio_especial: f.get("precio_especial") === "" ? null : Number(f.get("precio_especial")) };
    let id = k.id;
    if (id) {
      const { error } = await sb.from("carpetas").update(fila).eq("id", id);
      if (error) throw error;
      const { error: e2 } = await sb.from("carpeta_items").delete().eq("carpeta_id", id);
      if (e2) throw e2;
    } else {
      const { data, error } = await sb.from("carpetas").insert(fila).select("id").single();
      if (error) throw error;
      id = data.id;
    }
    const { error: e3 } = await sb.from("carpeta_items").insert(filas.map((x) => ({ ...x, carpeta_id: id })));
    if (e3) throw e3;
    aviso("Carpeta guardada");
  });
  const lista = $("#carpeta-lista");
  const suma = () => {
    const t = [...lista.querySelectorAll(".item")].reduce((acc, d) => acc + (d.querySelector("[name=obsequio]").checked ? 0
      : (Number(servicio(Number(d.querySelector("[name=servicio_id]").value))?.precio) || 0) * (Number(d.querySelector("[name=cantidad]").value) || 0)), 0);
    $("#carpeta-suma").textContent = pesos(t);
  };
  (k.id ? itemsCarpeta(k.id) : [{}]).forEach((x) => lista.append(filaCarpeta(x)));
  suma();
  $("#carpeta-mas").addEventListener("click", () => { lista.append(filaCarpeta()); suma(); });
  lista.addEventListener("change", (e) => {
    if (e.target.name === "linea_id")
      e.target.closest(".item").querySelector("[name=servicio_id]").innerHTML = opcionesServicioCot(Number(e.target.value) || null);
    suma();
  });
  lista.addEventListener("input", suma);
  lista.addEventListener("click", (e) => { if (e.target.closest("[data-quitar-item]")) { e.target.closest(".item").remove(); suma(); } });
}

// ---------------------------------------------------------------- ventas
function pintarVentas() {
  const grupos = [{ id: null, nombre: "Cualquier negocio", activo: true }, ...datos.tiposNegocio];
  const filas = grupos.map((tn) => {
    const sug = datos.sugerencias.filter((s) => (s.tipo_negocio_id ?? null) === tn.id);
    const nCli = tn.id == null ? datos.clientes.length : datos.clientes.filter((c) => c.tipo_negocio_id === tn.id).length;
    return `
      <tr class="grupo ${tn.activo ? "" : "inactivo"}">
        <td colspan="2">${esc(tn.nombre)}${tn.activo ? "" : " (inactivo)"} <small class="sutil">· ${nCli} cliente${nCli === 1 ? "" : "s"}</small></td>
        <td><div class="acciones-fila">
          ${tn.id != null ? `<button class="btn mini" data-editar-tipo="${tn.id}">Editar</button>` : ""}
          <button class="btn mini" data-sugerir-a="${tn.id ?? "todos"}">+ Sugerencia</button>
        </div></td>
      </tr>
      ${sug.map((s) => `
      <tr class="${s.activo ? "" : "inactivo"}">
        <td style="padding-left:28px">${esc(nombreServicio(s.servicio_id))}</td>
        <td class="sutil">${esc(s.argumento)}</td>
        <td><button class="btn mini" data-editar-sugerencia="${s.id}">Editar</button></td>
      </tr>`).join("") || `<tr><td colspan="3" class="sutil" style="padding-left:28px">Sin sugerencias.</td></tr>`}`;
  }).join("");
  $("#tabla-ventas").innerHTML = `
    <thead><tr><th>Tipo de negocio / servicio a ofrecer</th><th>Por qué le sirve</th><th></th></tr></thead>
    <tbody>${filas}</tbody>`;
}
$("#btn-nuevo-tipo").addEventListener("click", () => formTipo());
$("#btn-nueva-sugerencia").addEventListener("click", () => formSugerencia());

function formTipo(t = {}) {
  abrirModal(t.id ? "Editar tipo de negocio" : "Nuevo tipo de negocio", `
    <div class="rejilla">
      <label class="ancho">Nombre *<input name="nombre" required placeholder="Ej.: Droguería" value="${esc(t.nombre)}"></label>
      <label class="check"><input type="checkbox" name="activo" ${t.activo === false ? "" : "checked"}> Activo</label>
    </div>`,
  async (f) => {
    const fila = { nombre: texto(f, "nombre"), activo: f.get("activo") === "on" };
    const { error } = t.id
      ? await sb.from("tipos_negocio").update(fila).eq("id", t.id)
      : await sb.from("tipos_negocio").insert(fila);
    if (error) throw error;
    aviso("Tipo de negocio guardado");
  });
}

function formSugerencia(s = {}) {
  if (!datos.servicios.length) return aviso("Primero cree servicios en la pestaña Catálogo.", "advertencia");
  abrirModal(s.id ? "Editar sugerencia" : "Nueva sugerencia", `
    <div class="rejilla">
      <label class="ancho">Para este tipo de negocio<select name="tipo_negocio_id">
        <option value="">Cualquier negocio</option>
        ${datos.tiposNegocio.map((t) => `<option value="${t.id}" ${t.id === s.tipo_negocio_id ? "selected" : ""}>${esc(t.nombre)}</option>`).join("")}
      </select></label>
      <label class="ancho">Servicio a ofrecer *<select name="servicio_id" required>${opcionesServicio(s.servicio_id)}</select></label>
      <label class="ancho">Por qué le sirve (lo verá quien llame)<textarea name="argumento" placeholder="Ej.: Manipula alimentos: Salud lo revisa en sus visitas.">${esc(s.argumento)}</textarea></label>
      <label class="check"><input type="checkbox" name="activo" ${s.activo === false ? "" : "checked"}> Activa</label>
    </div>`,
  async (f) => {
    const fila = {
      tipo_negocio_id: f.get("tipo_negocio_id") ? Number(f.get("tipo_negocio_id")) : null,
      servicio_id: Number(f.get("servicio_id")), argumento: texto(f, "argumento"), activo: f.get("activo") === "on",
    };
    const { error } = s.id
      ? await sb.from("sugerencias").update(fila).eq("id", s.id)
      : await sb.from("sugerencias").insert(fila);
    if (error) throw error;
    aviso("Sugerencia guardada");
  });
}

// ---------------------------------------------------------------- ajustes
function pintarAjustes() {
  const f = $("#form-ajustes");
  const a = datos.ajustes;
  for (const el of f.elements) {
    if (!el.name || !(el.name in a)) continue;
    if (el.type === "checkbox") el.checked = !!a[el.name];
    else el.value = a[el.name] ?? "";
  }
  pintarMuestraMarca();
}
$("#form-ajustes").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const fila = {
    avisar_admins: f.get("avisar_admins") === "on", correos_admins: texto(f, "correos_admins"),
    avisar_clientes: f.get("avisar_clientes") === "on", agradecer_clientes: f.get("agradecer_clientes") === "on", correo_respuesta: texto(f, "correo_respuesta"),
    asunto_cliente: texto(f, "asunto_cliente"), mensaje_cliente: texto(f, "mensaje_cliente"),
    nombre_negocio: texto(f, "nombre_negocio"), whatsapp_negocio: texto(f, "whatsapp_negocio"),
    direccion_negocio: texto(f, "direccion_negocio"), sitio_web: texto(f, "sitio_web"), logo_url: texto(f, "logo_url"),
    vigencia_meses_defecto: Number(f.get("vigencia_meses_defecto")),
    dias_aviso_defecto: Number(f.get("dias_aviso_defecto")),
    minutos_inactividad: Number(f.get("minutos_inactividad")) || 15,
    color_principal: f.get("color_principal"), color_secundario: f.get("color_secundario"), color_acento: f.get("color_acento"),
    fuente: f.get("fuente"), logo_imagen: texto(f, "logo_imagen"), lema: texto(f, "lema"),
    nit_negocio: texto(f, "nit_negocio"), correo_negocio: texto(f, "correo_negocio"), cot_estilo: f.get("cot_estilo") || "banda",
    cot_prefijo: (texto(f, "cot_prefijo") ?? "COT").toUpperCase(), cot_validez_dias: Number(f.get("cot_validez_dias")) || 15,
    cot_iva_pct: Number(f.get("cot_iva_pct")) || 0, cot_introduccion: texto(f, "cot_introduccion"),
    cot_forma_pago: texto(f, "cot_forma_pago"), cot_condiciones: texto(f, "cot_condiciones"),
    cot_firma_nombre: texto(f, "cot_firma_nombre"), cot_firma_cargo: texto(f, "cot_firma_cargo"), cot_pie: texto(f, "cot_pie"),
  };
  const { error } = await sb.from("ajustes").upsert({ id: 1, ...fila });
  if (error) return (console.error(error), aviso(mensajeError(error), "error"));
  aviso("Ajustes guardados");
  await recargar();
});

// ---------------------------------------------------------------- identidad de las cotizaciones (logo, colores, letra)
// Solo cambia el documento de la cotización: el panel y los correos conservan su azul.
const LOGO_WEB = new URL("../images/logo.png", location.href).href;
$("#form-ajustes").fuente.innerHTML = FUENTES.map((f) => `<option value="${f}" style="font-family:'${f}'">${f}</option>`).join("");
function pintarMuestraMarca() {
  const f = $("#form-ajustes");
  $("#logo-muestra").src = f.logo_imagen.value || LOGO_WEB;
  f.querySelectorAll(".color").forEach((c) => (c.querySelector("code").textContent = c.querySelector("input").value));
}
$("#form-ajustes").addEventListener("input", (e) => { if (e.target.type === "color") pintarMuestraMarca(); });
$("#logo-quitar").addEventListener("click", () => { $("#form-ajustes").logo_imagen.value = ""; pintarMuestraMarca(); });
$("#logo-archivo").addEventListener("change", async (e) => {
  const archivo = e.target.files[0];
  e.target.value = "";
  if (!archivo) return;
  if (!/^image\//.test(archivo.type)) return aviso("Elija una imagen PNG, JPG, WEBP o SVG.", "advertencia");
  try {
    $("#form-ajustes").logo_imagen.value = await reducirImagen(archivo, 480);
    pintarMuestraMarca();
    aviso("Logo listo. Pulse «Guardar ajustes» para aplicarlo.", "info");
  } catch (err) {
    console.error(err);
    aviso("No pudimos leer esa imagen. Pruebe con otro archivo PNG o JPG.", "error");
  }
});
// Reduce el logo a un tamaño liviano (máx. 480 px) y lo guarda como PNG (conserva la transparencia).
function reducirImagen(archivo, max) {
  return new Promise((ok, falla) => {
    const url = URL.createObjectURL(archivo);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.naturalWidth || max, img.naturalHeight || max));
      const c = document.createElement("canvas");
      c.width = Math.round((img.naturalWidth || max) * k);
      c.height = Math.round((img.naturalHeight || max) * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      ok(c.toDataURL("image/png"));
    };
    img.onerror = () => (URL.revokeObjectURL(url), falla(new Error("imagen")));
    img.src = url;
  });
}
// Ajustes tal como están escritos en el formulario (aunque no se hayan guardado).
function ajustesDelFormulario() {
  const a = { ...datos.ajustes };
  for (const el of $("#form-ajustes").elements) {
    if (!el.name) continue;
    a[el.name] = el.type === "checkbox" ? el.checked : el.value;
  }
  return a;
}
$("#btn-ejemplo-cot").addEventListener("click", () => {
  const a = ajustesDelFormulario();
  const conPrecio = datos.servicios.filter((s) => s.activo && Number(s.precio) > 0).slice(0, 3);
  const items = conPrecio.length ? conPrecio.flatMap((s, n) => [
    { tipo: "honorarios", descripcion: s.nombre, detalle: s.descripcion, cantidad: 1, valor_unitario: s.precio, orden: n },
    ...(Number(s.costo_terceros) ? [{ tipo: "terceros", descripcion: `Derechos y tasas · ${s.nombre}`, cantidad: 1, valor_unitario: s.costo_terceros, orden: 50 + n }] : []),
  ]) : [
    { tipo: "honorarios", descripcion: "Renovación de matrícula mercantil", detalle: "Revisión de documentos, diligenciamiento y radicación.", cantidad: 1, valor_unitario: 120000 },
    { tipo: "honorarios", descripcion: "Certificado de bomberos", detalle: "Acompañamiento en la visita de inspección.", cantidad: 1, valor_unitario: 90000 },
    { tipo: "terceros", descripcion: "Derechos de renovación · Cámara de Comercio", cantidad: 1, valor_unitario: 350000 },
  ];
  const hoy = hoyBogota();
  verDocumento("Cotización de ejemplo", htmlCotizacion({
    numero: `${(a.cot_prefijo || "COT").toUpperCase()}-${hoy.slice(0, 4)}-0001`, fecha: hoy, validez_dias: a.cot_validez_dias || 15,
    estado: "borrador", cliente_nombre: "CLIENTE DE EJEMPLO S.A.S.", cliente_persona: "Carlos Pérez", cliente_razon: "CLIENTE DE EJEMPLO S.A.S.", cliente_documento: "NIT 900123456-7",
    cliente_telefono: "300 123 4567", cliente_email: "cliente@ejemplo.com", cliente_direccion: "CALLE 10 # 20-30, BOGOTÁ D.C.",
    asunto: "Puesta al día de los permisos de su establecimiento", iva_pct: Number(a.cot_iva_pct) || 0, descuento: 0,
  }, items, a, { logoDefecto: LOGO_WEB }), "Cotizacion de ejemplo");
});

// ---------------------------------------------------------------- vista previa / PDF
let tituloPdf = "", htmlPrevia = "";
function verDocumento(titulo, html, archivo) {
  $("#previa-titulo").textContent = titulo;
  tituloPdf = archivo || titulo;
  htmlPrevia = html;
  $("#previa-marco").srcdoc = html;
  $("#vista-previa").showModal();
}
$("#previa-x").addEventListener("click", () => $("#vista-previa").close());
// Descargar: se genera el archivo PDF solo con la cotización.
$("#previa-pdf").addEventListener("click", async () => {
  const boton = $("#previa-pdf");
  boton.disabled = true;
  aviso("Preparando el PDF…", "info");
  try {
    const b64 = await pdfDesdeHtml(htmlPrevia);
    const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `${tituloPdf.normalize("NFD").replace(/[\u0300-\u036f]/g, "")}.pdf` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    aviso("PDF descargado.");
  } catch (err) {
    console.error(err);
    aviso(mensajeError(err), "error");
  } finally {
    boton.disabled = false;
  }
});
// Imprimir: la cotización se abre sola en una ventana aparte, así nunca sale el panel.
$("#previa-imprimir").addEventListener("click", () => {
  const w = window.open("", "_blank");
  if (!w) return aviso("El navegador bloqueó la ventana de impresión. Permita ventanas emergentes o use «Descargar PDF».", "advertencia");
  w.document.open();
  w.document.write(htmlPrevia.replace(/<title>[^<]*<\/title>/, "").replace("</head>", `<title>${esc(tituloPdf)}</title></head>`));
  w.document.close();
  const imprimir = () => setTimeout(() => { w.focus(); w.print(); }, 300);
  if (w.document.readyState === "complete") imprimir(); else w.addEventListener("load", imprimir);
});

// ---------------------------------------------------------------- cotizaciones
const EST_COT = { borrador: "Borrador", enviada: "Enviada", aceptada: "Aceptada", rechazada: "Rechazada", vencida: "Vencida" };
const hoyBogota = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Bogota" });
const itemsDe = (id) => datos.cotItems.filter((i) => i.cotizacion_id === id).sort((a, b) => a.orden - b.orden);
const venceCot = (c) => sumarDiasHabiles(c.fecha, Number(c.validez_dias) || 15);
const estadoCot = (c) => ((c.estado === "borrador" || c.estado === "enviada") && venceCot(c) < hoyBogota() ? "vencida" : c.estado);
const archivoCot = (c) => `Cotizacion ${c.numero} - ${c.cliente_nombre}`.replace(/[\\/:*?"<>|]/g, "");
// Nombre con mayúscula inicial: «CARLOS PÉREZ» → «Carlos Pérez».
function nombrePropio(t) {
  return String(t ?? "").toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_m, a, b) => a + b.toUpperCase()).trim();
}
// Datos del cliente para el documento: la persona y la razón social por separado.
function cotParaDocumento(c) {
  const cli = datos.clientes.find((x) => x.id === c.cliente_id);
  if (!cli) return c;
  const persona = nombrePropio([cli.nombre1, cli.apellido1].filter(Boolean).join(" "));
  return { ...c, cliente_persona: persona || null, cliente_razon: cli.razon_social || null };
}
function primerNombre(n) {
  const p = String(n ?? "").trim().split(/\s+/)[0] || "";
  return p.charAt(0) + p.slice(1).toLowerCase();
}

function pintarCotizaciones() {
  const lista = datos.cotizaciones;
  const abiertas = lista.filter((c) => ["borrador", "enviada"].includes(estadoCot(c)));
  const mes = hoyBogota().slice(0, 7);
  $("#kpi-cot-abiertas").textContent = abiertas.length;
  $("#kpi-cot-aceptadas").textContent = lista.filter((c) => c.estado === "aceptada" &&
    new Date(c.actualizado_en).toLocaleDateString("en-CA", { timeZone: "America/Bogota" }).slice(0, 7) === mes).length;
  $("#kpi-cot-valor").textContent = pesos(abiertas.reduce((a, c) => a + Number(c.total), 0));

  const q = normaliza($("#buscar-cotizacion").value);
  const est = $("#filtro-cotizacion").value;
  const filas = lista.filter((c) => (!est || estadoCot(c) === est) && (!q ||
    normaliza([c.numero, c.cliente_nombre, c.cliente_documento, ...itemsDe(c.id).map((i) => i.descripcion)].join(" ")).includes(q)));
  $("#tabla-cotizaciones").innerHTML = `
    <thead><tr><th>Número</th><th>Fecha</th><th>Cliente</th><th>Servicios</th><th class="der">Total</th><th>Estado</th><th></th></tr></thead>
    <tbody>${filas.length ? filas.map((c) => {
      const its = itemsDe(c.id).filter((i) => i.tipo !== "terceros");
      const e = estadoCot(c);
      const puedeTramites = c.estado === "aceptada" && !c.tramites_creados && c.cliente_id && its.some((i) => i.servicio_id);
      return `
      <tr>
        <td style="white-space:nowrap"><b>${esc(c.numero)}</b></td>
        <td>${fecha(c.fecha)}<small class="sutil">Vence ${fecha(venceCot(c))}</small></td>
        <td>${esc(c.cliente_nombre)}${c.cliente_id ? "" : `<small class="sutil">Prospecto</small>`}</td>
        <td>${esc(its[0]?.descripcion ?? "—")}${its.length > 1 ? `<small class="sutil">y ${its.length - 1} más</small>` : ""}</td>
        <td class="dinero">${pesos(c.total)}</td>
        <td><span class="chip ${e}">${EST_COT[e]}</span>${c.tramites_creados ? `<small class="sutil">Trámites creados</small>` : ""}</td>
        <td><div class="acciones-fila">
          <button class="btn mini" data-pdf-cot="${c.id}" title="Ver y descargar en PDF"><i class="fa-solid fa-file-pdf"></i> PDF</button>
          <button class="btn mini wa" data-wa-cot="${c.id}" title="Enviar por WhatsApp"></button>
          <button class="btn mini" data-correo-cot="${c.id}" title="Enviar por correo con el PDF adjunto"><i class="fa-solid fa-envelope"></i> Correo</button>
          <button class="btn mini" data-editar-cot="${c.id}">Abrir</button>
          <button class="btn mini" data-duplicar-cot="${c.id}" title="Crear una copia">Duplicar</button>
          ${puedeTramites ? `<button class="btn mini primario" data-tramites-cot="${c.id}">Crear trámites</button>` : ""}
        </div></td>
      </tr>`; }).join("") : `<tr><td colspan="7" class="vacio">${lista.length ? "No hay cotizaciones en este filtro." : "Aún no hay cotizaciones. Cree la primera con «+ Nueva cotización»."}</td></tr>`}
    </tbody>`;
}
$("#buscar-cotizacion").addEventListener("input", pintarCotizaciones);
$("#filtro-cotizacion").addEventListener("change", pintarCotizaciones);
$("#btn-nueva-cotizacion").addEventListener("click", () => formCotizacion());

function verCotizacion(c) {
  verDocumento(`Cotización ${c.numero}`, htmlCotizacion(cotParaDocumento(c), itemsDe(c.id), datos.ajustes, { logoDefecto: LOGO_WEB }), archivoCot(c));
}

// Servicios de una línea, con su precio (para la cotización).
function opcionesServicioCot(lineaId, sel) {
  if (!lineaId) return `<option value="">— Escribir a mano —</option>`;
  return `<option value="">— Elija el servicio —</option>` + datos.servicios
    .filter((s) => s.linea_id === lineaId && (s.activo || s.id === sel)).map((s) =>
    `<option value="${s.id}" ${s.id === sel ? "selected" : ""}>${esc(s.nombre)}${s.precio_variable ? ` · variable${s.precio != null ? " desde " + pesos(s.precio) : ""}` : s.precio != null ? " · " + pesos(s.precio) : " · sin precio"}</option>`).join("");
}

function filaItem(i = {}) {
  const div = document.createElement("div");
  div.className = "item " + (i.tipo || "honorarios");
  div.innerHTML = `
    <div class="sel"><select name="linea_id" aria-label="Línea"><option value="">— Línea —</option>${datos.lineas
      .filter((l) => l.activo || l.id === servicio(i.servicio_id)?.linea_id).map((l) =>
      `<option value="${l.id}" ${l.id === servicio(i.servicio_id)?.linea_id ? "selected" : ""}>${esc(l.nombre)}</option>`).join("")}</select>
      <select name="servicio_id" aria-label="Servicio">${opcionesServicioCot(servicio(i.servicio_id)?.linea_id, i.servicio_id)}</select></div>
    <div class="desc">${i.carpeta ? `<span class="tag-carpeta"><i class="fa-solid fa-folder-open"></i> ${esc(i.carpeta)}</span>` : ""}
      <input name="descripcion" required placeholder="Descripción *" aria-label="Descripción">
      <input name="detalle" placeholder="Detalle (opcional)" aria-label="Detalle"></div>
    <div class="sel"><select name="tipo" aria-label="Tipo"><option value="honorarios">Honorarios</option><option value="terceros">Tasa / derecho</option></select>
      <label class="check regalo"><input type="checkbox" name="obsequio"> 🎁 Obsequio</label></div>
    <input name="cantidad" type="number" min="0.01" step="any" required aria-label="Cantidad">
    <input name="valor_unitario" type="number" min="0" step="1" required aria-label="Valor unitario" placeholder="$">
    <div class="subtotal"></div>
    <button type="button" class="btn icono" data-quitar-item title="Quitar"><i class="fa-solid fa-trash-can"></i></button>`;
  div.querySelector("[name=descripcion]").value = i.descripcion ?? "";
  div.querySelector("[name=detalle]").value = i.detalle ?? "";
  div.querySelector("[name=tipo]").value = i.tipo || "honorarios";
  div.querySelector("[name=obsequio]").checked = !!i.obsequio;
  if (i.carpeta) div.dataset.carpeta = i.carpeta;
  div.querySelector("[name=cantidad]").value = i.cantidad ?? 1;
  div.querySelector("[name=valor_unitario]").value = i.valor_unitario != null ? Math.round(i.valor_unitario) : "";
  return div;
}
function leerItems() {
  return [...document.querySelectorAll("#items-lista .item")].map((d, n) => {
    const v = (k) => d.querySelector(`[name=${k}]`).value;
    return { orden: n + 1, servicio_id: v("servicio_id") ? Number(v("servicio_id")) : null, tipo: v("tipo"),
      descripcion: v("descripcion").trim(), detalle: v("detalle").trim() || null,
      cantidad: Number(v("cantidad")) || 0, valor_unitario: Number(v("valor_unitario")) || 0,
      obsequio: d.querySelector("[name=obsequio]").checked, carpeta: d.dataset.carpeta || null };
  });
}
function pintarTotalesCot() {
  const form = $("#modal-form");
  const items = leerItems();
  document.querySelectorAll("#items-lista .item").forEach((d, n) => {
    d.querySelector(".subtotal").innerHTML = items[n].obsequio
      ? `<s>${pesos(items[n].cantidad * items[n].valor_unitario)}</s><br>Obsequio` : pesos(items[n].cantidad * items[n].valor_unitario);
    d.className = "item " + items[n].tipo + (items[n].obsequio ? " obsequio" : "");
  });
  const t = calcularTotales(items, form.iva_pct.value, form.descuento.value);
  $("#cot-totales").innerHTML = `
    <dt>Honorarios</dt><dd>${pesos(t.honorarios)}</dd>
    ${t.descuento ? `<dt>Descuento</dt><dd>− ${pesos(t.descuento)}</dd>` : ""}
    ${Number(form.iva_pct.value) ? `<dt>IVA ${Number(form.iva_pct.value)} %</dt><dd>${pesos(t.iva)}</dd>` : ""}
    ${t.terceros ? `<dt>Tasas y derechos</dt><dd>${pesos(t.terceros)}</dd>` : ""}
    ${t.obsequios ? `<dt>🎁 Obsequios (no suman)</dt><dd>${pesos(t.obsequios)}</dd>` : ""}
    <dt class="gran">Total</dt><dd class="gran">${pesos(t.total)}</dd>`;
}

// Antes de abrir una cotización se trae el catálogo actualizado (precios y tasas recién cargados).
async function refrescarCatalogo() {
  const [lineas, servicios, carpetas, carpetaItems] = await Promise.all([
    todo(() => sb.from("lineas").select("*").order("orden").order("nombre")),
    todo(() => sb.from("servicios").select("*").order("nombre")),
    todo(() => sb.from("carpetas").select("*").order("nombre")),
    todo(() => sb.from("carpeta_items").select("*").order("orden")),
  ]);
  Object.assign(datos, { lineas, servicios, carpetas, carpetaItems });
}
async function formCotizacion(c = {}, itemsIni = []) {
  try { await refrescarCatalogo(); } catch (err) { console.error(err); }
  return formCotizacionVista(c, itemsIni);
}
function formCotizacionVista(c = {}, itemsIni = []) {
  const a = datos.ajustes;
  const nueva = !c.id;
  const v = {
    fecha: hoyBogota(), validez_dias: a.cot_validez_dias ?? 15, estado: "borrador", iva_pct: a.cot_iva_pct ?? 0, descuento: 0,
    introduccion: a.cot_introduccion, condiciones: a.cot_condiciones, forma_pago: a.cot_forma_pago, ...c,
  };
  const opCli = datos.clientes.filter((x) => x.activo || x.id === v.cliente_id).map((x) =>
    `<option value="${x.id}" ${x.id === v.cliente_id ? "selected" : ""}>${esc(x.nombre)}${x.documento ? " · " + esc(x.documento) : ""}</option>`).join("");
  const campo = (k) => esc(v[k] ?? "");
  abrirModal(nueva ? "Nueva cotización" : `Cotización ${c.numero}`, `
    <div class="rejilla">
      <h3 class="seccion ancho">Cliente</h3>
      <label class="ancho">Cliente<select name="cliente_id"><option value="">— Cliente nuevo o prospecto (escribir los datos) —</option>${opCli}</select></label>
      <label class="ancho">Establecimiento<select name="establecimiento_id"></select></label>
      <label class="ancho">Nombre o razón social *<input name="cliente_nombre" required class="mayus" value="${campo("cliente_nombre")}"></label>
      <label>Documento<input name="cliente_documento" value="${campo("cliente_documento")}"></label>
      <label>Celular / WhatsApp<input name="cliente_telefono" inputmode="tel" value="${campo("cliente_telefono")}"></label>
      <label>Correo<input name="cliente_email" type="email" value="${campo("cliente_email")}"></label>
      <label>Dirección<input name="cliente_direccion" class="mayus" value="${campo("cliente_direccion")}"></label>

      <h3 class="seccion ancho">Cotización</h3>
      <label>Fecha<input type="date" name="fecha" required value="${campo("fecha")}"></label>
      <label>Validez (días hábiles)<input type="number" min="1" max="365" name="validez_dias" required value="${campo("validez_dias")}"></label>
      <label>Estado<select name="estado">${Object.entries(EST_COT).filter(([k]) => k !== "vencida").map(([k, t]) =>
        `<option value="${k}" ${k === v.estado ? "selected" : ""}>${t}</option>`).join("")}</select></label>
      <label>Asunto<input name="asunto" placeholder="Ej.: Permisos de funcionamiento del local" value="${campo("asunto")}"></label>

      <h3 class="seccion ancho">Servicios</h3>
      <div class="ancho items-editor">
        <div class="item-cab"><span>Línea y servicio</span><span>Descripción</span><span>Tipo</span><span>Cant.</span><span>Valor unitario</span><span style="text-align:right">Total</span><span></span></div>
        <div id="items-lista"></div>
        <div class="items-acciones">
          <button type="button" class="btn mini" id="item-agregar">+ Agregar servicio</button>
          <button type="button" class="btn mini" id="item-tercero">+ Tasa o derecho de una entidad</button>
          ${datos.carpetas.some((k) => k.activo) ? `<select id="carpeta-agregar" class="mini"><option value="">📁 Agregar una carpeta…</option>${datos.carpetas
            .filter((k) => k.activo).map((k) => `<option value="${k.id}">${esc(k.nombre)}</option>`).join("")}</select>` : ""}
        </div>
      </div>
      <div class="ancho totales-cot">
        <div class="campos">
          <label>Descuento sobre honorarios ($)<input type="number" min="0" step="1" name="descuento" value="${esc(Math.round(v.descuento || 0))}"></label>
          <label>IVA sobre honorarios (%)<input type="number" min="0" max="100" step="0.01" name="iva_pct" value="${esc(Number(v.iva_pct) || 0)}"></label>
          <p class="sutil" style="grid-column:1/-1;margin:0">Las tasas y derechos de las entidades se cobran tal cual: sin IVA ni descuento.</p>
        </div>
        <dl id="cot-totales"></dl>
      </div>

      <h3 class="seccion ancho">Textos de la cotización</h3>
      <label class="ancho">Presentación<textarea name="introduccion" rows="2">${campo("introduccion")}</textarea></label>
      <label class="ancho">Observaciones para el cliente<textarea name="notas" rows="2">${campo("notas")}</textarea></label>
      <label class="ancho">Forma de pago<textarea name="forma_pago" rows="2">${campo("forma_pago")}</textarea></label>
      <label class="ancho">Condiciones<textarea name="condiciones" rows="3">${campo("condiciones")}</textarea></label>
      <label class="ancho">Notas internas (no salen en el PDF)<textarea name="notas_internas" rows="2">${campo("notas_internas")}</textarea></label>
    </div>`,
  async (f) => {
    const items = leerItems();
    if (!items.length) throw new Validacion("Agregue al menos un servicio a la cotización.");
    const telefono = celularNormalizado(f.get("cliente_telefono"));
    const cab = {
      id: c.id ?? null,
      cliente_id: f.get("cliente_id") ? Number(f.get("cliente_id")) : null,
      establecimiento_id: f.get("establecimiento_id") ? Number(f.get("establecimiento_id")) : null,
      cliente_nombre: (texto(f, "cliente_nombre") ?? "").replace(/\s+/g, " ").toUpperCase(),
      cliente_documento: texto(f, "cliente_documento"), cliente_telefono: telefono || null,
      cliente_email: texto(f, "cliente_email")?.toLowerCase() ?? null,
      cliente_direccion: texto(f, "cliente_direccion")?.toUpperCase() ?? null,
      fecha: f.get("fecha"), validez_dias: Number(f.get("validez_dias")) || 15, estado: f.get("estado"),
      asunto: texto(f, "asunto"), introduccion: texto(f, "introduccion"), notas: texto(f, "notas"),
      forma_pago: texto(f, "forma_pago"), condiciones: texto(f, "condiciones"), notas_internas: texto(f, "notas_internas"),
      iva_pct: Number(f.get("iva_pct")) || 0, descuento: Number(f.get("descuento")) || 0,
    };
    const { data: idGuardado, error } = await sb.rpc("guardar_cotizacion", { cab, items });
    if (error) throw error;
    aviso(nueva ? "Cotización creada" : "Cotización guardada");
    const recienAceptada = cab.estado === "aceptada" && c.estado !== "aceptada";
    // Al terminar, se muestra el documento listo para descargar. Si el cliente la acaba de aceptar,
    // se crean solos sus trámites «En proceso» (uno por servicio cotizado).
    return async () => {
      const g = datos.cotizaciones.find((x) => x.id === idGuardado);
      if (g && recienAceptada && !g.tramites_creados) {
        if (!g.cliente_id) aviso("Cotización aceptada. Para crear sus trámites, elija o registre al cliente en la cotización.", "advertencia");
        else await tramitesDesdeCotizacion(g, { auto: true });
      } else if (g) verCotizacion(g);
    };
  }, { ancha: true });

  const form = $("#modal-form");
  const listaItems = $("#items-lista");
  const agregar = (i) => { listaItems.append(filaItem(i)); pintarTotalesCot(); };
  (itemsIni.length ? itemsIni : [{}]).forEach((i) => listaItems.append(filaItem(i)));
  pintarTotalesCot();

  const pintarEst = () => {
    const cid = Number(form.cliente_id.value);
    form.establecimiento_id.innerHTML = `<option value="">— General del cliente —</option>` + datos.establecimientos
      .filter((e) => e.cliente_id === cid && (e.activo || e.id === v.establecimiento_id)).map((e) =>
      `<option value="${e.id}" ${e.id === v.establecimiento_id ? "selected" : ""}>${esc(e.nombre)}${e.direccion ? " · " + esc(e.direccion) : ""}</option>`).join("");
    form.establecimiento_id.closest("label").hidden = !cid;
  };
  pintarEst();
  form.cliente_id.addEventListener("change", () => {
    pintarEst();
    const x = datos.clientes.find((k) => k.id === Number(form.cliente_id.value));
    if (!x) return;
    form.cliente_nombre.value = x.nombre ?? "";
    form.cliente_documento.value = x.documento ? `${x.tipo_documento} ${x.documento}` : "";
    form.cliente_telefono.value = x.telefono ?? "";
    form.cliente_email.value = x.email ?? "";
    form.cliente_direccion.value = [x.direccion, x.ciudad].filter(Boolean).join(", ");
  });
  form.establecimiento_id.addEventListener("change", () => {
    const e = datos.establecimientos.find((k) => k.id === Number(form.establecimiento_id.value));
    if (e?.direccion) form.cliente_direccion.value = [e.direccion, e.ciudad].filter(Boolean).join(", ");
  });
  $("#item-agregar").addEventListener("click", () => agregar({}));
  $("#item-tercero").addEventListener("click", () => agregar({ tipo: "terceros", descripcion: "Derechos y tasas · " }));
  // Carpeta: agrega todos sus servicios (y sus tasas). Si tiene precio especial, la diferencia va como descuento.
  $("#carpeta-agregar")?.addEventListener("change", (e) => {
    const k = datos.carpetas.find((x) => x.id === Number(e.target.value));
    e.target.value = "";
    if (!k) return;
    const its = datos.carpetaItems.filter((x) => x.carpeta_id === k.id).sort((a, b) => a.orden - b.orden);
    if (!its.length) return aviso("Esa carpeta todavía no tiene servicios. Agréguelos en Catálogo → Carpetas.", "advertencia");
    // Quita la fila vacía inicial, si no se ha usado.
    listaItems.querySelectorAll(".item").forEach((d) => { if (!d.querySelector("[name=descripcion]").value.trim()) d.remove(); });
    let suma = 0;
    const variables = [];
    for (const x of its) {
      const s = servicio(x.servicio_id);
      if (!s) continue;
      if (s.precio_variable) variables.push(s.nombre);
      if (!x.obsequio) suma += (Number(s.precio) || 0) * Number(x.cantidad);
      listaItems.append(filaItem({ servicio_id: s.id, descripcion: s.nombre, detalle: s.descripcion, cantidad: x.cantidad,
        valor_unitario: s.precio ?? 0, obsequio: x.obsequio, carpeta: k.nombre }));
      if (Number(s.costo_terceros) > 0) listaItems.append(filaItem({ tipo: "terceros", servicio_id: s.id,
        descripcion: `Derechos y tasas · ${s.nombre}`, cantidad: x.cantidad, valor_unitario: s.costo_terceros, carpeta: k.nombre }));
    }
    if (k.precio_especial != null && suma > Number(k.precio_especial)) {
      form.descuento.value = Math.round((Number(form.descuento.value) || 0) + suma - Number(k.precio_especial));
      aviso(`Carpeta agregada con su precio especial: ${pesos(suma - Number(k.precio_especial))} de descuento en honorarios.`, "info");
    } else aviso(`Carpeta «${k.nombre}» agregada.`, "info");
    if (variables.length) aviso(`Confirme el valor de: ${variables.join(", ")} (precio variable).`, "advertencia");
    pintarTotalesCot();
  });
  form.descuento.addEventListener("input", pintarTotalesCot);
  form.iva_pct.addEventListener("input", pintarTotalesCot);
  listaItems.addEventListener("input", pintarTotalesCot);
  listaItems.addEventListener("click", (e) => {
    if (!e.target.closest("[data-quitar-item]")) return;
    e.target.closest(".item").remove();
    pintarTotalesCot();
  });
  // Al elegir un servicio del catálogo se llenan la descripción y el precio, y se agregan sus tasas si las tiene.
  listaItems.addEventListener("change", (e) => {
    if (e.target.name === "linea_id") {
      e.target.closest(".item").querySelector("[name=servicio_id]").innerHTML = opcionesServicioCot(Number(e.target.value) || null);
      return;
    }
    if (e.target.name !== "servicio_id") return;
    const fila = e.target.closest(".item");
    const s = servicio(Number(e.target.value));
    if (!s) return;
    fila.querySelector("[name=descripcion]").value = fila.querySelector("[name=tipo]").value === "terceros"
      ? `Derechos y tasas · ${s.nombre}` : s.nombre;
    fila.querySelector("[name=detalle]").value = fila.querySelector("[name=tipo]").value === "terceros" ? "" : s.descripcion ?? "";
    const precio = fila.querySelector("[name=tipo]").value === "terceros" ? s.costo_terceros : s.precio;
    if (precio != null) fila.querySelector("[name=valor_unitario]").value = Math.round(precio);
    else if (!s.precio_variable) aviso(`«${s.nombre}» no tiene precio en el Catálogo. Escríbalo aquí o agréguelo en Catálogo.`, "info");
    if (s.precio_variable) {
      const campo = fila.querySelector("[name=valor_unitario]");
      campo.classList.add("variable");
      campo.focus();
      campo.select();
      aviso(`«${s.nombre}» tiene precio variable${s.precio_nota ? ` (${s.precio_nota})` : ""}. Escriba el valor para este cliente.`, "advertencia");
    }
    if (fila.querySelector("[name=tipo]").value !== "terceros" && Number(s.costo_terceros) > 0 &&
      !leerItems().some((i) => i.tipo === "terceros" && i.servicio_id === s.id)) {
      const t = filaItem({ tipo: "terceros", servicio_id: s.id, descripcion: `Derechos y tasas · ${s.nombre}`, valor_unitario: s.costo_terceros });
      fila.after(t);
    }
    pintarTotalesCot();
  });
}

function duplicarCotizacion(c) {
  const { id, numero, consecutivo, creado_en, actualizado_en, tramites_creados, ...resto } = c;
  formCotizacion({ ...resto, estado: "borrador", fecha: hoyBogota() },
    itemsDe(c.id).map(({ id: _i, cotizacion_id: _c, ...i }) => i));
}

async function cotizacionWhatsApp(c) {
  const its = itemsDe(c.id).filter((i) => i.tipo !== "terceros");
  const negocio = datos.ajustes.nombre_negocio || NEGOCIO.nombre;
  const msg = `Hola, ${primerNombre(datos.clientes.find((x) => x.id === c.cliente_id)?.nombre1 || c.cliente_nombre)}. Te compartimos la cotización ${c.numero} de ${negocio}:\n\n` +
    its.map((i) => `• ${i.descripcion}`).join("\n") +
    `\n\nValor total: ${pesos(c.total)}\nEsta cotización es válida por ${Number(c.validez_dias) || 15} días hábiles, hasta el ${fechaLarga(venceCot(c))}.\n\n` +
    `Te enviamos el PDF por aquí mismo. ¿Te ayudamos a empezar?`;
  const num = telefonoWa(c.cliente_telefono);
  window.open(`https://wa.me/${num ?? ""}?text=${encodeURIComponent(msg)}`, "_blank", "noopener");
  aviso("Se abrió WhatsApp con el mensaje. Recuerde adjuntar el PDF (botón «PDF» → Descargar).", "info");
  if (c.estado === "borrador") {
    const { error } = await sb.from("cotizaciones").update({ estado: "enviada" }).eq("id", c.id);
    if (error) console.error(error);
    await recargar();
  }
}

// ---------------------------------------------------------------- cotización por correo
const HTML2PDF = "https://cdn.jsdelivr.net/npm/html2pdf.js@0.10.2/dist/html2pdf.bundle.min.js";

// Arma el PDF (tamaño carta) de la cotización en un marco oculto y lo devuelve en base64.
function pdfCotizacionBase64(c) {
  return pdfDesdeHtml(htmlCotizacion(cotParaDocumento(c), itemsDe(c.id), datos.ajustes, { logoDefecto: LOGO_WEB }));
}
// Convierte el documento de la cotización en un PDF carta (base64), sin nada del panel.
function pdfDesdeHtml(documento) {
  return new Promise((resolve, reject) => {
    const marco = document.createElement("iframe");
    marco.style.cssText = "position:fixed;left:-10000px;top:0;width:900px;height:1200px;border:0";
    const html = documento.replace("</head>",
      `<style>html,body{background:#fff!important}.hoja{margin:0!important;min-height:0!important;box-shadow:none!important;border-radius:0!important}</style></head>`);
    const fin = (err, val) => { marco.remove(); err ? reject(err) : resolve(val); };
    const limite = setTimeout(() => fin(new Error("El PDF tardó demasiado en generarse. Intente de nuevo.")), 60000);
    marco.onload = () => {
      const w = marco.contentWindow, doc = marco.contentDocument;
      const sc = doc.createElement("script");
      sc.src = HTML2PDF;
      sc.onerror = () => { clearTimeout(limite); fin(new Error("No se pudo cargar el generador de PDF. Revise su conexión.")); };
      sc.onload = async () => {
        try {
          await doc.fonts?.ready;
          const opciones = {
            margin: 0, image: { type: "jpeg", quality: 0.95 },
            html2canvas: { scale: 2, useCORS: true, backgroundColor: "#ffffff" },
            jsPDF: { unit: "in", format: "letter", orientation: "portrait" },
            pagebreak: { mode: ["css", "legacy"], avoid: ["tr", ".totales", ".firma"] },
          };
          const worker = w.html2pdf().set(opciones).from(doc.querySelector(".hoja"));
          const lienzo = await worker.toCanvas().get("canvas");
          const altoIn = 8.5 * lienzo.height / lienzo.width;
          let uri;
          if (altoIn > 11 && altoIn <= 11 * 1.35) {
            // Se pasa un poco de una hoja carta: se reduce para que quepa en una sola página.
            const k = 11 / altoIn;
            const caja = doc.createElement("div");
            caja.style.cssText = "width:8.5in;height:11in;background:#fff;text-align:center;overflow:hidden";
            caja.innerHTML = `<img src="${lienzo.toDataURL("image/jpeg", 0.95)}" style="width:${8.5 * k}in;height:11in;display:inline-block">`;
            doc.body.replaceChildren(caja);
            await new Promise((ok) => (caja.querySelector("img").complete ? ok() : (caja.querySelector("img").onload = ok)));
            uri = await w.html2pdf().set({ ...opciones, html2canvas: { scale: 2, backgroundColor: "#ffffff" } }).from(caja).outputPdf("datauristring");
          } else {
            uri = await worker.outputPdf("datauristring");
          }
          clearTimeout(limite);
          fin(null, uri.split(",")[1]);
        } catch (err) { clearTimeout(limite); fin(err); }
      };
      doc.head.append(sc);
    };
    marco.srcdoc = html;
    document.body.append(marco);
  });
}

const RESENAS_DEFECTO = "https://search.google.com/local/writereview?placeid=ChIJ3ZKPXiGfP44RA7tdjc3ScdA";
// Correo cálido de la cotización: mismo tono de "familia" y colores azules de la marca que los recordatorios.
// (El rosado es solo para el documento PDF de la cotización.)
function htmlCorreoCotizacion(c, mensaje) {
  const a = datos.ajustes;
  const c1 = "#123c69", c2 = "#00a878", c3 = "#f4b942"; // azul, verde y dorado de la marca
  const texto = "#1f2937", suave = "#6b7280", fondo = "#f3f6fa";
  const negocio = a.nombre_negocio || NEGOCIO.nombre;
  const cli = datos.clientes.find((x) => x.id === c.cliente_id);
  // A una empresa sin contacto registrado no se le saluda con la primera palabra de la razón social.
  const nombre = cli ? (cli.nombre1 ? primerNombre(cli.nombre1) : "") : primerNombre(c.cliente_nombre);
  const its = itemsDe(c.id);
  const servicios = its.filter((i) => i.tipo !== "terceros");
  const regalos = its.filter((i) => i.obsequio);
  const ahorro = regalos.reduce((s, i) => s + (Number(i.cantidad) || 0) * (Number(i.valor_unitario) || 0), 0);
  const wa = telefonoWa(a.whatsapp_negocio);
  const textoWa = `Hola, soy ${nombre || c.cliente_nombre}. Quiero empezar con la cotización ${c.numero}.`;
  // Los correos no muestran imágenes incrustadas: se usa el logo publicado en la web.
  const logo = /^https?:/.test(a.logo_imagen ?? "") ? a.logo_imagen : LOGO_WEB;
  const resenas = a.enlace_resenas || RESENAS_DEFECTO;
  // Corazón azul de la marca (un emoji tendría su propio color).
  const corazon = `<span style="color:#1f6fc5;font-size:18px;line-height:1">&#9829;</span>`;
  const boton = (href, txt) => `<table role="presentation" cellpadding="0" cellspacing="0" align="center"><tr>
    <td style="background:${c2};border-radius:999px"><a href="${esc(href)}" style="display:inline-block;padding:15px 30px;font-size:16px;font-weight:bold;color:#ffffff;text-decoration:none">${txt}</a></td></tr></table>`;
  const intro = mensaje
    ? esc(mensaje).replace(/\n/g, "<br>")
    : `Gracias por contarnos lo que necesitas. Ya armamos tu propuesta <b>${esc(c.numero)}</b> pensando en tu negocio: ` +
      `nosotros hacemos las vueltas, las filas y el papeleo, y tú te dedicas a lo que de verdad importa.`;
  const contacto = [a.direccion_negocio && esc(a.direccion_negocio), a.whatsapp_negocio && `WhatsApp ${esc(a.whatsapp_negocio)}`,
    a.correo_negocio && esc(a.correo_negocio)].filter(Boolean).join(" · ");
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:${fondo};font-family:Arial,Helvetica,sans-serif;color:${texto}">
<div style="display:none;max-height:0;overflow:hidden">Tu cotización ${esc(c.numero)} está lista: ${pesos(c.total)}. Nosotros nos encargamos de todo.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${fondo};padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:18px;overflow:hidden">
  <tr><td style="background:${c1};padding:32px 32px 28px;text-align:center">
    <table role="presentation" cellpadding="0" cellspacing="0" align="center" style="margin:0 auto 14px"><tr>
      <td style="background:#ffffff;border-radius:16px;padding:8px"><img src="${esc(logo)}" width="72" height="72" alt="${esc(negocio)}" style="display:block;width:72px;height:72px;object-fit:contain"></td></tr></table>
    <div style="font-size:13px;letter-spacing:.12em;text-transform:uppercase;color:${c3};font-weight:bold">${esc(negocio)}</div>
    <div style="font-size:28px;line-height:1.25;color:#ffffff;font-weight:bold;margin-top:10px">Hola${nombre ? `, ${esc(nombre)}` : ""} 👋</div>
    <div style="font-size:16px;color:#cfe0f3;margin-top:8px">Tu propuesta está lista. Y nosotros, listos para acompañarte.</div>
  </td></tr>
  <tr><td style="height:5px;background:${c3}"></td></tr>
  <tr><td style="padding:30px 32px 6px;font-size:16px;line-height:1.65">
    <p style="margin:0">${intro}</p>
  </td></tr>
  <tr><td style="padding:18px 32px 6px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e5e7eb;border-radius:14px">
      <tr><td style="padding:18px 22px 6px">
        <div style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:${suave};font-weight:bold">Lo que haremos por ti</div>
      </td></tr>
      ${servicios.slice(0, 8).map((i) => `<tr><td style="padding:6px 22px;font-size:15px;color:${texto}">✅ ${esc(i.descripcion)}${i.obsequio ? ` <span style="background:${c3};color:${c1};font-size:12px;font-weight:bold;padding:2px 8px;border-radius:999px">🎁 De regalo</span>` : ""}</td></tr>`).join("")}
      ${servicios.length > 8 ? `<tr><td style="padding:6px 22px;font-size:14px;color:${suave}">y ${servicios.length - 8} servicio(s) más en el PDF</td></tr>` : ""}
      <tr><td style="padding:16px 22px 18px">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${fondo};border-radius:12px"><tr>
          <td style="padding:14px 16px;font-size:14px;color:${suave}">Valor total<br><span style="font-size:24px;font-weight:bold;color:${c1}">${pesos(c.total)}</span></td>
          <td style="padding:14px 16px;font-size:14px;color:${suave};text-align:right">📅 Cotización válida por ${Number(c.validez_dias) || 15} días hábiles<br><b style="color:${texto}">hasta el ${fechaLarga(venceCot(c))}</b></td>
        </tr></table>
        ${ahorro ? `<div style="font-size:14px;color:${c2};font-weight:bold;margin-top:10px">🎁 Incluye regalos por ${pesos(ahorro)} que no pagas.</div>` : ""}
      </td></tr>
    </table>
  </td></tr>
  <tr><td style="padding:24px 32px 6px;text-align:center">
    ${wa ? boton(`https://wa.me/${wa}?text=${encodeURIComponent(textoWa)}`, "💬 ¡Quiero empezar!") : ""}
    <div style="font-size:14px;color:${suave};margin-top:12px">o simplemente responde este correo. Te contesta una persona de nuestro equipo, no un robot.</div>
  </td></tr>
  <tr><td style="padding:24px 32px 6px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${fondo};border-radius:14px">
      <tr><td style="padding:18px 20px;font-size:15px;line-height:1.7;color:${texto}">
        <b style="color:${c1}">Así de fácil es con nosotros:</b><br>
        1️⃣ Nos dices «¡dale!» por WhatsApp o respondiendo este correo.<br>
        2️⃣ Nos envías tus documentos; nosotros revisamos que todo esté en orden.<br>
        3️⃣ Hacemos el trámite y te avisamos apenas esté listo.
      </td></tr>
    </table>
  </td></tr>
  <tr><td style="padding:18px 32px 6px;font-size:15px;line-height:1.7;color:${texto}">
    <b style="color:${c1}">Por qué los negocios nos eligen:</b><br>
    ${corazon} Te acompañamos de principio a fin, sin filas ni enredos.<br>
    ⏰ Te recordamos tus vencimientos antes de que sean un problema.<br>
    🤝 Hablas siempre con las mismas personas, que ya conocen tu negocio.
  </td></tr>
  <tr><td style="padding:22px 32px 30px">
    <p style="margin:0;font-size:15px;line-height:1.6;color:${texto}">En el PDF adjunto está el detalle completo de tu cotización. Cualquier duda, por pequeña que sea, cuéntanos.</p>
    <p style="margin:18px 0 0;font-size:16px;line-height:1.6;color:${texto}">Gracias por pensar en nosotros. Desde hoy, tu negocio también es nuestra familia. ${corazon}</p>
    <p style="margin:8px 0 0;font-size:16px;color:${texto}"><b>${esc(a.cot_firma_nombre || "Tu equipo")}</b>${a.cot_firma_nombre ? `<br><span style="font-size:14px;color:${suave}">${esc(a.cot_firma_cargo || "")}${a.cot_firma_cargo ? " · " : ""}${esc(negocio)}</span>` : ` de ${esc(negocio)}`}</p>
    <p style="margin:20px 0 0;font-size:14px;line-height:1.6;color:${suave}">¿Ya trabajaste con nosotros? Tu opinión ayuda a otros negocios a encontrarnos:
      <a href="${esc(resenas)}" style="color:${c1};font-weight:bold">⭐ déjanos tu reseña en Google</a></p>
  </td></tr>
</table>
<div style="max-width:600px;font-size:12px;line-height:1.6;color:${suave};text-align:center;padding:16px 12px">${esc(negocio)}${contacto ? `<br>${contacto}` : ""}${a.sitio_web ? `<br><a href="${esc(a.sitio_web)}" style="color:${suave}">${esc(String(a.sitio_web).replace(/^https?:\/\//, ""))}</a>` : ""}</div>
</td></tr></table></body></html>`;
}

function cotizacionCorreo(c) {
  const cli = datos.clientes.find((x) => x.id === c.cliente_id);
  const correo = c.cliente_email || cli?.email || "";
  const negocio = datos.ajustes.nombre_negocio || NEGOCIO.nombre;
  abrirModal(`Enviar ${c.numero} por correo`, `
    <div class="rejilla">
      <label class="ancho">Correo del cliente<input name="para" type="email" required value="${esc(correo)}" placeholder="cliente@correo.com"></label>
      ${correo ? "" : `<p class="ancho nota-anterior">Este cliente no tiene correo registrado. Escríbalo aquí para enviarle la cotización.</p>`}
      <label class="ancho">Asunto<input name="asunto" required value="${esc(`Cotización ${c.numero}${(() => { const n = cli?.nombre1 ? primerNombre(cli.nombre1) : (!cli ? primerNombre(c.cliente_nombre) : ""); return n ? ` para ${n}` : ""; })()} · ${negocio}`)}"></label>
      <label class="ancho">Mensaje (opcional)<textarea name="mensaje" placeholder="Si lo deja vacío, se envía un saludo con el resumen de la cotización."></textarea></label>
      <p class="ancho sutil">Se envía con el PDF adjunto${datos.ajustes.correo_negocio ? ` y una copia a ${esc(datos.ajustes.correo_negocio)}` : ""}. Las respuestas del cliente le llegan a ${esc(datos.ajustes.correo_negocio || "su correo del negocio (configúrelo en Ajustes)")}.</p>
    </div>`, async (f) => {
    const para = (f.get("para") || "").toString().trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(para)) throw new Validacion("Escriba un correo válido para el cliente.", "para");
    aviso("Preparando el PDF…", "info");
    const pdf = await pdfCotizacionBase64(c);
    const { data, error } = await sb.functions.invoke("enviar-cotizacion", { body: {
      cotizacion_id: c.id, para, asunto: f.get("asunto"), html: htmlCorreoCotizacion(c, (f.get("mensaje") || "").toString().trim()),
      pdf_base64: pdf, nombre_pdf: `${archivoCot(c).normalize("NFD").replace(/[\u0300-\u036f]/g, "")}.pdf` } });
    if (error) {
      let msg = error.message;
      try { msg = (await error.context.json()).error || msg; } catch { /* sin detalle */ }
      throw new Validacion(msg);
    }
    if (data?.error) throw new Validacion(data.error);
    if (!c.cliente_email) await sb.from("cotizaciones").update({ cliente_email: para }).eq("id", c.id);
    aviso(`Cotización enviada a ${para}${data?.copia ? ` (copia a ${data.copia})` : ""}.`);
  }, { boton: "Enviar" });
}

async function tramitesDesdeCotizacion(c, { auto = false } = {}) {
  const servs = [...new Set(itemsDe(c.id).filter((i) => i.servicio_id && i.tipo !== "terceros").map((i) => i.servicio_id))];
  if (!servs.length) return auto ? null : aviso("Esta cotización no tiene servicios del catálogo para convertir en trámites.", "advertencia");
  if (!auto && !(await confirmar(`Se crearán ${servs.length} trámite${servs.length === 1 ? "" : "s"} «En proceso» para ${c.cliente_nombre}: ` +
    servs.map((id) => servicio(id)?.nombre).join(", ") + ".", { titulo: "¿Crear los trámites?", boton: "Sí, crear" }))) return;
  const filas = servs.map((servicio_id) => ({ cliente_id: c.cliente_id, servicio_id, establecimiento_id: c.establecimiento_id,
    estado: "en_proceso", notas: `Desde la cotización ${c.numero}` }));
  const { data: creados, error } = await sb.from("tramites").insert(filas).select("*");
  if (error) return (console.error(error), aviso(mensajeError(error), "error"));
  const { error: e2 } = await sb.from("cotizaciones").update({ tramites_creados: true }).eq("id", c.id);
  if (e2) console.error(e2);
  aviso(auto
    ? `¡Cotización aceptada! Creamos ${servs.length} trámite${servs.length === 1 ? "" : "s"} «En proceso» para ${c.cliente_nombre}: ${servs.map((id) => servicio(id)?.nombre).join(", ")}. Los encuentra en la pestaña Trámites.`
    : "Trámites creados. Los encuentra en la pestaña Trámites.");
  await recargar();
  // Un correo "Recibimos tu trámite" por cada trámite creado.
  for (const t of creados ?? []) await avisarCliente(t, "iniciado");
}

// ---------------------------------------------------------------- administradores
function pintarAdmins() {
  const yo = (sesionActual || "").toLowerCase();
  $("#tabla-admins").innerHTML = `
    <table><thead><tr><th>Nombre</th><th>Correo</th><th></th></tr></thead><tbody>
    ${datos.admins.map((a) => `<tr><td>${esc(a.nombre || "")}</td><td>${esc(a.email)}</td><td>${
      a.email.toLowerCase() === yo ? '<span class="sutil">Tú</span>'
        : `<button class="btn" data-quitar-admin="${esc(a.email)}">Quitar</button>`}</td></tr>`).join("")}
    </tbody></table>`;
}
$("#form-admin").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const boton = e.target.querySelector("button");
  boton.disabled = true;
  const { data, error } = await sb.functions.invoke("invitar-admin", {
    body: { email: f.get("email"), nombre: f.get("nombre"), redirectTo: location.origin + location.pathname },
  });
  boton.disabled = false;
  let msg = error ? error.message : data?.error;
  if (error?.context?.json) msg = (await error.context.json().catch(() => null))?.error || msg;
  if (msg) return (console.error(msg), aviso(/administrador|ya es|registrad|válido|valido/i.test(msg) ? msg : mensajeError({ message: msg }), "error"));
  aviso(data?.yaExistia
    ? "Agregado. Esa persona ya tenía cuenta: que entre con «Olvidé mi contraseña»."
    : "Invitación enviada a " + f.get("email"));
  e.target.reset();
  await recargar();
});
async function quitarAdmin(email) {
  if (!(await confirmar(`${email} ya no podrá entrar al panel.`,
    { titulo: "¿Quitar este administrador?", boton: "Sí, quitar", peligro: true }))) return;
  const { error } = await sb.from("administradores").delete().eq("email", email);
  if (error) return (console.error(error), aviso(mensajeError(error), "error"));
  aviso("Administrador quitado");
  await recargar();
}

// ---------------------------------------------------------------- botones de las tablas
document.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  const id = (k) => Number(b.dataset[k]);
  const d = b.dataset;
  if (d.quitarAdmin) quitarAdmin(d.quitarAdmin);
  if (d.nuevoEst) formEstablecimiento({ cliente_id: id("nuevoEst") });
  if (d.editarEst) formEstablecimiento(datos.establecimientos.find((x) => x.id === id("editarEst")));
  if (d.ver) formTramite(datos.tramites.find((t) => t.id === id("ver")));
  if (d.editarCliente) formCliente(datos.clientes.find((c) => c.id === id("editarCliente")));
  const interesado = (k) => datos.interesados.find((i) => i.id === id(k));
  if (d.interesadoCliente) interesadoACliente(interesado("interesadoCliente"));
  if (d.borrarInteresado) borrarInteresado(interesado("borrarInteresado"));
  if (d.tramitePara) formTramite({ cliente_id: id("tramitePara") });
  if (d.renovar) {
    const viejo = datos.tramites.find((t) => t.id === id("renovar"));
    formTramite({ cliente_id: viejo.cliente_id, servicio_id: viejo.servicio_id, referencia: viejo.referencia },
      { renuevaA: viejo.id });
  }
  if (d.editarLinea) formLinea(linea(id("editarLinea")));
  if (d.servicioEn) formServicio({ linea_id: id("servicioEn") });
  if (d.editarServicio) formServicio(servicio(id("editarServicio")));
  if (d.editarTipo) formTipo(tipoNegocio(id("editarTipo")));
  if (d.sugerirA) formSugerencia({ tipo_negocio_id: d.sugerirA === "todos" ? null : id("sugerirA") });
  if (d.editarSugerencia) formSugerencia(datos.sugerencias.find((s) => s.id === id("editarSugerencia")));
  const cot = (k) => datos.cotizaciones.find((c) => c.id === id(k));
  if (d.editarCot) formCotizacion(cot("editarCot"), itemsDe(id("editarCot")));
  if (d.pdfCot) verCotizacion(cot("pdfCot"));
  if (d.waCot) cotizacionWhatsApp(cot("waCot"));
  if (d.correoCot) cotizacionCorreo(cot("correoCot"));
  if (d.duplicarCot) duplicarCotizacion(cot("duplicarCot"));
  if (d.tramitesCot) tramitesDesdeCotizacion(cot("tramitesCot"));
  if (d.cotPara) formCotizacion({ cliente_id: id("cotPara") });
  if (d.editarCarpeta) formCarpeta(datos.carpetas.find((k) => k.id === id("editarCarpeta")));
});

// ---------------------------------------------------------------- ventana
let alGuardar = null;
function abrirModal(titulo, html, guardar, { ancha = false, boton = "Guardar" } = {}) {
  $("#modal").classList.toggle("ancha", ancha);
  $("#modal-guardar").textContent = boton;
  $("#modal-titulo").textContent = titulo;
  $("#modal-cuerpo").innerHTML = html;
  estado("#modal-error", "");
  alGuardar = guardar;
  $("#modal").showModal();
}
$("#modal-cancelar").addEventListener("click", () => $("#modal").close());
$("#modal-x").addEventListener("click", () => $("#modal").close());
$("#modal-form").noValidate = true;
$("#modal-form").addEventListener("input", (e) => {
  const el = e.target;
  if (!el.classList?.contains("campo-error")) return;
  el.classList.remove("campo-error"); el.removeAttribute("aria-invalid");
  (el.closest("label") || el.parentElement).querySelector(":scope > .error-campo")?.remove();
});
$("#modal-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target;
  const boton = $("#modal-guardar");
  limpiarMarcas(form);
  estado("#modal-error", "");
  // Revisión de campos obligatorios y formatos, con el campo marcado en rojo.
  const malos = [...form.querySelectorAll("input, select, textarea")].filter((el) => !el.disabled && !el.checkValidity());
  if (malos.length) {
    malos.forEach((el) => marcarCampo(el, motivoCampo(el)));
    const nombres = [...new Set(malos.map(nombreCampo))].slice(0, 4);
    errorModal(`Falta${malos.length === 1 ? "" : "n"} o ${malos.length === 1 ? "está" : "están"} mal: ${nombres.join(", ")}${malos.length > 4 ? "…" : ""}. Los marcamos en rojo.`, malos[0]);
    return;
  }
  boton.disabled = true;
  try {
    const despues = await alGuardar(new FormData(form));
    $("#modal").close();
    await recargar();
    if (typeof despues === "function") despues();
  } catch (err) {
    console.error(err);
    if (err instanceof Validacion) {
      const els = err.campos.map((n) => form.querySelector(`[name="${n}"]`)).filter(Boolean);
      els.forEach((el) => marcarCampo(el));
      errorModal(err.message, els[0]);
    } else {
      errorModal(err.code === "23505" ? "Ya existe un registro con ese nombre o documento. No se permiten duplicados." : mensajeError(err));
    }
  } finally {
    boton.disabled = false;
  }
});
// Error visible en la ventana: recuadro arriba de los botones, aviso flotante y foco en el campo.
function errorModal(texto, campo) {
  estado("#modal-error", texto, "error");
  const caja = $("#modal-error");
  caja.classList.remove("sacudir"); void caja.offsetWidth; caja.classList.add("sacudir");
  if (campo) { campo.scrollIntoView({ block: "center", behavior: "smooth" }); campo.focus({ preventScroll: true }); }
  else caja.scrollIntoView({ block: "nearest" });
}

iniciar();
