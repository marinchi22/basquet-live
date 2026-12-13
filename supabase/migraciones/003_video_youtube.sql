-- Video de YouTube en vivo del partido: el planillero pega el link y la página de seguimiento
-- lo muestra. Se guarda solo el id del video (11 caracteres), nunca una URL libre.

alter table public.partidos
  add column youtube_id text check (youtube_id ~ '^[A-Za-z0-9_-]{11}$');

create or replace function public.partido_seguimiento(p_codigo text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'codigo', p.codigo,
    'estado', p.estado,
    'fecha', p.fecha,
    'lugar', p.lugar,
    'youtube_id', p.youtube_id,
    'juego', p.juego,
    'logos', jsonb_build_array(el.logo, ev.logo)
  )
  from public.partidos p
  left join public.equipos el on el.id = p.local_id
  left join public.equipos ev on ev.id = p.visitante_id
  where p.codigo = upper(trim(p_codigo))
$$;
