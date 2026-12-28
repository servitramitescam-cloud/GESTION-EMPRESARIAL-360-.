-- =====================================================================
-- GESTIÓN EMPRESARIAL 360 · Mini CRM de clientes y vencimientos
-- Esquema para Supabase (PostgreSQL 15+)
--
-- Cómo usarlo: en Supabase abra "SQL Editor", pegue todo este archivo
-- y pulse "Run". Se puede ejecutar más de una vez sin dañar datos.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Administradores: los únicos que pueden entrar al panel
--    Aunque alguien logre crear un usuario en Supabase, si su correo
--    no está en esta tabla no ve ni modifica nada.
-- ---------------------------------------------------------------------
create table if not exists public.administradores (
  email       text primary key,
  nombre      text,
  creado_en   timestamptz not null default now()
);

create or replace function public.es_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.administradores
    where lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

-- ---------------------------------------------------------------------
-- 2. Catálogo: líneas (grupo) y servicios (subgrupo)
--    Ejemplo: línea "RUNT" → servicio "Trámite de matrícula".
--    Cada servicio define cuánto dura el documento y con cuántos días
--    de anticipación se avisa. Ambos se pueden cambiar desde el panel.
-- ---------------------------------------------------------------------
create table if not exists public.lineas (
  id      bigint generated always as identity primary key,
  nombre  text not null unique,
  orden   integer not null default 0,
  activo  boolean not null default true
);

create table if not exists public.servicios (
  id              bigint generated always as identity primary key,
  linea_id        bigint not null references public.lineas(id) on delete restrict,
  nombre          text not null,
  vigencia_meses  integer default 12 check (vigencia_meses is null or vigencia_meses > 0),
                  -- null = el documento no vence
  dias_aviso      integer not null default 15 check (dias_aviso >= 0),
  activo          boolean not null default true,
  unique (linea_id, nombre)
);

-- ---------------------------------------------------------------------
-- 2b. Tipos de negocio del cliente y qué más se le puede ofrecer
--     Ej.: a un restaurante se le sugiere el concepto sanitario.
--     Una sugerencia sin tipo de negocio aplica a todos los clientes.
-- ---------------------------------------------------------------------
create table if not exists public.tipos_negocio (
  id      bigint generated always as identity primary key,
  nombre  text not null unique,
  activo  boolean not null default true
);

create table if not exists public.sugerencias (
  id               bigint generated always as identity primary key,
  tipo_negocio_id  bigint references public.tipos_negocio(id) on delete cascade,  -- null = cualquier negocio
  servicio_id      bigint not null references public.servicios(id) on delete cascade,
  argumento        text,     -- por qué le sirve (se muestra en el correo al administrador)
  activo           boolean not null default true
);
create unique index if not exists sugerencias_unica
  on public.sugerencias (coalesce(tipo_negocio_id, 0), servicio_id);

-- ---------------------------------------------------------------------
-- 3. Clientes: solo los datos necesarios para ubicarlos
-- ---------------------------------------------------------------------
create table if not exists public.clientes (
  id              bigint generated always as identity primary key,
  nombre          text not null,              -- nombre o razón social
  tipo_documento  text not null default 'CC'
                  check (tipo_documento in ('CC', 'NIT', 'CE', 'PAS', 'PPT', 'OTRO')),
  documento       text,
  telefono        text,                       -- celular / WhatsApp
  email           text,
  direccion       text,
  ciudad          text default 'Bogotá D.C.',
  notas           text,
  recibir_avisos  boolean not null default true,  -- el cliente acepta recibir correos de aviso
  activo          boolean not null default true,
  creado_en       timestamptz not null default now(),
  actualizado_en  timestamptz not null default now()
);
alter table public.clientes add column if not exists recibir_avisos boolean not null default true;
-- Nombre de la persona por partes (2026-12-16) y razón social aparte. "nombre" se arma solo (ver normalizar_cliente).
alter table public.clientes add column if not exists nombre1      text;
alter table public.clientes add column if not exists nombre2      text;
alter table public.clientes add column if not exists apellido1    text;
alter table public.clientes add column if not exists apellido2    text;
alter table public.clientes add column if not exists razon_social text;
-- Dirección normalizada: las partes elegidas en las listas del panel (tipo de vía, número, letra, etc.).
alter table public.clientes add column if not exists direccion_partes jsonb;
alter table public.clientes alter column ciudad set default 'Bogotá D.C.';
-- Sin duplicados: un mismo documento no puede repetirse.
create unique index if not exists clientes_documento_unico
  on public.clientes (tipo_documento, documento) where documento is not null;

alter table public.clientes add column if not exists
  tipo_negocio_id bigint references public.tipos_negocio(id) on delete set null;

create unique index if not exists clientes_documento_unico
  on public.clientes (tipo_documento, documento)
  where documento is not null and documento <> '';

-- ---------------------------------------------------------------------
-- 4. Trámites: cada servicio que se le presta a un cliente
-- ---------------------------------------------------------------------
create table if not exists public.tramites (
  id                 bigint generated always as identity primary key,
  cliente_id         bigint not null references public.clientes(id) on delete cascade,
  servicio_id        bigint not null references public.servicios(id) on delete restrict,
  estado             text not null default 'en_proceso'
                     check (estado in ('en_proceso', 'finalizado', 'cancelado')),
  referencia         text,                    -- placa, radicado, matrícula, etc.
  fecha_expedicion   date,                    -- cuándo se obtuvo el documento
  fecha_vencimiento  date,                    -- se calcula sola si se deja vacía
  notas              text,
  renovado_por       bigint references public.tramites(id) on delete set null,
  creado_en          timestamptz not null default now(),
  actualizado_en     timestamptz not null default now()
);

create index if not exists tramites_cliente_idx     on public.tramites (cliente_id);
create index if not exists tramites_vencimiento_idx on public.tramites (fecha_vencimiento);

-- ---------------------------------------------------------------------
-- 5. Registro de avisos enviados (para no repetir el mismo correo)
-- ---------------------------------------------------------------------
create table if not exists public.alertas_enviadas (
  id          bigint generated always as identity primary key,
  tramite_id  bigint not null references public.tramites(id) on delete cascade,
  tipo_alerta text not null,                 -- 'aviso' | 'vencido'
  enviado_en  timestamptz not null default now(),
  unique (tramite_id, tipo_alerta)
);

