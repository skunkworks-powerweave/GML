-- ASCEND MEL guards (migration 0052): what must hold whatever code writes the rows.
-- Each rule raises 23514 with a constraint name (as _post/021 does) so the app can say it.
--
--   mel_instrument_final               a form version is written once; never edited or deleted, because a
--                                      submission points at the exact text it was shown.
--   ascend_consent_evidence_final      the evidence of a digital consent: inserted only under a received
--                                      digital consent of the same participant; never deleted; changed only
--                                      by the one redaction of erasure (the consent is 'erased', every
--                                      personal column becomes NULL, redacted_at is set, nothing else moves).
--   consent_document_digital_rules     source and file_id never change after insert; erasing a digital
--                                      consent redacts its evidence in the same statement (AFTER, so the
--                                      evidence guard reads the parent as erased).
--   ascend_survey_response_rules       created as a draft for an open (active or paused) ASCEND enrolment
--                                      with a participant, on a questionnaire instrument; its enrolment,
--                                      kind and instrument never change; a draft becomes submitted only
--                                      with all 15 answers and only while the enrolment is open; a
--                                      submitted response is final; only a draft may be deleted.
--   ascend_survey_answers_while_draft  answers change only while the response is a draft. The response row
--                                      is read FOR SHARE, so a save and the submit (an UPDATE of that row)
--                                      wait for each other: the second one sees the first.
--   ascend_survey_window_rules         a window keeps its cohort and kind.
--
-- Time-dependent rules (is a window open now, does she hold consent) stay in the application, under a lock
-- on the window row (lib/mel/survey.ts): a database rule on "now" would only look the same. No hash of the
-- personal payload is kept: a short name can be brute-forced back from one.
--
-- Expand-only and idempotent: CREATE OR REPLACE, DROP TRIGGER IF EXISTS. No rollback: the database is never
-- rolled back (release-runbook.md rule 1). Do not drop these triggers by hand: the _post ledger keeps this
-- file's row, so no later deploy puts them back.
SET LOCAL lock_timeout = '5s';

-- ── instruments ─────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.mel_instrument_final() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'mel_instrument_final', MESSAGE = 'a form version is written once and never changed (a new version is a new row)';
END
$$;

DROP TRIGGER IF EXISTS mel_instrument_final ON public.mel_instruments;
CREATE TRIGGER mel_instrument_final
  BEFORE UPDATE OR DELETE ON public.mel_instruments
  FOR EACH ROW EXECUTE FUNCTION public.mel_instrument_final();

-- ── consent evidence ────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.ascend_consent_evidence_final() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  doc record;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT source, participant_id, status INTO doc FROM public.consent_documents WHERE id = NEW.consent_document_id;
    IF NOT FOUND OR doc.source <> 'digital' OR doc.participant_id <> NEW.participant_id OR doc.status <> 'received' THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'ascend_consent_evidence_final', MESSAGE = 'consent evidence belongs to a received digital consent of the same participant';
    END IF;
    IF NEW.redacted_at IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'ascend_consent_evidence_final', MESSAGE = 'consent evidence is not created redacted';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'ascend_consent_evidence_final', MESSAGE = 'consent evidence is never deleted (erasure redacts it)';
  END IF;
  -- UPDATE: only the redaction of an erased consent.
  IF OLD.redacted_at IS NULL
     AND NEW.redacted_at IS NOT NULL
     AND NEW.part_a IS NULL AND NEW.acknowledgements IS NULL AND NEW.signer_name IS NULL AND NEW.place IS NULL
     AND NEW.id = OLD.id
     AND NEW.consent_document_id = OLD.consent_document_id
     AND NEW.participant_id = OLD.participant_id
     AND NEW.instrument_id = OLD.instrument_id
     AND NEW.signed_on = OLD.signed_on
     AND NEW.method = OLD.method
     AND NEW.submitted_by_user_id IS NOT DISTINCT FROM OLD.submitted_by_user_id
     AND NEW.submitted_at = OLD.submitted_at
     AND (SELECT status FROM public.consent_documents WHERE id = OLD.consent_document_id) = 'erased' THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'ascend_consent_evidence_final', MESSAGE = 'consent evidence is immutable; only the erasure of its consent may redact it';
END
$$;

DROP TRIGGER IF EXISTS ascend_consent_evidence_final ON public.ascend_consent_submissions;
CREATE TRIGGER ascend_consent_evidence_final
  BEFORE INSERT OR UPDATE OR DELETE ON public.ascend_consent_submissions
  FOR EACH ROW EXECUTE FUNCTION public.ascend_consent_evidence_final();

CREATE OR REPLACE FUNCTION public.consent_document_digital_rules() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.source IS DISTINCT FROM OLD.source OR NEW.file_id IS DISTINCT FROM OLD.file_id) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'consent_document_digital_rules', MESSAGE = 'a consent document keeps its source and its file';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.source = 'digital' AND NEW.status = 'erased' AND OLD.status <> 'erased' THEN
    UPDATE public.ascend_consent_submissions
       SET part_a = NULL, acknowledgements = NULL, signer_name = NULL, place = NULL, redacted_at = now()
     WHERE consent_document_id = NEW.id AND redacted_at IS NULL;
  END IF;
  RETURN NULL;
