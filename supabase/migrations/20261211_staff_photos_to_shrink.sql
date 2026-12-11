-- Lists photos in employee-photos over a size, largest first, for the staff-photo-shrink function.
create or replace function public.staff_photos_to_shrink(p_min bigint, p_limit int)
returns table(name text, size bigint)
language sql security definer set search_path = public, storage as $$
  select o.name, (o.metadata->>'size')::bigint
  from storage.objects o
  where o.bucket_id = 'employee-photos' and (o.metadata->>'size')::bigint > p_min
  order by (o.metadata->>'size')::bigint desc
  limit p_limit;
$$;
revoke all on function public.staff_photos_to_shrink(bigint, int) from public, anon, authenticated;
