SET LOCAL lock_timeout = '5s';--> statement-breakpoint
CREATE TABLE "learning_media" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" varchar(8) NOT NULL,
	"video_submission_id" uuid,
	"file_id" uuid,
	"title" varchar(200) NOT NULL,
	"attribution" varchar(500),
	"licence" varchar(200),
	"rights_status" varchar(12) DEFAULT 'pending' NOT NULL,
	"rights_note" text,
	"offline_allowed" boolean DEFAULT false NOT NULL,
	"captions" jsonb,
	"chapters" jsonb,
	"transcript" jsonb,
	"withdrawn_at" timestamp with time zone,
	"withdrawn_reason" varchar(240),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "learning_media_video_submission_id_unique" UNIQUE("video_submission_id"),
	CONSTRAINT "learning_media_file_id_unique" UNIQUE("file_id"),
	CONSTRAINT "learning_media_kind_check" CHECK ("learning_media"."kind" IN ('video', 'file', 'text', 'link')),
	CONSTRAINT "learning_media_source_check" CHECK (("learning_media"."kind" = 'video') = ("learning_media"."video_submission_id" IS NOT NULL) AND ("learning_media"."kind" = 'file') = ("learning_media"."file_id" IS NOT NULL)),
	CONSTRAINT "learning_media_rights_check" CHECK ("learning_media"."rights_status" IN ('pending', 'approved', 'withdrawn')),
	CONSTRAINT "learning_media_withdrawn_check" CHECK (("learning_media"."rights_status" = 'withdrawn') = ("learning_media"."withdrawn_at" IS NOT NULL) AND ("learning_media"."withdrawn_at" IS NULL) = ("learning_media"."withdrawn_reason" IS NULL)),
	CONSTRAINT "learning_media_offline_check" CHECK (NOT "learning_media"."offline_allowed" OR "learning_media"."rights_status" = 'approved'),
	CONSTRAINT "learning_media_captions_check" CHECK (jsonb_typeof("learning_media"."captions") = 'object' AND jsonb_typeof("learning_media"."transcript") = 'object' AND jsonb_typeof("learning_media"."chapters") = 'array')
);
--> statement-breakpoint
CREATE TABLE "workbook_activities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"programme_id" uuid NOT NULL,
	"module_id" uuid NOT NULL,
	"code" varchar(24) NOT NULL,
	"archived_at" timestamp with time zone,
	"position" smallint DEFAULT 0 NOT NULL,
	"session_phase" varchar(8),
	"minutes" smallint,
	"required" boolean DEFAULT true NOT NULL,
	"done_policy" varchar(8) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workbook_activities_module_code_uq" UNIQUE("module_id","code"),
	CONSTRAINT "workbook_activities_id_programme_uq" UNIQUE("id","programme_id"),
	CONSTRAINT "workbook_activities_phase_check" CHECK ("workbook_activities"."session_phase" IN ('before', 'in', 'after')),
	CONSTRAINT "workbook_activities_policy_check" CHECK ("workbook_activities"."done_policy" IN ('confirm', 'submit', 'approve')),
	CONSTRAINT "workbook_activities_minutes_check" CHECK ("workbook_activities"."minutes" > 0)
);
--> statement-breakpoint
CREATE TABLE "workbook_activity_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"activity_id" uuid NOT NULL,
	"version_no" integer NOT NULL,
	"definition" jsonb NOT NULL,
	"schema_no" smallint DEFAULT 1 NOT NULL,
	"content_sha256" varchar(64),
	"note" varchar(500),
	"published_at" timestamp with time zone,
	"published_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workbook_activity_versions_activity_no_uq" UNIQUE("activity_id","version_no"),
	CONSTRAINT "workbook_activity_versions_id_activity_uq" UNIQUE("id","activity_id"),
	CONSTRAINT "workbook_activity_versions_no_check" CHECK ("workbook_activity_versions"."version_no" >= 1 AND "workbook_activity_versions"."schema_no" >= 1),
	CONSTRAINT "workbook_activity_versions_definition_check" CHECK (jsonb_typeof("workbook_activity_versions"."definition") = 'object' AND octet_length("workbook_activity_versions"."definition"::text) <= 2097152),
	CONSTRAINT "workbook_activity_versions_sha_check" CHECK ("workbook_activity_versions"."content_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "workbook_activity_versions_published_check" CHECK ("workbook_activity_versions"."published_at" IS NULL OR "workbook_activity_versions"."content_sha256" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "workbook_modules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"programme_id" uuid NOT NULL,
	"phase_id" uuid,
	"code" varchar(24) NOT NULL,
	"position" smallint DEFAULT 0 NOT NULL,
	"content" jsonb NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workbook_modules_programme_code_uq" UNIQUE("programme_id","code"),
	CONSTRAINT "workbook_modules_id_programme_uq" UNIQUE("id","programme_id"),
	CONSTRAINT "workbook_modules_content_check" CHECK (jsonb_typeof("workbook_modules"."content") = 'object')
);
--> statement-breakpoint
CREATE TABLE "workbook_notes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"programme_id" uuid NOT NULL,
	"enrolment_id" uuid NOT NULL,
	"activity_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"block_id" varchar(40) NOT NULL,
	"body" text NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workbook_progress" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"programme_id" uuid NOT NULL,
	"enrolment_id" uuid NOT NULL,
	"activity_id" uuid NOT NULL,
	"version_id" uuid,
	"parts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"resume" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"started_at" timestamp with time zone,
	"done_at" timestamp with time zone,
	"exempt_at" timestamp with time zone,
	"exempt_by_user_id" uuid,
	"exempt_reason" varchar(240),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workbook_progress_enrolment_activity_uq" UNIQUE("enrolment_id","activity_id"),
	CONSTRAINT "workbook_progress_shape_check" CHECK (jsonb_typeof("workbook_progress"."parts") = 'array' AND jsonb_typeof("workbook_progress"."resume") = 'object' AND octet_length("workbook_progress"."parts"::text) + octet_length("workbook_progress"."resume"::text) <= 65536),
	CONSTRAINT "workbook_progress_start_check" CHECK (CASE WHEN "workbook_progress"."started_at" IS NULL THEN "workbook_progress"."version_id" IS NULL AND "workbook_progress"."parts" = '[]'::jsonb AND "workbook_progress"."resume" = '{}'::jsonb AND "workbook_progress"."done_at" IS NULL ELSE "workbook_progress"."version_id" IS NOT NULL END),
	CONSTRAINT "workbook_progress_exempt_check" CHECK (("workbook_progress"."exempt_at" IS NULL) = ("workbook_progress"."exempt_reason" IS NULL) AND ("workbook_progress"."exempt_by_user_id" IS NULL OR "workbook_progress"."exempt_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "workbook_releases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"programme_id" uuid NOT NULL,
	"activity_id" uuid NOT NULL,
	"cohort_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"position" smallint DEFAULT 0 NOT NULL,
	"required" boolean DEFAULT true NOT NULL,
	"session_phase" varchar(8),
	"done_policy" varchar(8) NOT NULL,
	"opens_at" timestamp with time zone DEFAULT now() NOT NULL,
	"due_on" date,
	"assignment_id" uuid,
	"stopped_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workbook_releases_activity_cohort_uq" UNIQUE("activity_id","cohort_id"),
	CONSTRAINT "workbook_releases_assignment_uq" UNIQUE("assignment_id"),
	CONSTRAINT "workbook_releases_phase_check" CHECK ("workbook_releases"."session_phase" IN ('before', 'in', 'after')),
	CONSTRAINT "workbook_releases_policy_check" CHECK ("workbook_releases"."done_policy" IN ('confirm', 'submit', 'approve')),
	CONSTRAINT "workbook_releases_assignment_check" CHECK (("workbook_releases"."done_policy" = 'confirm') = ("workbook_releases"."assignment_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "workbook_saved_copies" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"programme_id" uuid NOT NULL,
	"enrolment_id" uuid NOT NULL,
	"activity_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"block_id" varchar(40),
	"kind" varchar(8) NOT NULL,
	"reason" varchar(20) NOT NULL,
	"payload" jsonb NOT NULL,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workbook_saved_copies_kind_check" CHECK ("workbook_saved_copies"."kind" IN ('note', 'answers') AND ("workbook_saved_copies"."kind" = 'answers' OR "workbook_saved_copies"."block_id" IS NOT NULL)),
	CONSTRAINT "workbook_saved_copies_reason_check" CHECK ("workbook_saved_copies"."reason" IN ('note_conflict', 'draft_conflict', 'second_submission', 'hidden_answer', 'version_move'))
);
--> statement-breakpoint
CREATE TABLE "workbook_version_media" (
	"version_id" uuid NOT NULL,
	"media_id" uuid NOT NULL,
	CONSTRAINT "workbook_version_media_pk" PRIMARY KEY("version_id","media_id")
);
--> statement-breakpoint
ALTER TABLE "system_settings" ALTER COLUMN "notifications_enabled" SET DEFAULT '["helpdesk.ticket","cycle.assigned","cycle.complete","video.transcoded","meeting.scheduled","meeting.cancelled","pairing.final_submitted","approval","workbook"]'::jsonb;--> statement-breakpoint
ALTER TABLE "assignment_submissions" ADD COLUMN "activity_version_id" uuid;--> statement-breakpoint
ALTER TABLE "assignment_submissions" ADD COLUMN "answers" jsonb;--> statement-breakpoint
ALTER TABLE "assignment_submissions" ADD COLUMN "revision" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "assignment_submissions" ADD COLUMN "submit_key" uuid;--> statement-breakpoint
ALTER TABLE "learning_media" ADD CONSTRAINT "learning_media_video_submission_id_video_submissions_id_fk" FOREIGN KEY ("video_submission_id") REFERENCES "public"."video_submissions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_media" ADD CONSTRAINT "learning_media_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workbook_activities" ADD CONSTRAINT "workbook_activities_module_fk" FOREIGN KEY ("module_id","programme_id") REFERENCES "public"."workbook_modules"("id","programme_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workbook_activity_versions" ADD CONSTRAINT "workbook_activity_versions_published_by_user_id_users_id_fk" FOREIGN KEY ("published_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workbook_activity_versions" ADD CONSTRAINT "workbook_activity_versions_activity_fk" FOREIGN KEY ("activity_id") REFERENCES "public"."workbook_activities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workbook_modules" ADD CONSTRAINT "workbook_modules_programme_id_programmes_id_fk" FOREIGN KEY ("programme_id") REFERENCES "public"."programmes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workbook_modules" ADD CONSTRAINT "workbook_modules_phase_fk" FOREIGN KEY ("phase_id","programme_id") REFERENCES "public"."phases"("id","programme_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workbook_notes" ADD CONSTRAINT "workbook_notes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workbook_notes" ADD CONSTRAINT "workbook_notes_enrolment_fk" FOREIGN KEY ("enrolment_id","programme_id") REFERENCES "public"."programme_enrolments"("id","programme_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workbook_notes" ADD CONSTRAINT "workbook_notes_activity_fk" FOREIGN KEY ("activity_id","programme_id") REFERENCES "public"."workbook_activities"("id","programme_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workbook_notes" ADD CONSTRAINT "workbook_notes_version_fk" FOREIGN KEY ("version_id","activity_id") REFERENCES "public"."workbook_activity_versions"("id","activity_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workbook_progress" ADD CONSTRAINT "workbook_progress_exempt_by_user_id_users_id_fk" FOREIGN KEY ("exempt_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workbook_progress" ADD CONSTRAINT "workbook_progress_enrolment_fk" FOREIGN KEY ("enrolment_id","programme_id") REFERENCES "public"."programme_enrolments"("id","programme_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workbook_progress" ADD CONSTRAINT "workbook_progress_activity_fk" FOREIGN KEY ("activity_id","programme_id") REFERENCES "public"."workbook_activities"("id","programme_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workbook_progress" ADD CONSTRAINT "workbook_progress_version_fk" FOREIGN KEY ("version_id","activity_id") REFERENCES "public"."workbook_activity_versions"("id","activity_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workbook_releases" ADD CONSTRAINT "workbook_releases_activity_fk" FOREIGN KEY ("activity_id","programme_id") REFERENCES "public"."workbook_activities"("id","programme_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workbook_releases" ADD CONSTRAINT "workbook_releases_cohort_fk" FOREIGN KEY ("cohort_id","programme_id") REFERENCES "public"."cohorts"("id","programme_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workbook_releases" ADD CONSTRAINT "workbook_releases_version_fk" FOREIGN KEY ("version_id","activity_id") REFERENCES "public"."workbook_activity_versions"("id","activity_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workbook_releases" ADD CONSTRAINT "workbook_releases_assignment_fk" FOREIGN KEY ("assignment_id","programme_id") REFERENCES "public"."assignments"("id","programme_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workbook_saved_copies" ADD CONSTRAINT "workbook_saved_copies_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workbook_saved_copies" ADD CONSTRAINT "workbook_saved_copies_enrolment_fk" FOREIGN KEY ("enrolment_id","programme_id") REFERENCES "public"."programme_enrolments"("id","programme_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workbook_saved_copies" ADD CONSTRAINT "workbook_saved_copies_activity_fk" FOREIGN KEY ("activity_id","programme_id") REFERENCES "public"."workbook_activities"("id","programme_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workbook_saved_copies" ADD CONSTRAINT "workbook_saved_copies_version_fk" FOREIGN KEY ("version_id","activity_id") REFERENCES "public"."workbook_activity_versions"("id","activity_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workbook_version_media" ADD CONSTRAINT "workbook_version_media_version_fk" FOREIGN KEY ("version_id") REFERENCES "public"."workbook_activity_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workbook_version_media" ADD CONSTRAINT "workbook_version_media_media_fk" FOREIGN KEY ("media_id") REFERENCES "public"."learning_media"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "workbook_activity_versions_draft_uq" ON "workbook_activity_versions" USING btree ("activity_id") WHERE "workbook_activity_versions"."published_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "workbook_notes_current_uq" ON "workbook_notes" USING btree ("enrolment_id","activity_id","block_id","user_id") WHERE "workbook_notes"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "workbook_notes_user_idx" ON "workbook_notes" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE INDEX "workbook_releases_cohort_idx" ON "workbook_releases" USING btree ("cohort_id","opens_at");--> statement-breakpoint
CREATE INDEX "workbook_saved_copies_user_idx" ON "workbook_saved_copies" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "workbook_version_media_media_idx" ON "workbook_version_media" USING btree ("media_id");--> statement-breakpoint
ALTER TABLE "assignment_submissions" ADD CONSTRAINT "assignment_submissions_version_fk" FOREIGN KEY ("activity_version_id") REFERENCES "public"."workbook_activity_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignment_submissions" ADD CONSTRAINT "assignment_submissions_submit_key_uq" UNIQUE("submit_key");