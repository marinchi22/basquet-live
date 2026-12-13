-- Esquema inicial de Básquet Live (aplicado en el proyecto Supabase "basquet-live", 2026-12-13).

-- Equipos del usuario (con logo como dataURL de hasta ~256px)
create table public.equipos (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null default auth.uid() references auth.users(id) on delete cascade,
  nombre text not null check (char_length(nombre) between 1 and 40),
  corto text not null check (char_length(corto) between 1 and 4),
  color text not null default '#1e6bd6' check (color ~ '^#[0-9a-fA-F]{6}$'),
  logo text check (logo is null or char_length(logo) < 400000),
  creado timestamptz not null default now()
);
create index equipos_owner_idx on public.equipos(owner);

create table public.jugadores (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null default auth.uid() references auth.users(id) on delete cascade,
  equipo_id uuid not null references public.equipos(id) on delete cascade,
  numero smallint not null check (numero between 0 and 99),
  nombre text not null default '' check (char_length(nombre) <= 40),
  activo boolean not null default true,
  creado timestamptz not null default now()
);
create index jugadores_equipo_idx on public.jugadores(equipo_id);
create index jugadores_owner_idx on public.jugadores(owner);

-- Partidos: "juego" guarda el estado completo (relojes, totales, planteles y eventos por jugador)
create table public.partidos (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null default auth.uid() references auth.users(id) on delete cascade,
  codigo text not null unique check (codigo ~ '^[A-Z0-9]{6}$'),
  local_id uuid references public.equipos(id) on delete set null,
  visitante_id uuid references public.equipos(id) on delete set null,
  local_nombre text not null,
  visitante_nombre text not null,
  lugar text not null default '' check (char_length(lugar) <= 80),
  fecha timestamptz not null default now(),
  estado text not null default 'en_curso' check (estado in ('en_curso', 'finalizado')),
  pts_local int not null default 0,
  pts_visitante int not null default 0,
  juego jsonb not null default '{}'::jsonb,
  actualizado timestamptz not null default now()
);
create index partidos_owner_fecha_idx on public.partidos(owner, fecha desc);
create index partidos_local_idx on public.partidos(local_id);
create index partidos_visitante_idx on public.partidos(visitante_id);

alter table public.equipos enable row level security;
alter table public.jugadores enable row level security;
alter table public.partidos enable row level security;

create policy equipos_dueno on public.equipos for all to authenticated
  using (owner = (select auth.uid())) with check (owner = (select auth.uid()));

create policy jugadores_dueno on public.jugadores for all to authenticated
  using (owner = (select auth.uid()))
  with check (
    owner = (select auth.uid())
    and exists (select 1 from public.equipos e where e.id = equipo_id and e.owner = (select auth.uid()))
  );

create policy partidos_dueno on public.partidos for all to authenticated
  using (owner = (select auth.uid()))
  with check (
    owner = (select auth.uid())
    and (local_id is null or exists (select 1 from public.equipos e where e.id = local_id and e.owner = (select auth.uid())))
    and (visitante_id is null or exists (select 1 from public.equipos e where e.id = visitante_id and e.owner = (select auth.uid())))
  );

-- Lectura pública por código: la usan el celular que filma y la pantalla de marcador (sin cuenta).
-- No devuelve los eventos (jugada por jugada), solo el estado del marcador y los logos.
create function public.partido_publico(p_codigo text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'codigo', p.codigo,
    'estado', p.estado,
    'juego', p.juego - 'eventos',
    'logos', jsonb_build_array(el.logo, ev.logo)
  )
  from public.partidos p
  left join public.equipos el on el.id = p.local_id
  left join public.equipos ev on ev.id = p.visitante_id
  where p.codigo = upper(trim(p_codigo))
$$;

revoke all on function public.partido_publico(text) from public;
grant execute on function public.partido_publico(text) to anon, authenticated;
