import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { SUPABASE_URL, SUPABASE_ANON_KEY, NEGOCIO } from "./config.js";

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
  tiposNegocio: [], sugerencias: [], admins: [], establecimientos: [] };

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
class Validacion extends Error {}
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
  const msg = `Hola, ${((p) => p.charAt(0) + p.slice(1).toLowerCase())(String(v.cliente).split(/\s+/)[0])}. ` + llenarPlantilla(datos.ajustes.mensaje_cliente ||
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
    const [clientes, lineas, servicios, tramites, vencimientos, tiposNegocio, sugerencias, admins, establecimientos] = await Promise.all([
      todo(() => sb.from("clientes").select("*").order("nombre")),
      todo(() => sb.from("lineas").select("*").order("orden").order("nombre")),
      todo(() => sb.from("servicios").select("*").order("nombre")),
      todo(() => sb.from("tramites").select("*").order("creado_en", { ascending: false })),
      todo(() => sb.from("v_vencimientos").select("*").order("fecha_vencimiento")),
      todo(() => sb.from("tipos_negocio").select("*").order("nombre")),
      todo(() => sb.from("sugerencias").select("*").order("id")),
      todo(() => sb.from("administradores").select("*").order("email")),
      todo(() => sb.from("establecimientos").select("*").order("nombre")),
    ]);
    const { data: ajustes, error } = await sb.from("ajustes").select("*").eq("id", 1).maybeSingle();
    if (error) throw error;
    Object.assign(datos, { clientes, lineas, servicios, tramites, vencimientos, ajustes: ajustes ?? {},
      tiposNegocio, sugerencias, admins, establecimientos });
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
  pintarClientes();
  pintarTramites();
  pintarCatalogo();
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

// ---------------------------------------------------------------- clientes
function pintarClientes() {
  const q = normaliza($("#buscar-cliente").value);
  const filas = datos.clientes.filter((c) => !q ||
    normaliza([c.nombre, c.documento, c.telefono, c.email].join(" ")).includes(q));
  const nTram = (id) => datos.tramites.filter((t) => t.cliente_id === id).length;
  $("#tabla-clientes").innerHTML = `
    <thead><tr><th>Cliente</th><th>Negocio</th><th>Documento</th><th>Teléfono</th><th>Correo</th><th>Ubicación</th><th>Establec.</th><th>Trámites</th><th></th></tr></thead>
    <tbody>${filas.length ? filas.map((c) => `
      <tr class="${c.activo ? "" : "inactivo"}">
        <td>${esc(c.nombre)}</td>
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
      <label>Placa<input name="placa" inputmode="numeric" maxlength="3" value="${esc(p.placa)}"></label>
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
  if (partes && !direccion) throw new Validacion("Complete la dirección: tipo de vía, número, # número y placa.");
  return { direccion: direccion?.toUpperCase() ?? null, direccion_partes: partes, ciudad: (f.get("ciudad") || "").toUpperCase() || null };
}

function armarDireccion(p) {
  if (!p?.tipo_via || !p.numero || !p.cruce || !p.placa) return null;
  const via = [p.tipo_via, p.numero + (p.letra || ""), p.bis, p.cuadrante].filter(Boolean).join(" ");
  const cruce = `# ${p.cruce}${p.letra_cruce || ""}-${p.placa}${p.cuadrante_cruce ? " " + p.cuadrante_cruce : ""}`;
  const comp = p.complemento && p.complemento_valor ? `, ${p.complemento} ${p.complemento_valor}` : "";
  return `${via} ${cruce}${comp}`;
}
function partesDireccion(f) {
  const v = (k) => (f.get(k) ?? "").toString().trim().toUpperCase();
  const p = {
    tipo_via: f.get("tipo_via") || "", numero: v("numero").replace(/\D/g, ""), letra: f.get("letra") || "",
    bis: f.get("bis") || "", cuadrante: f.get("cuadrante") || "", cruce: v("cruce").replace(/\D/g, ""),
    letra_cruce: f.get("letra_cruce") || "", placa: v("placa").replace(/\D/g, ""),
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
      <label class="ancho">Nombre o razón social *<input name="nombre" required class="mayus" value="${esc(c.nombre)}"></label>
      <label class="ancho">Tipo de negocio<select name="tipo_negocio_id"><option value="">Sin definir</option>${datos.tiposNegocio
        .filter((t) => t.activo || t.id === c.tipo_negocio_id).map((t) =>
        `<option value="${t.id}" ${t.id === c.tipo_negocio_id ? "selected" : ""}>${esc(t.nombre)}</option>`).join("")}</select></label>
      <label>Tipo de documento<select name="tipo_documento">${docs.map(([k, t]) =>
        `<option value="${k}" ${(c.tipo_documento ?? "CC") === k ? "selected" : ""}>${t}</option>`).join("")}</select></label>
      <div class="doc-fila">
        <label>Número de documento<input name="documento" inputmode="numeric" placeholder="Sin puntos ni espacios" value="${esc(numDoc)}"></label>
        <label class="dv" ${(c.tipo_documento ?? "CC") === "NIT" ? "" : "hidden"}>DV<input name="dv" inputmode="numeric" maxlength="1" value="${esc(dvDoc)}"></label>
      </div>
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
        if (!num) throw new Validacion("El número de documento solo debe tener dígitos.");
        documento = num;
        if (tipo === "NIT") {
          const dv = soloDigitos(f.get("dv"));
          if (dv === "") throw new Validacion("Escriba el dígito de verificación (DV) del NIT.");
          if (Number(dv) !== digitoVerificacion(num))
            throw new Validacion(`El dígito de verificación no corresponde al NIT ${num} (debería ser ${digitoVerificacion(num)}).`);
          documento = `${num}-${dv}`;
        }
      }
    }
    const telefono = celularNormalizado(f.get("telefono"));
    if (telefono && telefono.length !== 10) throw new Validacion("El celular debe tener 10 dígitos, por ejemplo 3001234567.");
    const fila = {
      nombre: (texto(f, "nombre") ?? "").replace(/\s+/g, " ").toUpperCase(), tipo_documento: tipo, documento,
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
        throw new Validacion(`Ese documento ya es de ${igual.nombre} (${n} establecimiento${n === 1 ? "" : "s"}). Si es otro local, agréguelo como establecimiento de ese cliente.`);
      }
    }
    const { error } = c.id
      ? await sb.from("clientes").update(fila).eq("id", c.id)
      : await sb.from("clientes").insert(fila);
    if (error) throw error;
    aviso("Cliente guardado");
  });
  activarVistaDireccion();
  const form = $("#modal-form");
  form.tipo_documento.addEventListener("change", () => (form.querySelector(".dv").hidden = form.tipo_documento.value !== "NIT"));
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
    if (t.id) {
      const { error } = await sb.from("tramites").update(fila).eq("id", t.id);
      if (error) throw error;
    } else {
      const { data, error } = await sb.from("tramites").insert(fila).select("id").single();
      if (error) throw error;
      if (renuevaA) {
        const { error: e2 } = await sb.from("tramites").update({ renovado_por: data.id }).eq("id", renuevaA);
        if (e2) throw e2;
      }
    }
    aviso("Trámite guardado");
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

