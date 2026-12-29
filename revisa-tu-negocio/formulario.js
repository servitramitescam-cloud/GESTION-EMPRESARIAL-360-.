// Formulario "¿Qué le falta a tu local?": tres pasos cortos y un mensaje de WhatsApp con las respuestas.
// El enlace acepta de dónde llega la persona: ?de=facebook (instagram, tiktok, google, grupos, volante…).
const SERVIDOR = "https://tkakdtztdqtxxqksuhdy.supabase.co";
const CLAVE_PUBLICA = "sb_publishable_o_zPbsu4WdmlvfpzU8uHPQ_8I_EqJIW"; // pública por diseño: solo permite enviar el formulario

const WHATSAPP = "573238593254";
const form = document.getElementById("formulario");
const seguir = document.getElementById("seguir");
const atras = document.getElementById("atras");
const origen = (new URLSearchParams(location.search).get("de") ?? "").toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 30);
let paso = 1;

const valor = (n) => (new FormData(form).get(n) ?? "").trim().replace(/\s+/g, " ");
const alDia = () => [...form.querySelectorAll('[name="al_dia"]:checked')];
const celular = () => {
    const n = valor("telefono").replace(/\D/g, "");
    return n.length === 12 && n.startsWith("57") ? n.slice(2) : n;
};

function mostrarPaso(n) {
    paso = n;
    form.querySelectorAll("[data-paso]").forEach((f) => { f.hidden = Number(f.dataset.paso) !== n; });
    document.getElementById("avance").textContent = `Paso ${n} de 3`;
    seguir.textContent = n === 3 ? "Enviar" : "Seguir";
    atras.hidden = n === 1;
    document.getElementById("directo").hidden = n > 1;
    // El título solo va en el primer paso: así cada pregunta y su botón caben en la pantalla.
    document.querySelectorAll("#paso-formulario > h1, #paso-formulario > .local-intro").forEach((el) => { el.hidden = n > 1; });
    form.querySelector(`[data-paso="${n}"]`).focus({ preventScroll: true });
    scrollTo(0, 0);
}
atras.addEventListener("click", () => mostrarPaso(paso - 1));
// Al tocar el negocio se pasa solo a la siguiente pregunta (con el teclado, no: se usa «Seguir»).
form.addEventListener("click", (e) => {
    if (e.target.name === "negocio" && e.detail > 0) setTimeout(() => { if (paso === 1) mostrarPaso(2); }, 200);
});

form.addEventListener("change", (e) => {
    // "Nada o no sé" y las demás opciones se excluyen entre sí.
    if (e.target.name === "nada" && e.target.checked) alDia().forEach((c) => { c.checked = false; });
    if (e.target.name === "al_dia" && e.target.checked) form.nada.checked = false;
    quitarFalta(e.target);
});
form.addEventListener("input", (e) => quitarFalta(e.target));

const caja = (campo) => campo.closest(".opciones") ?? campo.closest("label");
function quitarFalta(campo) {
    const c = caja(campo);
    c.classList.remove("falta");
    if (c.nextElementSibling?.classList.contains("local-falta")) c.nextElementSibling.remove();
    campo.removeAttribute("aria-invalid");
}
function marcarFalta(campo, texto) {
    quitarFalta(campo);
    caja(campo).classList.add("falta");
    campo.setAttribute("aria-invalid", "true");
    const p = document.createElement("p");
    p.className = "local-falta";
    p.setAttribute("role", "alert");
    p.textContent = texto;
    caja(campo).after(p);
}

// Lo que falta en el paso que se está viendo.
function faltas() {
    if (paso === 1) return valor("negocio") ? [] : [[form.negocio[0], "Elige una opción."]];
    if (paso === 2) return alDia().length || form.nada.checked ? [] : [[form.al_dia[0], "Toca al menos una. Si no tienes, elige «Nada o no sé»."]];
    const f = [];
    if (valor("nombre").length < 2) f.push([form.nombre, "Escribe tu nombre."]);
    if (!/^3\d{9}$/.test(celular())) f.push([form.telefono, "Escribe un celular de 10 números, por ejemplo 300 123 4567."]);
    if (!form.autoriza.checked) f.push([form.autoriza, "Marca esta casilla para poder responderte."]);
    return f;
}

function mensajeWhatsApp(r) {
    const tiene = alDia().map((c) => c.nextElementSibling.textContent).join(", ");
    return [
        `Hola, soy ${r.p_nombre}. Quiero saber qué le falta a mi local.`,
        "",
        `Negocio: ${r.p_negocio}`,
        `Tengo al día: ${tiene || "nada o no sé"}`,
    ].join("\n");
}

async function guardar(respuestas) {
    const r = await fetch(`${SERVIDOR}/rest/v1/rpc/registrar_interesado`, {
        method: "POST",
        headers: { apikey: CLAVE_PUBLICA, "Content-Type": "application/json" },
        body: JSON.stringify(respuestas),
        signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) throw new Error(`${r.status}: ${await r.text()}`);
}

form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const pendientes = faltas();
    if (pendientes.length) {
        pendientes.forEach(([campo, texto]) => marcarFalta(campo, texto));
        pendientes[0][0].focus();
        return;
    }
    if (paso < 3) return mostrarPaso(paso + 1);

    const respuestas = {
        p_nombre: valor("nombre"), p_telefono: celular(), p_negocio: valor("negocio"),
        p_al_dia: alDia().map((c) => c.value), p_autoriza: true, p_origen: origen || null,
    };
    seguir.disabled = atras.disabled = true;
    seguir.textContent = "Enviando…";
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
