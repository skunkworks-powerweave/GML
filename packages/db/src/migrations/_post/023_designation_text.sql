-- spec 172 AP-H: a participant's designation is free text (migration 0051).
--
-- Each profile's listed designation becomes its text, as written: "Other"
-- stays "Other", and the detail stays in designation_detail. updated_at is not
-- touched: it is a data move, not a person's edit. designation_id and the
-- designations list stay until the contract release.
--
-- Idempotent: only a profile with no text yet is written, so a second run
-- changes nothing. After an N-1 window in which an older image edited
-- designations through the old picker, re-running this file's UPDATE by hand
-- carries them over.
SET LOCAL lock_timeout = '5s';

UPDATE public.ascend_participants ap
   SET designation = btrim(left(btrim(d.label), 120))
  FROM public.designations d
 WHERE d.id = ap.designation_id AND ap.designation IS NULL AND btrim(d.label) <> '';

-- Self-check: a listed designation is never left without its text (a blank label would be).
DO $$
DECLARE missed bigint;
BEGIN
  SELECT count(*) INTO missed FROM public.ascend_participants WHERE designation_id IS NOT NULL AND designation IS NULL;
  IF missed > 0 THEN RAISE EXCEPTION '[_post/023] % profiles have a listed designation and no text', missed; END IF;
  RAISE NOTICE '[_post/023] designations carried over: %', (SELECT count(*) FROM public.ascend_participants WHERE designation IS NOT NULL);
END $$;
