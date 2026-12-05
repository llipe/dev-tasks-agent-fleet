select json_build_object(
 'roles', (select json_agg(json_build_object('r',rolname,'bypassrls',rolbypassrls,'super',rolsuper) order by rolname) from pg_roles where rolname in ('anon','authenticated','service_role')),
 'owners', (select json_agg(distinct pg_get_userbyid(c.relowner)) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and c.relname like 'tower\_%'),
 'anon_or_auth_member_of_owner', (select bool_or(pg_has_role(r, pg_get_userbyid(c.relowner), 'MEMBER')) from pg_class c join pg_namespace n on n.oid=c.relnamespace cross join (values ('anon'),('authenticated')) v(r) where n.nspname='public' and c.relkind='r' and c.relname like 'tower\_%'),
 'forced_rls', (select bool_and(c.relforcerowsecurity) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and c.relname like 'tower\_%'),
 'policies', (select count(*) from pg_policies where schemaname='public' and tablename like 'tower\_%'),
 'tower_schema_usage_anon', has_schema_privilege('anon','tower','USAGE'),
 'tower_schema_usage_auth', has_schema_privilege('authenticated','tower','USAGE')
) r;
