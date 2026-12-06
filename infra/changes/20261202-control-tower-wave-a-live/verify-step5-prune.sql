begin;
create temp table _before on commit drop as
select 'tower_repositories' t, count(*) n from public.tower_repositories union all
select 'tower_tokens', count(*) from public.tower_tokens union all
select 'tower_change_markers', count(*) from public.tower_change_markers union all
select 'tower_pushes', count(*) from public.tower_pushes union all
select 'tower_prds', count(*) from public.tower_prds union all
select 'tower_waves', count(*) from public.tower_waves union all
select 'tower_issues', count(*) from public.tower_issues union all
select 'tower_events', count(*) from public.tower_events union all
select 'tower_observations', count(*) from public.tower_observations;
create temp table _prune on commit drop as select tower.prune()::text as result;
select json_build_object(
 'prune_result', (select result from _prune),
 'rows', (select json_agg(json_build_object('t',b.t,'before',b.n,'after',a.n) order by b.t) from _before b join (
  select 'tower_repositories' t, count(*) n from public.tower_repositories union all
  select 'tower_tokens', count(*) from public.tower_tokens union all
  select 'tower_change_markers', count(*) from public.tower_change_markers union all
  select 'tower_pushes', count(*) from public.tower_pushes union all
  select 'tower_prds', count(*) from public.tower_prds union all
  select 'tower_waves', count(*) from public.tower_waves union all
  select 'tower_issues', count(*) from public.tower_issues union all
  select 'tower_events', count(*) from public.tower_events union all
  select 'tower_observations', count(*) from public.tower_observations) a using (t)),
 'at', now()) r;
rollback;