// ---------------------------------------------------------------- catálogo
function pintarCatalogo() {
  const filas = datos.lineas.map((l) => {
    const servs = datos.servicios.filter((s) => s.linea_id === l.id);
    return `
      <tr class="grupo ${l.activo ? "" : "inactivo"}">
        <td colspan="4">${esc(l.nombre)}${l.activo ? "" : " (inactiva)"}</td>
        <td><div class="acciones-fila">
          <button class="btn mini" data-editar-linea="${l.id}">Editar</button>
          <button class="btn mini" data-servicio-en="${l.id}">+ Servicio</button>
        </div></td>
      </tr>
      ${servs.map((s) => `
      <tr class="${s.activo ? "" : "inactivo"}">
        <td style="padding-left:28px">${esc(s.nombre)}${s.activo ? "" : " (inactivo)"}</td>
        <td>${vigenciaTexto(s.vigencia_meses)}</td>
        <td>${s.vigencia_meses == null ? "—" : `${s.dias_aviso} días antes`}</td>
        <td>${((n) => `${n} trámite${n === 1 ? "" : "s"}`)(datos.tramites.filter((t) => t.servicio_id === s.id).length)}</td>
        <td><button class="btn mini" data-editar-servicio="${s.id}">Editar</button></td>
      </tr>`).join("") || `<tr><td colspan="5" class="sutil" style="padding-left:28px">Sin servicios.</td></tr>`}`;
  }).join("");
  $("#tabla-catalogo").innerHTML = `
    <thead><tr><th>Línea / servicio</th><th>Duración del documento</th><th>Aviso por correo</th><th>Uso</th><th></th></tr></thead>
    <tbody>${filas || `<tr><td colspan="5" class="vacio">Aún no hay líneas.</td></tr>`}</tbody>`;
}
$("#btn-nueva-linea").addEventListener("click", () => formLinea());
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
    };
    const { error } = s.id
      ? await sb.from("servicios").update(fila).eq("id", s.id)
      : await sb.from("servicios").insert(fila);
    if (error) throw error;
    aviso("Servicio guardado");
  });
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
  };
  const { error } = await sb.from("ajustes").upsert({ id: 1, ...fila });
  if (error) return (console.error(error), aviso(mensajeError(error), "error"));
  aviso("Ajustes guardados");
  await recargar();
});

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
});

// ---------------------------------------------------------------- ventana
let alGuardar = null;
function abrirModal(titulo, html, guardar) {
  $("#modal-titulo").textContent = titulo;
  $("#modal-cuerpo").innerHTML = html;
  estado("#modal-error", "");
  alGuardar = guardar;
  $("#modal").showModal();
}
$("#modal-cancelar").addEventListener("click", () => $("#modal").close());
$("#modal-x").addEventListener("click", () => $("#modal").close());
$("#modal-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const boton = $("#modal-guardar");
  boton.disabled = true;
  try {
    await alGuardar(new FormData(e.target));
    $("#modal").close();
    await recargar();
  } catch (err) {
    console.error(err);
    estado("#modal-error", err instanceof Validacion ? err.message
      : err.code === "23505" ? "Ya existe un registro con ese nombre o documento. No se permiten duplicados."
      : mensajeError(err), err instanceof Validacion ? "advertencia" : "error");
    $("#modal-error").scrollIntoView({ block: "nearest" });
  } finally {
    boton.disabled = false;
  }
});

iniciar();
