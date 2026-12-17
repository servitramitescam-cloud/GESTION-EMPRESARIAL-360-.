// =====================================================================
// Documento de cotización (HTML listo para imprimir o guardar como PDF).
// Todo lo visual sale de "ajustes": logo, colores, letra, datos y textos.
// Así, si cambia la identidad de la marca, basta con cambiarla en el panel.
// =====================================================================

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => (
  { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const parrafos = (t) => esc(t).replace(/\r?\n/g, "<br>");

export const FUENTES = ["Plus Jakarta Sans", "Montserrat", "Poppins", "Inter", "Lato", "Nunito", "Raleway", "Lora", "Merriweather"];

export function pesos(n) {
  return new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 })
    .format(Math.round(Number(n) || 0)).replace(/\s/g, " ");
}
export function fechaLarga(iso) {
  if (!iso) return "";
  const [a, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(a, m - 1, d).toLocaleDateString("es-CO", { day: "numeric", month: "long", year: "numeric" });
}
// Festivos de Colombia (Ley 51 de 1983, «Ley Emiliani»): fijos, trasladados al lunes y los de Semana Santa.
const festivosCache = {};
export function festivosColombia(anio) {
  if (festivosCache[anio]) return festivosCache[anio];
  const f = (m, d) => new Date(Date.UTC(anio, m - 1, d));
  const alLunes = (d) => { const x = new Date(d); while (x.getUTCDay() !== 1) x.setUTCDate(x.getUTCDate() + 1); return x; };
  // Domingo de Pascua (algoritmo de Meeus/Butcher).
  const a = anio % 19, b = Math.floor(anio / 100), c = anio % 100, d = Math.floor(b / 4), e = b % 4;
  const g = Math.floor((8 * b + 13) / 25), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 19 * l) / 433);
  const mes = Math.floor((h + l - 7 * m + 90) / 25), dia = (h + l - 7 * m + 33 * mes + 19) % 32;
  const pascua = f(mes, dia);
  const masPascua = (n) => { const x = new Date(pascua); x.setUTCDate(x.getUTCDate() + n); return x; };
  const lista = [
    f(1, 1), f(5, 1), f(7, 20), f(8, 7), f(12, 8), f(12, 25),
    ...[[1, 6], [3, 19], [6, 29], [8, 15], [10, 12], [11, 1], [11, 11]].map(([mm, dd]) => alLunes(f(mm, dd))),
    masPascua(-3), masPascua(-2), masPascua(43), masPascua(64), masPascua(71),
  ];
  return (festivosCache[anio] = new Set(lista.map((x) => x.toISOString().slice(0, 10))));
}
export function esDiaHabil(iso) {
  const [a, m, d] = iso.split("-").map(Number);
  const dia = new Date(Date.UTC(a, m - 1, d)).getUTCDay();
  return dia !== 0 && dia !== 6 && !festivosColombia(a).has(iso);
}
// Suma días hábiles (sin sábados, domingos ni festivos de Colombia).
export function sumarDiasHabiles(iso, dias) {
  const [a, m, d] = iso.slice(0, 10).split("-").map(Number);
  const x = new Date(Date.UTC(a, m - 1, d));
  let n = Number(dias || 0);
  while (n > 0) {
    x.setUTCDate(x.getUTCDate() + 1);
    if (esDiaHabil(x.toISOString().slice(0, 10))) n--;
  }
  return x.toISOString().slice(0, 10);
}
export function sumarDias(iso, dias) {
  const [a, m, d] = iso.slice(0, 10).split("-").map(Number);
  const f = new Date(Date.UTC(a, m - 1, d + Number(dias || 0)));
  return f.toISOString().slice(0, 10);
}

// Totales: igual que en la base de datos. El IVA va solo sobre los honorarios (menos el descuento).
export function calcularTotales(items, ivaPct = 0, descuento = 0) {
  const valor = (i) => (Number(i.cantidad) || 0) * (Number(i.valor_unitario) || 0);
  const suma = (tipo) => items.filter((i) => (i.tipo || "honorarios") === tipo && !i.obsequio).reduce((acc, i) => acc + valor(i), 0);
  const honorarios = suma("honorarios");
  const terceros = suma("terceros");
  const obsequios = items.filter((i) => i.obsequio).reduce((acc, i) => acc + valor(i), 0);
  const base = Math.max(honorarios - (Number(descuento) || 0), 0);
  const iva = Math.round(base * (Number(ivaPct) || 0) / 100);
  return { honorarios, terceros, obsequios, descuento: Number(descuento) || 0, base, iva, total: base + iva + terceros };
}

