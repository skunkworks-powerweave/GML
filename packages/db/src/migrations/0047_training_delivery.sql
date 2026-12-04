-- spec 172 R4 (RT-10, RT-12): training delivery.
--   rtt_sessions: one session table for every programme (programme_id default
--     RTT, cohort, phase, venue, status/cancel); RTT rows keep their subject
--     (rtt_sessions_programme_shape), so every existing row stays valid.
--   rtt_attendance: a non-RTT mark is keyed by enrolment; RTT marks and their
--     (session, teacher) upsert target are unchanged.
--   certifications, programme_staff, session_staff, training_observations.
-- Live-date, role-compatibility and BD-4 rules are triggers in _post/019.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
CREATE TABLE "certifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"teacher_id" uuid,
	"kind" varchar(32) NOT NULL,
	"certified_on" date NOT NULL,
	"valid_until" date,
	"certified_by_user_id" uuid,
	"source_enrolment_id" uuid,
	"certificate_number" varchar(64),
	"evidence_file_id" uuid,
	"notes" varchar(240),
	"revoked_at" timestamp with time zone,
	"revoked_by_user_id" uuid,
	"revoke_reason" varchar(240),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "certifications_certificate_number_unique" UNIQUE("certificate_number"),
	CONSTRAINT "certifications_id_user_uq" UNIQUE("id","user_id"),
	CONSTRAINT "certifications_kind_check" CHECK ("certifications"."kind" IN ('indigenous_trainer')),
	CONSTRAINT "certifications_teacher_check" CHECK ("certifications"."kind" <> 'indigenous_trainer' OR "certifications"."teacher_id" IS NOT NULL),
	CONSTRAINT "certifications_dates_check" CHECK ("certifications"."valid_until" IS NULL OR "certifications"."valid_until" >= "certifications"."certified_on"),
	CONSTRAINT "certifications_revoke_check" CHECK ("certifications"."revoked_at" IS NULL OR "certifications"."revoke_reason" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "programme_staff" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"programme_id" uuid NOT NULL,
	"cohort_id" uuid,
	"staff_role" varchar(24) NOT NULL,
	"engagement" varchar(16) DEFAULT 'staff' NOT NULL,
	"certification_id" uuid,
	"valid_from" date DEFAULT (now() AT TIME ZONE 'Asia/Kolkata')::date NOT NULL,
	"valid_to" date,
	"assigned_by_user_id" uuid,
	"revoked_at" timestamp with time zone,
	"revoked_by_user_id" uuid,
	"revoke_reason" varchar(240),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "programme_staff_id_user_uq" UNIQUE("id","user_id"),
	CONSTRAINT "programme_staff_role_check" CHECK ("programme_staff"."staff_role" IN ('trainer', 'assistant_trainer', 'indigenous_trainer', 'training_observer', 'support')),
	CONSTRAINT "programme_staff_engagement_check" CHECK ("programme_staff"."engagement" IN ('staff', 'volunteer')),
	CONSTRAINT "programme_staff_certified_check" CHECK ("programme_staff"."staff_role" <> 'indigenous_trainer' OR "programme_staff"."certification_id" IS NOT NULL),
	CONSTRAINT "programme_staff_dates_check" CHECK ("programme_staff"."valid_to" IS NULL OR "programme_staff"."valid_to" >= "programme_staff"."valid_from"),
	CONSTRAINT "programme_staff_revoke_check" CHECK ("programme_staff"."revoked_at" IS NULL OR "programme_staff"."revoke_reason" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "session_staff" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rtt_session_id" uuid NOT NULL,
	"programme_staff_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"responsibility" varchar(24) NOT NULL,
	"assigned_by_user_id" uuid,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by_user_id" uuid,
	"removal_reason" varchar(240),
	CONSTRAINT "session_staff_id_session_uq" UNIQUE("id","rtt_session_id"),
	CONSTRAINT "session_staff_responsibility_check" CHECK ("session_staff"."responsibility" IN ('trainer', 'assistant_trainer', 'training_observer', 'support')),
	CONSTRAINT "session_staff_removal_check" CHECK ("session_staff"."removed_at" IS NULL OR "session_staff"."removal_reason" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "training_observations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rtt_session_id" uuid NOT NULL,
	"observer_session_staff_id" uuid NOT NULL,
	"observed_session_staff_id" uuid NOT NULL,
	"status" varchar(16) DEFAULT 'draft' NOT NULL,
	"delivery_feedback" text,
	"pedagogy_feedback" text,
	"content_feedback" text,
	"engagement_feedback" text,
	"recommendations" text,
	"overall_comment" text,
	"submitted_at" timestamp with time zone,
	"submitted_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "training_observations_pair_uq" UNIQUE("observer_session_staff_id","observed_session_staff_id"),
	CONSTRAINT "training_observations_status_check" CHECK ("training_observations"."status" IN ('draft', 'submitted')),
	CONSTRAINT "training_observations_distinct_check" CHECK ("training_observations"."observer_session_staff_id" <> "training_observations"."observed_session_staff_id"),
	CONSTRAINT "training_observations_submitted_check" CHECK ("training_observations"."status" = 'draft' OR "training_observations"."submitted_at" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "rtt_attendance" ALTER COLUMN "teacher_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "rtt_sessions" ALTER COLUMN "rtt_subject_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "rtt_attendance" ADD COLUMN "enrolment_id" uuid;--> statement-breakpoint
ALTER TABLE "rtt_attendance" ADD COLUMN "note" varchar(240);--> statement-breakpoint
ALTER TABLE "rtt_attendance" ADD COLUMN "minutes_attended" smallint;--> statement-breakpoint
ALTER TABLE "rtt_sessions" ADD COLUMN "programme_id" uuid DEFAULT '00000000-0000-0000-0000-000000000101' NOT NULL;--> statement-breakpoint
ALTER TABLE "rtt_sessions" ADD COLUMN "cohort_id" uuid;--> statement-breakpoint
ALTER TABLE "rtt_sessions" ADD COLUMN "phase_id" uuid;--> statement-breakpoint
ALTER TABLE "rtt_sessions" ADD COLUMN "venue" varchar(240);--> statement-breakpoint
ALTER TABLE "rtt_sessions" ADD COLUMN "status" varchar(16) DEFAULT 'scheduled' NOT NULL;--> statement-breakpoint
ALTER TABLE "rtt_sessions" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "rtt_sessions" ADD COLUMN "cancelled_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "rtt_sessions" ADD COLUMN "cancel_reason" varchar(240);--> statement-breakpoint
ALTER TABLE "certifications" ADD CONSTRAINT "certifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "certifications" ADD CONSTRAINT "certifications_teacher_id_teachers_id_fk" FOREIGN KEY ("teacher_id") REFERENCES "public"."teachers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "certifications" ADD CONSTRAINT "certifications_certified_by_user_id_users_id_fk" FOREIGN KEY ("certified_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "certifications" ADD CONSTRAINT "certifications_source_enrolment_id_programme_enrolments_id_fk" FOREIGN KEY ("source_enrolment_id") REFERENCES "public"."programme_enrolments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "certifications" ADD CONSTRAINT "certifications_evidence_file_id_files_id_fk" FOREIGN KEY ("evidence_file_id") REFERENCES "public"."files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "certifications" ADD CONSTRAINT "certifications_revoked_by_user_id_users_id_fk" FOREIGN KEY ("revoked_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programme_staff" ADD CONSTRAINT "programme_staff_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programme_staff" ADD CONSTRAINT "programme_staff_programme_id_programmes_id_fk" FOREIGN KEY ("programme_id") REFERENCES "public"."programmes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programme_staff" ADD CONSTRAINT "programme_staff_assigned_by_user_id_users_id_fk" FOREIGN KEY ("assigned_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programme_staff" ADD CONSTRAINT "programme_staff_revoked_by_user_id_users_id_fk" FOREIGN KEY ("revoked_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programme_staff" ADD CONSTRAINT "programme_staff_cohort_fk" FOREIGN KEY ("cohort_id","programme_id") REFERENCES "public"."cohorts"("id","programme_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programme_staff" ADD CONSTRAINT "programme_staff_certification_fk" FOREIGN KEY ("certification_id","user_id") REFERENCES "public"."certifications"("id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_staff" ADD CONSTRAINT "session_staff_rtt_session_id_rtt_sessions_id_fk" FOREIGN KEY ("rtt_session_id") REFERENCES "public"."rtt_sessions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_staff" ADD CONSTRAINT "session_staff_assigned_by_user_id_users_id_fk" FOREIGN KEY ("assigned_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_staff" ADD CONSTRAINT "session_staff_removed_by_user_id_users_id_fk" FOREIGN KEY ("removed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_staff" ADD CONSTRAINT "session_staff_programme_staff_fk" FOREIGN KEY ("programme_staff_id","user_id") REFERENCES "public"."programme_staff"("id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_observations" ADD CONSTRAINT "training_observations_submitted_by_user_id_users_id_fk" FOREIGN KEY ("submitted_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_observations" ADD CONSTRAINT "training_observations_observer_fk" FOREIGN KEY ("observer_session_staff_id","rtt_session_id") REFERENCES "public"."session_staff"("id","rtt_session_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_observations" ADD CONSTRAINT "training_observations_observed_fk" FOREIGN KEY ("observed_session_staff_id","rtt_session_id") REFERENCES "public"."session_staff"("id","rtt_session_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "certifications_live_uq" ON "certifications" USING btree ("user_id","kind") WHERE "certifications"."revoked_at" IS NULL;--> statement-breakpoint
CREATE INDEX "programme_staff_user_idx" ON "programme_staff" USING btree ("user_id") WHERE "programme_staff"."revoked_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "session_staff_live_uq" ON "session_staff" USING btree ("rtt_session_id","user_id") WHERE "session_staff"."removed_at" IS NULL;--> statement-breakpoint
CREATE INDEX "session_staff_user_idx" ON "session_staff" USING btree ("user_id") WHERE "session_staff"."removed_at" IS NULL;--> statement-breakpoint
CREATE INDEX "training_observations_session_idx" ON "training_observations" USING btree ("rtt_session_id");--> statement-breakpoint
ALTER TABLE "rtt_attendance" ADD CONSTRAINT "rtt_attendance_enrolment_id_programme_enrolments_id_fk" FOREIGN KEY ("enrolment_id") REFERENCES "public"."programme_enrolments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rtt_sessions" ADD CONSTRAINT "rtt_sessions_programme_id_programmes_id_fk" FOREIGN KEY ("programme_id") REFERENCES "public"."programmes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rtt_sessions" ADD CONSTRAINT "rtt_sessions_cancelled_by_user_id_users_id_fk" FOREIGN KEY ("cancelled_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rtt_sessions" ADD CONSTRAINT "rtt_sessions_cohort_fk" FOREIGN KEY ("cohort_id","programme_id") REFERENCES "public"."cohorts"("id","programme_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rtt_sessions" ADD CONSTRAINT "rtt_sessions_phase_fk" FOREIGN KEY ("phase_id","programme_id") REFERENCES "public"."phases"("id","programme_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "rtt_attendance_session_enrolment_uq" ON "rtt_attendance" USING btree ("rtt_session_id","enrolment_id") WHERE "rtt_attendance"."enrolment_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "rtt_sessions_cohort_idx" ON "rtt_sessions" USING btree ("cohort_id","scheduled_at");--> statement-breakpoint
ALTER TABLE "rtt_sessions" ADD CONSTRAINT "rtt_sessions_id_programme_uq" UNIQUE("id","programme_id");--> statement-breakpoint
ALTER TABLE "rtt_attendance" ADD CONSTRAINT "rtt_attendance_one_participant" CHECK (num_nonnulls("rtt_attendance"."teacher_id", "rtt_attendance"."enrolment_id") = 1);--> statement-breakpoint
ALTER TABLE "rtt_attendance" ADD CONSTRAINT "rtt_attendance_minutes_check" CHECK ("rtt_attendance"."minutes_attended" IS NULL OR "rtt_attendance"."minutes_attended" BETWEEN 0 AND 1440);--> statement-breakpoint
ALTER TABLE "rtt_sessions" ADD CONSTRAINT "rtt_sessions_programme_shape" CHECK (("rtt_sessions"."programme_id" = '00000000-0000-0000-0000-000000000101' AND "rtt_sessions"."rtt_subject_id" IS NOT NULL) OR ("rtt_sessions"."programme_id" <> '00000000-0000-0000-0000-000000000101' AND "rtt_sessions"."rtt_subject_id" IS NULL AND "rtt_sessions"."cohort_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "rtt_sessions" ADD CONSTRAINT "rtt_sessions_status_check" CHECK ("rtt_sessions"."status" IN ('scheduled', 'held', 'cancelled'));--> statement-breakpoint
ALTER TABLE "rtt_sessions" ADD CONSTRAINT "rtt_sessions_cancel_check" CHECK (("rtt_sessions"."status" = 'cancelled') = ("rtt_sessions"."cancelled_at" IS NOT NULL));