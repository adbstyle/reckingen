-- Hinweise des Supabase-Sicherheitsberaters.
-- Ältere Stände hatten pg_net im Schema public (002 legt es jetzt direkt in extensions an).
do $$ begin
  if exists (select 1 from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'pg_net' and n.nspname = 'public') then
    drop extension pg_net;
    create extension pg_net with schema extensions;
  end if;
end $$;
-- Vom Dashboard angelegte Hilfsfunktion («RLS automatisch») nicht über die API aufrufbar.
do $$ begin
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'rls_auto_enable') then
    revoke all on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end $$;
-- belegung() nur für die Seite (anon); angemeldete Nutzer gibt es nicht.
revoke execute on function public.belegung() from authenticated;
