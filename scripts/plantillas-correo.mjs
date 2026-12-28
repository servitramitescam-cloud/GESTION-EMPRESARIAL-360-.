// Plantillas de los correos de aviso.
// Se usan tablas y estilos en línea porque es lo que mejor se ve en Gmail, Outlook y celulares.

const AZUL = "#123c69";
const AZUL_OSCURO = "#0b2949";
const VERDE = "#00a878";
const DORADO = "#f4b942";
const TEXTO = "#1f2937";
const SUAVE = "#6b7280";
const FONDO = "#f3f6fa";
const FUENTE = "font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const LOGO_DEFECTO = "https://www.servitramitescamaradecomercio.com/images/logo-correo.png";
// Enlace directo para dejar una reseña en la ficha de Google del negocio (el mismo del QR).
const RESENAS_DEFECTO = "https://search.google.com/local/writereview?placeid=ChIJ3ZKPXiGfP44RA7tdjc3ScdA";
// Código QR que abre la misma página de reseñas (para escanearlo con el celular si leen el correo en el computador).
const QR_DEFECTO = "https://www.servitramitescamaradecomercio.com/images/qr-resenas.png";
// Redes sociales del negocio (las mismas del pie de la página web).
const SITIO = "https://www.servitramitescamaradecomercio.com";
export const REDES = [
  { nombre: "Facebook", url: "https://www.facebook.com/gestionempresarial360", icono: `${SITIO}/images/redes/icono-facebook.png`, usuario: "Gestión Empresarial 360" },
  { nombre: "Instagram", url: "https://www.instagram.com/servigestionempresarial360/", icono: `${SITIO}/images/redes/icono-instagram.png`, usuario: "@servigestionempresarial360" },
  { nombre: "TikTok", url: "https://www.tiktok.com/@servigestion360", icono: `${SITIO}/images/redes/icono-tiktok.png`, usuario: "@servigestion360" },
];
const logo = (aj, tam) =>
  `<img src="${esc(aj.logo_url || LOGO_DEFECTO)}" width="${tam}" height="${tam}" alt="${esc(aj.nombre_negocio || "Logo")}" style="display:block;width:${tam}px;height:${tam}px;border-radius:50%;border:3px solid #ffffff;background:#ffffff">`;

export const esc = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const fecha = (iso) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "");

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto",
  "septiembre", "octubre", "noviembre", "diciembre"];
export const fechaLarga = (iso) => {
  const [a, m, d] = iso.slice(0, 10).split("-").map(Number);
  return `${d} de ${MESES[m - 1]} de ${a}`;
};

export function cuando(v) {
  if (v.dias_restantes < 0) return `venció el ${fechaLarga(v.fecha_vencimiento)}`;
  if (v.dias_restantes === 0) return "vence hoy";
  if (v.dias_restantes === 1) return "vence mañana";
  return `vence el ${fechaLarga(v.fecha_vencimiento)}, en ${v.dias_restantes} días`;
}

// Reemplaza {cliente}, {servicio}, {linea}, {fecha}, {dias} y {cuando}.
export function llenar(plantilla, v) {
  const valores = {
    cliente: saludo(v), servicio: v.servicio, linea: v.linea,
    fecha: fechaLarga(v.fecha_vencimiento), dias: v.dias_restantes, cuando: cuando(v),
  };
  return String(plantilla ?? "").replace(/\{(\w+)\}/g, (m, k) => (k in valores ? valores[k] : m));
}

// "PANADERÍA EL SOL S.A.S." se deja igual; "maría pérez" → "María".
// Saludo: el primer nombre de la persona si está registrado por partes; si no, se deduce del nombre.
function saludo(v) {
  return v.cliente_nombre1 ? primerNombre(v.cliente_nombre1) : primerNombre(v.cliente);
}
function primerNombre(nombre) {
  const n = String(nombre ?? "").trim();
  if (/\b(s\.?a\.?s|ltda|s\.?a\.?|e\.?u)\b/i.test(n) || n.split(/\s+/).length > 4) return n;
  const p = n.split(/\s+/)[0] ?? "";
  return p.charAt(0).toUpperCase() + p.slice(1).toLowerCase();
}

export function numeroWa(tel) {
  let d = String(tel ?? "").replace(/\D/g, "");
  if (d.length === 10 && d.startsWith("3")) d = "57" + d;
  return d.length >= 11 ? d : null;
}

const parrafos = (texto) =>
  String(texto ?? "").split(/\n\s*\n/).map((p) =>
    `<p style="margin:0 0 16px;font-size:16px;line-height:1.6;color:${TEXTO}">${esc(p.trim()).replace(/\n/g, "<br>")}</p>`).join("");

