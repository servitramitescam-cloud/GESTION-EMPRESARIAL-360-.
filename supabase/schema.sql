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