-- ---------------------------------------------------------------------
-- 5b. Ajustes generales (una sola fila), editables desde el panel
-- ---------------------------------------------------------------------
create table if not exists public.ajustes (
  id                     integer primary key default 1 check (id = 1),
  avisar_admins          boolean not null default true,
  correos_admins         text,     -- separados por coma; vacío = todos los administradores
  avisar_clientes        boolean not null default false,
  correo_respuesta       text,     -- a dónde llegan las respuestas de los clientes
  asunto_cliente         text not null default 'Recordatorio: {servicio} {cuando}',
  mensaje_cliente        text not null default
    'Hola {cliente}, le saludamos de Gestión Empresarial 360. Le recordamos que su {servicio} ({linea}) {cuando}. ¿Desea que le ayudemos con la renovación? Quedamos atentos.',
  vigencia_meses_defecto integer not null default 12 check (vigencia_meses_defecto > 0),
  dias_aviso_defecto     integer not null default 15 check (dias_aviso_defecto >= 0),
  actualizado_en         timestamptz not null default now()
);
insert into public.ajustes (id) values (1) on conflict (id) do nothing;

alter table public.ajustes add column if not exists nombre_negocio    text not null default 'Gestión Empresarial 360';
alter table public.ajustes add column if not exists whatsapp_negocio  text default '3238593254';
alter table public.ajustes add column if not exists direccion_negocio text default 'Calle 16 Sur # 18-33, Local 204, Bogotá';
alter table public.ajustes add column if not exists sitio_web         text default 'https://www.servitramitescamaradecomercio.com';
alter table public.ajustes add column if not exists logo_url          text default 'https://www.servitramitescamaradecomercio.com/images/logo-correo.png';
-- Enlace de reseñas de Google (opcional: si queda vacío, el correo usa el de la ficha actual).
alter table public.ajustes add column if not exists enlace_resenas    text default 'https://search.google.com/local/writereview?placeid=ChIJ3ZKPXiGfP44RA7tdjc3ScdA';

-- Textos cálidos por defecto para el correo al cliente (solo si siguen los textos iniciales).
alter table public.ajustes alter column asunto_cliente set default '{cliente}, te ayudamos a tener tu {servicio} al día';
alter table public.ajustes alter column mensaje_cliente set default
  'Sabemos que tu negocio es parte de tu familia, y en Gestión Empresarial 360 queremos que siga funcionando tranquilo, sin sustos ni multas.

Por eso te escribimos con tiempo: tu {servicio} {cuando}.

No tienes que hacer filas ni llenar formularios. Escríbenos y nosotros nos encargamos de todo, de principio a fin.';
update public.ajustes set
  asunto_cliente  = '{cliente}, te ayudamos a tener tu {servicio} al día',
  mensaje_cliente = 'Sabemos que tu negocio es parte de tu familia, y en Gestión Empresarial 360 queremos que siga funcionando tranquilo, sin sustos ni multas.

Por eso te escribimos con tiempo: tu {servicio} {cuando}.

No tienes que hacer filas ni llenar formularios. Escríbenos y nosotros nos encargamos de todo, de principio a fin.'
where id = 1 and asunto_cliente = 'Recordatorio: {servicio} {cuando}';

-- ---------------------------------------------------------------------
-- 6. Automatismos
-- ---------------------------------------------------------------------
create or replace function public.tocar_actualizado_en()
returns trigger language plpgsql as $$
begin
  new.actualizado_en := now();
  return new;
end;
$$;

drop trigger if exists clientes_actualizado on public.clientes;
create trigger clientes_actualizado before update on public.clientes
  for each row execute function public.tocar_actualizado_en();

drop trigger if exists tramites_actualizado on public.tramites;
create trigger tramites_actualizado before update on public.tramites
  for each row execute function public.tocar_actualizado_en();

-- Fecha de vencimiento = fecha de expedición + vigencia del servicio,
-- salvo que el administrador escriba otra fecha a mano.
create or replace function public.calcular_vencimiento()
returns trigger language plpgsql as $$
declare
  meses integer;
begin
  if new.fecha_vencimiento is null and new.fecha_expedicion is not null then
    select vigencia_meses into meses from public.servicios where id = new.servicio_id;
    if meses is not null then
      new.fecha_vencimiento := (new.fecha_expedicion + make_interval(months => meses))::date;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists tramites_vencimiento on public.tramites;
create trigger tramites_vencimiento before insert or update on public.tramites
  for each row execute function public.calcular_vencimiento();

-- Si cambia la fecha de vencimiento, se vuelve a avisar.
create or replace function public.reiniciar_alertas()
returns trigger language plpgsql
security definer set search_path = public as $$
begin
  if new.fecha_vencimiento is distinct from old.fecha_vencimiento then
    delete from public.alertas_enviadas where tramite_id = new.id and tipo_alerta <> 'finalizado';
  end if;
  return new;
end;
$$;

drop trigger if exists tramites_reinicia_alertas on public.tramites;
create trigger tramites_reinicia_alertas after update on public.tramites
  for each row execute function public.reiniciar_alertas();

-- Cuándo se terminó el trámite (para el correo "terminamos tu trámite" con enlace de reseña).
alter table public.tramites add column if not exists finalizado_en timestamptz;
alter table public.ajustes  add column if not exists agradecer_clientes boolean not null default false;

create or replace function public.marcar_finalizado()
returns trigger language plpgsql as $$
begin
  if new.estado = 'finalizado' and (tg_op = 'INSERT' or old.estado is distinct from 'finalizado') then
    new.finalizado_en := now();
  elsif new.estado <> 'finalizado' then
    new.finalizado_en := null;
  end if;
  return new;
end;
$$;

drop trigger if exists tramites_finalizado on public.tramites;
create trigger tramites_finalizado before insert or update on public.tramites
  for each row execute function public.marcar_finalizado();

-- ---------------------------------------------------------------------
-- 7. Vista de vencimientos con semáforo (hora de Bogotá)
--    Cuenta los trámites no cancelados que no hayan sido renovados.
-- ---------------------------------------------------------------------
-- ---------------------------------------------------------------------
-- Establecimientos: un cliente (misma cédula/NIT) puede tener varios locales,
-- cada uno con su dirección. Los trámites se pueden asociar a uno de ellos.
-- ---------------------------------------------------------------------
create table if not exists public.establecimientos (
  id                bigint generated always as identity primary key,
  cliente_id        bigint not null references public.clientes(id) on delete cascade,
  nombre            text not null,
  direccion         text,
  direccion_partes  jsonb,
  ciudad            text default 'BOGOTÁ D.C.',
  activo            boolean not null default true,
  creado_en         timestamptz not null default now(),
  actualizado_en    timestamptz not null default now()
);
create index if not exists establecimientos_cliente on public.establecimientos (cliente_id);
alter table public.tramites add column if not exists establecimiento_id bigint
  references public.establecimientos(id) on delete set null;