const boton = (href, texto, color = VERDE) =>
  `<a href="${esc(href)}" style="display:inline-block;background:${color};color:#ffffff;text-decoration:none;font-weight:700;font-size:16px;padding:14px 28px;border-radius:999px">${texto}</a>`;

function marco(contenido, preencabezado, pie) {
  return `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light"></head>
<body style="margin:0;padding:0;background:${FONDO};${FUENTE}">
<span style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(preencabezado)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${FONDO}">
<tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:18px;overflow:hidden;box-shadow:0 6px 24px rgba(18,60,105,.08)">
${contenido}
</table>
${pie}
</td></tr></table></body></html>`;
}

// ---------------------------------------------------------------- correo al cliente
export function correoCliente(v, aj) {
  const negocio = aj.nombre_negocio || "Gestión Empresarial 360";
  const vencido = v.dias_restantes < 0;
  const wa = numeroWa(aj.whatsapp_negocio);
  const resenas = aj.enlace_resenas || RESENAS_DEFECTO;
  const textoWa = `Hola, soy ${v.cliente}. Quiero que me ayuden con mi ${v.servicio}.`;
  const estado = vencido
    ? { color: "#c0392b", fondo: "#fdecea", texto: "Vencido" }
    : { color: "#9a6b00", fondo: "#fff6df", texto: v.dias_restantes <= 1 ? "Vence ya" : `Faltan ${v.dias_restantes} días` };

  const contenido = `
<tr><td style="background:linear-gradient(135deg,${AZUL},${AZUL_OSCURO});background-color:${AZUL};padding:32px 32px 30px;text-align:center">
  <table role="presentation" cellpadding="0" cellspacing="0" align="center" style="margin:0 auto 14px"><tr><td>${logo(aj, 96)}</td></tr></table>
  <div style="font-size:13px;letter-spacing:.12em;text-transform:uppercase;color:${DORADO};font-weight:700">${esc(negocio)}</div>
  <div style="font-size:28px;line-height:1.25;color:#ffffff;font-weight:800;margin-top:10px">Hola, ${esc(saludo(v))} 👋</div>
  <div style="font-size:16px;color:#cfe0f3;margin-top:8px">Estamos pendientes de tu negocio, para que tú no tengas que estarlo.</div>
</td></tr>
<tr><td style="padding:32px 32px 8px">
  ${parrafos(llenar(aj.mensaje_cliente, v))}
</td></tr>
<tr><td style="padding:0 32px 8px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e5e7eb;border-radius:14px">
    <tr><td style="padding:20px 22px">
      <div style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:${SUAVE};font-weight:700">${esc(v.linea)}</div>
      <div style="font-size:20px;font-weight:800;color:${AZUL};margin:4px 0 10px">${esc(v.servicio)}</div>
      <table role="presentation" cellpadding="0" cellspacing="0"><tr>
        <td style="font-size:15px;color:${TEXTO};padding-right:12px">📅 ${vencido ? "Venció" : "Vence"} el <b>${fechaLarga(v.fecha_vencimiento)}</b></td>
        <td><span style="display:inline-block;background:${estado.fondo};color:${estado.color};font-size:13px;font-weight:700;padding:4px 12px;border-radius:999px">${estado.texto}</span></td>
      </tr></table>
      ${v.referencia ? `<div style="font-size:14px;color:${SUAVE};margin-top:8px">Referencia: ${esc(v.referencia)}</div>` : ""}
    </td></tr>
  </table>
</td></tr>
<tr><td style="padding:24px 32px 8px;text-align:center">
  ${wa ? boton(`https://wa.me/${wa}?text=${encodeURIComponent(textoWa)}`, "💬 Escríbenos por WhatsApp") : ""}
  <div style="font-size:14px;color:${SUAVE};margin-top:12px">o simplemente responde este correo. Te contestamos nosotros, no un robot.</div>
</td></tr>
<tr><td style="padding:24px 32px 32px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${FONDO};border-radius:14px">
    <tr><td style="padding:18px 20px;font-size:15px;line-height:1.6;color:${TEXTO}">
      <b style="color:${AZUL}">Así de fácil es con nosotros:</b><br>
      1. Nos escribes. &nbsp; 2. Nosotros hacemos el trámite. &nbsp; 3. Te avisamos cuando esté listo.
    </td></tr>
  </table>
  <p style="margin:24px 0 0;font-size:16px;line-height:1.6;color:${TEXTO}">Gracias por confiar en nosotros. Tu negocio también es nuestra familia. 💙</p>
  <p style="margin:6px 0 0;font-size:16px;color:${TEXTO}"><b>Tu equipo de ${esc(negocio)}</b></p>
  <p style="margin:20px 0 0;font-size:14px;line-height:1.6;color:${SUAVE}">¿Te hemos ayudado? Tu opinión ayuda a otros negocios a encontrarnos:
    <a href="${esc(resenas)}" style="color:${AZUL};font-weight:700">⭐ déjanos tu reseña en Google</a></p>
</td></tr>`;

  const pie = `<div style="max-width:600px;font-size:12px;line-height:1.6;color:${SUAVE};text-align:center;padding:16px 12px">
  ${esc(negocio)}${aj.direccion_negocio ? " · " + esc(aj.direccion_negocio) : ""}${aj.whatsapp_negocio ? " · WhatsApp " + esc(aj.whatsapp_negocio) : ""}<br>
  ${aj.sitio_web ? `<a href="${esc(aj.sitio_web)}" style="color:${SUAVE}">${esc(aj.sitio_web.replace(/^https?:\/\//, ""))}</a><br>` : ""}
  Recibes este correo porque eres cliente nuestro. Si prefieres no recibir más recordatorios, respóndenos "no más avisos".
</div>`;

  const asunto = llenar(aj.asunto_cliente || "{cliente}, te ayudamos con tu {servicio}", v);
  const texto = `Hola, ${saludo(v)}:\n\n${llenar(aj.mensaje_cliente, v)}\n\n` +
    `${v.servicio} (${v.linea}): ${cuando(v)}.\n\n` +
    (wa ? `Escríbenos por WhatsApp: https://wa.me/${wa}\n` : "") +
    `o responde este correo.\n\nTu equipo de ${negocio}\n\n` +
    `¿Te hemos ayudado? Déjanos tu reseña en Google: ${resenas}`;
  return { subject: asunto, html: marco(contenido, `Tu ${v.servicio} ${cuando(v)}. Te ayudamos.`, pie), text: texto };
}

