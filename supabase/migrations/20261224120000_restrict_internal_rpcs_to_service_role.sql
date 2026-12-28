-- Align the repository with the service-role-only RPC access observed in VÉRIX production.
-- Both functions are SECURITY DEFINER and must not be callable by browser roles.
-- The Edge Functions call them using SUPABASE_SERVICE_ROLE_KEY.
REVOKE ALL ON FUNCTION public.verix2_is_build_authorized(text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verix2_is_build_authorized(text)
  TO service_role;

REVOKE ALL ON FUNCTION public.verix2_consume_rate_limit(text, integer, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verix2_consume_rate_limit(text, integer, integer)
  TO service_role;