-- Formato único: textos en MAYÚSCULAS, celular de 10 dígitos, documento sin puntos.
create or replace function public.normalizar_cliente()
returns trigger language plpgsql as $$
begin
  new.nombre    := upper(btrim(regexp_replace(new.nombre, '\s+', ' ', 'g')));
  new.direccion := nullif(upper(btrim(regexp_replace(coalesce(new.direccion, ''), '\s+', ' ', 'g'))), '');
  new.ciudad    := nullif(upper(btrim(coalesce(new.ciudad, ''))), '');
  if tg_table_name = 'clientes' then
    new.email     := nullif(lower(btrim(coalesce(new.email, ''))), '');
    new.telefono  := nullif(right(regexp_replace(coalesce(new.telefono, ''), '\D', '', 'g'), 10), '');
    new.documento := nullif(upper(regexp_replace(coalesce(new.documento, ''), '[\s.,]', '', 'g')), '');
  end if;
  return new;
end;
$$;
drop trigger if exists clientes_normalizar on public.clientes;
create trigger clientes_normalizar before insert or update on public.clientes
  for each row execute function public.normalizar_cliente();
drop trigger if exists establecimientos_normalizar on public.establecimientos;
create trigger establecimientos_normalizar before insert or update on public.establecimientos
  for each row execute function public.normalizar_cliente();

-- Sin duplicados por número de cédula/NIT (sin el dígito de verificación),
-- sin importar el tipo de documento.
drop index if exists public.clientes_documento_unico;
create unique index if not exists clientes_documento_numero_unico
  on public.clientes ((split_part(documento, '-', 1))) where documento is not null;

drop view if exists public.v_vencimientos;
create view public.v_vencimientos
with (security_invoker = true) as
with hoy as (select (now() at time zone 'America/Bogota')::date as d)
select
  t.id                 as tramite_id,
  t.cliente_id,
  c.nombre             as cliente,
  c.nombre1            as cliente_nombre1,
  c.telefono,
  c.email,
  c.recibir_avisos,
  tn.nombre            as tipo_negocio,
  l.nombre             as linea,
  s.nombre             as servicio,
  s.dias_aviso,
  t.referencia,
  t.establecimiento_id,
  e.nombre             as establecimiento,
  t.fecha_expedicion,
  t.fecha_vencimiento,
  (t.fecha_vencimiento - hoy.d) as dias_restantes,
  case
    when t.fecha_vencimiento <  hoy.d then 'vencido'
    when t.fecha_vencimiento - hoy.d <= s.dias_aviso then 'por_vencer'
    else 'al_dia'
  end                  as semaforo
from public.tramites t
cross join hoy
join public.clientes  c on c.id = t.cliente_id
left join public.tipos_negocio tn on tn.id = c.tipo_negocio_id
join public.servicios s on s.id = t.servicio_id
join public.lineas    l on l.id = s.linea_id
left join public.establecimientos e on e.id = t.establecimiento_id
where t.fecha_vencimiento is not null
  and t.renovado_por is null
  and t.estado <> 'cancelado'
  and c.activo;

-- Qué más se le puede ofrecer a cada cliente: sugerencias para su tipo de
-- negocio (o para cualquier negocio) de servicios que todavía no tiene.
create or replace view public.v_sugerencias
with (security_invoker = true) as
select distinct on (c.id, s.id)
  c.id          as cliente_id,
  s.id          as servicio_id,
  l.nombre      as linea,
  s.nombre      as servicio,
  sg.argumento,
  (sg.tipo_negocio_id is not null) as por_su_negocio
from public.clientes c
join public.sugerencias sg
  on sg.activo and (sg.tipo_negocio_id is null or sg.tipo_negocio_id = c.tipo_negocio_id)
join public.servicios s on s.id = sg.servicio_id and s.activo
join public.lineas    l on l.id = s.linea_id
where not exists (
  select 1 from public.tramites t
  where t.cliente_id = c.id and t.servicio_id = s.id and t.estado <> 'cancelado'
)
order by c.id, s.id, (sg.tipo_negocio_id is not null) desc;

-- ---------------------------------------------------------------------
-- 8. Seguridad (Row Level Security): solo administradores
-- ---------------------------------------------------------------------
alter table public.administradores  enable row level security;
alter table public.lineas           enable row level security;
alter table public.servicios        enable row level security;
alter table public.clientes         enable row level security;
alter table public.tramites         enable row level security;
alter table public.alertas_enviadas enable row level security;
alter table public.ajustes          enable row level security;
alter table public.tipos_negocio    enable row level security;
alter table public.sugerencias      enable row level security;
alter table public.establecimientos enable row level security;

drop policy if exists tipos_negocio_admin on public.tipos_negocio;
create policy tipos_negocio_admin on public.tipos_negocio
  for all to authenticated using (public.es_admin()) with check (public.es_admin());

drop policy if exists sugerencias_admin on public.sugerencias;
create policy sugerencias_admin on public.sugerencias
  for all to authenticated using (public.es_admin()) with check (public.es_admin());

drop policy if exists admins_lectura on public.administradores;
create policy admins_lectura on public.administradores
  for select to authenticated using (public.es_admin());

-- Un administrador puede quitar a otro (nunca a sí mismo, para no quedar sin acceso).
drop policy if exists admins_quitar on public.administradores;
create policy admins_quitar on public.administradores
  for delete to authenticated
  using (public.es_admin() and lower(email) <> lower(coalesce(auth.jwt() ->> 'email', '')));

drop policy if exists lineas_admin on public.lineas;
create policy lineas_admin on public.lineas
  for all to authenticated using (public.es_admin()) with check (public.es_admin());

drop policy if exists servicios_admin on public.servicios;
create policy servicios_admin on public.servicios
  for all to authenticated using (public.es_admin()) with check (public.es_admin());

drop policy if exists establecimientos_admin on public.establecimientos;
create policy establecimientos_admin on public.establecimientos
  for all to authenticated using (public.es_admin()) with check (public.es_admin());

drop policy if exists clientes_admin on public.clientes;
create policy clientes_admin on public.clientes
  for all to authenticated using (public.es_admin()) with check (public.es_admin());

drop policy if exists tramites_admin on public.tramites;
create policy tramites_admin on public.tramites
  for all to authenticated using (public.es_admin()) with check (public.es_admin());

drop policy if exists ajustes_admin on public.ajustes;
create policy ajustes_admin on public.ajustes
  for all to authenticated using (public.es_admin()) with check (public.es_admin());

drop policy if exists alertas_admin on public.alertas_enviadas;
create policy alertas_admin on public.alertas_enviadas
  for select to authenticated using (public.es_admin());