// ---------------------------------------------------------------- correo a los administradores
// nuevos: avisos de hoy; otros: el resto de pendientes; sugerencias: { cliente_id: [ {servicio, linea, argumento} ] }
export function correoAdmin(nuevos, otros, sugerencias, aj, panelUrl) {
  const negocio = aj.nombre_negocio || "Gestión Empresarial 360";
  const n = nuevos.length;

  const tarjeta = (v) => {
    const wa = numeroWa(v.telefono);
    const vencido = v.dias_restantes < 0;
    const sug = (sugerencias[v.cliente_id] ?? []).slice(0, 3);
    const msgWa = `Hola, ${saludo(v)}. ${llenar(aj.mensaje_cliente, v)}`;
    return `
<tr><td style="padding:0 28px 18px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e5e7eb;border-left:6px solid ${vencido ? "#c0392b" : DORADO};border-radius:12px">
  <tr><td style="padding:18px 20px">
    <div style="font-size:18px;font-weight:800;color:${AZUL}">📞 Llama a ${esc(v.cliente)}</div>
    <div style="font-size:14px;color:${SUAVE};margin-top:2px">${v.tipo_negocio ? esc(v.tipo_negocio) : "Tipo de negocio sin registrar"}</div>
    <div style="font-size:15px;color:${TEXTO};margin-top:12px;line-height:1.6">
      Compró: <b>${esc(v.servicio)}</b> <span style="color:${SUAVE}">(${esc(v.linea)})</span><br>
      ${vencido ? `<b style="color:#c0392b">Venció hace ${-v.dias_restantes} día${v.dias_restantes === -1 ? "" : "s"}</b>` : `Vence el <b>${fecha(v.fecha_vencimiento)}</b> · faltan ${v.dias_restantes} días`}
      ${v.referencia ? `<br><span style="color:${SUAVE}">Ref. ${esc(v.referencia)}</span>` : ""}
    </div>
    <div style="margin-top:12px">
      ${v.telefono ? `<a href="tel:${esc(String(v.telefono).replace(/\s/g, ""))}" style="display:inline-block;background:${AZUL};color:#fff;text-decoration:none;font-weight:700;font-size:14px;padding:8px 16px;border-radius:999px;margin:0 6px 6px 0">Llamar ${esc(v.telefono)}</a>` : `<span style="color:#c0392b;font-size:14px">Sin teléfono registrado</span>`}
      ${wa ? `<a href="https://wa.me/${wa}?text=${encodeURIComponent(msgWa)}" style="display:inline-block;background:#25d366;color:#fff;text-decoration:none;font-weight:700;font-size:14px;padding:8px 16px;border-radius:999px;margin:0 6px 6px 0">WhatsApp</a>` : ""}
    </div>
    ${sug.length ? `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eefaf5;border-radius:10px;margin-top:10px">
      <tr><td style="padding:12px 14px;font-size:14px;line-height:1.55;color:${TEXTO}">
        <b style="color:#00795a">💡 Aprovecha la llamada y ofrécele:</b>
        ${sug.map((s) => `<div style="margin-top:6px">• <b>${esc(s.servicio)}</b>${s.argumento ? ` — ${esc(s.argumento)}` : ""}</div>`).join("")}
      </td></tr>
    </table>` : (v.tipo_negocio ? "" : `<div style="font-size:13px;color:${SUAVE};margin-top:10px">Registra su tipo de negocio en el panel para ver qué más ofrecerle.</div>`)}
  </td></tr></table>
</td></tr>`;
  };

  const resto = otros.length ? `
<tr><td style="padding:6px 28px 24px">
  <div style="font-size:14px;font-weight:700;color:${AZUL};margin-bottom:8px">Otros pendientes que ya conoces (${otros.length})</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:13px;color:${TEXTO}">
    ${otros.map((v) => `<tr>
      <td style="padding:6px 0;border-top:1px solid #eef0f3">${esc(v.cliente)}</td>
      <td style="padding:6px 8px;border-top:1px solid #eef0f3">${esc(v.servicio)}</td>
      <td style="padding:6px 0;border-top:1px solid #eef0f3;text-align:right;white-space:nowrap;color:${v.dias_restantes < 0 ? "#c0392b" : TEXTO}">${fecha(v.fecha_vencimiento)}</td>
    </tr>`).join("")}
  </table>
</td></tr>` : "";

  const contenido = `
<tr><td style="background:${AZUL};padding:28px 28px 24px">
  <table role="presentation" cellpadding="0" cellspacing="0"><tr>
    <td style="padding-right:14px;vertical-align:middle">${logo(aj, 56)}</td>
    <td style="vertical-align:middle;font-size:13px;letter-spacing:.12em;text-transform:uppercase;color:${DORADO};font-weight:700">${esc(negocio)}<br><span style="color:#cfe0f3;letter-spacing:.08em">Agenda del día</span></td>
  </tr></table>
  <div style="font-size:24px;line-height:1.3;color:#ffffff;font-weight:800;margin-top:8px">¡Buenos días! ☀️ Hoy tienes ${n} cliente${n === 1 ? "" : "s"} para llamar</div>
  <div style="font-size:15px;color:#cfe0f3;margin-top:6px">Una llamada a tiempo es un cliente tranquilo, y muchas veces una venta más.</div>
</td></tr>
<tr><td style="height:22px"></td></tr>
${nuevos.map(tarjeta).join("")}
${resto}
${panelUrl ? `<tr><td style="padding:0 28px 28px;text-align:center">${boton(panelUrl, "Abrir el panel", AZUL)}</td></tr>` : ""}`;

  const vencidos = [...nuevos, ...otros].filter((v) => v.dias_restantes < 0).length;
  const asunto = `📞 Hoy: llamar a ${n} cliente${n === 1 ? "" : "s"}` + (vencidos ? ` · ${vencidos} vencido${vencidos === 1 ? "" : "s"}` : "");
  const pie = `<div style="font-size:12px;color:${SUAVE};text-align:center;padding:16px 12px">Aviso automático del panel de clientes de ${esc(negocio)}. Los textos y a quién llega se cambian en Ajustes.</div>`;
  return { subject: asunto, html: marco(contenido, nuevos.map((v) => v.cliente).join(", "), pie) };
}

