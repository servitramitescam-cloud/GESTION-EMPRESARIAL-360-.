# Mini CRM de clientes y vencimientos (versión 1)

Página privada, solo para administradores, para guardar los clientes, los trámites que
se les hacen y la fecha en que vence cada documento, con aviso por correo antes del
vencimiento.

## Cómo está armado

| Parte | Dónde | Qué hace |
|---|---|---|
| Base de datos | Supabase (PostgreSQL, plan gratuito) · `supabase/schema.sql` | Administradores, líneas, servicios, clientes, trámites y registro de avisos. Seguridad por filas (RLS): solo los correos de la tabla `administradores` ven o cambian datos. |
| Panel | `panel/` (HTML + JavaScript, sin instalar nada) | Se publica con el sitio en `https://www.servitramitescamaradecomercio.com/panel/`, con `noindex` para que no salga en Google. Si entra alguien que no es administrador, se le cierra la sesión. |
| Aviso por correo | `scripts/alertas-vencimientos.mjs` + `.github/workflows/alertas-vencimientos.yml` | Cada día a las 7:00 a. m. (Bogotá) revisa los vencimientos y, si hay novedades, envía un correo a los administradores. |

### Catálogo: líneas y servicios

- Una **línea** es el grupo (ej.: *RUNT*, *Cámara de Comercio*).
- Un **servicio** es el subgrupo dentro de la línea (ej.: *RUNT → Trámite de matrícula*).
- Cada servicio tiene dos valores que se cambian desde la pestaña **Catálogo**:
  - **Duración del documento** en meses (por defecto 12 = un año). Se puede marcar
    *El documento no vence*.
  - **Avisar por correo** cuántos días antes (por defecto 15).
- Las líneas y servicios no se borran si ya tienen trámites: se marcan como inactivos.

El esquema trae solo dos ejemplos (Cámara de Comercio → Renovación de matrícula mercantil,
RUNT → Trámite de matrícula). El listado real se carga desde el panel.

### Clientes

Solo lo necesario para ubicarlos: nombre o razón social, tipo y número de documento,
celular/WhatsApp, correo, dirección, ciudad y una nota opcional.

### Trámites y semáforo

Cada trámite une un cliente con un servicio. Tiene estado (en proceso, finalizado,
cancelado), una referencia opcional (placa, radicado, matrícula…), fecha de expedición y
fecha de vencimiento. Si la fecha de vencimiento se deja vacía, se calcula sola: expedición +
duración del servicio.

- **Vencido**: la fecha ya pasó.
- **Por vencer**: faltan los días de aviso del servicio o menos (15 por defecto).
- **Al día**: todo lo demás.

**Renovar** crea el trámite nuevo y saca al anterior de las alertas.

### Aviso por correo

Se manda un correo cuando un documento entra en *por vencer* (15 días antes, o lo que diga
el servicio) y otro si llega a vencerse. El correo trae la lista completa de pendientes.
Cada aviso se envía una sola vez; si se cambia la fecha de vencimiento, vuelve a avisar.

### Correo "terminamos tu trámite"

Si en Ajustes se activa *Cuando un trámite pase a «Finalizado»…*, a la mañana siguiente de
marcar un trámite como finalizado el cliente recibe un correo cálido que le cuenta qué quedó
listo (con una frase según la línea: Cámara de Comercio, DIAN, Bomberos, Sanidad, Sayco,
uso de suelo, tránsito…), hasta cuándo está vigente y un botón para calificarnos en Google.
Se envía una sola vez por trámite y solo si el cliente tiene correo y acepta avisos.

## Puesta en marcha

Ya hecho (14/12/2026):
- Proyecto de Supabase `crm-clientes` (organización "Gestion Empresarial 360", plan gratis),
  URL `https://tkakdtztdqtxxqksuhdy.supabase.co`, con `supabase/schema.sql` cargado.
- Administrador registrado en la tabla `administradores`; registro público desactivado;
  Site URL = `https://www.servitramitescamaradecomercio.com/panel/`.
- `panel/config.js` ya tiene la URL y la clave pública (publishable).
- Dominio agregado en Resend (falta verificarlo con los registros DNS).

Pendiente:

1. **DNS en Porkbun** (Domain Management → DNS) para que los correos salgan del dominio:

   | Tipo | Host | Valor |
   |---|---|---|
   | TXT | `resend._domainkey` | el valor DKIM que muestra Resend (empieza por `p=MIGf…`) |
   | CNAME | `rsend` | `rsend-sae1.forge.rmta.net` |
   | CNAME | `send` | `send.forge.rmta.net` |
   | TXT | `_dmarc` | `v=DMARC1; p=none;` |

   Luego en Resend → Domains → *Verify*.
