-- spec 172 R2 (F2-01): the programme spine -- programmes, cohorts, programme-
-- scoped phases, enrolments and per-phase participation (ADR-01, ADR-04, ADR-09).
--
-- Additive and N-1 safe: phases.programme_id has a constant default (the fixed
-- RTT id), so every existing phase, the seed and an older image's inserts land
-- in RTT. The RTT programme and its default cohort are inserted here, before
-- anything references them. Enrolment rows for existing teachers are NOT
-- created here: that backfill waits for the owner's answer (BQ-02/03).
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
CREATE TABLE "programmes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(24) NOT NULL,
	"name" varchar(120) NOT NULL,
	"workflow" varchar(16) NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "programmes_code_unique" UNIQUE("code"),
	CONSTRAINT "programmes_workflow_check" CHECK ("programmes"."workflow" IN ('rtt', 'tracking'))
);--> statement-breakpoint
INSERT INTO "programmes" ("id", "code", "name", "workflow") VALUES ('00000000-0000-0000-0000-000000000101', 'RTT', 'Refresher Teacher Training', 'rtt') ON CONFLICT ("id") DO NOTHING;--> statement-breakpoint
CREATE TABLE "cohorts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"programme_id" uuid NOT NULL,
	"code" varchar(24) NOT NULL,
	"label" varchar(80) NOT NULL,
	"starts_on" date,
	"ends_on" date,
	"status" varchar(16) DEFAULT 'running' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cohorts_programme_code_uq" UNIQUE("programme_id","code"),
	CONSTRAINT "cohorts_id_programme_uq" UNIQUE("id","programme_id"),
	CONSTRAINT "cohorts_status_check" CHECK ("cohorts"."status" IN ('planned', 'running', 'closed')),
	CONSTRAINT "cohorts_dates_check" CHECK ("cohorts"."starts_on" IS NULL OR "cohorts"."ends_on" IS NULL OR "cohorts"."ends_on" >= "cohorts"."starts_on")
);--> statement-breakpoint
ALTER TABLE "cohorts" ADD CONSTRAINT "cohorts_programme_id_programmes_id_fk" FOREIGN KEY ("programme_id") REFERENCES "public"."programmes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
INSERT INTO "cohorts" ("id", "programme_id", "code", "label", "status") VALUES ('00000000-0000-0000-0000-000000000201', '00000000-0000-0000-0000-000000000101', 'RTT-ALL', 'All RTT participants', 'running') ON CONFLICT ("id") DO NOTHING;--> statement-breakpoint
ALTER TABLE "phases" ADD COLUMN "programme_id" uuid DEFAULT '00000000-0000-0000-0000-000000000101' NOT NULL;--> statement-breakpoint
ALTER TABLE "phases" ADD CONSTRAINT "phases_programme_id_programmes_id_fk" FOREIGN KEY ("programme_id") REFERENCES "public"."programmes"("id") ON DELETE restrict ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "phases" VALIDATE CONSTRAINT "phases_programme_id_programmes_id_fk";--> statement-breakpoint
CREATE UNIQUE INDEX "phases_programme_sequence_uq" ON "phases" USING btree ("programme_id","sequence");--> statement-breakpoint
DROP INDEX "phases_sequence_uq";--> statement-breakpoint
ALTER TABLE "phases" ADD CONSTRAINT "phases_id_programme_uq" UNIQUE("id","programme_id");--> statement-breakpoint
CREATE TABLE "programme_enrolments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"programme_id" uuid NOT NULL,
	"cohort_id" uuid NOT NULL,
	"teacher_id" uuid,
	"status" varchar(16) DEFAULT 'active' NOT NULL,
	"enrolled_on" date DEFAULT (now() AT TIME ZONE 'Asia/Kolkata')::date NOT NULL,
	"ended_on" date,
	"status_reason" varchar(240),
	"status_changed_at" timestamp with time zone,
	"status_changed_by_user_id" uuid,
	"source" varchar(16) DEFAULT 'manual' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "programme_enrolments_id_programme_uq" UNIQUE("id","programme_id"),
	CONSTRAINT "programme_enrolments_status_check" CHECK ("programme_enrolments"."status" IN ('active', 'paused', 'withdrawn', 'completed', 'not_completed')),
	CONSTRAINT "programme_enrolments_source_check" CHECK ("programme_enrolments"."source" IN ('manual', 'import', 'backfill')),
	CONSTRAINT "programme_enrolments_participant_check" CHECK ("programme_enrolments"."teacher_id" IS NOT NULL),
	CONSTRAINT "programme_enrolments_open_check" CHECK (("programme_enrolments"."status" IN ('active', 'paused')) = ("programme_enrolments"."ended_on" IS NULL))
);--> statement-breakpoint
ALTER TABLE "programme_enrolments" ADD CONSTRAINT "programme_enrolments_teacher_id_teachers_id_fk" FOREIGN KEY ("teacher_id") REFERENCES "public"."teachers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programme_enrolments" ADD CONSTRAINT "programme_enrolments_status_changed_by_user_id_users_id_fk" FOREIGN KEY ("status_changed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programme_enrolments" ADD CONSTRAINT "programme_enrolments_cohort_fk" FOREIGN KEY ("cohort_id","programme_id") REFERENCES "public"."cohorts"("id","programme_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "programme_enrolments_cohort_teacher_uq" ON "programme_enrolments" USING btree ("cohort_id","teacher_id") WHERE "programme_enrolments"."teacher_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "programme_enrolments_open_teacher_uq" ON "programme_enrolments" USING btree ("programme_id","teacher_id") WHERE "programme_enrolments"."teacher_id" IS NOT NULL AND "programme_enrolments"."status" IN ('active', 'paused');--> statement-breakpoint
CREATE INDEX "programme_enrolments_teacher_idx" ON "programme_enrolments" USING btree ("teacher_id");--> statement-breakpoint
CREATE TABLE "enrolment_phases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"enrolment_id" uuid NOT NULL,
	"programme_id" uuid NOT NULL,
	"phase_id" uuid NOT NULL,
	"status" varchar(16) NOT NULL,
	"completed_on" date,
	"recorded_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "enrolment_phases_enrolment_phase_uq" UNIQUE("enrolment_id","phase_id"),
	CONSTRAINT "enrolment_phases_status_check" CHECK ("enrolment_phases"."status" IN ('in_progress', 'completed', 'incomplete', 'exempt')),
	CONSTRAINT "enrolment_phases_completed_check" CHECK (("enrolment_phases"."status" = 'completed') = ("enrolment_phases"."completed_on" IS NOT NULL))
);--> statement-breakpoint
ALTER TABLE "enrolment_phases" ADD CONSTRAINT "enrolment_phases_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrolment_phases" ADD CONSTRAINT "enrolment_phases_enrolment_fk" FOREIGN KEY ("enrolment_id","programme_id") REFERENCES "public"."programme_enrolments"("id","programme_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrolment_phases" ADD CONSTRAINT "enrolment_phases_phase_fk" FOREIGN KEY ("phase_id","programme_id") REFERENCES "public"."phases"("id","programme_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
DO $$
BEGIN
  IF (SELECT count(*) FROM programmes WHERE id = '00000000-0000-0000-0000-000000000101' AND code = 'RTT' AND workflow = 'rtt') <> 1 THEN
    RAISE EXCEPTION 'programme spine: the RTT programme row is missing or altered';
  END IF;
  IF (SELECT count(*) FROM cohorts WHERE id = '00000000-0000-0000-0000-000000000201' AND programme_id = '00000000-0000-0000-0000-000000000101') <> 1 THEN
    RAISE EXCEPTION 'programme spine: the RTT-ALL cohort is missing';
  END IF;
  IF EXISTS (SELECT 1 FROM phases WHERE programme_id <> '00000000-0000-0000-0000-000000000101') THEN
    RAISE EXCEPTION 'programme spine: an existing phase is outside RTT';
  END IF;
END $$;