// ---------------------------------------------------------------- correo al administrador: interesados nuevos de la web
export function correoInteresados(lista, aj, panelUrl) {
  const n = lista.length;
  const titulo = n === 1 ? "Una persona quiere saber qué le falta a su local" : `${n} personas quieren saber qué le falta a su local`;
  const contenido = `
<tr><td style="background:${AZUL};padding:28px;font-size:22px;line-height:1.3;color:#ffffff;font-weight:800">${titulo}</td></tr>
${lista.map((i) => `<tr><td style="padding:18px 28px;border-bottom:1px solid #eef0f3;font-size:15px;line-height:1.5;color:${TEXTO}">
  <b>${esc(i.nombre)}</b> · ${esc(i.telefono)}<br>
  <span style="color:${SUAVE}">${esc(i.negocio)}, ${esc(i.barrio)}${i.origen ? " · llegó por " + esc(i.origen) : ""}</span><br>
  <a href="https://wa.me/57${esc(i.telefono)}" style="color:${VERDE};font-weight:700">Escribirle por WhatsApp</a>
</td></tr>`).join("")}
${panelUrl ? `<tr><td style="padding:24px 28px;text-align:center">${boton(panelUrl, "Ver sus respuestas en el panel", AZUL)}</td></tr>` : ""}`;
  const pie = `<div style="font-size:12px;color:${SUAVE};text-align:center;padding:16px 12px">Aviso automático del panel de clientes de ${esc(aj.nombre_negocio || "Gestión Empresarial 360")}.</div>`;
  return { subject: titulo, html: marco(contenido, lista.map((i) => i.nombre).join(", "), pie) };
}

