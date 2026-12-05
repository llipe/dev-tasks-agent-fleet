select json_build_object(
 'migrations', (select json_agg(version order by version) from supabase_migrations.schema_migrations where version >= '20261201000000'),
 'head', (select max(version) from supabase_migrations.schema_migrations),
 'tables', (select json_agg(json_build_object('t',c.relname,'rls',c.relrowsecurity) order by c.relname) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and c.relname like 'tower\_%'),
 'anon_auth_table_grants', (select count(*) from information_schema.role_table_grants where table_schema='public' and table_name like 'tower\_%' and grantee in ('anon','authenticated')),
 'cron', (select json_agg(json_build_object('name',jobname,'schedule',schedule,'active',active)) from cron.job where jobname='tower-prune'),
 'funcs', (select json_agg(json_build_object('f',p.proname,'service_role',has_function_privilege('service_role',p.oid,'EXECUTE'),'anon',has_function_privilege('anon',p.oid,'EXECUTE'),'authenticated',has_function_privilege('authenticated',p.oid,'EXECUTE')) order by p.proname) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'tower\_%'),
 'tower_schema_funcs', (select json_agg(p.proname order by p.proname) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='tower'),
 'publication', (select json_agg(schemaname||'.'||tablename order by tablename) from pg_publication_tables where pubname='supabase_realtime')
) as r;
