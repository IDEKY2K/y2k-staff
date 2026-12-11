-- Only hand the shrinker photos it can read (JPEG and PNG). An iPhone HEIC upload made it fail on the same
-- file every minute and never reach the rest. The pg_cron job 'staff-photo-shrink' now runs only while
-- `exists (select 1 from public.staff_photos_to_shrink(120000, 1))`, so it stops once these are done.
create or replace function public.staff_photos_to_shrink(p_min bigint, p_limit int)
returns table(name text, size bigint)
language sql security definer set search_path = public, storage as $$
  select o.name, (o.metadata->>'size')::bigint
  from storage.objects o
  where o.bucket_id = 'employee-photos' and (o.metadata->>'size')::bigint > p_min
    and lower(coalesce(o.metadata->>'mimetype', '')) in ('image/jpeg', 'image/jpg', 'image/png')
  order by (o.metadata->>'size')::bigint desc
  limit p_limit;
$$;
revoke all on function public.staff_photos_to_shrink(bigint, int) from public, anon, authenticated;
