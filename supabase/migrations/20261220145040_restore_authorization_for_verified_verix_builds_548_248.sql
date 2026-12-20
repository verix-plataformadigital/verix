-- Restore authorization only for two VÉRIX builds whose suffixes were
-- independently verified as commits in the official repository.
INSERT INTO public.verix_build_registry (build_id, enabled, revoked_at, notes)
VALUES
  (
    '1.5-sec-548-6e1e03220d87722ef27958e3953c28c62e0d58f9',
    TRUE,
    NULL,
    'Restored authorization: verified against official VÉRIX Git commit 6e1e03220d87722ef27958e3953c28c62e0d58f9 on 2026-12-20.'
  ),
  (
    '1.5-sec-248-b9d3b101fe99e1ecb491594a1fb0e5d878aeedf9',
    TRUE,
    NULL,
    'Restored authorization: verified against official VÉRIX Git commit b9d3b101fe99e1ecb491594a1fb0e5d878aeedf9 on 2026-12-20.'
  )
ON CONFLICT (build_id) DO UPDATE
SET
  enabled = TRUE,
  revoked_at = NULL,
  notes = EXCLUDED.notes;
