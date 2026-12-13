-- Página pública para seguir un partido (#/ver/CODIGO): resultado, estadísticas por equipo y
-- por jugador y jugada por jugada. Cualquiera con el código la puede leer, igual que
-- partido_publico, pero esta sí incluye los eventos (hacen falta para la planilla y las jugadas).
-- Nunca devuelve datos de otros partidos ni del dueño.

create function public.partido_seguimiento(p_codigo text)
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
    'juego', p.juego,
    'logos', jsonb_build_array(el.logo, ev.logo)
  )
  from public.partidos p
  left join public.equipos el on el.id = p.local_id
  left join public.equipos ev on ev.id = p.visitante_id
  where p.codigo = upper(trim(p_codigo))
$$;

revoke all on function public.partido_seguimiento(text) from public;
grant execute on function public.partido_seguimiento(text) to anon, authenticated;
