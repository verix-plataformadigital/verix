-- Gate build allowlist lookup.
-- The function exposes only a boolean; it never exposes registry rows.
CREATE OR REPLACE FUNCTION public.verix2_is_build_authorized(p_build_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.verix_build_registry
    WHERE build_id = p_build_id
      AND enabled IS TRUE
  );
$$;

REVOKE ALL ON FUNCTION public.verix2_is_build_authorized(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.verix2_is_build_authorized(text)
  TO anon, authenticated, service_role;
