-- Register the two verified production Pages builds observed in Gate logs.
-- Run 584 is the currently deployed VÉRIX client; 583 is the immediately previous
-- successful Pages deployment and is retained for clients still open on that release.
INSERT INTO public.verix_build_registry (build_id, enabled, notes)
VALUES
  (
    '1.5-sec-584-037f9cacc5c9cddd335d2f5cec715581c99c1265',
    TRUE,
    'Verified GitHub Pages production run 584; commit 037f9cacc5c9cddd335d2f5cec715581c99c1265; 2026-12-02'
  ),
  (
    '1.5-sec-583-869d4102bd0f5109e989ea9ff1df8a2f782b0db2',
    TRUE,
    'Previous verified GitHub Pages production run 583; commit 869d4102bd0f5109e989ea9ff1df8a2f782b0db2; 2026-12-01'
  )
ON CONFLICT (build_id) DO UPDATE
SET enabled = EXCLUDED.enabled,
    revoked_at = NULL,
    notes = EXCLUDED.notes;
