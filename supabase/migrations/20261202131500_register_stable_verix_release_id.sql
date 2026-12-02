-- Stable client build ID for the VÉRIX 1.5 security release.
-- Pages rebuilds in this release must continue to use this allowlisted ID.
INSERT INTO public.verix_build_registry (build_id, enabled, notes)
VALUES (
  '1.5-sec-20261202-a',
  TRUE,
  'VÉRIX security release identifier for subsequent Pages deployments from 2026-12-02'
)
ON CONFLICT (build_id) DO UPDATE
SET enabled = EXCLUDED.enabled,
    revoked_at = NULL,
    notes = EXCLUDED.notes;
