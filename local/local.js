// Formulario "¿Qué le falta a tu local?": guarda las respuestas en Supabase (función registrar_interesado)
// y deja listo un mensaje de WhatsApp con ellas.
// El enlace acepta de dónde llega la persona: /local/?de=facebook (instagram, tiktok, google, grupos, volante…).
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "../panel/config.js";

const WHATSAPP = "573238593254";
const form = document.getElementById("formulario");
const origen = (new URLSearchParams(location.search).get("de") ?? "").toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 30);

// Los años de renovación se calculan solos, para no tener que cambiar la página cada enero.
const ano = Number(new Date().toLocaleDateString("en-CA", { timeZone: "America/Bogota" }).slice(0, 4));
const MATRICULA = [
    [String(ano), `En ${ano}`],
    [String(ano - 1), `En ${ano - 1}`],
    ["antes", `Antes de ${ano - 1}`],
    ["no", "No tengo Cámara de Comercio"],
    ["no_se", "No sé"],
];
document.getElementById("opciones-matricula").innerHTML = MATRICULA.map(([v, t]) =>
    `<label><input type="radio" name="matricula" value="${v}"><span>${t}</span></label>`).join("");

const valor = (n) => (new FormData(form).get(n) ?? "").trim().replace(/\s+/g, " ");
const etiqueta = (n) => form.querySelector(`[name="${n}"]:checked`)?.nextElementSibling.textContent ?? "";
const celular = () => {
    const n = valor("telefono").replace(/\D/g, "");
    return n.length === 12 && n.startsWith("57") ? n.slice(2) : n;
};

form.addEventListener("change", (e) => {
    if (e.target.name === "negocio") document.getElementById("caja-otro").hidden = e.target.value !== "Otro";
    quitarFalta(e.target);
});
form.addEventListener("input", (e) => quitarFalta(e.target));

function caja(campo) {
    return campo.type === "radio" ? campo.closest(".opciones") : campo.closest("label");
}
function quitarFalta(campo) {
    const c = caja(campo);
    (campo.type === "radio" ? c.parentElement : c).classList.remove("falta");
    if (c.nextElementSibling?.classList.contains("local-falta")) c.nextElementSibling.remove();
    campo.removeAttribute("aria-invalid");
}
function marcarFalta(campo, texto) {
    quitarFalta(campo);
    const c = caja(campo);
    (campo.type === "radio" ? c.parentElement : c).classList.add("falta");
    campo.setAttribute("aria-invalid", "true");
    const p = document.createElement("p");
    p.className = "local-falta";
    p.textContent = texto;
    c.after(p);
}

function revisar() {
    const faltas = [];
    const pedir = (n, ok, texto) => { if (!ok) faltas.push([form.querySelector(`[name="${n}"]`), texto]); };
    pedir("negocio", valor("negocio"), "Elige una opción.");
    if (valor("negocio") === "Otro") pedir("negocio_otro", valor("negocio_otro").length >= 2, "Escribe qué negocio es.");
    pedir("barrio", valor("barrio").length >= 2, "Escribe el barrio.");
    for (const n of ["matricula", "musica", "comida", "bomberos"]) pedir(n, valor(n), "Elige una opción.");
    pedir("nombre", valor("nombre").length >= 2, "Escribe tu nombre.");
    pedir("telefono", /^3\d{9}$/.test(celular()), "Escribe un celular de 10 números, por ejemplo 300 123 4567.");
    pedir("autoriza", form.autoriza.checked, "Marca esta casilla para poder responderte.");
    return faltas;
}

function mensajeWhatsApp(r) {
    return [
        `Hola, soy ${r.p_nombre}. Quiero saber qué le falta a mi local.`,
        "",
        `Negocio: ${r.p_negocio}`,
        `Barrio: ${r.p_barrio}`,
        `Última renovación de Cámara de Comercio: ${etiqueta("matricula")}`,
        `Música o televisor: ${etiqueta("musica")}`,
        `Comida o bebidas: ${etiqueta("comida")}`,
        `Concepto de Bomberos: ${etiqueta("bomberos")}`,
    ].join("\n");
}

async function guardar(respuestas) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/registrar_interesado`, {
        method: "POST",
        headers: { apikey: SUPABASE_ANON_KEY, "Content-Type": "application/json" },
        body: JSON.stringify(respuestas),
        signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) throw new Error(`${r.status}: ${await r.text()}`);
}

form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const general = document.getElementById("error-general");
    general.textContent = "";
    const faltas = revisar();
    if (faltas.length) {
        faltas.forEach(([campo, texto]) => marcarFalta(campo, texto));
        general.textContent = faltas.length === 1 ? "Falta una respuesta. La marcamos en rojo." : `Faltan ${faltas.length} respuestas. Las marcamos en rojo.`;
        const primero = faltas[0][0];
        primero.focus({ preventScroll: true });
        (primero.closest("fieldset") ?? primero).scrollIntoView({ block: "start" });
        return;
    }
    const respuestas = {
        p_nombre: valor("nombre"), p_telefono: celular(),
        p_negocio: valor("negocio") === "Otro" ? valor("negocio_otro") : valor("negocio"),
        p_barrio: valor("barrio"), p_matricula: valor("matricula"),
        p_musica: valor("musica") === "si", p_comida: valor("comida") === "si",
        p_bomberos: valor("bomberos"), p_autoriza: true, p_origen: origen || null,
    };
    const boton = form.querySelector("[type=submit]");
    boton.disabled = true;
    boton.textContent = "Enviando…";
    let guardado = true;
    try {
        await guardar(respuestas);
    } catch (err) {
        console.error(err);
        guardado = false;
    }
    const nombre = respuestas.p_nombre.split(" ")[0];
    document.getElementById("abrir-whatsapp").href = `https://wa.me/${WHATSAPP}?text=${encodeURIComponent(mensajeWhatsApp(respuestas))}`;
    document.getElementById("listo-titulo").textContent = guardado ? `Listo, ${nombre}` : `Falta un paso, ${nombre}`;
    document.getElementById("listo-texto").textContent = guardado
        ? "Ya tenemos tus respuestas. Envíalas también por WhatsApp y seguimos la conversación por ahí."
        : "No pudimos guardar tus respuestas en la página. Envíanoslas por WhatsApp: el mensaje ya está escrito.";
    document.querySelector(".local-check").hidden = !guardado;
    document.getElementById("paso-formulario").hidden = true;
    const listo = document.getElementById("paso-listo");
    listo.hidden = false;
    scrollTo(0, 0);
    listo.focus({ preventScroll: true });
});
