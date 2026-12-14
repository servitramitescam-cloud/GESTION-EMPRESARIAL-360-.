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

## Puesta en marcha (unos 20 minutos)

### 1. Crear el proyecto en Supabase
1. Cree una cuenta en <https://supabase.com> y un proyecto nuevo (región: São Paulo o la más cercana).
2. Abra **SQL Editor**, pegue todo el contenido de `supabase/schema.sql` y pulse **Run**.
3. Registre los administradores:
   ```sql
   insert into public.administradores (email, nombre) values ('correo@ejemplo.com', 'Nombre');
   ```
4. En **Authentication → Users → Add user** cree el usuario con ese mismo correo y una contraseña.
5. En **Authentication → Sign In / Providers** desactive **Allow new users to sign up**.

### 2. Conectar el panel
1. En Supabase, **Project Settings → API** (o el botón **Connect**), copie la **Project URL**
   y la **anon / publishable key**.
2. Péguelas en `panel/config.js`. Esa clave es pública por diseño; la protección la dan las
   reglas RLS. **Nunca** ponga allí la clave `service_role` / `secret`.
3. Publique los cambios y entre a `/panel/`.

### 3. Activar el aviso por correo
1. Cree una cuenta en <https://resend.com> (plan gratuito) y una API key. Para enviar a
   cualquier correo hay que verificar el dominio en Resend; mientras tanto solo permite
   enviar al correo con el que se registró.
2. En GitHub: **Settings → Secrets and variables → Actions**, cree estos *secrets*:
   - `SUPABASE_URL`: la Project URL.
   - `SUPABASE_SERVICE_ROLE_KEY`: la clave **secret / service_role** de Supabase.
   - `RESEND_API_KEY`: la clave de Resend.
   - `ALERTA_EMAIL_PARA`: correo(s) de los administradores, separados por coma.
   - `ALERTA_EMAIL_DE`: remitente, por ejemplo `Alertas <alertas@servitramitescamaradecomercio.com>`.
3. En la pestaña **Variables** cree `ALERTAS_ACTIVAS` = `si` y
   `PANEL_URL` = `https://www.servitramitescamaradecomercio.com/panel/`.
4. Pruebe en **Actions → Alertas de vencimientos → Run workflow**.

Para probar sin enviar nada: `DRY_RUN=1 node scripts/alertas-vencimientos.mjs` (con
`SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` definidas).

## Supuestos

- El correo de aviso llega a los **administradores**, no al cliente. Al cliente se le escribe
  desde el botón de WhatsApp del panel. Enviarle el correo al cliente sería un cambio pequeño.
- Todos los administradores ven todos los clientes.
- **Plan gratuito de Supabase**: pausa los proyectos que pasan una semana sin uso. La
  revisión diaria de los avisos lo mantiene activo.
- **Datos personales**: se guardan nombres, documentos y teléfonos. Conviene publicar una
  política de tratamiento de datos (Ley 1581 de 2012).