-- ---------------------------------------------------------------------
-- 8b. Permisos de la API (los proyectos nuevos de Supabase ya no los dan
--     solos). RLS sigue decidiendo qué filas ve cada usuario.
-- ---------------------------------------------------------------------
grant usage on schema public to authenticated, service_role;
grant select, insert, update, delete on
  public.lineas, public.servicios, public.clientes, public.tramites, public.ajustes,
  public.tipos_negocio, public.sugerencias, public.establecimientos
  to authenticated;
grant select on public.administradores, public.alertas_enviadas, public.v_vencimientos,
  public.v_sugerencias to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on function public.es_admin() to authenticated;
grant delete on public.administradores to authenticated;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
revoke all on all tables in schema public from anon;

-- ---------------------------------------------------------------------
-- 9. Catálogo inicial, tomado de los servicios de la página web.
--    Todo se puede cambiar o desactivar desde el panel (Catálogo y Ventas).
--    Solo agrega lo que falte: no borra ni cambia lo que ya exista.
-- ---------------------------------------------------------------------
insert into public.lineas (nombre, orden) values
  ('Cámara de Comercio', 1), ('DIAN', 2), ('Sanidad', 3), ('Uso de suelos', 4),
  ('Bomberos', 5), ('SAYCO y ACINPRO', 6), ('Planes de emergencia', 7), ('RUNT', 8)
on conflict (nombre) do nothing;

insert into public.servicios (linea_id, nombre, vigencia_meses, dias_aviso)
select l.id, v.nombre, v.meses, 15
from (values
  ('Cámara de Comercio',   'Renovación de matrícula mercantil',     12),
  ('Cámara de Comercio',   'Matrícula mercantil (registro nuevo)',  null),
  ('DIAN',                 'Inscripción o actualización del RUT',  null),
  ('Sanidad',              'Concepto sanitario',                    12),
  ('Uso de suelos',        'Concepto de uso de suelos',             null),
  ('Bomberos',             'Certificado de bomberos',               12),
  ('SAYCO y ACINPRO',      'Licencia para uso de música',           12),
  ('Planes de emergencia', 'Plan de emergencias y contingencias',  12),
  ('RUNT',                 'Trámite de matrícula',                  null),
  ('RUNT',                 'Traspaso de vehículo',                  null)
) as v(linea, nombre, meses)
join public.lineas l on l.nombre = v.linea
on conflict (linea_id, nombre) do nothing;

insert into public.tipos_negocio (nombre) values
  ('Restaurante o cafetería'), ('Tienda o minimercado'), ('Peluquería, barbería o estética'),
  ('Bar o discoteca'), ('Taller o mecánica'), ('Oficina o servicios profesionales'),
  ('Transporte o vehículos'), ('Bodega o fábrica'), ('Otro')
on conflict (nombre) do nothing;

insert into public.sugerencias (tipo_negocio_id, servicio_id, argumento)
select tn.id, s.id, v.argumento
from (values
  (null, 'Renovación de matrícula mercantil', 'Todo negocio debe renovarla cada año antes del 31 de marzo.'),
  ('Restaurante o cafetería', 'Concepto sanitario', 'Manipula alimentos: la Secretaría de Salud lo revisa en sus visitas.'),
  ('Restaurante o cafetería', 'Certificado de bomberos', 'Cocina con gas: es de lo primero que piden en una inspección.'),
  ('Restaurante o cafetería', 'Licencia para uso de música', 'Si pone música o TV para sus clientes, necesita la licencia.'),
  ('Tienda o minimercado', 'Concepto sanitario', 'Si vende alimentos o bebidas, se lo exigen.'),
  ('Tienda o minimercado', 'Certificado de bomberos', 'Obligatorio para abrir al público.'),
  ('Tienda o minimercado', 'Concepto de uso de suelos', 'Confirma que la actividad está permitida en ese local.'),
  ('Peluquería, barbería o estética', 'Concepto sanitario', 'Por bioseguridad, Salud lo revisa con frecuencia.'),
  ('Peluquería, barbería o estética', 'Licencia para uso de música', 'Si tiene música ambiental, la necesita.'),
  ('Peluquería, barbería o estética', 'Certificado de bomberos', 'Obligatorio para abrir al público.'),
  ('Bar o discoteca', 'Licencia para uso de música', 'La música es su negocio: sin licencia hay multas.'),
  ('Bar o discoteca', 'Plan de emergencias y contingencias', 'Recibe mucho público: se lo piden por aforo.'),
  ('Bar o discoteca', 'Certificado de bomberos', 'Obligatorio para abrir al público.'),
  ('Bar o discoteca', 'Concepto de uso de suelos', 'Los bares tienen restricciones de ubicación.'),
  ('Taller o mecánica', 'Certificado de bomberos', 'Maneja combustibles y aceites.'),
  ('Taller o mecánica', 'Concepto de uso de suelos', 'Los talleres tienen restricciones de ubicación.'),
  ('Oficina o servicios profesionales', 'Inscripción o actualización del RUT', 'Mantener el RUT al día evita problemas al facturar.'),
  ('Oficina o servicios profesionales', 'Certificado de bomberos', 'Obligatorio para atender público.'),
  ('Transporte o vehículos', 'Traspaso de vehículo', 'Si compra o vende vehículos, le hacemos el traspaso.'),
  ('Transporte o vehículos', 'Trámite de matrícula', 'Para vehículos nuevos de su flota.'),
  ('Bodega o fábrica', 'Plan de emergencias y contingencias', 'Obligatorio según el número de trabajadores.'),
  ('Bodega o fábrica', 'Certificado de bomberos', 'Almacena mercancía: es clave en una inspección.')
) as v(tipo, servicio, argumento)
left join public.tipos_negocio tn on tn.nombre = v.tipo
join public.servicios s on s.nombre = v.servicio
where not exists (
  select 1 from public.sugerencias x
  where coalesce(x.tipo_negocio_id, 0) = coalesce(tn.id, 0) and x.servicio_id = s.id
);

-- ---------------------------------------------------------------------
-- 2026-12-14: la marca se escribe "Gestión Empresarial 360" (sin guion).
-- ---------------------------------------------------------------------
update public.ajustes set
  nombre_negocio  = replace(nombre_negocio, 'Empresarial-360', 'Empresarial 360'),
  asunto_cliente  = replace(asunto_cliente, 'Empresarial-360', 'Empresarial 360'),
  mensaje_cliente = replace(mensaje_cliente, 'Empresarial-360', 'Empresarial 360')
where id = 1;

