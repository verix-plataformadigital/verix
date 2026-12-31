-- Shared ASF upstream circuit breaker.
-- Only service_role may read or mutate this state through the RPC functions.
CREATE TABLE IF NOT EXISTS public.verix_asf_circuit_state (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  failure_count integer NOT NULL DEFAULT 0 CHECK (failure_count >= 0),
  failure_window_started_at timestamptz,
  open_until timestamptz,
  open_cycles integer NOT NULL DEFAULT 0 CHECK (open_cycles >= 0),
  probe_in_flight boolean NOT NULL DEFAULT false,
  probe_lease_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
INSERT INTO public.verix_asf_circuit_state (singleton) VALUES (true)
ON CONFLICT (singleton) DO NOTHING;
ALTER TABLE public.verix_asf_circuit_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.verix_asf_circuit_state FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.verix_asf_circuit_state TO service_role;

CREATE OR REPLACE FUNCTION public.verix_asf_circuit_acquire()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_state public.verix_asf_circuit_state%ROWTYPE;
BEGIN
  INSERT INTO public.verix_asf_circuit_state (singleton) VALUES (true)
  ON CONFLICT (singleton) DO NOTHING;
  SELECT * INTO v_state FROM public.verix_asf_circuit_state WHERE singleton = true FOR UPDATE;
  IF v_state.open_until IS NOT NULL AND v_state.open_until > v_now THEN
    RETURN jsonb_build_object('allowed', false, 'probe', false, 'state', 'open',
      'retry_after_ms', GREATEST(1000, CEIL(EXTRACT(EPOCH FROM (v_state.open_until-v_now))*1000)::integer));
  END IF;
  IF v_state.open_until IS NOT NULL THEN
    IF v_state.probe_in_flight AND v_state.probe_lease_until > v_now THEN
      RETURN jsonb_build_object('allowed', false, 'probe', false, 'state', 'half_open', 'retry_after_ms', 1500);
    END IF;
    UPDATE public.verix_asf_circuit_state
    SET probe_in_flight = true, probe_lease_until = v_now + interval '20 seconds', updated_at = v_now
    WHERE singleton = true;
    RETURN jsonb_build_object('allowed', true, 'probe', true, 'state', 'half_open', 'retry_after_ms', 0);
  END IF;
  IF v_state.failure_window_started_at IS NOT NULL
     AND v_state.failure_window_started_at <= v_now - interval '20 seconds' THEN
    UPDATE public.verix_asf_circuit_state
    SET failure_count = 0, failure_window_started_at = NULL, updated_at = v_now
    WHERE singleton = true;
  END IF;
  RETURN jsonb_build_object('allowed', true, 'probe', false, 'state', 'closed', 'retry_after_ms', 0);
END;
$function$;

CREATE OR REPLACE FUNCTION public.verix_asf_circuit_failure()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_state public.verix_asf_circuit_state%ROWTYPE;
  v_count integer;
  v_cycles integer;
  v_cooldown_seconds integer;
BEGIN
  INSERT INTO public.verix_asf_circuit_state (singleton) VALUES (true)
  ON CONFLICT (singleton) DO NOTHING;
  SELECT * INTO v_state FROM public.verix_asf_circuit_state WHERE singleton = true FOR UPDATE;
  IF v_state.probe_in_flight OR v_state.open_until IS NOT NULL THEN
    v_cycles := LEAST(8, v_state.open_cycles + 1);
    v_cooldown_seconds := LEAST(300, 60 * power(2::numeric, GREATEST(0, v_cycles - 1))::integer);
    UPDATE public.verix_asf_circuit_state
    SET failure_count = 0, failure_window_started_at = NULL,
        open_until = v_now + make_interval(secs => v_cooldown_seconds),
        open_cycles = v_cycles, probe_in_flight = false, probe_lease_until = NULL, updated_at = v_now
    WHERE singleton = true;
    RETURN jsonb_build_object('opened', true, 'state', 'open',
      'retry_after_seconds', v_cooldown_seconds, 'failures_in_window', 0);
  END IF;
  IF v_state.failure_window_started_at IS NULL
     OR v_state.failure_window_started_at <= v_now - interval '20 seconds' THEN
    v_count := 1;
    UPDATE public.verix_asf_circuit_state
    SET failure_count = 1, failure_window_started_at = v_now, updated_at = v_now
    WHERE singleton = true;
  ELSE
    v_count := v_state.failure_count + 1;
    UPDATE public.verix_asf_circuit_state SET failure_count = v_count, updated_at = v_now WHERE singleton = true;
  END IF;
  IF v_count >= 3 THEN
    v_cycles := LEAST(8, v_state.open_cycles + 1);
    v_cooldown_seconds := LEAST(300, 60 * power(2::numeric, GREATEST(0, v_cycles - 1))::integer);
    UPDATE public.verix_asf_circuit_state
    SET failure_count = 0, failure_window_started_at = NULL,
        open_until = v_now + make_interval(secs => v_cooldown_seconds),
        open_cycles = v_cycles, probe_in_flight = false, probe_lease_until = NULL, updated_at = v_now
    WHERE singleton = true;
    RETURN jsonb_build_object('opened', true, 'state', 'open',
      'retry_after_seconds', v_cooldown_seconds, 'failures_in_window', 0);
  END IF;
  RETURN jsonb_build_object('opened', false, 'state', 'closed',
    'retry_after_seconds', 0, 'failures_in_window', v_count);
END;
$function$;

CREATE OR REPLACE FUNCTION public.verix_asf_circuit_success()
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  INSERT INTO public.verix_asf_circuit_state (singleton) VALUES (true)
  ON CONFLICT (singleton) DO NOTHING;
  UPDATE public.verix_asf_circuit_state
  SET failure_count = 0, failure_window_started_at = NULL, open_until = NULL,
      open_cycles = 0, probe_in_flight = false, probe_lease_until = NULL, updated_at = clock_timestamp()
  WHERE singleton = true;
  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION public.verix_asf_circuit_acquire() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.verix_asf_circuit_failure() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.verix_asf_circuit_success() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verix_asf_circuit_acquire() TO service_role;
GRANT EXECUTE ON FUNCTION public.verix_asf_circuit_failure() TO service_role;
GRANT EXECUTE ON FUNCTION public.verix_asf_circuit_success() TO service_role;