// ---------------------------------------------------------------- correo "terminamos tu trámite"
// Una frase cercana según lo que contrató el cliente (se busca por palabras en la línea y el servicio).
const LOGROS = [
  [/c[aá]mara|matr[ií]cula|mercantil|constituc/i, "Tu negocio ya está al día ante la Cámara de Comercio. Puedes seguir vendiendo con tranquilidad, con tus papeles en regla."],
  [/rut|dian|tributari|renta|factura/i, "Tus papeles con la DIAN quedaron en orden, sin filas ni enredos."],
  [/bombero|extintor|t[eé]cnico/i, "Tu local ya cuenta con el concepto de Bomberos. Tu negocio y tu gente están más seguros."],
  [/sanit|sanidad|salud|manipula/i, "Tu concepto sanitario quedó listo, para que atiendas a tus clientes con toda la confianza."],
  [/sayco|acinpro|osa|m[uú]sica/i, "Ya puedes poner música en tu local sin preocuparte por multas."],
  [/suelo/i, "El uso de suelo de tu local quedó revisado y en regla."],
  [/emergencia|evacuaci|simulacro/i, "Tu plan de emergencias quedó listo. Tu equipo sabrá qué hacer si algo pasa."],
  [/tr[aá]nsito|runt|veh[ií]cul|licencia|placa/i, "Tu trámite de tránsito quedó listo, para que sigas rodando sin preocupaciones."],
];
const logro = (t) =>
  (LOGROS.find(([re]) => re.test(`${t.linea} ${t.servicio}`)) ?? [, "Todo quedó listo y en orden, como te lo prometimos."])[1];

// Íconos de Facebook, Instagram y TikTok (imágenes PNG: Gmail no muestra SVG) con su nombre debajo.
function redesHtml() {
  return `<table role="presentation" cellpadding="0" cellspacing="0" align="center" style="margin:0 auto"><tr>${REDES.map((r) => `
    <td align="center" style="padding:0 12px;vertical-align:top">
      <a href="${esc(r.url)}" style="text-decoration:none;color:${AZUL}"><img src="${esc(r.icono)}" width="44" height="44" alt="${esc(r.nombre)}" style="display:block;width:44px;height:44px;margin:0 auto">
      <span style="display:block;font-size:13px;font-weight:700;color:${AZUL};margin-top:6px">${esc(r.nombre)}</span></a>
    </td>`).join("")}</tr></table>`;
}