-- Seguridad del panel: minutos sin uso antes de cerrar la sesión.
alter table public.ajustes add column if not exists minutos_inactividad integer not null default 15
  check (minutos_inactividad between 1 and 480);

-- 2026-12-14: normalizar los clientes que ya existían (el disparador hace el trabajo).
update public.clientes set nombre = nombre;

-- =====================================================================
-- 2026-12-16 · COTIZACIONES E IDENTIDAD VISUAL
-- La identidad de las cotizaciones (logo, colores, letra, datos y textos)
-- se cambia desde el panel (Ajustes → Identidad de las cotizaciones).
-- =====================================================================

-- Precios de referencia en el catálogo (se proponen al cotizar; se pueden cambiar en cada cotización).
alter table public.servicios add column if not exists precio          numeric(14,2) check (precio is null or precio >= 0);           -- honorarios
alter table public.servicios add column if not exists costo_terceros  numeric(14,2) check (costo_terceros is null or costo_terceros >= 0); -- tasas/derechos de la entidad
alter table public.servicios add column if not exists descripcion     text;

-- Identidad visual de las cotizaciones (el panel y los correos conservan el azul de siempre) y textos por defecto de las cotizaciones.
alter table public.ajustes add column if not exists color_principal  text not null default '#5b2a86';
alter table public.ajustes add column if not exists color_secundario text not null default '#e0457b';
alter table public.ajustes add column if not exists color_acento     text not null default '#ffc857';
alter table public.ajustes add column if not exists fuente           text not null default 'Montserrat';
alter table public.ajustes add column if not exists logo_imagen      text;   -- imagen subida desde el panel (vacío = logo de la web)
alter table public.ajustes add column if not exists lema             text default 'Trámites empresariales sin filas ni complicaciones';
alter table public.ajustes add column if not exists nit_negocio      text;
alter table public.ajustes add column if not exists correo_negocio   text;
alter table public.ajustes add column if not exists cot_estilo       text not null default 'claro' check (cot_estilo in ('banda', 'claro'));
alter table public.ajustes add column if not exists cot_prefijo      text not null default 'COT';
alter table public.ajustes add column if not exists cot_validez_dias integer not null default 15 check (cot_validez_dias between 1 and 365);
alter table public.ajustes add column if not exists cot_iva_pct      numeric(5,2) not null default 0 check (cot_iva_pct between 0 and 100);
alter table public.ajustes add column if not exists cot_introduccion text default
  'Gracias por confiar en nosotros. A continuación encontrará el detalle de los servicios solicitados. Nosotros nos encargamos de todo el proceso, de principio a fin.';
alter table public.ajustes add column if not exists cot_condiciones  text default
  '• Los valores de tasas y derechos son los que cobra cada entidad y pueden cambiar sin previo aviso.
• El trámite inicia una vez recibidos los documentos completos y el anticipo.
• Los tiempos de respuesta dependen de cada entidad.';
alter table public.ajustes add column if not exists cot_forma_pago   text default
  '50 % de anticipo para iniciar y 50 % al entregar el trámite terminado.
Transferencia, Nequi, Daviplata o efectivo en nuestra oficina.';
alter table public.ajustes add column if not exists cot_pie          text default '¡Gracias por elegirnos! Estamos para ayudarle.';
alter table public.ajustes add column if not exists cot_firma_nombre text;
alter table public.ajustes add column if not exists cot_firma_cargo  text default 'Asesor comercial';
-- 2026-12-16: Juls eligió la identidad rosada para las cotizaciones (si aún tenía la azul de prueba).
update public.ajustes set color_principal = '#5b2a86', color_secundario = '#e0457b', color_acento = '#ffc857',
  fuente = 'Montserrat', cot_estilo = 'claro'
where id = 1 and color_principal = '#123c69' and color_secundario = '#00a878';

-- Cotizaciones: los datos del cliente se copian para que el documento no cambie si luego se edita el cliente.
create sequence if not exists public.cotizaciones_consecutivo_seq;
create table if not exists public.cotizaciones (
  id                  bigint generated always as identity primary key,
  consecutivo         bigint not null default nextval('public.cotizaciones_consecutivo_seq') unique,
  numero              text unique,                -- ej.: COT-2026-0001 (se asigna solo)
  cliente_id          bigint references public.clientes(id) on delete set null,   -- vacío = prospecto
  establecimiento_id  bigint references public.establecimientos(id) on delete set null,
  cliente_nombre      text not null,
  cliente_documento   text,
  cliente_telefono    text,
  cliente_email       text,
  cliente_direccion   text,
  fecha               date not null default (now() at time zone 'America/Bogota')::date,
  validez_dias        integer not null default 15 check (validez_dias between 1 and 365),
  estado              text not null default 'borrador'
                      check (estado in ('borrador', 'enviada', 'aceptada', 'rechazada')),
  asunto              text,
  introduccion        text,
  condiciones         text,
  forma_pago          text,
  notas               text,                       -- observaciones para el cliente
  notas_internas      text,                       -- solo se ven en el panel
  iva_pct             numeric(5,2) not null default 0 check (iva_pct between 0 and 100),
  descuento           numeric(14,2) not null default 0 check (descuento >= 0),
  subtotal_honorarios numeric(14,2) not null default 0,
  subtotal_terceros   numeric(14,2) not null default 0,
  iva                 numeric(14,2) not null default 0,
  total               numeric(14,2) not null default 0,
  enlace_pago         text,                       -- reservado para el botón de pago (PSE), aún sin usar
  tramites_creados    boolean not null default false,
  creado_por          text default (auth.jwt() ->> 'email'),
  creado_en           timestamptz not null default now(),
  actualizado_en      timestamptz not null default now()
);
create index if not exists cotizaciones_cliente on public.cotizaciones (cliente_id);

create table if not exists public.cotizacion_items (
  id              bigint generated always as identity primary key,
  cotizacion_id   bigint not null references public.cotizaciones(id) on delete cascade,
  orden           integer not null default 0,
  servicio_id     bigint references public.servicios(id) on delete set null,
  tipo            text not null default 'honorarios' check (tipo in ('honorarios', 'terceros')),
  descripcion     text not null,
  detalle         text,
  cantidad        numeric(10,2) not null default 1 check (cantidad > 0),
  valor_unitario  numeric(14,2) not null default 0 check (valor_unitario >= 0)
);
create index if not exists cotizacion_items_cot on public.cotizacion_items (cotizacion_id);

-- Número y totales automáticos. El IVA se calcula solo sobre los honorarios (menos el descuento):
-- las tasas y derechos de las entidades son pagos a terceros.
create or replace function public.cotizacion_numero_totales()
returns trigger language plpgsql as $$
declare
  hon numeric; ter numeric; base numeric;