// ---------------------------------------------------------------- valor en letras
const UNIDADES = ["", "un", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez", "once", "doce",
  "trece", "catorce", "quince", "dieciséis", "diecisiete", "dieciocho", "diecinueve", "veinte", "veintiún", "veintidós",
  "veintitrés", "veinticuatro", "veinticinco", "veintiséis", "veintisiete", "veintiocho", "veintinueve"];
const DECENAS = ["", "", "", "treinta", "cuarenta", "cincuenta", "sesenta", "setenta", "ochenta", "noventa"];
const CENTENAS = ["", "ciento", "doscientos", "trescientos", "cuatrocientos", "quinientos", "seiscientos", "setecientos",
  "ochocientos", "novecientos"];
function hasta999(n) {
  if (n === 0) return "";
  if (n === 100) return "cien";
  const c = Math.floor(n / 100), r = n % 100;
  let t = r < 30 ? UNIDADES[r] : DECENAS[Math.floor(r / 10)] + (r % 10 ? " y " + UNIDADES[r % 10] : "");
  return [CENTENAS[c], t].filter(Boolean).join(" ");
}
export function numeroALetras(valor) {
  let n = Math.round(Math.abs(Number(valor) || 0));
  if (n === 0) return "cero pesos";
  if (n === 1) return "un peso";
  const partes = [];
  const millones = Math.floor(n / 1e6), miles = Math.floor((n % 1e6) / 1000), resto = n % 1000;
  if (millones) {
    const mm = Math.floor(millones / 1000), m = millones % 1000;
    if (mm) partes.push(mm === 1 ? "mil" : hasta999(mm) + " mil");
    if (m) partes.push(hasta999(m));
    partes.push(millones === 1 ? "millón" : "millones");
  }
  if (miles) partes.push(miles === 1 ? "mil" : hasta999(miles) + " mil");
  if (resto) partes.push(hasta999(resto));
  const texto = partes.join(" ").replace(/\s+/g, " ");
  // "un millón de pesos", "dos millones de pesos", pero "un millón doscientos mil pesos".
  return texto + (!miles && !resto && millones ? " de pesos" : " pesos");
}