2. **GitHub → Settings → Secrets and variables → Actions**
   - *Secrets*: `SUPABASE_SERVICE_ROLE_KEY` (Supabase → Project Settings → API Keys → **Secret key**)
     y `RESEND_API_KEY` (Resend → API Keys → Create, permiso *Sending access*).
   - *Variables*: `SUPABASE_URL` = `https://tkakdtztdqtxxqksuhdy.supabase.co`,
     `ALERTA_EMAIL_DE` = `Gestión Empresarial 360 <avisos@servitramitescamaradecomercio.com>`,
     `PANEL_URL` = `https://www.servitramitescamaradecomercio.com/panel/` y, al final,
     `ALERTAS_ACTIVAS` = `si`.
3. **Unir el PR** para publicar `/panel/`.
4. **Invitar al administrador**: Supabase → Authentication → Users → *Invite user* con el
   correo registrado en `administradores`. El enlace del correo abre el panel para crear la
   contraseña. Para agregar otro administrador: insertar su correo en `administradores` e invitarlo.
5. Probar en **Actions → Alertas de vencimientos → Run workflow**.

Para ver los correos sin enviarlos: `DRY_RUN=1 DRY_RUN_DIR=previas node scripts/alertas-vencimientos.mjs`
(con `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` definidas) guarda cada correo como HTML.

## Supuestos

- A quién llegan los avisos (administradores y/o clientes), los textos del correo al cliente y
  los datos del negocio se cambian en la pestaña **Ajustes**. El correo al cliente viene apagado
  hasta que se active ahí.
- Qué ofrecer a cada tipo de negocio se cambia en la pestaña **Ventas**. El catálogo y las
  sugerencias iniciales salen de los servicios de la web y son un punto de partida.
- Todos los administradores ven todos los clientes.
- **Plan gratuito de Supabase**: pausa los proyectos que pasan una semana sin uso. La
  revisión diaria de los avisos lo mantiene activo.
- **Datos personales**: se guardan nombres, documentos y teléfonos. Conviene publicar una
  política de tratamiento de datos (Ley 1581 de 2012).

## Agregar administradores desde el panel

En **Ajustes → Administradores** cualquier administrador puede invitar a otra persona (le llega un correo para crear su contraseña) o quitar a otro administrador (nunca a sí mismo). Todos los administradores ven la misma información.

Esto usa la función `supabase/functions/invitar-admin/index.ts`, desplegada en Supabase → Edge Functions con el nombre `invitar-admin` (con "Verify JWT" activado). Usa las claves que Supabase ya le da a cada función; no hay que configurar secretos.

## Cotizaciones (16/12/2026)

Pestaña **Cotizaciones** del panel: se elige un cliente (o se escriben los datos de un prospecto),
se agregan servicios del catálogo (trae solos la descripción y el precio, y sus tasas si las tiene)
y se guarda. Sale el documento listo para **Descargar PDF / Imprimir**.

- Número consecutivo automático (ej.: `COT-2026-0001`), validez en días hábiles (sin sábados, domingos ni festivos de Colombia) y estados: borrador,
  enviada, aceptada, rechazada (y *vencida* si pasa la validez).
- Honorarios y **tasas o derechos de las entidades** van separados: el IVA y el descuento solo
  aplican a los honorarios. Total también en letras.
- Botón de WhatsApp con un mensaje listo (el PDF se adjunta a mano) y botón para **crear los
  trámites** cuando el cliente acepta.
