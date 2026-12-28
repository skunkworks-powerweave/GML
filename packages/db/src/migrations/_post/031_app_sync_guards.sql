-- Guards of the phone app's sync (migration 0054; spec 174, plan F7, F13, F14): what must hold whatever code writes
-- the rows. Each rule raises 23514 with the trigger's name as its constraint, as _post/030 does.
--
--   sync_mutations_final          the first answer to a change is the answer: a row never changes. It can be
--                                 deleted, by the worker's 60 days (scripts/retention.ts) and with its login.
--   learning_media_offline_file   the file a video is downloaded as is a whole MP4: of the kind video_offline,
--                                 stored, not deleted, with its size and its checksum. That it belongs to one record,
--                                 and to a video, is a UNIQUE and a CHECK of 0054. What happens to the file later is
--                                 not watched here: whoever gives it out looks at its status again.
--
-- It takes no lock on another table that a writer of _post/030 waits for: the file is read FOR SHARE, and nothing that
-- locks a file writes a media record after it.
--
-- No existing function or trigger is replaced. Emergency: DROP TRIGGER the one that blocks; run this file again by
-- hand (psql -1 -v ON_ERROR_STOP=1 -f) to put it back. Idempotent: CREATE OR REPLACE, DROP TRIGGER IF EXISTS.
-- specs/174-ascend-workbook/contracts/remove-0054.sql takes all of it out again.
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.sync_mutations_final() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'sync_mutations_final', MESSAGE = 'the first answer to a change stays its answer';
END
$$;

DROP TRIGGER IF EXISTS sync_mutations_final ON public.sync_mutations;
CREATE TRIGGER sync_mutations_final
  BEFORE UPDATE ON public.sync_mutations
  FOR EACH ROW EXECUTE FUNCTION public.sync_mutations_final();

CREATE OR REPLACE FUNCTION public.learning_media_offline_file() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM 1 FROM public.files
    WHERE id = NEW.offline_file_id AND kind = 'video_offline' AND mime_type = 'video/mp4' AND status = 'stored' AND deleted_at IS NULL
      AND size_bytes > 0 AND checksum_sha256 ~ '^[0-9a-f]{64}$'
    FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'learning_media_offline_file', MESSAGE = 'the file a video is downloaded as is a stored MP4 with its size and checksum';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS learning_media_offline_file ON public.learning_media;
CREATE TRIGGER learning_media_offline_file
  BEFORE INSERT OR UPDATE OF offline_file_id ON public.learning_media
  FOR EACH ROW WHEN (NEW.offline_file_id IS NOT NULL AND NEW.kind = 'video')
  EXECUTE FUNCTION public.learning_media_offline_file();

-- ── nobody but a trigger runs these ─────────────────────────────────────────
REVOKE EXECUTE ON FUNCTION public.sync_mutations_final() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.learning_media_offline_file() FROM PUBLIC;