// ---------------------------------------------------------------- colores
function rgb(hex) {
  const h = String(hex || "").replace("#", "");
  const v = h.length === 3 ? h.split("").map((c) => c + c).join("") : h.padEnd(6, "0").slice(0, 6);
  return [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16) || 0);
}
export function mezclar(hex, con, p) {
  const a = rgb(hex), b = rgb(con);
  return "#" + a.map((x, i) => Math.round(x + (b[i] - x) * p).toString(16).padStart(2, "0")).join("");
}
export function textoSobre(hex) {
  const [r, g, b] = rgb(hex).map((c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.45 ? "#17202a" : "#ffffff";
}
export function colorValido(c, defecto) {
  return /^#[0-9a-f]{6}$/i.test(String(c || "")) ? c : defecto;
}

// ---------------------------------------------------------------- documento
export function htmlCotizacion(cot, items, aj = {}, { logoDefecto = "" } = {}) {
  const c1 = colorValido(aj.color_principal, "#5b2a86");
  const c2 = colorValido(aj.color_secundario, "#e0457b");
  const c3 = colorValido(aj.color_acento, "#ffc857");
  const fuente = FUENTES.includes(aj.fuente) ? aj.fuente : "Montserrat";
  const serif = ["Lora", "Merriweather"].includes(fuente);
  const banda = (aj.cot_estilo || "claro") === "banda";
  const logo = aj.logo_imagen || logoDefecto;
  const negocio = aj.nombre_negocio || "Gestión Empresarial 360";
  const t = calcularTotales(items, cot.iva_pct, cot.descuento);
  const dias = Number(cot.validez_dias) || 15;
  const vence = sumarDiasHabiles(cot.fecha, dias);
  // «Preparada para»: la persona como título y la razón social debajo.
  const titular = cot.cliente_persona || cot.cliente_razon || cot.cliente_nombre;
  const empresa = cot.cliente_razon && cot.cliente_razon !== titular ? cot.cliente_razon : "";
  const hon = items.filter((i) => (i.tipo || "honorarios") === "honorarios");
  const ter = items.filter((i) => i.tipo === "terceros");
  let n = 0;
  // Los servicios de una misma carpeta van juntos, bajo el nombre de la carpeta.
  const filas = (lista) => {
    const orden = [...lista.filter((i) => !i.carpeta)];
    for (const c of [...new Set(lista.filter((i) => i.carpeta).map((i) => i.carpeta))])
      orden.push(...lista.filter((i) => i.carpeta === c));
    let carpeta = null;
    return orden.map((i) => {
      const sub = (Number(i.cantidad) || 0) * (Number(i.valor_unitario) || 0);
      const cab = i.carpeta && i.carpeta !== carpeta ? `<tr class="carpeta"><td></td><td colspan="4">📁 ${esc(i.carpeta)}</td></tr>` : "";
      carpeta = i.carpeta || null;
      return `${cab}
      <tr class="${i.obsequio ? "regalo" : ""}">
        <td class="num">${++n}</td>
        <td><b>${esc(i.descripcion)}</b>${i.obsequio ? ` <span class="sello">Obsequio</span>` : ""}${i.detalle ? `<small>${parrafos(i.detalle)}</small>` : ""}</td>
        <td class="der">${Number(i.cantidad) % 1 ? Number(i.cantidad).toLocaleString("es-CO") : Number(i.cantidad)}</td>
        <td class="der">${i.obsequio ? `<s>${pesos(i.valor_unitario)}</s>` : pesos(i.valor_unitario)}</td>
        <td class="der fuerte">${i.obsequio ? `<s>${pesos(sub)}</s> $ 0` : pesos(sub)}</td>
      </tr>`;
    }).join("");
  };
  const grupos = ter.length
    ? `${hon.length ? `<tr class="grupo"><td colspan="5">Honorarios por nuestros servicios</td></tr>${filas(hon)}` : ""}
       <tr class="grupo"><td colspan="5">Tasas y derechos de las entidades <span>(pago a terceros)</span></td></tr>${filas(ter)}`
    : filas(hon);
  const contacto = [
    aj.nit_negocio && `NIT ${esc(aj.nit_negocio)}`,
    aj.direccion_negocio && esc(aj.direccion_negocio),
    aj.whatsapp_negocio && `WhatsApp ${esc(aj.whatsapp_negocio)}`,
    aj.correo_negocio && esc(aj.correo_negocio),
    aj.sitio_web && esc(String(aj.sitio_web).replace(/^https?:\/\//, "").replace(/\/$/, "")),
  ].filter(Boolean);
  const cliente = [
    cot.cliente_documento && `Documento: ${esc(cot.cliente_documento)}`,
    cot.cliente_telefono && `Celular: ${esc(cot.cliente_telefono)}`,
    cot.cliente_email && esc(cot.cliente_email),
    cot.cliente_direccion && esc(cot.cliente_direccion),
  ].filter(Boolean);
  const introduccion = cot.introduccion ?? aj.cot_introduccion;
  const condiciones = cot.condiciones ?? aj.cot_condiciones;
  const formaPago = cot.forma_pago ?? aj.cot_forma_pago;

  return `<!DOCTYPE html>
<html lang="es"><head><meta charset="UTF-8">
<title>${esc(cot.numero || "Cotización")} · ${esc(cot.cliente_nombre)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=${encodeURIComponent(fuente)}:wght@400;500;600;700;800&display=swap">
<style>
  @page { size: letter; margin: 12mm 13mm 14mm; }
  :root { --c1: ${c1}; --c2: ${c2}; --c3: ${c3}; --t1: ${textoSobre(c1)}; --t2: ${textoSobre(c2)};
    --c1-suave: ${mezclar(c1, "#ffffff", 0.92)}; --c2-suave: ${mezclar(c2, "#ffffff", 0.9)}; --c1-oscuro: ${mezclar(c1, "#000000", 0.25)}; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  html { background: #e9edf2; }
  body { margin: 0; font-family: "${fuente}", ${serif ? "Georgia, serif" : "system-ui, 'Segoe UI', Arial, sans-serif"};
    color: #1f2933; font-size: 10.5pt; line-height: 1.45; }
  .hoja { width: 8.5in; min-height: 11in; margin: 24px auto; padding: 12mm 13mm 14mm; background: #fff;
    box-shadow: 0 10px 40px rgba(0,0,0,.15); display: flex; flex-direction: column; }
  @media print { html { background: #fff; } .hoja { width: auto; min-height: 0; margin: 0; padding: 0; box-shadow: none; } }
  .cab { display: flex; justify-content: space-between; align-items: center; gap: 18px; padding: 20px 24px;
    border-radius: 14px; position: relative; overflow: hidden; }
  .cab.banda { background: var(--c1); color: var(--t1); }
  .cab.banda::after { content: ""; position: absolute; right: -60px; top: -60px; width: 220px; height: 220px; border-radius: 50%;
    background: var(--c2); opacity: .22; }
  .cab.claro { background: #fff; color: var(--c1); border: 1px solid #e4e8ee; border-bottom: 5px solid var(--c2); }
  .marca { display: flex; align-items: center; gap: 16px; position: relative; z-index: 1; }
  .logo { width: 74px; height: 74px; border-radius: 14px; background: #fff; display: grid; place-items: center; padding: 6px; flex: none; }
  .cab.claro .logo { border: 1px solid #eef1f5; }
  .logo img { max-width: 100%; max-height: 100%; object-fit: contain; }
  .marca h1 { margin: 0; font-size: 17pt; line-height: 1.1; font-weight: 800; letter-spacing: -.01em; }
  .marca p { margin: 4px 0 0; font-size: 9.5pt; opacity: .85; }
  .doc { text-align: right; position: relative; z-index: 1; }
  .doc span { display: block; font-size: 8.5pt; letter-spacing: .22em; font-weight: 700; opacity: .85; }
  .doc b { display: block; font-size: 19pt; font-weight: 800; letter-spacing: .01em; line-height: 1.15; }
  .doc i { display: inline-block; margin-top: 6px; font-style: normal; font-size: 8.5pt; font-weight: 700; padding: 3px 10px;
    border-radius: 99px; background: var(--c3); color: ${textoSobre(c3)}; }
  .meta { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin: 14px 0; }
  .meta div { background: var(--c1-suave); border-radius: 10px; padding: 8px 12px; font-size: 8.5pt; color: #52606d; }
  .meta b { display: block; font-size: 10.5pt; color: var(--c1-oscuro); }
  .meta small { display: block; font-size: 8pt; color: #52606d; }
  .partes { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  .parte { border: 1px solid #e4e8ee; border-radius: 12px; padding: 12px 14px; }
  .parte h3 { margin: 0 0 4px; font-size: 8pt; letter-spacing: .14em; text-transform: uppercase; color: var(--c2); }
  .parte .nombre { font-size: 11.5pt; font-weight: 800; color: var(--c1-oscuro); }
  .parte .empresa { font-size: 10pt; font-weight: 700; color: var(--c2); margin: 1px 0 3px; }
  .parte p { margin: 2px 0 0; font-size: 9pt; color: #52606d; }
  .asunto { margin: 16px 0 4px; font-size: 11pt; color: var(--c1-oscuro); }
  .intro { margin: 0 0 12px; color: #3e4c59; }
  table.items { width: 100%; border-collapse: separate; border-spacing: 0; margin-top: 8px; }
  .items th { background: var(--c1); color: var(--t1); font-size: 8.5pt; text-transform: uppercase; letter-spacing: .06em;
    text-align: left; padding: 9px 10px; font-weight: 700; }
  .items th:first-child { border-radius: 10px 0 0 10px; } .items th:last-child { border-radius: 0 10px 10px 0; }
  .items td { padding: 9px 10px; border-bottom: 1px solid #edf0f4; vertical-align: top; }
  .items td small { display: block; color: #66727f; font-size: 8.5pt; margin-top: 2px; }
  .items tr { break-inside: avoid; }
  .items tr.grupo td { background: var(--c2-suave); color: var(--c1-oscuro); font-weight: 700; font-size: 9pt; padding: 6px 10px; border: 0; }
  .items tr.grupo span { font-weight: 500; color: #52606d; }
  .items tr.carpeta td { padding: 8px 10px 2px; font-weight: 800; color: var(--c2); border: 0; font-size: 9.5pt; }
  .items tr.regalo td { background: ${mezclar(c3, "#ffffff", 0.85)}; }
  .items s { color: #9aa5b1; font-weight: 500; margin-right: 4px; }
  .sello { display: inline-block; font-size: 7.5pt; font-weight: 800; letter-spacing: .06em; text-transform: uppercase;
    padding: 1px 8px; border-radius: 99px; background: var(--c3); color: ${textoSobre(c3)}; vertical-align: 1px; }
  .vigencia { margin-top: 8px; font-size: 9pt; color: #52606d; }
  .vigencia b { color: var(--c1-oscuro); }
  .ahorro { margin-top: 8px; font-size: 9pt; font-weight: 700; color: var(--c2); }
  .num { width: 28px; color: #9aa5b1; font-weight: 700; }
  .der { text-align: right; white-space: nowrap; } .fuerte { font-weight: 700; }
  .resumen { display: grid; grid-template-columns: 1fr 300px; gap: 18px; margin-top: 14px; align-items: start; break-inside: avoid; }
  .letras { background: var(--c1-suave); border-left: 4px solid var(--c3); border-radius: 8px; padding: 10px 12px; font-size: 9pt; }
  .letras b { color: var(--c1-oscuro); }
  .obs { margin-top: 10px; font-size: 9pt; color: #3e4c59; }
  table.totales { width: 100%; border-collapse: collapse; }
  .totales td { padding: 5px 4px; font-size: 9.5pt; } .totales td:last-child { text-align: right; white-space: nowrap; }
  .totales tr.total td { background: var(--c2); color: var(--t2); font-size: 12.5pt; font-weight: 800; padding: 10px 12px; }
  .totales tr.total td:first-child { border-radius: 10px 0 0 10px; } .totales tr.total td:last-child { border-radius: 0 10px 10px 0; }
  .totales tr.sep td { border-top: 1px solid #e4e8ee; }
  .pago { margin-top: 14px; display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 12px 16px;
    border: 2px dashed var(--c2); border-radius: 12px; break-inside: avoid; }
  .pago a { background: var(--c2); color: var(--t2); text-decoration: none; font-weight: 800; padding: 8px 16px; border-radius: 99px; }
  .textos { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 16px; break-inside: avoid; }
  .textos div { border-top: 3px solid var(--c3); padding-top: 8px; font-size: 9pt; color: #3e4c59; }
  .textos h4 { margin: 0 0 4px; font-size: 8.5pt; letter-spacing: .12em; text-transform: uppercase; color: var(--c1); }
  .firma { margin-top: 30px; width: 320px; break-inside: avoid; }
  .firma .linea { border-top: 1.5px solid #9aa5b1; margin-top: 36px; padding-top: 6px; }
  .firma b { display: block; color: var(--c1-oscuro); } .firma span { font-size: 9pt; color: #66727f; }
  footer { margin-top: auto; padding-top: 18px; break-inside: avoid; }
  footer .gracias { text-align: center; font-weight: 700; color: var(--c1); font-size: 10.5pt; margin-bottom: 8px; }
  footer .barra { display: flex; justify-content: center; flex-wrap: wrap; gap: 6px 16px; font-size: 8.5pt; color: #52606d;
    border-top: 1px solid #e4e8ee; padding-top: 8px; }
  footer .colores { display: flex; height: 5px; border-radius: 99px; overflow: hidden; margin-top: 8px; }
  footer .colores i { flex: 3; background: var(--c1); } footer .colores i + i { flex: 2; background: var(--c2); } footer .colores i + i + i { flex: 1; background: var(--c3); }
</style></head>
<body><div class="hoja">
  <header class="cab ${banda ? "banda" : "claro"}">
    <div class="marca">
      ${logo ? `<div class="logo"><img src="${esc(logo)}" alt=""></div>` : ""}
      <div><h1>${esc(negocio)}</h1>${aj.lema ? `<p>${esc(aj.lema)}</p>` : ""}</div>
    </div>
    <div class="doc"><span>COTIZACIÓN</span><b>${esc(cot.numero || "Borrador")}</b>${cot.estado === "aceptada" ? "<i>Aceptada</i>" : ""}</div>
  </header>

  <div class="meta">
    <div>Fecha de emisión<b>${fechaLarga(cot.fecha)}</b></div>
    <div>Cotización válida por<b>${dias} ${dias === 1 ? "día hábil" : "días hábiles"}</b><small>hasta el ${fechaLarga(vence)}</small></div>
    <div>Valor total<b>${pesos(t.total)}</b></div>
  </div>

  <section class="partes">
    <div class="parte"><h3>Preparada para</h3>
      <div class="nombre">${esc(titular)}</div>${empresa ? `<div class="empresa">${esc(empresa)}</div>` : ""}${cliente.map((x) => `<p>${x}</p>`).join("")}</div>
    <div class="parte"><h3>Preparada por</h3>
      <div class="nombre">${esc(negocio)}</div>${contacto.map((x) => `<p>${x}</p>`).join("")}</div>
  </section>

  ${cot.asunto ? `<p class="asunto"><b>Asunto:</b> ${esc(cot.asunto)}</p>` : ""}
  ${introduccion ? `<p class="intro" ${cot.asunto ? "" : 'style="margin-top:16px"'}>${parrafos(introduccion)}</p>` : ""}

  <table class="items">
    <thead><tr><th>#</th><th>Descripción</th><th class="der">Cant.</th><th class="der">Valor unitario</th><th class="der">Valor total</th></tr></thead>
    <tbody>${grupos || `<tr><td colspan="5" style="text-align:center;color:#9aa5b1;padding:24px">Sin ítems</td></tr>`}</tbody>
  </table>

  <section class="resumen">
    <div>
      <div class="letras">Son: <b>${esc(numeroALetras(t.total).replace(/^./, (x) => x.toUpperCase()))} m/cte.</b></div>
      <div class="vigencia">⏳ Esta cotización es válida por <b>${dias} ${dias === 1 ? "día hábil" : "días hábiles"}</b>, hasta el <b>${fechaLarga(vence)}</b>. Después de esa fecha los valores pueden cambiar.</div>
      ${t.obsequios ? `<div class="ahorro">🎁 Incluye obsequios por ${pesos(t.obsequios)}: usted no los paga.</div>` : ""}
      ${cot.notas ? `<div class="obs"><b>Observaciones:</b><br>${parrafos(cot.notas)}</div>` : ""}
    </div>
    <table class="totales">
      ${ter.length ? `<tr><td>Honorarios</td><td>${pesos(t.honorarios)}</td></tr>` : `<tr><td>Subtotal</td><td>${pesos(t.honorarios)}</td></tr>`}
      ${t.descuento ? `<tr><td>Descuento</td><td>− ${pesos(t.descuento)}</td></tr>` : ""}
      ${Number(cot.iva_pct) ? `<tr><td>IVA ${Number(cot.iva_pct)} %${ter.length ? " (sobre honorarios)" : ""}</td><td>${pesos(t.iva)}</td></tr>` : ""}
      ${ter.length ? `<tr><td>Tasas y derechos (terceros)</td><td>${pesos(t.terceros)}</td></tr>` : ""}
      <tr class="sep"><td colspan="2"></td></tr>
      <tr class="total"><td>Total</td><td>${pesos(t.total)}</td></tr>
    </table>
  </section>

  ${cot.enlace_pago ? `<div class="pago"><span><b>Pague en línea</b> de forma segura.</span><a href="${esc(cot.enlace_pago)}">Pagar ahora</a></div>` : ""}

  ${formaPago || condiciones ? `<section class="textos">
    ${formaPago ? `<div><h4>Forma de pago</h4>${parrafos(formaPago)}</div>` : ""}
    ${condiciones ? `<div><h4>Condiciones</h4>${parrafos(condiciones)}</div>` : ""}
  </section>` : ""}

  ${aj.cot_firma_nombre ? `<div class="firma"><div class="linea"><b>${esc(aj.cot_firma_nombre)}</b>
    <span>${esc(aj.cot_firma_cargo || "")}${aj.cot_firma_cargo ? " · " : ""}${esc(negocio)}</span></div></div>` : ""}

  <footer>
    ${aj.cot_pie ? `<div class="gracias">${esc(aj.cot_pie)}</div>` : ""}
    <div class="barra">${contacto.map((x) => `<span>${x}</span>`).join("")}</div>
    <div class="colores"><i></i><i></i><i></i></div>
  </footer>
</div></body></html>`;
}