begin
  if tg_op = 'INSERT' and new.numero is null then
    new.numero := coalesce(nullif(btrim((select cot_prefijo from public.ajustes where id = 1)), ''), 'COT')
      || '-' || to_char(new.fecha, 'YYYY') || '-' || lpad(new.consecutivo::text, 4, '0');
  end if;
  select coalesce(sum(cantidad * valor_unitario) filter (where tipo = 'honorarios'), 0),
         coalesce(sum(cantidad * valor_unitario) filter (where tipo = 'terceros'), 0)
    into hon, ter
    from public.cotizacion_items where cotizacion_id = new.id;
  base := greatest(hon - new.descuento, 0);
  new.subtotal_honorarios := hon;
  new.subtotal_terceros   := ter;
  new.iva                 := round(base * new.iva_pct / 100);
  new.total               := base + new.iva + ter;
  new.actualizado_en      := now();
  return new;
end;
$$;
drop trigger if exists cotizaciones_numero_totales on public.cotizaciones;
create trigger cotizaciones_numero_totales before insert or update on public.cotizaciones
  for each row execute function public.cotizacion_numero_totales();

-- Guarda la cotización y sus ítems en un solo paso (todo o nada). Respeta la seguridad por filas.
create or replace function public.guardar_cotizacion(cab jsonb, items jsonb)
returns bigint language plpgsql security invoker set search_path = public as $$
declare
  cid bigint := nullif(cab ->> 'id', '')::bigint;
  campos jsonb := cab - 'id' - 'numero' - 'consecutivo' - 'subtotal_honorarios' - 'subtotal_terceros'
                      - 'iva' - 'total' - 'creado_por' - 'creado_en' - 'actualizado_en';
begin
  if not public.es_admin() then raise exception 'permission denied'; end if;
  if cid is null then
    insert into public.cotizaciones (cliente_id, establecimiento_id, cliente_nombre, cliente_documento,
      cliente_telefono, cliente_email, cliente_direccion, fecha, validez_dias, estado, asunto, introduccion,
      condiciones, forma_pago, notas, notas_internas, iva_pct, descuento)
    select r.cliente_id, r.establecimiento_id, r.cliente_nombre, r.cliente_documento,
      r.cliente_telefono, r.cliente_email, r.cliente_direccion,
      coalesce(r.fecha, (now() at time zone 'America/Bogota')::date), coalesce(r.validez_dias, 15),
      coalesce(r.estado, 'borrador'), r.asunto, r.introduccion, r.condiciones, r.forma_pago, r.notas,
      r.notas_internas, coalesce(r.iva_pct, 0), coalesce(r.descuento, 0)
    from jsonb_populate_record(null::public.cotizaciones, campos) r
    returning id into cid;
  else
    update public.cotizaciones c set
      cliente_id = r.cliente_id, establecimiento_id = r.establecimiento_id,
      cliente_nombre = r.cliente_nombre, cliente_documento = r.cliente_documento,
      cliente_telefono = r.cliente_telefono, cliente_email = r.cliente_email,
      cliente_direccion = r.cliente_direccion, fecha = coalesce(r.fecha, c.fecha),
      validez_dias = coalesce(r.validez_dias, c.validez_dias), estado = coalesce(r.estado, c.estado), asunto = r.asunto, introduccion = r.introduccion, condiciones = r.condiciones,
      forma_pago = r.forma_pago, notas = r.notas, notas_internas = r.notas_internas,
      iva_pct = coalesce(r.iva_pct, 0), descuento = coalesce(r.descuento, 0)
    from jsonb_populate_record(null::public.cotizaciones, campos) r
    where c.id = cid;
    if not found then raise exception 'Cotización no encontrada'; end if;
    delete from public.cotizacion_items where cotizacion_id = cid;
  end if;
  insert into public.cotizacion_items (cotizacion_id, orden, servicio_id, tipo, descripcion, detalle, cantidad, valor_unitario)
  select cid, coalesce(i.orden, e.n::integer), i.servicio_id, coalesce(i.tipo, 'honorarios'), i.descripcion, i.detalle,
         coalesce(i.cantidad, 1), coalesce(i.valor_unitario, 0)
  from jsonb_array_elements(coalesce(items, '[]'::jsonb)) with ordinality as e(v, n)
  cross join lateral jsonb_to_record(e.v)
    as i(orden integer, servicio_id bigint, tipo text, descripcion text, detalle text, cantidad numeric, valor_unitario numeric);
  -- Recalcula los totales con los ítems ya guardados.
  update public.cotizaciones set descuento = descuento where id = cid;
  return cid;
end;
$$;

alter table public.cotizaciones     enable row level security;
alter table public.cotizacion_items enable row level security;
drop policy if exists cotizaciones_admin on public.cotizaciones;
create policy cotizaciones_admin on public.cotizaciones
  for all to authenticated using (public.es_admin()) with check (public.es_admin());
drop policy if exists cotizacion_items_admin on public.cotizacion_items;
create policy cotizacion_items_admin on public.cotizacion_items
  for all to authenticated using (public.es_admin()) with check (public.es_admin());

grant select, insert, update, delete on public.cotizaciones, public.cotizacion_items to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on function public.guardar_cotizacion(jsonb, jsonb) to authenticated;
grant all on public.cotizaciones, public.cotizacion_items to service_role;
revoke all on public.cotizaciones, public.cotizacion_items from anon;

-- =====================================================================
-- 2026-12-16 · CARPETAS (combos), OBSEQUIOS Y PRECIOS VARIABLES
-- =====================================================================

-- Servicios con precio variable: el precio del catálogo es una referencia ("desde")
-- y al cotizar se pide confirmar el valor.
alter table public.servicios add column if not exists precio_variable boolean not null default false;
alter table public.servicios add column if not exists precio_nota     text;  -- ej.: "Depende del número de empleados"

-- Carpetas: combos armados con servicios del catálogo. Algunos servicios pueden ir de obsequio.
create table if not exists public.carpetas (
  id              bigint generated always as identity primary key,
  nombre          text not null unique,
  descripcion     text,
  precio_especial numeric(14,2) check (precio_especial is null or precio_especial >= 0),  -- vacío = suma de los servicios
  activo          boolean not null default true,
  creado_en       timestamptz not null default now()
);
create table if not exists public.carpeta_items (
  id           bigint generated always as identity primary key,
  carpeta_id   bigint not null references public.carpetas(id) on delete cascade,
  servicio_id  bigint not null references public.servicios(id) on delete cascade,
  cantidad     numeric(10,2) not null default 1 check (cantidad > 0),
  obsequio     boolean not null default false,
  orden        integer not null default 0
);
create index if not exists carpeta_items_carpeta on public.carpeta_items (carpeta_id);

