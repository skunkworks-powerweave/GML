-- spec 172, security review gate 9 (SX-SCOPE, rowscope#0): deleting a teacher
-- takes her unsent lesson plans with her.
--
-- course_outlines.owner_teacher_id is ON DELETE SET NULL (0004), and an outline
-- with no owner is a programme outline. So deleting a teacher (a mistaken or
-- duplicate row, in the grid or a bulk delete) turned her drafts -- hers alone
-- until she sends them, administrators included (AP-M, area 1 M.3) -- into
-- programme outlines that every administrator, mentor and observer could read
-- with their lessons (sharedOutline), and a draft could take the programme's
-- own slot for its subject, grade and term (course_outlines_programme_uq), or
-- make the delete fail as a duplicate where the programme held that slot.
-- Refusing the delete instead would leave the administrator stuck on rows she
-- cannot see, and would tell her that the teacher has unsent plans.
--
-- teachers_drop_draft_plans runs BEFORE DELETE on teachers, inside the delete's
-- own statement. It locks her outlines in approval_status 'draft' (never sent),
-- unlinks any session that points at one of their lessons (another teacher's:
-- an administrator gave it to her; a session of her own refuses the delete,
-- ON DELETE RESTRICT), deletes those lessons, then the outlines. A plan she has
-- sent (pending, approved, changes requested, not approved) is shared already
-- and keeps the foreign key's rule: it stays, with no owner.
--
-- A trigger of its own beside _post/024's teachers_drop_system_enrolment rather
-- than that function replaced here: a _post file is ledgered by name and never
-- runs twice, so 024 stays as the databases that applied it have it (the
-- feature branch's demo and test databases), and a CREATE OR REPLACE from 028
-- would leave two bodies of one function in two files, 024's no longer true.
-- The two rules read and write different tables. Postgres fires BEFORE ROW
-- triggers by name, so this one runs first; neither depends on the other.
--
-- Races: the drafts are locked first. A send that commits first is re-read as
-- pending and kept; one that comes later waits for the delete and then finds
-- no plan. A lesson added to a draft, or a session linked to one of its
-- lessons, holds its key-share lock until it commits; each statement below
-- then sees it (a plpgsql statement takes a fresh snapshot), and a link made
-- after the unlink is emptied by the foreign key's own SET NULL.
--
-- Expand-only: an older image deletes a teacher as before and gets this rule
-- from the database. Idempotent: CREATE OR REPLACE, DROP TRIGGER IF EXISTS.
-- No rollback: the database is never rolled back (release-runbook.md rule 1).
-- Do not drop this trigger by hand: the _post ledger keeps this file's row, so
-- no later deploy puts it back, and a deleted teacher's drafts would again
-- become shared outlines (gate-9 finding rowscope#0).
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.teachers_drop_draft_plans() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  drafts uuid[];
BEGIN
  SELECT coalesce(array_agg(d.id), '{}') INTO drafts
    FROM (SELECT o.id FROM public.course_outlines o
           WHERE o.owner_teacher_id = OLD.id AND o.approval_status = 'draft'
             FOR UPDATE) d;
  IF cardinality(drafts) = 0 THEN
    RETURN OLD;
  END IF;
  UPDATE public.sessions s SET outline_lesson_id = NULL
   WHERE s.outline_lesson_id IN (SELECT l.id FROM public.outline_lessons l WHERE l.outline_id = ANY (drafts));
  DELETE FROM public.outline_lessons l WHERE l.outline_id = ANY (drafts);
  DELETE FROM public.course_outlines o WHERE o.id = ANY (drafts);
  RETURN OLD;
END
$$;

DROP TRIGGER IF EXISTS teachers_drop_draft_plans ON public.teachers;
CREATE TRIGGER teachers_drop_draft_plans
  BEFORE DELETE ON public.teachers
  FOR EACH ROW EXECUTE FUNCTION public.teachers_drop_draft_plans();

REVOKE EXECUTE ON FUNCTION public.teachers_drop_draft_plans() FROM PUBLIC;

-- Self-check: the trigger runs before each teacher's delete, its function deletes
-- her drafts only, and PUBLIC may not run it. (tgtype bits: 1 row, 2 before, 8 delete.)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger tg
                  WHERE tg.tgrelid = 'public.teachers'::regclass
                    AND tg.tgname = 'teachers_drop_draft_plans'
                    AND NOT tg.tgisinternal
                    AND tg.tgenabled <> 'D'
                    AND tg.tgfoid = 'public.teachers_drop_draft_plans()'::regprocedure
                    AND tg.tgtype & 1 = 1 AND tg.tgtype & 2 = 2 AND tg.tgtype & 8 = 8) THEN
    RAISE EXCEPTION '[_post/028] teachers_drop_draft_plans does not run before each teacher''s delete';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc
                  WHERE oid = 'public.teachers_drop_draft_plans()'::regprocedure
                    AND prosrc LIKE '%o.owner_teacher_id = OLD.id AND o.approval_status = ''draft''%') THEN
    RAISE EXCEPTION '[_post/028] teachers_drop_draft_plans does not keep to her drafts';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p
              WHERE p.oid = 'public.teachers_drop_draft_plans()'::regprocedure
                AND (p.proacl IS NULL OR EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'))) THEN
    RAISE EXCEPTION '[_post/028] PUBLIC may run teachers_drop_draft_plans';
  END IF;
  RAISE NOTICE '[_post/028] a teacher''s delete takes her unsent plans';
END $$;

-- For the operator: outlines with no owner still in 'draft'. No screen makes
-- one (the grid's outlines are approved as entered, a teacher's plan always
-- names her, and the approvals queue never returns a plan to draft), so each is
-- most likely a deleted teacher's draft from before this release. They stay
-- readable as programme outlines, as they were; review them by hand.
DO $$
DECLARE
  n bigint;
BEGIN
  SELECT count(*) INTO n FROM public.course_outlines WHERE owner_teacher_id IS NULL AND approval_status = 'draft';
  RAISE NOTICE '[_post/028] % outlines with no owner are in draft (review by hand: a deleted teacher''s unsent plan, before this release?)', n;
END $$;
