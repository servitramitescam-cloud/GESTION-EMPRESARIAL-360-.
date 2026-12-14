-- =====================================================================
-- GESTIÓN EMPRESARIAL-360 · Mini CRM de clientes y vencimientos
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
  ciudad          text default 'Bogotá',
  notas           text,
  recibir_avisos  boolean not null default true,  -- el cliente acepta recibir correos de aviso
  activo          boolean not null default true,
  creado_en       timestamptz not null default now(),
  actualizado_en  timestamptz not null default now()
);
alter table public.clientes add column if not exists recibir_avisos boolean not null default true;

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
    'Hola {cliente}, le saludamos de Gestión Empresarial-360. Le recordamos que su {servicio} ({linea}) {cuando}. ¿Desea que le ayudemos con la renovación? Quedamos atentos.',
  vigencia_meses_defecto integer not null default 12 check (vigencia_meses_defecto > 0),
  dias_aviso_defecto     integer not null default 15 check (dias_aviso_defecto >= 0),
  actualizado_en         timestamptz not null default now()
);
insert into public.ajustes (id) values (1) on conflict (id) do nothing;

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
    delete from public.alertas_enviadas where tramite_id = new.id;
  end if;
  return new;
end;
$$;

drop trigger if exists tramites_reinicia_alertas on public.tramites;
create trigger tramites_reinicia_alertas after update on public.tramites
  for each row execute function public.reiniciar_alertas();

-- ---------------------------------------------------------------------
-- 7. Vista de vencimientos con semáforo (hora de Bogotá)
--    Cuenta los trámites no cancelados que no hayan sido renovados.
-- ---------------------------------------------------------------------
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
  l.nombre             as linea,
  s.nombre             as servicio,
  s.dias_aviso,
  t.referencia,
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
join public.servicios s on s.id = t.servicio_id
join public.lineas    l on l.id = s.linea_id
where t.fecha_vencimiento is not null
  and t.renovado_por is null
  and t.estado <> 'cancelado'
  and c.activo;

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

drop policy if exists admins_lectura on public.administradores;
create policy admins_lectura on public.administradores
  for select to authenticated using (public.es_admin());

drop policy if exists lineas_admin on public.lineas;
create policy lineas_admin on public.lineas
  for all to authenticated using (public.es_admin()) with check (public.es_admin());

drop policy if exists servicios_admin on public.servicios;
create policy servicios_admin on public.servicios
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
  public.lineas, public.servicios, public.clientes, public.tramites, public.ajustes
  to authenticated;
grant select on public.administradores, public.alertas_enviadas, public.v_vencimientos to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on function public.es_admin() to authenticated;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
revoke all on all tables in schema public from anon;

-- ---------------------------------------------------------------------
-- 9. Catálogo de ejemplo (se reemplaza con el listado real de servicios;
--    también se puede editar desde la pestaña "Catálogo" del panel)
-- ---------------------------------------------------------------------
insert into public.lineas (nombre, orden) values
  ('Cámara de Comercio', 1),
  ('RUNT', 2)
on conflict (nombre) do nothing;

insert into public.servicios (linea_id, nombre, vigencia_meses, dias_aviso)
select l.id, v.nombre, v.meses, 15
from (values
  ('Cámara de Comercio', 'Renovación de matrícula mercantil', 12),
  ('RUNT',               'Trámite de matrícula',             null)
) as v(linea, nombre, meses)
join public.lineas l on l.nombre = v.linea
on conflict (linea_id, nombre) do nothing;