-- En la cotización: ítems de obsequio (se muestran con su valor, pero no suman) y de qué carpeta vienen.
alter table public.cotizacion_items add column if not exists obsequio boolean not null default false;
alter table public.cotizacion_items add column if not exists carpeta  text;
alter table public.cotizaciones     add column if not exists ahorro_obsequios numeric(14,2) not null default 0;

create or replace function public.cotizacion_numero_totales()
returns trigger language plpgsql as $$
declare
  hon numeric; ter numeric; obs numeric; base numeric;
begin
  if tg_op = 'INSERT' and new.numero is null then
    new.numero := coalesce(nullif(btrim((select cot_prefijo from public.ajustes where id = 1)), ''), 'COT')
      || '-' || to_char(new.fecha, 'YYYY') || '-' || lpad(new.consecutivo::text, 4, '0');
  end if;
  select coalesce(sum(cantidad * valor_unitario) filter (where tipo = 'honorarios' and not obsequio), 0),
         coalesce(sum(cantidad * valor_unitario) filter (where tipo = 'terceros' and not obsequio), 0),
         coalesce(sum(cantidad * valor_unitario) filter (where obsequio), 0)
    into hon, ter, obs
    from public.cotizacion_items where cotizacion_id = new.id;
  base := greatest(hon - new.descuento, 0);
  new.subtotal_honorarios := hon;
  new.subtotal_terceros   := ter;
  new.ahorro_obsequios    := obs;
  new.iva                 := round(base * new.iva_pct / 100);
  new.total               := base + new.iva + ter;
  new.actualizado_en      := now();
  return new;
end;
$$;

-- Guardar cotización: ahora también guarda obsequio y carpeta de cada ítem.
create or replace function public.guardar_cotizacion(cab jsonb, items jsonb)
returns bigint language plpgsql security invoker set search_path = public as $$
declare
  cid bigint := nullif(cab ->> 'id', '')::bigint;
  campos jsonb := cab - 'id' - 'numero' - 'consecutivo' - 'subtotal_honorarios' - 'subtotal_terceros'
                      - 'iva' - 'total' - 'creado_por' - 'creado_en' - 'actualizado_en';
begin
  if not public.es_admin() then raise exception 'permission denied'; end if;
  if cid is null then
    insert into public.cotizaciones (cliente_id, establecimiento_id, cliente_nombre, cliente_documento,
      cliente_telefono, cliente_email, cliente_direccion, fecha, validez_dias, estado, asunto, introduccion,
      condiciones, forma_pago, notas, notas_internas, iva_pct, descuento)
    select r.cliente_id, r.establecimiento_id, r.cliente_nombre, r.cliente_documento,
      r.cliente_telefono, r.cliente_email, r.cliente_direccion,
      coalesce(r.fecha, (now() at time zone 'America/Bogota')::date), coalesce(r.validez_dias, 15),
      coalesce(r.estado, 'borrador'), r.asunto, r.introduccion, r.condiciones, r.forma_pago, r.notas,
      r.notas_internas, coalesce(r.iva_pct, 0), coalesce(r.descuento, 0)
    from jsonb_populate_record(null::public.cotizaciones, campos) r
    returning id into cid;
  else
    update public.cotizaciones c set
      cliente_id = r.cliente_id, establecimiento_id = r.establecimiento_id,
      cliente_nombre = r.cliente_nombre, cliente_documento = r.cliente_documento,
      cliente_telefono = r.cliente_telefono, cliente_email = r.cliente_email,
      cliente_direccion = r.cliente_direccion, fecha = coalesce(r.fecha, c.fecha),
      validez_dias = coalesce(r.validez_dias, c.validez_dias), estado = coalesce(r.estado, c.estado),
      asunto = r.asunto, introduccion = r.introduccion, condiciones = r.condiciones,
      forma_pago = r.forma_pago, notas = r.notas, notas_internas = r.notas_internas,
      iva_pct = coalesce(r.iva_pct, 0), descuento = coalesce(r.descuento, 0)
    from jsonb_populate_record(null::public.cotizaciones, campos) r
    where c.id = cid;
    if not found then raise exception 'Cotización no encontrada'; end if;
    delete from public.cotizacion_items where cotizacion_id = cid;
  end if;
  insert into public.cotizacion_items (cotizacion_id, orden, servicio_id, tipo, descripcion, detalle, cantidad,
    valor_unitario, obsequio, carpeta)
  select cid, coalesce(i.orden, e.n::integer), i.servicio_id, coalesce(i.tipo, 'honorarios'), i.descripcion, i.detalle,
         coalesce(i.cantidad, 1), coalesce(i.valor_unitario, 0), coalesce(i.obsequio, false), nullif(btrim(i.carpeta), '')
  from jsonb_array_elements(coalesce(items, '[]'::jsonb)) with ordinality as e(v, n)
  cross join lateral jsonb_to_record(e.v)
    as i(orden integer, servicio_id bigint, tipo text, descripcion text, detalle text, cantidad numeric,
         valor_unitario numeric, obsequio boolean, carpeta text);
  update public.cotizaciones set descuento = descuento where id = cid;
  return cid;
end;
$$;

alter table public.carpetas      enable row level security;
alter table public.carpeta_items enable row level security;
drop policy if exists carpetas_admin on public.carpetas;
create policy carpetas_admin on public.carpetas
  for all to authenticated using (public.es_admin()) with check (public.es_admin());
drop policy if exists carpeta_items_admin on public.carpeta_items;
create policy carpeta_items_admin on public.carpeta_items
  for all to authenticated using (public.es_admin()) with check (public.es_admin());
grant select, insert, update, delete on public.carpetas, public.carpeta_items to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant all on public.carpetas, public.carpeta_items to service_role;
revoke all on public.carpetas, public.carpeta_items from anon;

-- =====================================================================
-- 2026-12-16 · NOMBRE DEL CLIENTE POR PARTES Y RAZÓN SOCIAL
-- Primer nombre, segundo nombre, primer apellido y segundo apellido de la persona,
-- y la razón social aparte (empresas). "nombre" se arma solo para listas, correos
-- y cotizaciones: la razón social si la hay; si no, el nombre completo de la persona.
-- =====================================================================
create or replace function public.normalizar_cliente()
returns trigger language plpgsql as $$
declare
  limpio text;
