-- The clinician's assessment of the AI pre-analysis, recorded with the report.
--
-- Additive and idempotent. Apply with:  npm run db:migrate-clinician-review
--
-- A report recorded the radiologist's findings and, optionally, a call
-- (malignant / benign / indeterminate) in scan_outcomes. It did not record the
-- one thing a clinician-in-the-loop system most needs to show afterwards:
-- whether the clinician agreed with the model, and if not, why. "Was the model
-- right?" is answered later by outcomes; "did the human accept it?" has to be
-- captured at the moment of review or it is lost.
--
--   ai_agreement            'agree' | 'disagree' | 'no_ai_result'
--                           no_ai_result is written by the server when no
--                           model ran; there was nothing to agree with.
--   ai_disagreement_reason  required by the API when ai_agreement = 'disagree'
--   clinician_triage_level  the clinician's own priority, when it differs from
--                           the model's triage_level (an override). NULL means
--                           the model's level stood.
--
-- Reviewer and time are already radiologist_id and reviewed_at; the model is
-- model_version. Together they are the record CLAUDE.md asks for.

ALTER TABLE "medical_scans" ADD COLUMN IF NOT EXISTS "ai_agreement" text;
ALTER TABLE "medical_scans" ADD COLUMN IF NOT EXISTS "ai_disagreement_reason" text;
ALTER TABLE "medical_scans" ADD COLUMN IF NOT EXISTS "clinician_triage_level" text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'medical_scans_ai_agreement_check'
  ) THEN
    ALTER TABLE "medical_scans"
      ADD CONSTRAINT "medical_scans_ai_agreement_check"
      CHECK ("ai_agreement" IS NULL OR "ai_agreement" IN ('agree', 'disagree', 'no_ai_result'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'medical_scans_clinician_triage_level_check'
  ) THEN
    ALTER TABLE "medical_scans"
      ADD CONSTRAINT "medical_scans_clinician_triage_level_check"
      CHECK ("clinician_triage_level" IS NULL OR "clinician_triage_level" IN ('low', 'medium', 'high'));
  END IF;

  -- A disagreement without a reason is not a record anyone can learn from.
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'medical_scans_disagreement_reason_check'
  ) THEN
    ALTER TABLE "medical_scans"
      ADD CONSTRAINT "medical_scans_disagreement_reason_check"
      CHECK ("ai_agreement" IS DISTINCT FROM 'disagree'
             OR length(trim(coalesce("ai_disagreement_reason", ''))) > 0);
  END IF;
END $$;
