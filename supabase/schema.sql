-- =====================================================================
-- GESTIÓN EMPRESARIAL 360 · Seguimiento de clientes y vencimientos
-- Esquema para Supabase (PostgreSQL 15+)
--
-- Cómo usarlo: en Supabase abra "SQL Editor", pegue todo este archivo
-- y pulse "Run". Se puede ejecutar más de una vez sin dañar datos.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Equipo: quién puede entrar al panel
--    Solo los correos que estén en esta tabla ven y editan datos,
--    aunque alguien logre crear un usuario en Supabase.
-- ---------------------------------------------------------------------
create table if not exists public.equipo (
  email       text primary key,
  nombre      text,
  creado_en   timestamptz not null default now()
);

create or replace function public.es_del_equipo()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.equipo
    where lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

-- ---------------------------------------------------------------------
-- 2. Clientes (persona natural o empresa)
-- ---------------------------------------------------------------------
create table if not exists public.clientes (
  id              bigint generated always as identity primary key,
  tipo_persona    text not null default 'natural'
                  check (tipo_persona in ('natural', 'juridica')),
  nombre          text not null,              -- nombre o razón social
  tipo_documento  text not null default 'CC'
                  check (tipo_documento in ('CC', 'NIT', 'CE', 'PAS', 'TI', 'OTRO')),
  documento       text,
  establecimiento text,                       -- nombre del negocio, si aplica
  telefono        text,                       -- celular / WhatsApp
  email           text,
  direccion       text,
  ciudad          text default 'Bogotá',
  notas           text,
  activo          boolean not null default true,
  creado_en       timestamptz not null default now(),
  actualizado_en  timestamptz not null default now()
);

create unique index if not exists clientes_documento_unico
  on public.clientes (tipo_documento, documento)
  where documento is not null and documento <> '';

-- ---------------------------------------------------------------------
-- 3. Catálogo de tipos de trámite
--    vigencia_meses: cada cuánto se renueva (null = no vence)
--    dias_aviso: con cuántos días de anticipación avisar
-- ---------------------------------------------------------------------
create table if not exists public.tipos_tramite (
  id              bigint generated always as identity primary key,
  nombre          text not null unique,
  categoria       text,
  vigencia_meses  integer check (vigencia_meses is null or vigencia_meses > 0),
  dias_aviso      integer not null default 30 check (dias_aviso >= 0),
  descripcion     text,
  activo          boolean not null default true
);

-- ---------------------------------------------------------------------
-- 4. Trámites de cada cliente
-- ---------------------------------------------------------------------
create table if not exists public.tramites (
  id                 bigint generated always as identity primary key,
  cliente_id         bigint not null references public.clientes(id) on delete cascade,
  tipo_id            bigint not null references public.tipos_tramite(id),
  estado             text not null default 'pendiente'
                     check (estado in ('pendiente', 'en_proceso', 'radicado',
                                       'aprobado', 'rechazado', 'cancelado')),
  numero_radicado    text,
  entidad            text,                    -- p. ej. CCB, DIAN, Secretaría de Salud
  fecha_solicitud    date not null default current_date,
  fecha_expedicion   date,                    -- cuándo se obtuvo el documento
  fecha_vencimiento  date,                    -- cuándo hay que renovar
  valor_cobrado      numeric(12, 2),
  pagado             boolean not null default false,
  notas              text,
  renovado_por       bigint references public.tramites(id) on delete set null,
  creado_en          timestamptz not null default now(),
  actualizado_en     timestamptz not null default now()
);

create index if not exists tramites_cliente_idx     on public.tramites (cliente_id);
create index if not exists tramites_vencimiento_idx on public.tramites (fecha_vencimiento);

-- ---------------------------------------------------------------------
-- 5. Bitácora de seguimiento (llamadas, mensajes, avances)
-- ---------------------------------------------------------------------
create table if not exists public.seguimientos (
  id          bigint generated always as identity primary key,
  tramite_id  bigint not null references public.tramites(id) on delete cascade,
  nota        text not null,
  autor       text default (auth.jwt() ->> 'email'),
  creado_en   timestamptz not null default now()
);

create index if not exists seguimientos_tramite_idx on public.seguimientos (tramite_id);

-- ---------------------------------------------------------------------
-- 6. Registro de alertas enviadas (para no repetir el mismo aviso)
-- ---------------------------------------------------------------------
create table if not exists public.alertas_enviadas (
  id          bigint generated always as identity primary key,
  tramite_id  bigint not null references public.tramites(id) on delete cascade,
  tipo_alerta text not null,                 -- 'aviso' | 'vence_hoy' | 'vencido'
  enviado_en  timestamptz not null default now(),
  unique (tramite_id, tipo_alerta)
);

-- ---------------------------------------------------------------------
-- 7. Automatismos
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

-- Si el trámite tiene fecha de expedición pero no de vencimiento,
-- se calcula con la vigencia del tipo de trámite.
create or replace function public.calcular_vencimiento()
returns trigger language plpgsql as $$
declare
  meses integer;
begin
  if new.fecha_vencimiento is null and new.fecha_expedicion is not null then
    select vigencia_meses into meses from public.tipos_tramite where id = new.tipo_id;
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

