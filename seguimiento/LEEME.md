# Seguimiento de clientes y vencimientos (versión 1)

Sistema privado para registrar clientes, sus trámites y las fechas de vencimiento,
con alertas antes de que algo venza.

## Cómo está armado

| Parte | Dónde | Qué hace |
|---|---|---|
| Base de datos | Supabase (PostgreSQL, plan gratuito) · `supabase/schema.sql` | Clientes, tipos de trámite, trámites, bitácora de seguimiento y registro de alertas. Seguridad por filas (RLS): solo los correos de la tabla `equipo` ven datos. |
| Panel privado | `panel/` (HTML + JavaScript, sin instalar nada) | Iniciar sesión, ver el semáforo de vencimientos, crear y editar clientes y trámites, agregar notas, renovar, avisar al cliente por WhatsApp y descargar CSV. Se publica junto al sitio en GitHub Pages en `/panel/`, con `noindex` para que Google no lo muestre. |
| Alertas por correo | `scripts/alertas-vencimientos.mjs` + `.github/workflows/alertas-vencimientos.yml` | Cada día a las 7:00 a. m. (Bogotá) envía al equipo un correo con lo vencido y lo que está por vencer. Cada aviso se manda una sola vez por etapa (por vencer → vence hoy → vencido). |

### Semáforo

- **Vencido**: la fecha ya pasó.
- **Vence hoy**.
- **Por vencer**: faltan menos días que los "días de aviso" del tipo de trámite (30 por defecto).
- **Al día**: todo lo demás.

Solo cuentan los trámites que no estén cancelados ni rechazados y que no hayan sido
renovados. Al pulsar **Renovar** se crea el trámite nuevo y el anterior queda marcado
como renovado, así deja de alertar.

Si un trámite tiene **fecha de expedición** pero no **fecha de vencimiento**, la base de
datos la calcula sola con la vigencia del tipo de trámite (por ejemplo, 12 meses).

## Puesta en marcha (unos 20 minutos)

### 1. Crear el proyecto en Supabase
1. Cree una cuenta en <https://supabase.com> y un proyecto nuevo (región: São Paulo o la más cercana).
2. Abra **SQL Editor**, pegue todo el contenido de `supabase/schema.sql` y pulse **Run**.
3. Registre los correos del equipo que podrán entrar:
   ```sql
   insert into public.equipo (email, nombre) values ('correo@ejemplo.com', 'Nombre');
   ```
4. En **Authentication → Users → Add user** cree el usuario con ese mismo correo y una contraseña.
5. En **Authentication → Sign In / Providers** desactive **Allow new users to sign up**,
   para que nadie más pueda registrarse.

### 2. Conectar el panel
1. En Supabase, **Project Settings → API** (o el botón **Connect**), copie la **Project URL**
   y la **anon / publishable key**.
2. Péguelas en `panel/config.js`. Esa clave es pública por diseño; la protección la dan las
   reglas RLS. **Nunca** ponga allí la clave `service_role` / `secret`.
3. Publique los cambios. El panel quedará en `https://SU-DOMINIO/panel/`.

### 3. Activar las alertas por correo (opcional, recomendado)
1. Cree una cuenta en <https://resend.com> (plan gratuito) y una API key. Para enviar a
   cualquier correo hay que verificar el dominio propio en Resend; mientras tanto solo
   permite enviar al correo con el que se registró.
2. En GitHub: **Settings → Secrets and variables → Actions**, cree estos *secrets*:
   - `SUPABASE_URL`: la Project URL.
   - `SUPABASE_SERVICE_ROLE_KEY`: la clave **secret / service_role** de Supabase.
   - `RESEND_API_KEY`: la clave de Resend.
   - `ALERTA_EMAIL_PARA`: correo(s) que reciben el resumen, separados por coma.
   - `ALERTA_EMAIL_DE`: remitente, por ejemplo `Alertas <alertas@sudominio.com>`.
3. En la pestaña **Variables** cree `ALERTAS_ACTIVAS` = `si` y, si quiere, `PANEL_URL` con el enlace al panel.
4. Pruebe en **Actions → Alertas de vencimientos → Run workflow**.

Para probar sin enviar nada: `DRY_RUN=1 node scripts/alertas-vencimientos.mjs` (con las
variables `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` definidas).

## Supuestos que conviene revisar

- **Vigencias y días de aviso** del catálogo inicial (tabla `tipos_tramite`). Se pueden
  cambiar en Supabase → Table Editor. Ejemplos: renovación de matrícula mercantil cada 12
  meses con aviso de 45 días; SOAT y técnico-mecánica 12 meses con aviso de 15 días.
- **Todo el equipo ve todo**: no hay roles distintos (por ejemplo, asesor que solo ve sus clientes).
- **Avisos a clientes**: el panel arma el mensaje de WhatsApp, pero lo envía una persona
  pulsando el botón. El envío automático al cliente (WhatsApp Business API o correo) sería una fase 2.
- **Plan gratuito de Supabase**: pausa los proyectos que pasan una semana sin uso. La
  consulta diaria de las alertas lo mantiene activo.
- **Datos personales**: se guardan nombres, documentos y teléfonos de clientes. Conviene
  tener una política de tratamiento de datos (Ley 1581 de 2012) publicada en el sitio.