begin
  if tg_table_name = 'clientes' then
    new.nombre1      := nullif(upper(btrim(regexp_replace(coalesce(new.nombre1, ''), '\s+', ' ', 'g'))), '');
    new.nombre2      := nullif(upper(btrim(regexp_replace(coalesce(new.nombre2, ''), '\s+', ' ', 'g'))), '');
    new.apellido1    := nullif(upper(btrim(regexp_replace(coalesce(new.apellido1, ''), '\s+', ' ', 'g'))), '');
    new.apellido2    := nullif(upper(btrim(regexp_replace(coalesce(new.apellido2, ''), '\s+', ' ', 'g'))), '');
    new.razon_social := nullif(upper(btrim(regexp_replace(coalesce(new.razon_social, ''), '\s+', ' ', 'g'))), '');
    if new.razon_social is not null or new.nombre1 is not null or new.apellido1 is not null then
      new.nombre := coalesce(new.razon_social, concat_ws(' ', new.nombre1, new.nombre2, new.apellido1, new.apellido2));
    end if;
  end if;
  new.nombre    := upper(btrim(regexp_replace(new.nombre, '\s+', ' ', 'g')));
  new.direccion := nullif(upper(btrim(regexp_replace(coalesce(new.direccion, ''), '\s+', ' ', 'g'))), '');
  new.ciudad    := nullif(upper(btrim(coalesce(new.ciudad, ''))), '');
  if tg_table_name = 'clientes' then
    new.email     := nullif(lower(btrim(coalesce(new.email, ''))), '');
    new.telefono  := nullif(right(regexp_replace(coalesce(new.telefono, ''), '\D', '', 'g'), 10), '');
    new.documento := nullif(upper(regexp_replace(coalesce(new.documento, ''), '[\s.,]', '', 'g')), '');
  end if;
  return new;
end;
$$;

-- Clientes que ya existían (solo los que aún no tienen las partes):
-- con NIT → el nombre pasa a razón social; personas → se reparte el nombre
-- (2 palabras: nombre y apellido; 3: nombre y dos apellidos; 4: dos nombres y dos apellidos).
-- Conviene revisarlos en el panel: los nombres compuestos pueden quedar repartidos distinto.
update public.clientes set razon_social = nombre
where tipo_documento = 'NIT' and razon_social is null and nombre1 is null and apellido1 is null;

update public.clientes c set
  nombre1   = p[1],
  nombre2   = case when array_length(p, 1) >= 4 then p[2] end,
  apellido1 = case array_length(p, 1) when 2 then p[2] when 3 then p[2] else p[3] end,
  apellido2 = case array_length(p, 1) when 3 then p[3] when 4 then p[4] end
from (select id, regexp_split_to_array(btrim(nombre), '\s+') as p from public.clientes) x
where x.id = c.id and c.tipo_documento <> 'NIT' and c.razon_social is null and c.nombre1 is null
  and c.apellido1 is null and array_length(x.p, 1) between 2 and 4;

-- =====================================================================
-- 2026-12-28 · INTERESADOS (formulario público /local/)
-- Personas que llenan "¿Qué le falta a tu local?" en la web. Van aparte de los clientes.
-- El público solo puede ENVIAR, y solo por la función registrar_interesado:
-- no puede leer, cambiar ni borrar nada. Los administradores los ven en el panel.
-- =====================================================================
create table if not exists public.interesados (
  id              bigint generated always as identity primary key,
  nombre          text not null check (char_length(nombre) between 2 and 80),
  telefono        text not null check (telefono ~ '^3[0-9]{9}$'),
  negocio         text not null check (char_length(negocio) between 2 and 80),
  barrio          text not null check (char_length(barrio) between 2 and 80),
  matricula       text not null check (matricula ~ '^(20[0-9]{2}|antes|no|no_se)$'),  -- año de la última renovación
  musica          boolean not null,
  comida          boolean not null,
  bomberos        text not null check (bomberos in ('vigente', 'vencido', 'no', 'no_se')),
  origen          text check (origen ~ '^[a-z0-9_-]{1,30}$'),       -- de dónde llegó: ?de=facebook, tiktok, volante…
  estado          text not null default 'nuevo' check (estado in ('nuevo', 'contactado', 'cliente', 'descartado')),
  notas           text,
  autorizo_en     timestamptz not null default now(),               -- prueba de la autorización de datos (Ley 1581 de 2012)
  politica        text not null default '2026-12-28',               -- versión de la política que aceptó
  avisado_en      timestamptz,                                      -- cuándo salió en el correo diario a los administradores
  creado_en       timestamptz not null default now()
);
create index if not exists interesados_creado on public.interesados (creado_en desc);

create or replace function public.registrar_interesado(
  p_nombre text, p_telefono text, p_negocio text, p_barrio text, p_matricula text,
  p_musica boolean, p_comida boolean, p_bomberos text, p_autoriza boolean, p_origen text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  tel text := right(regexp_replace(coalesce(p_telefono, ''), '\D', '', 'g'), 10);
  ori text := left(regexp_replace(lower(coalesce(p_origen, '')), '[^a-z0-9_-]', '', 'g'), 30);
begin
  if p_autoriza is not true then raise exception 'Falta la autorización de datos'; end if;
  -- Freno al abuso: tope diario del formulario y del mismo celular.
  if (select count(*) from public.interesados where creado_en > now() - interval '1 day') >= 300 then
    raise exception 'Tope diario alcanzado';
  end if;
  if (select count(*) from public.interesados
      where telefono = tel and creado_en > now() - interval '1 day') >= 3 then
    return;
  end if;
  insert into public.interesados (nombre, telefono, negocio, barrio, matricula, musica, comida, bomberos, origen)
  values (btrim(regexp_replace(p_nombre, '\s+', ' ', 'g')), tel, btrim(regexp_replace(p_negocio, '\s+', ' ', 'g')),
    btrim(regexp_replace(p_barrio, '\s+', ' ', 'g')), p_matricula, p_musica, p_comida, p_bomberos, nullif(ori, ''));
end;
$$;

alter table public.interesados enable row level security;
drop policy if exists interesados_admin on public.interesados;
create policy interesados_admin on public.interesados
  for all to authenticated using (public.es_admin()) with check (public.es_admin());
revoke all on public.interesados from anon, authenticated;
grant select, insert, update, delete on public.interesados to authenticated;
grant all on public.interesados to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
grant usage on schema public to anon;
revoke all on function public.registrar_interesado(text, text, text, text, text, boolean, boolean, text, boolean, text) from public;
grant execute on function public.registrar_interesado(text, text, text, text, text, boolean, boolean, text, boolean, text) to anon, authenticated;
notify pgrst, 'reload schema';
