-- spec 172 R5 (AS-01): ASCEND tracking (BD-3: profiles, consent, enrolment;
-- content stays outside the LMS).
--   states (+ districts.state_id; every existing district is in Ladakh),
--   designations (a reference list, empty: BQ-23 decides its rows),
--   ascend_participants (a profile, login optional; composite FKs keep school,
--   zone, district and State consistent), consent_documents (a private file
--   per consent; one current per participant and programme),
--   programme_enrolments: the ASCEND half (exactly one participant key).
-- Data: the ASCEND programme row and its three phases (BD-3), the Ladakh row.
-- The (id, parent) uniques come before the composite FKs that need them.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
CREATE TABLE "ascend_participants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid,
	"full_name" varchar(160) NOT NULL,
	"hindi_name" varchar(160),
	"phone" varchar(32),
	"institution_kind" varchar(16) NOT NULL,
	"school_id" uuid,
	"institution_name" varchar(160),
	"zone_id" uuid,
	"district_id" uuid,
	"state_id" uuid,
	"designation_id" uuid,
	"designation_detail" varchar(120),
	"role_joined_year" smallint,
	"expected_retirement_year" smallint,
	"leadership_years" smallint,
	"preferred_training_language" varchar(2),
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ascend_participants_institution_shape" CHECK (("ascend_participants"."institution_kind" = 'school' AND "ascend_participants"."school_id" IS NOT NULL AND "ascend_participants"."zone_id" IS NOT NULL AND "ascend_participants"."institution_name" IS NULL)
       OR ("ascend_participants"."institution_kind" = 'institution' AND "ascend_participants"."school_id" IS NULL AND "ascend_participants"."institution_name" IS NOT NULL)
       OR ("ascend_participants"."institution_kind" = 'na' AND "ascend_participants"."school_id" IS NULL AND "ascend_participants"."institution_name" IS NULL)),
	CONSTRAINT "ascend_participants_place_check" CHECK (("ascend_participants"."zone_id" IS NULL OR "ascend_participants"."district_id" IS NOT NULL) AND ("ascend_participants"."district_id" IS NULL OR "ascend_participants"."state_id" IS NOT NULL)),
	CONSTRAINT "ascend_participants_years_check" CHECK (("ascend_participants"."role_joined_year" IS NULL OR "ascend_participants"."role_joined_year" BETWEEN 1950 AND 2100)
      AND ("ascend_participants"."expected_retirement_year" IS NULL OR "ascend_participants"."expected_retirement_year" BETWEEN 1950 AND 2100)
      AND ("ascend_participants"."role_joined_year" IS NULL OR "ascend_participants"."expected_retirement_year" IS NULL OR "ascend_participants"."expected_retirement_year" >= "ascend_participants"."role_joined_year")
      AND ("ascend_participants"."leadership_years" IS NULL OR "ascend_participants"."leadership_years" BETWEEN 0 AND 60)),
	CONSTRAINT "ascend_participants_language_check" CHECK ("ascend_participants"."preferred_training_language" IS NULL OR "ascend_participants"."preferred_training_language" IN ('en', 'hi')),
	CONSTRAINT "ascend_participants_kind_check" CHECK ("ascend_participants"."institution_kind" IN ('school', 'institution', 'na'))
);
--> statement-breakpoint
CREATE TABLE "consent_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"participant_id" uuid NOT NULL,
	"programme_id" uuid,
	"file_id" uuid NOT NULL,
	"status" varchar(16) DEFAULT 'received' NOT NULL,
	"supersedes_id" uuid,
	"uploaded_by_user_id" uuid,
	"reviewed_at" timestamp with time zone,
	"reviewed_by_user_id" uuid,
	"review_note" varchar(240),
	"withdrawn_at" timestamp with time zone,
	"erased_at" timestamp with time zone,
	"erased_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "consent_documents_file_id_unique" UNIQUE("file_id"),
	CONSTRAINT "consent_documents_status_check" CHECK ("consent_documents"."status" IN ('received', 'verified', 'rejected', 'superseded', 'withdrawn', 'erased')),
	CONSTRAINT "consent_documents_reviewed_check" CHECK ("consent_documents"."status" NOT IN ('verified', 'rejected') OR "consent_documents"."reviewed_at" IS NOT NULL),
	CONSTRAINT "consent_documents_withdrawn_check" CHECK ("consent_documents"."status" <> 'withdrawn' OR "consent_documents"."withdrawn_at" IS NOT NULL),
	CONSTRAINT "consent_documents_erased_check" CHECK (("consent_documents"."status" = 'erased') = ("consent_documents"."erased_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "designations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"label" varchar(80) NOT NULL,
	"sequence" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "designations_label_unique" UNIQUE("label")
);
--> statement-breakpoint
CREATE TABLE "states" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(80) NOT NULL,
	"code" varchar(8) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "states_name_unique" UNIQUE("name"),
	CONSTRAINT "states_code_unique" UNIQUE("code")
);
--> statement-breakpoint
ALTER TABLE "programme_enrolments" DROP CONSTRAINT "programme_enrolments_participant_check";--> statement-breakpoint
ALTER TABLE "programme_enrolments" ADD COLUMN "ascend_participant_id" uuid;--> statement-breakpoint
ALTER TABLE "districts" ADD COLUMN "state_id" uuid;--> statement-breakpoint
ALTER TABLE "districts" ADD CONSTRAINT "districts_id_state_uq" UNIQUE("id","state_id");--> statement-breakpoint
ALTER TABLE "schools" ADD CONSTRAINT "schools_id_zone_uq" UNIQUE("id","zone_id");--> statement-breakpoint
ALTER TABLE "zones" ADD CONSTRAINT "zones_id_district_uq" UNIQUE("id","district_id");--> statement-breakpoint
ALTER TABLE "ascend_participants" ADD CONSTRAINT "ascend_participants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ascend_participants" ADD CONSTRAINT "ascend_participants_state_id_states_id_fk" FOREIGN KEY ("state_id") REFERENCES "public"."states"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ascend_participants" ADD CONSTRAINT "ascend_participants_designation_id_designations_id_fk" FOREIGN KEY ("designation_id") REFERENCES "public"."designations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ascend_participants" ADD CONSTRAINT "ascend_participants_school_fk" FOREIGN KEY ("school_id","zone_id") REFERENCES "public"."schools"("id","zone_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ascend_participants" ADD CONSTRAINT "ascend_participants_zone_fk" FOREIGN KEY ("zone_id","district_id") REFERENCES "public"."zones"("id","district_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ascend_participants" ADD CONSTRAINT "ascend_participants_district_fk" FOREIGN KEY ("district_id","state_id") REFERENCES "public"."districts"("id","state_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consent_documents" ADD CONSTRAINT "consent_documents_participant_id_ascend_participants_id_fk" FOREIGN KEY ("participant_id") REFERENCES "public"."ascend_participants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consent_documents" ADD CONSTRAINT "consent_documents_programme_id_programmes_id_fk" FOREIGN KEY ("programme_id") REFERENCES "public"."programmes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consent_documents" ADD CONSTRAINT "consent_documents_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consent_documents" ADD CONSTRAINT "consent_documents_uploaded_by_user_id_users_id_fk" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consent_documents" ADD CONSTRAINT "consent_documents_reviewed_by_user_id_users_id_fk" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consent_documents" ADD CONSTRAINT "consent_documents_erased_by_user_id_users_id_fk" FOREIGN KEY ("erased_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consent_documents" ADD CONSTRAINT "consent_documents_supersedes_fk" FOREIGN KEY ("supersedes_id") REFERENCES "public"."consent_documents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ascend_participants_user_uq" ON "ascend_participants" USING btree ("user_id") WHERE "ascend_participants"."user_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "ascend_participants_district_idx" ON "ascend_participants" USING btree ("district_id");--> statement-breakpoint
CREATE UNIQUE INDEX "consent_documents_current_uq" ON "consent_documents" USING btree ("participant_id",coalesce("programme_id", '00000000-0000-0000-0000-000000000000'::uuid)) WHERE "consent_documents"."status" IN ('received', 'verified');--> statement-breakpoint
ALTER TABLE "programme_enrolments" ADD CONSTRAINT "programme_enrolments_ascend_participant_id_ascend_participants_id_fk" FOREIGN KEY ("ascend_participant_id") REFERENCES "public"."ascend_participants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "districts" ADD CONSTRAINT "districts_state_id_states_id_fk" FOREIGN KEY ("state_id") REFERENCES "public"."states"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "programme_enrolments_cohort_participant_uq" ON "programme_enrolments" USING btree ("cohort_id","ascend_participant_id") WHERE "programme_enrolments"."ascend_participant_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "programme_enrolments_open_participant_uq" ON "programme_enrolments" USING btree ("programme_id","ascend_participant_id") WHERE "programme_enrolments"."ascend_participant_id" IS NOT NULL AND "programme_enrolments"."status" IN ('active', 'paused');--> statement-breakpoint
ALTER TABLE "programme_enrolments" ADD CONSTRAINT "programme_enrolments_participant_check" CHECK (num_nonnulls("programme_enrolments"."teacher_id", "programme_enrolments"."ascend_participant_id") = 1);--> statement-breakpoint
INSERT INTO "programmes" ("id", "code", "name", "workflow")
VALUES ('00000000-0000-0000-0000-000000000102', 'ASCEND', 'ASCEND', 'tracking')
ON CONFLICT ("id") DO NOTHING;--> statement-breakpoint
INSERT INTO "phases" ("label", "sequence", "programme_id")
VALUES ('ASCEND Phase 1', 1, '00000000-0000-0000-0000-000000000102'),
       ('ASCEND Phase 2', 2, '00000000-0000-0000-0000-000000000102'),
       ('ASCEND Phase 3', 3, '00000000-0000-0000-0000-000000000102')
ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "states" ("name", "code") VALUES ('Ladakh', 'LA') ON CONFLICT DO NOTHING;--> statement-breakpoint
UPDATE "districts" SET "state_id" = (SELECT "id" FROM "states" WHERE "code" = 'LA') WHERE "state_id" IS NULL;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "programmes" WHERE "id" = '00000000-0000-0000-0000-000000000102' AND "workflow" = 'tracking') THEN
    RAISE EXCEPTION '0048: the ASCEND programme row is missing or not a tracking programme';
  END IF;
  IF (SELECT count(*) FROM "phases" WHERE "programme_id" = '00000000-0000-0000-0000-000000000102') <> 3 THEN
    RAISE EXCEPTION '0048: ASCEND must have exactly three phases';
  END IF;
  IF EXISTS (SELECT 1 FROM "districts" WHERE "state_id" IS NULL) THEN
    RAISE EXCEPTION '0048: a district without a State';
  END IF;
  IF EXISTS (SELECT 1 FROM "programme_enrolments" WHERE num_nonnulls("teacher_id", "ascend_participant_id") <> 1) THEN
    RAISE EXCEPTION '0048: an enrolment without exactly one participant';
  END IF;
END $$;