- **Identidad de las cotizaciones** en Ajustes: logo (se sube desde el panel), tres colores, letra, frase de la
  marca y estilo del encabezado. Solo cambia el documento: el panel y los correos siguen en azul.
  Por defecto, identidad rosada (morado #5b2a86, rosado #e0457b, amarillo #ffc857, letra Montserrat).
  También los textos por defecto (presentación, forma de pago, condiciones, firma, mensaje final).
- Precio de honorarios y tasas de referencia por servicio en **Catálogo**. Para cargar muchos a la vez:
  **Descargar plantilla de Excel** → llenarla → **Cargar servicios desde Excel** (crea líneas y servicios
  nuevos y actualiza los que ya existen; nunca borra).
- La columna `cotizaciones.enlace_pago` queda reservada para un futuro botón de pago (PSE).

### Carpetas, obsequios y precios variables

- **Carpetas** (Catálogo → Carpetas): combos de servicios con cantidad, servicios de obsequio y un
  precio especial opcional. Al cotizar, «📁 Agregar una carpeta…» trae todos sus servicios y sus tasas;
  si el precio especial es menor que la suma, la diferencia se pone como descuento sobre honorarios.
- **Obsequios**: cualquier ítem de la cotización se puede marcar 🎁. Sale con su valor tachado y $ 0,
  no suma al total, y el PDF dice cuánto se regala.
- **Precio variable**: un servicio puede marcarse con precio variable (y una nota de qué depende). Al
  elegirlo en la cotización, el panel resalta el valor y pide escribirlo para ese cliente.

### Enviar la cotización por correo

En la lista de cotizaciones, el botón **Correo** envía al cliente un correo con el resumen y el PDF (tamaño carta) adjunto.
El PDF se arma en el navegador (html2pdf.js) y lo envía la función de Supabase `enviar-cotizacion`
(`supabase/functions/enviar-cotizacion/index.ts`) por Resend, desde `cotizaciones@servitramitescamaradecomercio.com`
con el nombre del negocio. Si en Ajustes hay correo del negocio, las respuestas llegan ahí y se envía una copia oculta.
Una cotización en borrador pasa a «Enviada». La función necesita el secreto `RESEND_API_KEY` en Supabase → Edge Functions → Secrets.

## Correo «¡Listo! Terminamos tu trámite»

Sale **apenas** un administrador guarda un trámite como «Finalizado» en el panel (si en Ajustes está activo
«Cuando un trámite pase a Finalizado…» y el cliente tiene correo y acepta avisos). Lleva el botón y el código QR
para calificarnos en Google, y los enlaces a Facebook, Instagram y TikTok (constante `REDES` en
`scripts/plantillas-correo.mjs`).

El panel arma el correo con esa misma plantilla y lo envía la función de Supabase `enviar-finalizado`
(`supabase/functions/enviar-finalizado/index.ts`, Verify JWT legacy desactivado, usa el secreto de Resend
`RESEND_API_KEY` o `RESEND_API_KEY-1`). La función registra el envío en `alertas_enviadas`, así que la revisión
diaria de GitHub Actions no lo repite; si el envío inmediato falla, esa revisión diaria lo manda al día siguiente.

## Correo «Recibimos tu trámite»

Sale apenas se crea un trámite «En proceso» (a mano o desde una cotización aceptada), con el mismo interruptor de
Ajustes. Plantilla `correoIniciado` en `scripts/plantillas-correo.mjs`; lo envía la misma función `enviar-finalizado`
con `tipo: "iniciado"` y queda registrado en `alertas_enviadas` como `iniciado`. Si la descripción del servicio dice
«Tiempo estimado: …», el correo muestra ese tiempo.

## Trámites desde una cotización aceptada

Al guardar una cotización con estado «Aceptada» (y con el cliente elegido), el panel crea solo un trámite
«En proceso» por cada servicio del catálogo cotizado. El botón «Crear trámites» sigue disponible por si la
cotización se aceptó sin cliente registrado.

## Interesados: formulario «¿Qué le falta a tu local?» (28/12/2026)

La página pública `/revisa-tu-negocio/` hace dos preguntas, pide nombre y WhatsApp (tres pasos cortos) y guarda las respuestas en la tabla `interesados`, aparte de
los clientes. Al final la persona puede enviar esas mismas respuestas por WhatsApp. Se ven en el panel, pestaña
**Interesados**, con lo que puede faltarle a cada local y un botón para pasarlo a clientes.

- **De dónde llega cada persona**: agregue `?de=` al enlace, por ejemplo `/revisa-tu-negocio/?de=facebook`, `?de=tiktok` o `?de=volante`.
- **Claves**: el formulario tiene su propia copia de la dirección y la clave pública de Supabase (`formulario.js`). Si cambian en `config.js`, cámbielas también ahí.
- **Seguridad**: el público solo puede enviar respuestas (función `registrar_interesado`); no puede leer ni cambiar nada.
  Máximo 3 envíos por celular y 300 en total cada 24 horas.
- **Aviso**: la revisión diaria de las 7:00 a. m. manda a los administradores un correo con los interesados nuevos.
- **Datos personales**: la política está en `/privacidad/`. Si cambia lo que se pide o para qué se usa, actualice esa
  página, su fecha y el valor por defecto de `interesados.politica`.
- **Instalación**: ejecutar en Supabase el bloque «INTERESADOS» del final de `supabase/schema.sql` antes de publicar.
