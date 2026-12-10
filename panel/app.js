import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { SUPABASE_URL, SUPABASE_ANON_KEY, NEGOCIO } from "./config.js";

const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const $ = (sel) => document.querySelector(sel);

const ESTADOS = {
  pendiente: "Pendiente", en_proceso: "En proceso", radicado: "Radicado",
  aprobado: "Aprobado", rechazado: "Rechazado", cancelado: "Cancelado",
};
const SEMAFORO = {
  vencido: "Vencido", vence_hoy: "Vence hoy", por_vencer: "Por vencer", al_dia: "Al día",
};

const datos = { clientes: [], tipos: [], tramites: [], vencimientos: [] };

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
function dinero(n) {
  if (n == null || n === "") return "";
  return Number(n).toLocaleString("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 });
}
function aviso(texto) {
  const el = $("#aviso");
  el.textContent = texto;
  el.hidden = false;
  clearTimeout(aviso.t);
  aviso.t = setTimeout(() => (el.hidden = true), 3000);
}
function normaliza(t) {
  return String(t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}
function telefonoWa(tel) {
  let d = String(tel ?? "").replace(/\D/g, "");
  if (d.length === 10 && d.startsWith("3")) d = "57" + d; // celular colombiano
  return d.length >= 11 ? d : null;
}
function enlaceWhatsApp(v) {
  const num = telefonoWa(v.telefono);
  if (!num) return "";
  const cuando = v.dias_restantes < 0
    ? `venció el ${fecha(v.fecha_vencimiento)}`
    : v.dias_restantes === 0 ? "vence hoy"
    : `vence el ${fecha(v.fecha_vencimiento)} (en ${v.dias_restantes} días)`;
  const quien = v.establecimiento ? `${v.cliente} (${v.establecimiento})` : v.cliente;
  const texto = `Hola ${quien}, le saludamos de ${NEGOCIO.nombre}. ` +
    `Le recordamos que su trámite "${v.tipo}" ${cuando}. ` +
    `¿Desea que le ayudemos con la renovación? Quedamos atentos.`;
  return `<a class="btn mini wa" target="_blank" rel="noopener" href="https://wa.me/${num}?text=${encodeURIComponent(texto)}">WhatsApp</a>`;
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
    $("#login-error").textContent = "Falta configurar panel/config.js con los datos de Supabase.";
    return;
  }
  const { data: { session } } = await sb.auth.getSession();
  mostrar(session);
  sb.auth.onAuthStateChange((_e, s) => mostrar(s));
}

let sesionActual = null;
async function mostrar(session) {
  const email = session?.user?.email ?? null;
  if (email === sesionActual) return;
  sesionActual = email;
  $("#vista-login").hidden = !!session;
  $("#vista-app").hidden = !session;
  if (session) {
    $("#usuario-email").textContent = email;
    await recargar();
  }
}

$("#form-login").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  $("#login-error").textContent = "";
  const { error } = await sb.auth.signInWithPassword({ email: f.get("email"), password: f.get("password") });
  if (error) $("#login-error").textContent = "Correo o contraseña incorrectos.";
});
$("#btn-salir").addEventListener("click", () => sb.auth.signOut());

// ---------------------------------------------------------------- datos
async function recargar() {
  try {
    const [clientes, tipos, tramites, vencimientos] = await Promise.all([
      todo(() => sb.from("clientes").select("*").order("nombre")),
      todo(() => sb.from("tipos_tramite").select("*").order("categoria").order("nombre")),
      todo(() => sb.from("tramites").select("*, clientes(nombre, establecimiento), tipos_tramite(nombre)")
        .order("creado_en", { ascending: false })),
      todo(() => sb.from("v_vencimientos").select("*").order("fecha_vencimiento")),
    ]);
    Object.assign(datos, { clientes, tipos, tramites, vencimientos });
    if (!tipos.length) {
      aviso("Su usuario no está en la tabla 'equipo' o el esquema no está instalado.");
    }
  } catch (err) {
    console.error(err);
    aviso("No se pudieron cargar los datos: " + err.message);
  }
  pintarResumen();
  pintarClientes();
  pintarTramites();
}

