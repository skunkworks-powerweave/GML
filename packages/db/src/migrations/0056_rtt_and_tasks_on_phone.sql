-- The phone app: RTT ticks, the place in a lesson video, and ordinary tasks (WP 7.3). Her place gets a table, and
-- the sync log takes four more kinds. Ticks and places hang on no enrolment. specs/174-ascend-workbook/contracts/remove-0056.sql
-- takes it out again.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
CREATE TABLE "learning_resume" (
	"user_id" uuid NOT NULL,
	"rtt_lesson_id" uuid NOT NULL,
	"seconds" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "learning_resume_pk" PRIMARY KEY("user_id","rtt_lesson_id"),
	CONSTRAINT "learning_resume_seconds_check" CHECK ("learning_resume"."seconds" >= 0)
);
--> statement-breakpoint
ALTER TABLE "sync_mutations" DROP CONSTRAINT "sync_mutations_kind_check";--> statement-breakpoint
ALTER TABLE "sync_mutations" ALTER COLUMN "enrolment_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "learning_resume" ADD CONSTRAINT "learning_resume_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_resume" ADD CONSTRAINT "learning_resume_rtt_lesson_id_rtt_lessons_id_fk" FOREIGN KEY ("rtt_lesson_id") REFERENCES "public"."rtt_lessons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "learning_resume_lesson_idx" ON "learning_resume" USING btree ("rtt_lesson_id");--> statement-breakpoint
ALTER TABLE "sync_mutations" ADD CONSTRAINT "sync_mutations_enrolment_check" CHECK ("sync_mutations"."enrolment_id" IS NOT NULL OR "sync_mutations"."kind" IN ('rttTick', 'rttPlace'));--> statement-breakpoint
ALTER TABLE "sync_mutations" ADD CONSTRAINT "sync_mutations_kind_check" CHECK ("sync_mutations"."kind" IN ('answers', 'parts', 'resume', 'note', 'noteDelete', 'copyResolve', 'finish', 'submit', 'rttTick', 'rttPlace', 'task', 'taskSubmit'));