-- spec 172 R3 (RT-02): keep teacher posting history true for EVERY writer.
--
-- teachers.school_id is written by the admin grid, CSV import, account
-- approval, the seed, ~48 test files and an older app image. None of them knows
-- about postings, so the rules live here:
--
--   teacher_postings_no_overlap   two postings of one teacher may not overlap.
--                                 Years only (BD-2): P and Q conflict iff
--                                 lo(P) < hi(Q) AND lo(Q) < hi(P), with
--                                 hi = coalesce(end, 9999) and
--                                 lo = coalesce(start, end, 9999). A shared
--                                 transfer year (2022-2023 then 2023-) is
--                                 allowed; an unknown start never conflicts.
--   teachers_keep_posting         a teacher's school changing (or a new
--                                 teacher) without an open posting there
--                                 closes the open posting in the current IST
--                                 year and opens one at the new school
--                                 (source 'auto', years assumed). An explicit
--                                 transfer writes its postings first, so the
--                                 trigger then has nothing to do.
--
-- The actor is read from the transaction-local setting app.actor_id when the
-- app sets it. The backfill gives every existing teacher one open posting at
-- their current school (start year unknown), under a lock on teachers so a
-- teacher written meanwhile by the serving app cannot be missed.

CREATE OR REPLACE FUNCTION public.teacher_postings_no_overlap() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  clash uuid;
BEGIN
  -- Serialise concurrent writes for this teacher (two inserts would each miss the other).
  PERFORM 1 FROM public.teachers WHERE id = NEW.teacher_id FOR UPDATE;
  SELECT p.id INTO clash
    FROM public.teacher_postings p
   WHERE p.teacher_id = NEW.teacher_id
     AND p.id <> NEW.id
     AND coalesce(NEW.start_year, NEW.end_year, 9999) < coalesce(p.end_year, 9999)
     AND coalesce(p.start_year, p.end_year, 9999) < coalesce(NEW.end_year, 9999)
   LIMIT 1;
  IF clash IS NOT NULL THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'teacher_postings_no_overlap',
      MESSAGE = format('posting %s overlaps posting %s of teacher %s', NEW.id, clash, NEW.teacher_id);
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS teacher_postings_no_overlap ON public.teacher_postings;
CREATE TRIGGER teacher_postings_no_overlap
  BEFORE INSERT OR UPDATE OF teacher_id, start_year, end_year ON public.teacher_postings
  FOR EACH ROW EXECUTE FUNCTION public.teacher_postings_no_overlap();

CREATE OR REPLACE FUNCTION public.teachers_keep_posting() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  this_year smallint := extract(year FROM now() AT TIME ZONE 'Asia/Kolkata')::smallint;
  actor uuid := nullif(current_setting('app.actor_id', true), '')::uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.school_id IS NOT DISTINCT FROM OLD.school_id THEN
    RETURN NULL;
  END IF;
  -- Already recorded (an explicit transfer or correction wrote it first).
  IF EXISTS (SELECT 1 FROM public.teacher_postings
              WHERE teacher_id = NEW.id AND end_year IS NULL AND school_id = NEW.school_id) THEN
    RETURN NULL;
  END IF;
  UPDATE public.teacher_postings
     SET end_year = greatest(this_year, coalesce(start_year, this_year)), updated_at = now()
   WHERE teacher_id = NEW.id AND end_year IS NULL;
  INSERT INTO public.teacher_postings (teacher_id, school_id, start_year, source, created_by_user_id)
  VALUES (NEW.id, NEW.school_id, this_year, 'auto', actor);
  RETURN NULL;
END
$$;

DROP TRIGGER IF EXISTS teachers_keep_posting ON public.teachers;
CREATE TRIGGER teachers_keep_posting
  AFTER INSERT OR UPDATE OF school_id ON public.teachers
  FOR EACH ROW EXECUTE FUNCTION public.teachers_keep_posting();

REVOKE EXECUTE ON FUNCTION public.teacher_postings_no_overlap() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.teachers_keep_posting() FROM PUBLIC;

LOCK TABLE public.teachers IN SHARE ROW EXCLUSIVE MODE;

INSERT INTO public.teacher_postings (teacher_id, school_id, start_year, end_year, source)
SELECT t.id, t.school_id, NULL, NULL, 'backfill'
  FROM public.teachers t
 WHERE NOT EXISTS (SELECT 1 FROM public.teacher_postings p WHERE p.teacher_id = t.id AND p.end_year IS NULL);

DO $$
DECLARE
  bad bigint;
BEGIN
  SELECT count(*) INTO bad
    FROM public.teachers t
   WHERE (SELECT count(*) FROM public.teacher_postings p
           WHERE p.teacher_id = t.id AND p.end_year IS NULL AND p.school_id = t.school_id) <> 1;
  IF bad > 0 THEN
    RAISE EXCEPTION 'teacher postings: % teachers lack exactly one open posting at their current school', bad;
  END IF;
  RAISE NOTICE '[_post/018] every teacher has one open posting at their current school';
END $$;