// ---------------------------------------------------------------- pestañas
document.querySelectorAll(".pestana").forEach((b) => b.addEventListener("click", () => {
  document.querySelectorAll(".pestana").forEach((x) => x.classList.toggle("activa", x === b));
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
  $("#kpi-hoy").textContent = cuenta("vence_hoy");
  $("#kpi-proximos").textContent = cuenta("por_vencer");
  $("#kpi-aldia").textContent = cuenta("al_dia");

  const filas = vencimientosFiltrados();
  $("#tabla-vencimientos").innerHTML = `
    <thead><tr><th>Estado</th><th>Vence</th><th>Días</th><th>Cliente</th><th>Trámite</th><th>Teléfono</th><th></th></tr></thead>
    <tbody>${filas.length ? filas.map((v) => `
      <tr>
        <td><span class="chip ${v.semaforo}">${SEMAFORO[v.semaforo]}</span></td>
        <td>${fecha(v.fecha_vencimiento)}</td>
        <td>${v.dias_restantes}</td>
        <td>${esc(v.cliente)}${v.establecimiento ? `<br><small class="sutil">${esc(v.establecimiento)}</small>` : ""}</td>
        <td>${esc(v.tipo)}</td>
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
  const cab = ["Estado", "Vence", "Días", "Cliente", "Establecimiento", "Trámite", "Teléfono", "Correo"];
  const csv = [cab, ...vencimientosFiltrados().map((v) => [
    SEMAFORO[v.semaforo], fecha(v.fecha_vencimiento), v.dias_restantes, v.cliente,
    v.establecimiento, v.tipo, v.telefono, v.email,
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
    normaliza([c.nombre, c.documento, c.establecimiento, c.telefono, c.email].join(" ")).includes(q));
  const nTram = (id) => datos.tramites.filter((t) => t.cliente_id === id).length;
  $("#tabla-clientes").innerHTML = `
    <thead><tr><th>Cliente</th><th>Documento</th><th>Teléfono</th><th>Correo</th><th>Trámites</th><th></th></tr></thead>
    <tbody>${filas.length ? filas.map((c) => `
      <tr>
        <td>${esc(c.nombre)}${c.establecimiento ? `<br><small class="sutil">${esc(c.establecimiento)}</small>` : ""}
          ${c.activo ? "" : ` <span class="chip estado">Inactivo</span>`}</td>
        <td>${esc(c.tipo_documento)} ${esc(c.documento)}</td>
        <td>${esc(c.telefono)}</td>
        <td>${esc(c.email)}</td>
        <td>${nTram(c.id)}</td>
        <td><div class="acciones-fila">
          <button class="btn mini" data-editar-cliente="${c.id}">Editar</button>
          <button class="btn mini" data-tramite-para="${c.id}">+ Trámite</button>
        </div></td>
      </tr>`).join("") : `<tr><td colspan="6" class="vacio">Aún no hay clientes.</td></tr>`}
    </tbody>`;
}
$("#buscar-cliente").addEventListener("input", pintarClientes);
$("#btn-nuevo-cliente").addEventListener("click", () => formCliente());

function formCliente(c = {}) {
  const sel = (v, op) => op.map(([k, t]) => `<option value="${k}" ${v === k ? "selected" : ""}>${t}</option>`).join("");
  abrirModal(c.id ? "Editar cliente" : "Nuevo cliente", `
    <div class="rejilla">
      <label class="ancho">Nombre o razón social *<input name="nombre" required value="${esc(c.nombre)}"></label>
      <label>Tipo de persona<select name="tipo_persona">${sel(c.tipo_persona ?? "natural", [["natural", "Natural"], ["juridica", "Jurídica"]])}</select></label>
      <label>Nombre del negocio<input name="establecimiento" value="${esc(c.establecimiento)}"></label>
      <label>Tipo de documento<select name="tipo_documento">${sel(c.tipo_documento ?? "CC",
        [["CC", "CC"], ["NIT", "NIT"], ["CE", "CE"], ["PAS", "Pasaporte"], ["TI", "TI"], ["OTRO", "Otro"]])}</select></label>
      <label>Número de documento<input name="documento" value="${esc(c.documento)}"></label>
      <label>Celular / WhatsApp<input name="telefono" inputmode="tel" value="${esc(c.telefono)}"></label>
      <label>Correo<input name="email" type="email" value="${esc(c.email)}"></label>
      <label>Dirección<input name="direccion" value="${esc(c.direccion)}"></label>
      <label>Ciudad<input name="ciudad" value="${esc(c.ciudad ?? "Bogotá")}"></label>
      <label class="ancho">Notas<textarea name="notas">${esc(c.notas)}</textarea></label>
      <label class="check ancho"><input type="checkbox" name="activo" ${c.activo === false ? "" : "checked"}> Cliente activo</label>
    </div>`,
  async (f) => {
    const fila = {
      nombre: f.get("nombre").trim(), tipo_persona: f.get("tipo_persona"),
      establecimiento: f.get("establecimiento").trim() || null,
      tipo_documento: f.get("tipo_documento"), documento: f.get("documento").trim() || null,
      telefono: f.get("telefono").trim() || null, email: f.get("email").trim() || null,
      direccion: f.get("direccion").trim() || null, ciudad: f.get("ciudad").trim() || null,
      notas: f.get("notas").trim() || null, activo: f.get("activo") === "on",
    };
    const { error } = c.id
      ? await sb.from("clientes").update(fila).eq("id", c.id)
      : await sb.from("clientes").insert(fila);
    if (error) throw error;
    aviso("Cliente guardado");
  });
}

// ---------------------------------------------------------------- trámites
function pintarTramites() {
  const q = normaliza($("#buscar-tramite").value);
  const est = $("#filtro-estado").value;
  const filas = datos.tramites.filter((t) => (!est || t.estado === est) && (!q ||
    normaliza([t.clientes?.nombre, t.clientes?.establecimiento, t.tipos_tramite?.nombre, t.numero_radicado].join(" ")).includes(q)));
  $("#tabla-tramites").innerHTML = `
    <thead><tr><th>Cliente</th><th>Trámite</th><th>Estado</th><th>Solicitado</th><th>Vence</th><th>Valor</th><th></th></tr></thead>
    <tbody>${filas.length ? filas.map((t) => `
      <tr>
        <td>${esc(t.clientes?.nombre)}</td>
        <td>${esc(t.tipos_tramite?.nombre)}${t.numero_radicado ? `<br><small class="sutil">Rad. ${esc(t.numero_radicado)}</small>` : ""}
          ${t.renovado_por ? ` <span class="chip estado">Renovado</span>` : ""}</td>
        <td><span class="chip estado">${ESTADOS[t.estado]}</span></td>
        <td>${fecha(t.fecha_solicitud)}</td>
        <td>${fecha(t.fecha_vencimiento)}</td>
        <td>${dinero(t.valor_cobrado)}${t.valor_cobrado != null ? (t.pagado ? " ✓" : " <small class=\"sutil\">(debe)</small>") : ""}</td>
        <td><button class="btn mini" data-ver="${t.id}">Ver</button></td>
      </tr>`).join("") : `<tr><td colspan="7" class="vacio">Aún no hay trámites.</td></tr>`}
    </tbody>`;
}
$("#buscar-tramite").addEventListener("input", pintarTramites);
$("#filtro-estado").addEventListener("change", pintarTramites);
$("#btn-nuevo-tramite").addEventListener("click", () => formTramite());

async function formTramite(t = {}, { renuevaA = null } = {}) {
  if (!datos.clientes.length) return aviso("Primero cree un cliente.");
  const opCli = datos.clientes.filter((c) => c.activo || c.id === t.cliente_id).map((c) =>
    `<option value="${c.id}" ${c.id === t.cliente_id ? "selected" : ""}>${esc(c.nombre)}${c.establecimiento ? " · " + esc(c.establecimiento) : ""}</option>`).join("");
  const opTipo = datos.tipos.filter((x) => x.activo || x.id === t.tipo_id).map((x) =>
    `<option value="${x.id}" ${x.id === t.tipo_id ? "selected" : ""}>${esc(x.categoria)} · ${esc(x.nombre)}</option>`).join("");
  const opEst = Object.entries(ESTADOS).map(([k, v]) =>
    `<option value="${k}" ${k === (t.estado ?? "pendiente") ? "selected" : ""}>${v}</option>`).join("");

  let bitacora = "";
  if (t.id) {
    const { data } = await sb.from("seguimientos").select("*").eq("tramite_id", t.id).order("creado_en", { ascending: false });
    bitacora = `<div class="ancho"><strong>Seguimiento</strong>
      <ul class="bitacora">${(data ?? []).map((s) => `<li>${esc(s.nota)}<small>${new Date(s.creado_en).toLocaleString("es-CO")} · ${esc(s.autor)}</small></li>`).join("") || `<li class="sutil">Sin notas todavía.</li>`}</ul></div>`;
  }

  abrirModal(renuevaA ? "Renovar trámite" : t.id ? "Trámite" : "Nuevo trámite", `
    <div class="rejilla">
      <label class="ancho">Cliente *<select name="cliente_id" required>${opCli}</select></label>
      <label class="ancho">Tipo de trámite *<select name="tipo_id" required>${opTipo}</select></label>
      <label>Estado<select name="estado">${opEst}</select></label>
      <label>Entidad<input name="entidad" placeholder="CCB, DIAN, Secretaría…" value="${esc(t.entidad)}"></label>
      <label>N.º de radicado<input name="numero_radicado" value="${esc(t.numero_radicado)}"></label>
      <label>Fecha de solicitud<input type="date" name="fecha_solicitud" value="${esc(t.fecha_solicitud ?? new Date().toLocaleDateString("en-CA"))}"></label>
      <label>Fecha de expedición<input type="date" name="fecha_expedicion" value="${esc(t.fecha_expedicion)}"></label>
      <label>Fecha de vencimiento<input type="date" name="fecha_vencimiento" value="${esc(t.fecha_vencimiento)}">
        <small>Si la deja vacía, se calcula con la vigencia del tipo de trámite.</small></label>
      <label>Valor cobrado (COP)<input type="number" min="0" step="1000" name="valor_cobrado" value="${esc(t.valor_cobrado)}"></label>
      <label class="check"><input type="checkbox" name="pagado" ${t.pagado ? "checked" : ""}> Pagado</label>
      <label class="ancho">Notas<textarea name="notas">${esc(t.notas)}</textarea></label>
      ${bitacora}
      ${t.id ? `<label class="ancho">Agregar nota de seguimiento<textarea name="nueva_nota" placeholder="Ej.: Se llamó al cliente, envía documentos el lunes"></textarea></label>` : ""}
    </div>`,
  async (f) => {
    const fila = {
      cliente_id: Number(f.get("cliente_id")), tipo_id: Number(f.get("tipo_id")),
      estado: f.get("estado"), entidad: f.get("entidad").trim() || null,
      numero_radicado: f.get("numero_radicado").trim() || null,
      fecha_solicitud: f.get("fecha_solicitud") || undefined,
      fecha_expedicion: f.get("fecha_expedicion") || null,
      fecha_vencimiento: f.get("fecha_vencimiento") || null,
      valor_cobrado: f.get("valor_cobrado") === "" ? null : Number(f.get("valor_cobrado")),
      pagado: f.get("pagado") === "on", notas: f.get("notas").trim() || null,
    };
    if (t.id) {
      const { error } = await sb.from("tramites").update(fila).eq("id", t.id);
      if (error) throw error;
      const nota = (f.get("nueva_nota") ?? "").trim();
      if (nota) {
        const { error: e2 } = await sb.from("seguimientos").insert({ tramite_id: t.id, nota });
        if (e2) throw e2;
      }
    } else {
      const { data, error } = await sb.from("tramites").insert(fila).select("id").single();
      if (error) throw error;
      if (renuevaA) {
        const { error: e2 } = await sb.from("tramites").update({ renovado_por: data.id }).eq("id", renuevaA);
        if (e2) throw e2;
        await sb.from("seguimientos").insert({ tramite_id: renuevaA, nota: `Renovado con el trámite #${data.id}` });
      }
    }
    aviso("Trámite guardado");
  });
}

// Botones dentro de las tablas
document.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  const id = (k) => Number(b.dataset[k]);
  if (b.dataset.ver) formTramite(datos.tramites.find((t) => t.id === id("ver")));
  if (b.dataset.editarCliente) formCliente(datos.clientes.find((c) => c.id === id("editarCliente")));
  if (b.dataset.tramitePara) formTramite({ cliente_id: id("tramitePara") });
  if (b.dataset.renovar) {
    const viejo = datos.tramites.find((t) => t.id === id("renovar"));
    formTramite({ cliente_id: viejo.cliente_id, tipo_id: viejo.tipo_id, entidad: viejo.entidad }, { renuevaA: viejo.id });
  }
});

// ---------------------------------------------------------------- ventana
let alGuardar = null;
function abrirModal(titulo, html, guardar) {
  $("#modal-titulo").textContent = titulo;
  $("#modal-cuerpo").innerHTML = html;
  $("#modal-error").textContent = "";
  alGuardar = guardar;
  $("#modal").showModal();
}
$("#modal-cancelar").addEventListener("click", () => $("#modal").close());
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
    $("#modal-error").textContent = err.code === "23505"
      ? "Ya existe un cliente con ese documento."
      : "No se pudo guardar: " + err.message;
  } finally {
    boton.disabled = false;
  }
});

iniciar();
