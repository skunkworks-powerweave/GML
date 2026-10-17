-- spec 172 R7 (AR-04): mentoring meeting records.
--   mentor_meetings: typed duration (duration_minutes; the free-text
--     duration_min stays for an older image), status scheduled/held/missed/
--     cancelled (a cancelled meeting is kept, AR-05), mode, whether the mentee
--     came, cancellation fields; recording_video_id becomes a real FK (ON
--     DELETE SET NULL) once links to videos that no longer exist are cleared.
--   mentor_pairings.enrolment_id: the programme enrolment, when recorded.
-- Backfill: a plain-number duration becomes duration_minutes; a meeting whose
-- time has passed is taken as held.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
ALTER TABLE "mentor_meetings" ADD COLUMN "duration_minutes" smallint;--> statement-breakpoint
ALTER TABLE "mentor_meetings" ADD COLUMN "status" varchar(16) DEFAULT 'scheduled' NOT NULL;--> statement-breakpoint
ALTER TABLE "mentor_meetings" ADD COLUMN "mode" varchar(16);--> statement-breakpoint
ALTER TABLE "mentor_meetings" ADD COLUMN "mentee_present" boolean;--> statement-breakpoint
ALTER TABLE "mentor_meetings" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "mentor_meetings" ADD COLUMN "cancelled_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "mentor_meetings" ADD COLUMN "cancel_reason" varchar(240);--> statement-breakpoint
ALTER TABLE "mentor_pairings" ADD COLUMN "enrolment_id" uuid;--> statement-breakpoint
UPDATE "mentor_meetings" SET "duration_minutes" = trim("duration_min")::smallint
 WHERE "duration_min" ~ '^\s*[0-9]{1,3}\s*$' AND trim("duration_min")::int BETWEEN 1 AND 600;--> statement-breakpoint
UPDATE "mentor_meetings" SET "status" = 'held' WHERE "scheduled_at" < now();--> statement-breakpoint
DO $$
DECLARE
  n int;
BEGIN
  UPDATE "mentor_meetings" m SET "recording_video_id" = NULL
   WHERE m."recording_video_id" IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM "video_submissions" v WHERE v."id" = m."recording_video_id");
  GET DIAGNOSTICS n = ROW_COUNT;
  RAISE NOTICE '[0050] cleared % meeting link(s) to a recording that no longer exists', n;
END $$;--> statement-breakpoint
ALTER TABLE "mentor_meetings" ADD CONSTRAINT "mentor_meetings_cancelled_by_user_id_users_id_fk" FOREIGN KEY ("cancelled_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mentor_meetings" ADD CONSTRAINT "mentor_meetings_recording_fk" FOREIGN KEY ("recording_video_id") REFERENCES "public"."video_submissions"("id") ON DELETE set null ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "mentor_meetings" VALIDATE CONSTRAINT "mentor_meetings_recording_fk";--> statement-breakpoint
ALTER TABLE "mentor_pairings" ADD CONSTRAINT "mentor_pairings_enrolment_id_programme_enrolments_id_fk" FOREIGN KEY ("enrolment_id") REFERENCES "public"."programme_enrolments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mentor_meetings" ADD CONSTRAINT "mentor_meetings_status_check" CHECK ("mentor_meetings"."status" IN ('scheduled', 'held', 'missed', 'cancelled'));--> statement-breakpoint
ALTER TABLE "mentor_meetings" ADD CONSTRAINT "mentor_meetings_mode_check" CHECK ("mentor_meetings"."mode" IS NULL OR "mentor_meetings"."mode" IN ('in_person', 'phone', 'video'));--> statement-breakpoint
ALTER TABLE "mentor_meetings" ADD CONSTRAINT "mentor_meetings_duration_check" CHECK ("mentor_meetings"."duration_minutes" IS NULL OR "mentor_meetings"."duration_minutes" BETWEEN 1 AND 600);--> statement-breakpoint
ALTER TABLE "mentor_meetings" ADD CONSTRAINT "mentor_meetings_cancel_check" CHECK (("mentor_meetings"."status" = 'cancelled') = ("mentor_meetings"."cancelled_at" IS NOT NULL));--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "mentor_meetings" WHERE "scheduled_at" < now() AND "status" <> 'held') THEN
    RAISE EXCEPTION '0050: a past meeting was not marked held';
  END IF;
END $$;
