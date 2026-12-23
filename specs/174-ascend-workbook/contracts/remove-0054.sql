-- Takes the phone app's sync (migration 0054 and _post/031) out of a database again, back to the catalogue of 0053 and
-- _post/030. Run it before remove-0053.sql, which refuses while 0054 is applied.
--
-- No work of a participant is lost by it: what a phone sent is in the workbook's own tables. What goes is the list of
-- changes already decided (so a phone that sends one of the last 60 days again is not recognised) and the phones that
-- get notifications. It refuses, and changes nothing, while a video record names a downloadable file: take those out
-- first, with their files. It also refuses when a later migration has been applied.
--
-- First put back the application version from before 0054, or its next deploy applies 0054 again. Then, as the owner of
-- the schema:
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f specs/174-ascend-workbook/contracts/remove-0054.sql
--
-- One transaction. Checked on a disposable copy: the catalogue afterwards equals the one before 0054, and a later
-- deploy of 0054 works again. tests/behaviour/app-sync-schema.test.ts keeps the lists below complete.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  -- The "when" of 0054_app_sync in meta/_journal.json.
  IF NOT EXISTS (SELECT 1 FROM drizzle.__drizzle_migrations WHERE created_at = 1797994103208) THEN
    RAISE EXCEPTION '0054_app_sync is not applied here: nothing to remove';
  END IF;
  IF EXISTS (SELECT 1 FROM drizzle.__drizzle_migrations WHERE created_at > 1797994103208)
     OR EXISTS (SELECT 1 FROM public._post_migrations_applied WHERE filename > '031_app_sync_guards.sql') THEN
    RAISE EXCEPTION 'a later migration has been applied: remove that one first';
  END IF;
END
$$;

LOCK TABLE public.learning_media, public.files IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.learning_media WHERE offline_file_id IS NOT NULL) OR EXISTS (SELECT 1 FROM public.files WHERE kind = 'video_offline') THEN
    RAISE EXCEPTION 'there are downloadable files of videos: remove those first';
  END IF;
END
$$;

-- IF EXISTS: it may have been dropped as the emergency step (see _post/031).
DROP TRIGGER IF EXISTS learning_media_offline_file ON public.learning_media;
-- Its foreign key, UNIQUE and CHECK go with the column.
ALTER TABLE public.learning_media DROP COLUMN offline_file_id;
ALTER TABLE public.files DROP CONSTRAINT files_kind_check;
ALTER TABLE public.files ADD CONSTRAINT files_kind_check CHECK (kind IN ('video_original', 'hls_master', 'hls_segment', 'poster', 'pdf', 'attachment'));

-- No CASCADE: anything unexpected that hangs on these stops the removal.
DROP TABLE public.app_devices, public.sync_mutations;
DROP FUNCTION public.sync_mutations_final(), public.learning_media_offline_file();

DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1797994103208;
DELETE FROM public._post_migrations_applied WHERE filename = '031_app_sync_guards.sql';
COMMIT;