export function correoFinalizado(t, aj) {
  const negocio = aj.nombre_negocio || "Gestión Empresarial 360";
  const nombre = saludo(t);
  const resenas = aj.enlace_resenas || RESENAS_DEFECTO;
  const wa = numeroWa(aj.whatsapp_negocio);
  const textoWa = `Hola, soy ${t.cliente}. Tengo una pregunta sobre mi ${t.servicio}.`;
  const lugar = t.establecimiento ? ` para ${t.establecimiento}` : "";

  const contenido = `
<tr><td style="background:linear-gradient(135deg,${AZUL},${AZUL_OSCURO});background-color:${AZUL};padding:32px 32px 30px;text-align:center">
  <table role="presentation" cellpadding="0" cellspacing="0" align="center" style="margin:0 auto 14px"><tr><td>${logo(aj, 96)}</td></tr></table>
  <div style="font-size:13px;letter-spacing:.12em;text-transform:uppercase;color:${DORADO};font-weight:700">${esc(negocio)}</div>
  <div style="font-size:28px;line-height:1.25;color:#ffffff;font-weight:800;margin-top:10px">¡Listo, ${esc(nombre)}! 🎉</div>
  <div style="font-size:16px;color:#cfe0f3;margin-top:8px">Terminamos tu trámite. Ya puedes estar en paz.</div>
</td></tr>
<tr><td style="padding:32px 32px 8px">
  ${parrafos(`Hoy te queremos contar una buena noticia: terminamos tu ${t.servicio}${lugar}.\n\n${logro(t)}\n\nGracias por dejar tu negocio en nuestras manos. Sabemos lo mucho que te ha costado construirlo, y para nosotros es un orgullo acompañarte.`)}
</td></tr>
<tr><td style="padding:0 32px 8px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e5e7eb;border-radius:14px">
    <tr><td style="padding:20px 22px">
      <div style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:${SUAVE};font-weight:700">${esc(t.linea)}</div>
      <div style="font-size:20px;font-weight:800;color:${AZUL};margin:4px 0 10px">${esc(t.servicio)}</div>
      <span style="display:inline-block;background:#e6f7f1;color:${VERDE};font-size:13px;font-weight:700;padding:4px 12px;border-radius:999px">✔ Terminado</span>
      ${t.referencia ? `<div style="font-size:14px;color:${SUAVE};margin-top:10px">Referencia: ${esc(t.referencia)}</div>` : ""}
      ${t.fecha_vencimiento ? `<div style="font-size:15px;color:${TEXTO};margin-top:10px">📅 Vigente hasta el <b>${fechaLarga(t.fecha_vencimiento)}</b>. No te preocupes: te escribimos antes de que venza.</div>` : ""}
    </td></tr>
  </table>
</td></tr>
<tr><td style="padding:28px 32px 8px;text-align:center">
  <div style="font-size:22px;font-weight:800;color:${AZUL}">¿Cómo te atendimos?</div>
  <div style="font-size:30px;letter-spacing:6px;color:${DORADO};margin:6px 0 10px">★★★★★</div>
  <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:${TEXTO}">Tu opinión nos ayuda muchísimo. Con un minuto de tu tiempo, otros negocios como el tuyo nos pueden encontrar y confiar en nosotros.</p>
  ${boton(resenas, "⭐ Calificar nuestro servicio", "#d99a17")}
  <div style="font-size:13px;color:${SUAVE};margin-top:10px">Se abre Google y solo eliges las estrellas. ¡Gracias de corazón!</div>
  <table role="presentation" cellpadding="0" cellspacing="0" align="center" style="margin:18px auto 0"><tr>
    <td style="padding-right:14px;vertical-align:middle"><a href="${esc(resenas)}"><img src="${esc(aj.qr_resenas_url || QR_DEFECTO)}" width="110" height="110" alt="Código QR para calificarnos en Google" style="display:block;width:110px;height:110px;border:1px solid #e5e7eb;border-radius:10px"></a></td>
    <td style="vertical-align:middle;text-align:left;font-size:13px;line-height:1.5;color:${SUAVE};max-width:180px">¿Lo estás leyendo en el computador?<br>Escanea este código con la cámara de tu celular.</td>
  </tr></table>
</td></tr>
<tr><td style="padding:28px 32px 4px;text-align:center">
  <div style="font-size:20px;font-weight:800;color:${AZUL}">Sigamos en contacto</div>
  <p style="margin:6px 0 16px;font-size:15px;line-height:1.6;color:${TEXTO}">Síguenos en redes: compartimos consejos para que tu negocio esté siempre al día.</p>
  ${redesHtml()}
</td></tr>
<tr><td style="padding:24px 32px 32px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${FONDO};border-radius:14px">
    <tr><td style="padding:18px 20px;font-size:15px;line-height:1.6;color:${TEXTO}">
      <b style="color:${AZUL}">¿Te quedó alguna duda?</b><br>
      Escríbenos cuando quieras${wa ? ` por <a href="https://wa.me/${wa}?text=${encodeURIComponent(textoWa)}" style="color:${VERDE};font-weight:700">WhatsApp</a>` : ""} o responde este correo. Siempre te contesta una persona.
    </td></tr>
  </table>
  <p style="margin:24px 0 0;font-size:16px;line-height:1.6;color:${TEXTO}">Un abrazo, y que a tu negocio le vaya muy bien. 💙</p>
  <p style="margin:6px 0 0;font-size:16px;color:${TEXTO}"><b>Tu equipo de ${esc(negocio)}</b></p>
</td></tr>`;

  const pie = `<div style="max-width:600px;font-size:12px;line-height:1.6;color:${SUAVE};text-align:center;padding:16px 12px">
  ${esc(negocio)}${aj.direccion_negocio ? " · " + esc(aj.direccion_negocio) : ""}${aj.whatsapp_negocio ? " · WhatsApp " + esc(aj.whatsapp_negocio) : ""}<br>
  ${aj.sitio_web ? `<a href="${esc(aj.sitio_web)}" style="color:${SUAVE}">${esc(aj.sitio_web.replace(/^https?:\/\//, ""))}</a><br>` : ""}
  Recibes este correo porque hicimos un trámite contigo.
</div>`;

  const texto = `¡Listo, ${nombre}!\n\nTerminamos tu ${t.servicio}${lugar}. ${logro(t)}\n\n` +
    (t.fecha_vencimiento ? `Vigente hasta el ${fechaLarga(t.fecha_vencimiento)}. Te escribimos antes de que venza.\n\n` : "") +
    `¿Cómo te atendimos? Califícanos en Google: ${resenas}\n\n` +
    (wa ? `¿Dudas? WhatsApp: https://wa.me/${wa}\n\n` : "") +
    `Síguenos en redes:\n${REDES.map((r) => `${r.nombre}: ${r.url}`).join("\n")}\n\n` +
    `Un abrazo,\nTu equipo de ${negocio}`;
  return {
    subject: `¡Listo, ${nombre}! Terminamos tu ${t.servicio} 🎉`,
    html: marco(contenido, `Terminamos tu ${t.servicio}. ¿Nos cuentas cómo te fue?`, pie),
    text: texto,
  };
}

// ---------------------------------------------------------------- correo "recibimos tu trámite"
// Se envía cuando se crea un trámite «En proceso»: le cuenta al cliente qué contrató y qué sigue.
// t: { cliente, cliente_nombre1, servicio, linea, referencia, establecimiento, tiempo (opcional, ej. "3 a 5 días hábiles") }
export function correoIniciado(t, aj) {
  const negocio = aj.nombre_negocio || "Gestión Empresarial 360";
  const nombre = saludo(t);
  const wa = numeroWa(aj.whatsapp_negocio);
  const textoWa = `Hola, soy ${t.cliente}. Quiero saber cómo va mi ${t.servicio}.`;
  const lugar = t.establecimiento ? ` para ${t.establecimiento}` : "";

  const paso = (n, titulo, detalle, estado) => {
    const color = estado === "hecho" ? VERDE : estado === "ahora" ? DORADO : "#cbd5e1";
    const marca = estado === "hecho" ? "✔" : n;
    return `<tr>
      <td style="width:40px;vertical-align:top;padding:0 0 16px">
        <div style="width:32px;height:32px;line-height:32px;border-radius:50%;background:${color};color:#ffffff;font-weight:800;font-size:15px;text-align:center">${marca}</div>
      </td>
      <td style="vertical-align:top;padding:4px 0 16px 6px;font-size:15px;line-height:1.5;color:${TEXTO}">
        <b style="color:${estado === "pendiente" ? SUAVE : AZUL}">${titulo}</b>${estado === "ahora" ? ` <span style="display:inline-block;background:#fff6df;color:#9a6b00;font-size:12px;font-weight:700;padding:2px 10px;border-radius:999px;margin-left:4px">Aquí vamos</span>` : ""}<br>
        <span style="color:${SUAVE}">${detalle}</span>
      </td>
    </tr>`;
  };

  const contenido = `
<tr><td style="background:linear-gradient(135deg,${AZUL},${AZUL_OSCURO});background-color:${AZUL};padding:32px 32px 30px;text-align:center">
  <table role="presentation" cellpadding="0" cellspacing="0" align="center" style="margin:0 auto 14px"><tr><td>${logo(aj, 96)}</td></tr></table>
  <div style="font-size:13px;letter-spacing:.12em;text-transform:uppercase;color:${DORADO};font-weight:700">${esc(negocio)}</div>
  <div style="font-size:28px;line-height:1.25;color:#ffffff;font-weight:800;margin-top:10px">¡Manos a la obra, ${esc(nombre)}! 💪</div>
  <div style="font-size:16px;color:#cfe0f3;margin-top:8px">Recibimos tu trámite y ya estamos trabajando en él.</div>
</td></tr>
<tr><td style="padding:32px 32px 8px">
  ${parrafos(`Gracias por confiar en nosotros. Desde hoy tu ${t.servicio}${lugar} está en nuestras manos.\n\nNo tienes que hacer filas ni preocuparte por los papeles: nosotros nos encargamos de todo y te contamos cómo va.`)}
</td></tr>
<tr><td style="padding:0 32px 8px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e5e7eb;border-radius:14px">
    <tr><td style="padding:20px 22px">
      <div style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:${SUAVE};font-weight:700">${esc(t.linea)}</div>
      <div style="font-size:20px;font-weight:800;color:${AZUL};margin:4px 0 10px">${esc(t.servicio)}</div>
      <span style="display:inline-block;background:#e8f0f9;color:${AZUL};font-size:13px;font-weight:700;padding:4px 12px;border-radius:999px">⏳ En proceso</span>
      ${t.establecimiento ? `<div style="font-size:14px;color:${SUAVE};margin-top:10px">Establecimiento: ${esc(t.establecimiento)}</div>` : ""}
      ${t.referencia ? `<div style="font-size:14px;color:${SUAVE};margin-top:${t.establecimiento ? 2 : 10}px">Referencia: ${esc(t.referencia)}</div>` : ""}
      ${t.tiempo ? `<div style="font-size:15px;color:${TEXTO};margin-top:10px">🗓️ Tiempo aproximado: <b>${esc(t.tiempo)}</b></div>` : ""}
    </td></tr>
  </table>
</td></tr>
<tr><td style="padding:26px 32px 4px">
  <div style="font-size:20px;font-weight:800;color:${AZUL};margin-bottom:14px">¿Qué sigue?</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
    ${paso(1, "Recibimos tu trámite", "Ya tenemos tus datos y lo que necesitas.", "hecho")}
    ${paso(2, "Lo estamos gestionando", "Hacemos las vueltas ante la entidad por ti. Si nos falta algún documento, te escribimos.", "ahora")}
    ${paso(3, "Te avisamos cuando esté listo", "Te llega un correo apenas lo terminemos.", "pendiente")}
  </table>
</td></tr>
<tr><td style="padding:8px 32px 8px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${FONDO};border-radius:14px">
    <tr><td style="padding:18px 20px;font-size:15px;line-height:1.6;color:${TEXTO}">
      <b style="color:${AZUL}">¿Quieres saber cómo va?</b><br>
      Escríbenos cuando quieras${wa ? ` por <a href="https://wa.me/${wa}?text=${encodeURIComponent(textoWa)}" style="color:${VERDE};font-weight:700">WhatsApp</a>` : ""} o responde este correo. Siempre te contesta una persona.
    </td></tr>
  </table>
</td></tr>
<tr><td style="padding:24px 32px 4px;text-align:center">
  <div style="font-size:18px;font-weight:800;color:${AZUL}">Mientras tanto, síguenos</div>
  <p style="margin:6px 0 16px;font-size:15px;line-height:1.6;color:${TEXTO}">Compartimos consejos para que tu negocio esté siempre al día.</p>
  ${redesHtml()}
</td></tr>
<tr><td style="padding:24px 32px 32px">
  <p style="margin:0;font-size:16px;line-height:1.6;color:${TEXTO}">Tu negocio también es nuestra familia. Estamos contigo. 💙</p>
  <p style="margin:6px 0 0;font-size:16px;color:${TEXTO}"><b>Tu equipo de ${esc(negocio)}</b></p>
</td></tr>`;

  const pie = `<div style="max-width:600px;font-size:12px;line-height:1.6;color:${SUAVE};text-align:center;padding:16px 12px">
  ${esc(negocio)}${aj.direccion_negocio ? " · " + esc(aj.direccion_negocio) : ""}${aj.whatsapp_negocio ? " · WhatsApp " + esc(aj.whatsapp_negocio) : ""}<br>
  ${aj.sitio_web ? `<a href="${esc(aj.sitio_web)}" style="color:${SUAVE}">${esc(aj.sitio_web.replace(/^https?:\/\//, ""))}</a><br>` : ""}
  Recibes este correo porque nos encargaste un trámite.
</div>`;

  const texto = `¡Manos a la obra, ${nombre}!\n\nRecibimos tu ${t.servicio}${lugar} y ya estamos trabajando en él.\n\n` +
    (t.referencia ? `Referencia: ${t.referencia}\n` : "") + (t.tiempo ? `Tiempo aproximado: ${t.tiempo}\n` : "") +
    `\n¿Qué sigue?\n1. Recibimos tu trámite (listo)\n2. Lo estamos gestionando (aquí vamos)\n3. Te avisamos cuando esté listo\n\n` +
    (wa ? `¿Quieres saber cómo va? WhatsApp: https://wa.me/${wa}\n\n` : "") +
    `Síguenos en redes:\n${REDES.map((r) => `${r.nombre}: ${r.url}`).join("\n")}\n\n` +
    `Un abrazo,\nTu equipo de ${negocio}`;
  return {
    subject: `${nombre}, ya estamos trabajando en tu ${t.servicio}`,
    html: marco(contenido, `Recibimos tu ${t.servicio}. Te contamos qué sigue.`, pie),
    text: texto,
  };
}
