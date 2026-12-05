begin;
set local role anon;
select 'anon' as role,
 (select count(*) from public.tower_repositories) repos,
 (select count(*) from public.tower_tokens) tokens,
 (select count(*) from public.tower_change_markers) markers;
reset role;
set local role authenticated;
select 'authenticated' as role,
 (select count(*) from public.tower_repositories) repos,
 (select count(*) from public.tower_tokens) tokens,
 (select count(*) from public.tower_change_markers) markers;
rollback;
