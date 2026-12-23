SET LOCAL lock_timeout = '5s';--> statement-breakpoint
-- All four at once and in the order in which a submission takes them (lib/quizzes/submit.ts), before anything is changed:
-- otherwise somebody submitting at this moment and this migration could each wait for the other.
LOCK TABLE "quiz_attempts", "quiz_submissions", "quizzes", "quiz_questions" IN ACCESS EXCLUSIVE MODE;--> statement-breakpoint
CREATE TABLE "quiz_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"quiz_id" uuid NOT NULL,
	"version_no" integer NOT NULL,
	"questions" jsonb NOT NULL,
	"pass_threshold" smallint NOT NULL,
	"practice" boolean NOT NULL,
	"content_sha256" varchar(64) NOT NULL,
	"note" varchar(500),
	"approved_by_user_id" uuid NOT NULL,
	"approved_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quiz_versions_quiz_no_uq" UNIQUE("quiz_id","version_no"),
	CONSTRAINT "quiz_versions_id_quiz_uq" UNIQUE("id","quiz_id"),
	CONSTRAINT "quiz_versions_no_check" CHECK ("quiz_versions"."version_no" >= 1),
	CONSTRAINT "quiz_versions_pass_threshold_range" CHECK ("quiz_versions"."pass_threshold" BETWEEN 0 AND 100),
	CONSTRAINT "quiz_versions_questions_check" CHECK (CASE WHEN jsonb_typeof("quiz_versions"."questions") = 'array' THEN jsonb_array_length("quiz_versions"."questions") >= 1 AND octet_length("quiz_versions"."questions"::text) <= 1048576 ELSE false END),
	CONSTRAINT "quiz_versions_sha_check" CHECK ("quiz_versions"."content_sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "quizzes" DROP CONSTRAINT "quizzes_one_scope";--> statement-breakpoint
ALTER TABLE "quiz_attempts" ADD COLUMN "version_id" uuid;--> statement-breakpoint
ALTER TABLE "quiz_questions" ADD COLUMN "correct_indexes" smallint[];--> statement-breakpoint
ALTER TABLE "quiz_questions" ADD COLUMN "marks" smallint DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "quiz_submissions" ADD COLUMN "version_id" uuid;--> statement-breakpoint
ALTER TABLE "quizzes" ADD COLUMN "programme_id" uuid;--> statement-breakpoint
ALTER TABLE "quizzes" ADD COLUMN "practice" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "quiz_versions" ADD CONSTRAINT "quiz_versions_quiz_id_quizzes_id_fk" FOREIGN KEY ("quiz_id") REFERENCES "public"."quizzes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_versions" ADD CONSTRAINT "quiz_versions_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_attempts" ADD CONSTRAINT "quiz_attempts_version_fk" FOREIGN KEY ("version_id","quiz_id") REFERENCES "public"."quiz_versions"("id","quiz_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_submissions" ADD CONSTRAINT "quiz_submissions_version_fk" FOREIGN KEY ("version_id","quiz_id") REFERENCES "public"."quiz_versions"("id","quiz_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quizzes" ADD CONSTRAINT "quizzes_programme_id_programmes_id_fk" FOREIGN KEY ("programme_id") REFERENCES "public"."programmes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "quizzes_programme_idx" ON "quizzes" USING btree ("programme_id");--> statement-breakpoint
ALTER TABLE "quiz_questions" ADD CONSTRAINT "quiz_questions_marks_range" CHECK ("quiz_questions"."marks" BETWEEN 1 AND 20);--> statement-breakpoint
ALTER TABLE "quizzes" ADD CONSTRAINT "quizzes_practice_unlimited" CHECK (NOT "quizzes"."practice" OR ("quizzes"."max_attempts" IS NULL AND "quizzes"."time_limit_seconds" IS NULL));--> statement-breakpoint
ALTER TABLE "quizzes" ADD CONSTRAINT "quizzes_one_scope" CHECK (num_nonnulls("quizzes"."subject_id", "quizzes"."rtt_subject_id", "quizzes"."programme_id") = 1);