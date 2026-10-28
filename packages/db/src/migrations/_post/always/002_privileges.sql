-- Re-assert every privilege the ledgered _post files set. Runs on every
-- deploy (scripts/migrate.ts, the `_post/always` lane), so it must stay
-- idempotent and cheap: GRANT and REVOKE of what is already held or absent
-- change nothing.
--
-- WHY. backup.sh dumps with --no-acl and the DR runbook restores with
-- --no-acl, so a restored database has none of these privileges -- and its
-- restored _post_migrations_applied ledger says the files that made them have
-- run, so migrate never ran them again. GoTrue lost EXECUTE on the access-token
-- hook (nobody could sign in), and `authenticated` lost the private schema the
-- Storage INSERT policy calls (every browser upload refused). The objects
-- themselves (functions, policies, triggers) survive a --no-acl restore; only
-- the grants do not, and those are what this file puts back.
--
-- The same portability as the files it mirrors: each block runs only where
-- its object and roles exist, so a plain Postgres (CI, the restore drill) is
-- left as it is. Sources: _post/001, 002, 003, 004, 013, and the REVOKE
-- EXECUTE ... FROM PUBLIC of every _post file that creates a function (the
-- last block, which covers them all, and every one to come).

-- SM-1 (_post/001, 002): audit_log is append-only for everyone but its owner.
-- On Supabase, _post/002 also named anon, authenticated and service_role: the
-- platform grants them ALL on every table in public by default privileges, so
-- a --no-acl restore into a fresh project hands them UPDATE, DELETE and
-- TRUNCATE on audit_log again.
DO $$
BEGIN
  IF to_regclass('public.audit_log') IS NULL THEN
    RETURN;
  END IF;
  REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.audit_log FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gml') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.audit_log FROM gml;
  END IF;
  IF (SELECT count(*) FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role')) = 3 THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.audit_log FROM anon, authenticated, service_role;
  END IF;
END
$$;--> statement-breakpoint

-- Data API (_post/002): tables created later inherit nothing for the API roles.
-- The per-table revoke and RLS are _post/always/001.
DO $$
BEGIN
  IF (SELECT count(*) FROM pg_roles WHERE rolname IN ('anon', 'authenticated')) < 2 THEN
    RETURN;
  END IF;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated;
END
$$;--> statement-breakpoint

-- Identity triggers (_post/003): nobody calls them directly.
DO $$
BEGIN
  IF to_regprocedure('public.handle_new_auth_user()') IS NOT NULL THEN
    REVOKE EXECUTE ON FUNCTION public.handle_new_auth_user() FROM PUBLIC;
  END IF;
  IF to_regprocedure('public.sync_auth_user_email()') IS NOT NULL THEN
    REVOKE EXECUTE ON FUNCTION public.sync_auth_user_email() FROM PUBLIC;
  END IF;
END
$$;--> statement-breakpoint

-- The access-token hook (_post/004): GoTrue alone may call it.
DO $$
BEGIN
  IF to_regprocedure('public.custom_access_token_hook(jsonb)') IS NULL THEN
    RETURN;
  END IF;
  REVOKE EXECUTE ON FUNCTION public.custom_access_token_hook(jsonb) FROM PUBLIC;
  IF (SELECT count(*) FROM pg_roles WHERE rolname IN ('anon', 'authenticated')) = 2 THEN
    REVOKE EXECUTE ON FUNCTION public.custom_access_token_hook(jsonb) FROM anon, authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_auth_admin') THEN
    GRANT EXECUTE ON FUNCTION public.custom_access_token_hook(jsonb) TO supabase_auth_admin;
    GRANT USAGE ON SCHEMA public TO supabase_auth_admin;
  END IF;
END
$$;--> statement-breakpoint

-- The upload reservation check (_post/013): the Storage INSERT policy calls it
-- as `authenticated`.
DO $$
BEGIN
  IF to_regnamespace('private') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    RETURN;
  END IF;
  REVOKE ALL ON SCHEMA private FROM PUBLIC;
  GRANT USAGE ON SCHEMA private TO authenticated;
  IF to_regprocedure('private.storage_upload_is_reserved(text, text, jsonb)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION private.storage_upload_is_reserved(text, text, jsonb) FROM PUBLIC;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      REVOKE ALL ON FUNCTION private.storage_upload_is_reserved(text, text, jsonb) FROM anon;
    END IF;
    GRANT EXECUTE ON FUNCTION private.storage_upload_is_reserved(text, text, jsonb) TO authenticated;
  END IF;
END
$$;
--> statement-breakpoint

-- No function in public may be run by PUBLIC, anon or authenticated (gate-9
-- finding completion#1). Each _post file that creates one revokes EXECUTE from
-- PUBLIC once and is ledgered, so after a --no-acl restore every function it
-- made was runnable by PUBLIC again (no ACL is the default: EXECUTE for PUBLIC)
-- and nothing put that back: 018, 019, 021, 022 and 024-027's, and the trigger
-- functions of 001 and 015-017, which never revoked it. So, for every function
-- in public, not one an extension owns, and owned by a role this one acts as:
-- EXECUTE revoked from PUBLIC and, where Supabase's roles exist, from anon and
-- authenticated. Grants to any other role are left as they are: on Supabase,
-- service_role (the server key, trusted) keeps the EXECUTE its default
-- privileges give it on every function postgres creates in public. A function
-- is touched only when one of those three may run it, so a converged database
-- changes nothing. One dropped while the loop runs is skipped. catalog-check
-- fails while one of the app's functions is still runnable by PUBLIC
-- (appFunctionsExecutableByPublic).
--
-- Left to a block of its own (above), which sets every grant it has:
--   custom_access_token_hook(jsonb)  GoTrue (supabase_auth_admin) calls it.
-- A function an API role must be able to call goes in this list with a block
-- of its own that grants it; better, in schema private (_post/013).
DO $$
DECLARE
  v_keep text[] := ARRAY['public.custom_access_token_hook(jsonb)'];
  v_api text[] := ARRAY(SELECT quote_ident(rolname) FROM pg_roles WHERE rolname IN ('anon', 'authenticated') ORDER BY rolname);
  v_from text;
  r record;
BEGIN
  v_from := array_to_string(ARRAY['PUBLIC'] || v_api, ', ');
  FOR r IN
    SELECT p.oid, p.proname, pg_get_function_identity_arguments(p.oid) AS args
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND NOT EXISTS (SELECT 1 FROM pg_depend d
                        WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
       AND NOT EXISTS (SELECT 1 FROM unnest(v_keep) k WHERE to_regprocedure(k) = p.oid)
       AND pg_has_role(p.proowner, 'USAGE')
       AND EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                    JOIN (SELECT 0::oid AS id UNION ALL SELECT oid FROM pg_roles WHERE rolname IN ('anon', 'authenticated')) g
                      ON g.id = a.grantee
                   WHERE a.privilege_type = 'EXECUTE')
     ORDER BY p.proname, p.oid
  LOOP
    BEGIN
      EXECUTE format('REVOKE EXECUTE ON ROUTINE public.%I(%s) FROM %s', r.proname, r.args, v_from);
      RAISE NOTICE '[_post/always/002] revoked EXECUTE from % on public.%(%)', v_from, r.proname, r.args;
    EXCEPTION WHEN undefined_function THEN
      NULL;
    END;
  END LOOP;
END
$$;