END
$$;

-- BEFORE for the immutability check would need a second trigger; one AFTER row trigger does both, as the
-- row is already written when it raises and the statement rolls back whole.
DROP TRIGGER IF EXISTS consent_document_digital_rules ON public.consent_documents;
CREATE TRIGGER consent_document_digital_rules
  AFTER UPDATE ON public.consent_documents
  FOR EACH ROW EXECUTE FUNCTION public.consent_document_digital_rules();

-- ── survey responses and answers ────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.ascend_survey_response_rules() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  enrol record;
  ikind text;
  n int;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT programme_id, status, ascend_participant_id INTO enrol FROM public.programme_enrolments WHERE id = NEW.enrolment_id;
    IF NOT FOUND OR enrol.programme_id <> '00000000-0000-0000-0000-000000000102'::uuid
       OR enrol.ascend_participant_id IS NULL OR enrol.status NOT IN ('active', 'paused') THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'ascend_survey_response_rules', MESSAGE = 'a survey response is for an open ASCEND enrolment';
    END IF;
    SELECT kind INTO ikind FROM public.mel_instruments WHERE id = NEW.instrument_id;
    IF ikind IS DISTINCT FROM 'questionnaire' THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'ascend_survey_response_rules', MESSAGE = 'a survey response uses a questionnaire instrument';
    END IF;
    IF NEW.status <> 'draft' THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'ascend_survey_response_rules', MESSAGE = 'a survey response starts as a draft';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'submitted' THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'ascend_survey_response_rules', MESSAGE = 'a submitted survey response is never deleted';
    END IF;
    RETURN OLD;
  END IF;
  -- UPDATE
  IF OLD.status = 'submitted' THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'ascend_survey_response_rules', MESSAGE = 'a submitted survey response is final';
  END IF;
  IF NEW.id <> OLD.id OR NEW.enrolment_id <> OLD.enrolment_id OR NEW.programme_id <> OLD.programme_id
     OR NEW.kind <> OLD.kind OR NEW.instrument_id <> OLD.instrument_id THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'ascend_survey_response_rules', MESSAGE = 'a survey response keeps its enrolment, kind and instrument';
  END IF;
  IF NEW.status = 'submitted' THEN
    SELECT count(*) INTO n FROM public.ascend_survey_answers WHERE response_id = OLD.id;
    IF n <> 15 THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'ascend_survey_response_rules', MESSAGE = format('a survey response is submitted with all 15 answers (it has %s)', n);
    END IF;
    PERFORM 1 FROM public.programme_enrolments WHERE id = OLD.enrolment_id AND status IN ('active', 'paused');
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'ascend_survey_response_rules', MESSAGE = 'a survey response is submitted while the enrolment is open';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS ascend_survey_response_rules ON public.ascend_survey_responses;
CREATE TRIGGER ascend_survey_response_rules
  BEFORE INSERT OR UPDATE OR DELETE ON public.ascend_survey_responses
  FOR EACH ROW EXECUTE FUNCTION public.ascend_survey_response_rules();

CREATE OR REPLACE FUNCTION public.ascend_survey_answers_while_draft() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  rid uuid;
  st text;
BEGIN
  rid := CASE WHEN TG_OP = 'DELETE' THEN OLD.response_id ELSE NEW.response_id END;
  SELECT status INTO st FROM public.ascend_survey_responses WHERE id = rid FOR SHARE;
  IF st IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'ascend_survey_answers_while_draft', MESSAGE = 'answers change only while the response is a draft';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.response_id <> OLD.response_id OR NEW.question_id <> OLD.question_id) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'ascend_survey_answers_while_draft', MESSAGE = 'an answer keeps its response and question';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$$;

DROP TRIGGER IF EXISTS ascend_survey_answers_while_draft ON public.ascend_survey_answers;
CREATE TRIGGER ascend_survey_answers_while_draft
  BEFORE INSERT OR UPDATE OR DELETE ON public.ascend_survey_answers
  FOR EACH ROW EXECUTE FUNCTION public.ascend_survey_answers_while_draft();

-- ── windows ─────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.ascend_survey_window_rules() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.cohort_id <> OLD.cohort_id OR NEW.kind <> OLD.kind THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'ascend_survey_window_rules', MESSAGE = 'a survey window keeps its cohort and kind';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS ascend_survey_window_rules ON public.ascend_survey_windows;
CREATE TRIGGER ascend_survey_window_rules
  BEFORE UPDATE ON public.ascend_survey_windows
  FOR EACH ROW EXECUTE FUNCTION public.ascend_survey_window_rules();

REVOKE EXECUTE ON FUNCTION public.mel_instrument_final() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.ascend_consent_evidence_final() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.consent_document_digital_rules() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.ascend_survey_response_rules() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.ascend_survey_answers_while_draft() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.ascend_survey_window_rules() FROM PUBLIC;

DO $$ BEGIN RAISE NOTICE '[_post/029] ASCEND MEL guards installed'; END $$;
