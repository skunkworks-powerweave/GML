-- spec 172 R6 (AS-10): assignments for every programme, one submission row per
-- attempt keyed by enrolment, their files; approvals take the item type
-- assignment_submission (the CHECK is widened: an older image never writes it).
-- Freezing a submitted attempt, attempt N+1 only after "changes requested",
-- cohort and enrolment consistency and files-while-draft are _post/021's.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
CREATE TABLE "assignment_submission_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"submission_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assignment_submission_files_file_id_unique" UNIQUE("file_id")
);
--> statement-breakpoint
CREATE TABLE "assignment_submissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"assignment_id" uuid NOT NULL,
	"programme_id" uuid NOT NULL,
	"enrolment_id" uuid NOT NULL,
	"attempt" smallint DEFAULT 1 NOT NULL,
	"status" varchar(20) DEFAULT 'draft' NOT NULL,
	"body" text,
	"link_url" varchar(500),
	"submitted_at" timestamp with time zone,
	"submitted_by_user_id" uuid,
	"decided_at" timestamp with time zone,
	"decided_by_user_id" uuid,
	"feedback" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assignment_submissions_status_check" CHECK ("assignment_submissions"."status" IN ('draft', 'submitted', 'approved', 'changes_requested', 'rejected')),
	CONSTRAINT "assignment_submissions_attempt_check" CHECK ("assignment_submissions"."attempt" BETWEEN 1 AND 50),
	CONSTRAINT "assignment_submissions_submitted_check" CHECK (("assignment_submissions"."status" = 'draft') = ("assignment_submissions"."submitted_at" IS NULL)),
	CONSTRAINT "assignment_submissions_decided_check" CHECK (("assignment_submissions"."status" IN ('approved', 'changes_requested', 'rejected')) = ("assignment_submissions"."decided_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"programme_id" uuid NOT NULL,
	"cohort_id" uuid,
	"phase_id" uuid,
	"kind" varchar(24) DEFAULT 'assignment' NOT NULL,
	"title" varchar(200) NOT NULL,
	"instructions" text,
	"due_on" date,
	"requires_review" boolean DEFAULT true NOT NULL,
	"required_for_completion" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assignments_id_programme_uq" UNIQUE("id","programme_id"),
	CONSTRAINT "assignments_kind_check" CHECK ("assignments"."kind" IN ('assignment', 'reflection', 'evidence_of_practice', 'capstone'))
);
--> statement-breakpoint
ALTER TABLE "approvals" DROP CONSTRAINT "approvals_item_type_check";--> statement-breakpoint
ALTER TABLE "assignment_submission_files" ADD CONSTRAINT "assignment_submission_files_submission_id_assignment_submissions_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."assignment_submissions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignment_submission_files" ADD CONSTRAINT "assignment_submission_files_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignment_submissions" ADD CONSTRAINT "assignment_submissions_submitted_by_user_id_users_id_fk" FOREIGN KEY ("submitted_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignment_submissions" ADD CONSTRAINT "assignment_submissions_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignment_submissions" ADD CONSTRAINT "assignment_submissions_assignment_fk" FOREIGN KEY ("assignment_id","programme_id") REFERENCES "public"."assignments"("id","programme_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignment_submissions" ADD CONSTRAINT "assignment_submissions_enrolment_fk" FOREIGN KEY ("enrolment_id","programme_id") REFERENCES "public"."programme_enrolments"("id","programme_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_programme_id_programmes_id_fk" FOREIGN KEY ("programme_id") REFERENCES "public"."programmes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_cohort_fk" FOREIGN KEY ("cohort_id","programme_id") REFERENCES "public"."cohorts"("id","programme_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_phase_fk" FOREIGN KEY ("phase_id","programme_id") REFERENCES "public"."phases"("id","programme_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assignment_submission_files_submission_idx" ON "assignment_submission_files" USING btree ("submission_id");--> statement-breakpoint
CREATE UNIQUE INDEX "assignment_submissions_attempt_uq" ON "assignment_submissions" USING btree ("assignment_id","enrolment_id","attempt");--> statement-breakpoint
CREATE UNIQUE INDEX "assignment_submissions_open_uq" ON "assignment_submissions" USING btree ("assignment_id","enrolment_id") WHERE "assignment_submissions"."status" IN ('draft', 'submitted');--> statement-breakpoint
CREATE INDEX "assignment_submissions_enrolment_idx" ON "assignment_submissions" USING btree ("enrolment_id");--> statement-breakpoint
CREATE INDEX "assignments_programme_idx" ON "assignments" USING btree ("programme_id","cohort_id");--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_item_type_check" CHECK ("approvals"."item_type" IN ('lesson_plan', 'session', 'assessment', 'teach_back', 'observation_signoff', 'account_request', 'assignment_submission'));