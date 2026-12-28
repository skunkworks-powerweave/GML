-- Takes ASCEND cycle 1 (migration 0058 and _post/033) out of a database again, back to the catalogue of 0057 and _post/032.
--
-- It refuses, and changes nothing, once somebody has used a one-time code, has a photo, or a review was written: from then
-- on only a new migration corrects. It also refuses when a later migration has been applied. What goes for good:
-- usernames and codes nobody has used. Passwords and e-mail sign-in stay, they belong to the sign-in service.
--
-- READ FIRST: the application before 0058 gives Programme Admins back the right to let people into ASCEND and to set
-- passwords for ASCEND logins. Close those pages or keep the service in restricted maintenance while it runs
-- (specs/175-ascend-cycle1/quickstart.md, "The way back").
--
-- First put back the application version from before 0058, or its next deploy applies 0058 again. Then, as the owner of
-- the schema:
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f specs/175-ascend-cycle1/contracts/remove-0058.sql
--
-- One transaction. tests/behaviour/ascend-cycle1-schema.test.ts checks on a disposable copy that the catalogue afterwards
-- equals the one before 0058.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  -- The "when" of 0058_ascend_cycle1 in meta/_journal.json.
  IF NOT EXISTS (SELECT 1 FROM drizzle.__drizzle_migrations WHERE created_at = 1798187883645) THEN
    RAISE EXCEPTION '0058_ascend_cycle1 is not applied here: nothing to remove';
  END IF;
  IF EXISTS (SELECT 1 FROM drizzle.__drizzle_migrations WHERE created_at > 1798187883645)
     OR EXISTS (SELECT 1 FROM public._post_migrations_applied WHERE filename > '033_ascend_cycle1_guards.sql') THEN
    RAISE EXCEPTION 'a later migration has been applied: remove that one first';
  END IF;
END
$$;

LOCK TABLE public.ascend_participants, public.ascend_sign_in_codes, public.workbook_reviews IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.ascend_sign_in_codes WHERE reserved_at IS NOT NULL)
     OR EXISTS (SELECT 1 FROM public.workbook_reviews)
     OR EXISTS (SELECT 1 FROM public.ascend_participants WHERE photo_file_id IS NOT NULL) THEN
    RAISE EXCEPTION 'somebody has used a code, has a photo or was reviewed: correct with a new migration instead';
  END IF;
END
$$;

-- IF EXISTS: one may have been dropped as the emergency step (see _post/033).
DROP TRIGGER IF EXISTS ascend_access_id_kept ON public.ascend_participants;
DROP TRIGGER IF EXISTS ascend_access_id_kept_delete ON public.ascend_participants;
DROP TRIGGER IF EXISTS ascend_login_fixed ON public.ascend_participants;
DROP TRIGGER IF EXISTS ascend_code_ends ON public.ascend_participants;
DROP TRIGGER IF EXISTS ascend_code_ends ON public.users;
DROP TRIGGER IF EXISTS ascend_code_ends ON public.programme_enrolments;
DROP TRIGGER IF EXISTS ascend_code_ends_delete ON public.programme_enrolments;

-- No CASCADE: anything unexpected that hangs on them stops the removal.
DROP TABLE public.workbook_reviews;
DROP TABLE public.ascend_sign_in_codes;
ALTER TABLE public.ascend_participants DROP COLUMN access_id, DROP COLUMN photo_file_id;

DROP FUNCTION IF EXISTS public.ascend_access_id_kept();
DROP FUNCTION IF EXISTS public.ascend_login_fixed();
DROP FUNCTION IF EXISTS public.ascend_sign_in_code_rules();
DROP FUNCTION IF EXISTS public.ascend_code_ends();
DROP FUNCTION IF EXISTS public.workbook_review_rules();

DELETE FROM public._post_migrations_applied WHERE filename = '033_ascend_cycle1_guards.sql';
DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1798187883645;
COMMIT;