-- Si cambia la fecha de vencimiento, se permite volver a avisar.
create or replace function public.reiniciar_alertas()
returns trigger language plpgsql as $$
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
-- 8. Vista de vencimientos con semáforo
--    Solo cuenta trámites vigentes: aprobados, no cancelados y que no
--    hayan sido reemplazados por una renovación.
--    La fecha de "hoy" se toma en hora de Bogotá.
-- ---------------------------------------------------------------------
create or replace view public.v_vencimientos
with (security_invoker = true) as
select
  t.id                 as tramite_id,
  t.cliente_id,
  c.nombre             as cliente,
  c.establecimiento,
  c.telefono,
  c.email,
  tt.nombre            as tipo,
  tt.dias_aviso,
  t.estado,
  t.numero_radicado,
  t.fecha_expedicion,
  t.fecha_vencimiento,
  (t.fecha_vencimiento - (now() at time zone 'America/Bogota')::date) as dias_restantes,
  case
    when t.fecha_vencimiento < (now() at time zone 'America/Bogota')::date then 'vencido'
    when t.fecha_vencimiento = (now() at time zone 'America/Bogota')::date then 'vence_hoy'
    when t.fecha_vencimiento - (now() at time zone 'America/Bogota')::date <= tt.dias_aviso then 'por_vencer'
    else 'al_dia'
  end                  as semaforo
from public.tramites t
join public.clientes c       on c.id = t.cliente_id
join public.tipos_tramite tt on tt.id = t.tipo_id
where t.fecha_vencimiento is not null
  and t.renovado_por is null
  and t.estado not in ('cancelado', 'rechazado')
  and c.activo;

-- ---------------------------------------------------------------------
-- 9. Seguridad (Row Level Security)
--    Nadie sin sesión ve nada. Solo el equipo lee y escribe.
-- ---------------------------------------------------------------------
alter table public.equipo            enable row level security;
alter table public.clientes          enable row level security;
alter table public.tipos_tramite     enable row level security;
alter table public.tramites          enable row level security;
alter table public.seguimientos      enable row level security;
alter table public.alertas_enviadas  enable row level security;

drop policy if exists equipo_lectura on public.equipo;
create policy equipo_lectura on public.equipo
  for select to authenticated using (public.es_del_equipo());

drop policy if exists clientes_equipo on public.clientes;
create policy clientes_equipo on public.clientes
  for all to authenticated using (public.es_del_equipo()) with check (public.es_del_equipo());

drop policy if exists tipos_equipo on public.tipos_tramite;
create policy tipos_equipo on public.tipos_tramite
  for all to authenticated using (public.es_del_equipo()) with check (public.es_del_equipo());

drop policy if exists tramites_equipo on public.tramites;
create policy tramites_equipo on public.tramites
  for all to authenticated using (public.es_del_equipo()) with check (public.es_del_equipo());

drop policy if exists seguimientos_equipo on public.seguimientos;
create policy seguimientos_equipo on public.seguimientos
  for all to authenticated using (public.es_del_equipo()) with check (public.es_del_equipo());

drop policy if exists alertas_equipo on public.alertas_enviadas;
create policy alertas_equipo on public.alertas_enviadas
  for select to authenticated using (public.es_del_equipo());

-- ---------------------------------------------------------------------
-- 10. Catálogo inicial (SUPUESTOS: revise vigencias y días de aviso)
-- ---------------------------------------------------------------------
insert into public.tipos_tramite (nombre, categoria, vigencia_meses, dias_aviso, descripcion) values
  ('Renovación matrícula mercantil',      'Cámara de Comercio', 12, 45, 'Se renueva cada año entre enero y el 31 de marzo.'),
  ('Matrícula mercantil (registro nuevo)','Cámara de Comercio', null, 30, 'Registro inicial; la renovación se lleva como trámite aparte.'),
  ('Inscripción / actualización RUT',     'DIAN',               null, 30, 'No vence; se actualiza cuando cambian los datos.'),
  ('Concepto sanitario',                  'Sanidad',            12, 30, 'Visita de la Secretaría de Salud.'),
  ('Concepto de uso de suelos',           'Uso de suelos',      null, 30, 'Normalmente no vence mientras no cambie la actividad.'),
  ('Certificado de bomberos',             'Bomberos',           12, 30, 'Concepto técnico de seguridad humana y protección contra incendios.'),
  ('Licencia SAYCO y ACINPRO',            'Derechos de autor',  12, 30, 'Licencia anual de comunicación pública de música.'),
  ('Plan de emergencias',                 'Planes de emergencia', 12, 30, 'Actualización anual del plan.'),
  ('SOAT',                                'Tránsito',           12, 15, 'Seguro obligatorio del vehículo.'),
  ('Revisión técnico-mecánica',           'Tránsito',           12, 15, 'La periodicidad depende del tipo y edad del vehículo.'),
  ('Licencia de conducción',              'Tránsito',           null, 60, 'Registre la fecha de vencimiento que aparece en la licencia.'),
  ('Otro trámite',                        'Otros',              null, 30, 'Use la fecha de vencimiento que corresponda.')
on conflict (nombre) do nothing;
