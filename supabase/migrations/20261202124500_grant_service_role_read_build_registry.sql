-- The VÉRIX Gate reads the active build allowlist through PostgREST
-- using the service_role key. Keep public client roles denied.
GRANT SELECT ON TABLE public.verix_build_registry TO service_role;
