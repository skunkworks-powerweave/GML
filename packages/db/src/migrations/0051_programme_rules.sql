-- spec 172 AP-A..AP-M: the schema for the owner's approvals, in one migration.
--   programme_enrolments.source may be 'auto' (AP-A): the CHECK only; no
--     writer uses it until _post/024.
--   programme_staff.reviews_submissions (AP-E): a trainer or indigenous
--     trainer reviews attempts only once an admin ticks it. Default off, so no
--     existing role gains the right.
--   ascend_participants.designation (AP-H): free text, 1 to 120 characters,
--     trimmed. designation_id and the designations list stay (expand-only);
--     _post/023 carries each listed label over.
--   consent_documents.original_deleted_at / _by_user_id (AP-G): the stored
--     original was deleted after retention. No backfill.
--   completion_rules, completion_rule_items, enrolment_completions (AP-J):
--     what completing means per programme, and one live record per enrolment
--     and rule. Their meaning and application are _post/025's.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
CREATE TABLE "completion_rule_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rule_id" uuid NOT NULL,
	"programme_id" uuid NOT NULL,
	"phase_id" uuid,
	"assignment_id" uuid,
	"rtt_session_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "completion_rule_items_one_kind" CHECK (num_nonnulls("completion_rule_items"."phase_id", "completion_rule_items"."assignment_id", "completion_rule_items"."rtt_session_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "completion_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"programme_id" uuid NOT NULL,
	"cohort_id" uuid,
	"label" varchar(80) NOT NULL,
	"closes_enrolment" boolean NOT NULL,
	"min_attendance_pct" smallint DEFAULT 80 NOT NULL,
	"active" boolean DEFAULT false NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "completion_rules_id_programme_uq" UNIQUE("id","programme_id"),
	CONSTRAINT "completion_rules_programme_label_uq" UNIQUE("programme_id","label"),
	CONSTRAINT "completion_rules_pct_check" CHECK ("completion_rules"."min_attendance_pct" BETWEEN 0 AND 100),
	CONSTRAINT "completion_rules_rtt_cycle_check" CHECK ("completion_rules"."programme_id" <> '00000000-0000-0000-0000-000000000101' OR NOT "completion_rules"."closes_enrolment")
);
--> statement-breakpoint
CREATE TABLE "enrolment_completions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"enrolment_id" uuid NOT NULL,
	"programme_id" uuid NOT NULL,
	"rule_id" uuid,
	"method" varchar(8) NOT NULL,
	"closed_enrolment" boolean NOT NULL,
	"completed_on" date DEFAULT (now() AT TIME ZONE 'Asia/Kolkata')::date NOT NULL,
	"recorded_by_user_id" uuid,
	"reason" varchar(240),
	"evidence" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"lapsed_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_by_user_id" uuid,
	"revoke_reason" varchar(240),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "enrolment_completions_method_check" CHECK ("enrolment_completions"."method" IN ('auto', 'admin')),
	CONSTRAINT "enrolment_completions_auto_check" CHECK ("enrolment_completions"."method" <> 'auto' OR ("enrolment_completions"."rule_id" IS NOT NULL AND "enrolment_completions"."recorded_by_user_id" IS NULL)),
	CONSTRAINT "enrolment_completions_admin_reason_check" CHECK ("enrolment_completions"."method" <> 'admin' OR "enrolment_completions"."reason" IS NOT NULL),
	CONSTRAINT "enrolment_completions_lapse_check" CHECK ("enrolment_completions"."lapsed_at" IS NULL OR "enrolment_completions"."method" = 'auto'),
	CONSTRAINT "enrolment_completions_revoke_check" CHECK (("enrolment_completions"."revoked_at" IS NULL) = ("enrolment_completions"."revoke_reason" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "programme_enrolments" DROP CONSTRAINT "programme_enrolments_source_check";--> statement-breakpoint
ALTER TABLE "ascend_participants" ADD COLUMN "designation" varchar(120);--> statement-breakpoint
ALTER TABLE "consent_documents" ADD COLUMN "original_deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "consent_documents" ADD COLUMN "original_deleted_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "programme_staff" ADD COLUMN "reviews_submissions" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "completion_rule_items" ADD CONSTRAINT "completion_rule_items_rule_fk" FOREIGN KEY ("rule_id","programme_id") REFERENCES "public"."completion_rules"("id","programme_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "completion_rule_items" ADD CONSTRAINT "completion_rule_items_phase_fk" FOREIGN KEY ("phase_id","programme_id") REFERENCES "public"."phases"("id","programme_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "completion_rule_items" ADD CONSTRAINT "completion_rule_items_assignment_fk" FOREIGN KEY ("assignment_id","programme_id") REFERENCES "public"."assignments"("id","programme_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "completion_rule_items" ADD CONSTRAINT "completion_rule_items_session_fk" FOREIGN KEY ("rtt_session_id","programme_id") REFERENCES "public"."rtt_sessions"("id","programme_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "completion_rules" ADD CONSTRAINT "completion_rules_programme_id_programmes_id_fk" FOREIGN KEY ("programme_id") REFERENCES "public"."programmes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "completion_rules" ADD CONSTRAINT "completion_rules_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "completion_rules" ADD CONSTRAINT "completion_rules_cohort_fk" FOREIGN KEY ("cohort_id","programme_id") REFERENCES "public"."cohorts"("id","programme_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrolment_completions" ADD CONSTRAINT "enrolment_completions_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrolment_completions" ADD CONSTRAINT "enrolment_completions_revoked_by_user_id_users_id_fk" FOREIGN KEY ("revoked_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrolment_completions" ADD CONSTRAINT "enrolment_completions_enrolment_fk" FOREIGN KEY ("enrolment_id","programme_id") REFERENCES "public"."programme_enrolments"("id","programme_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrolment_completions" ADD CONSTRAINT "enrolment_completions_rule_fk" FOREIGN KEY ("rule_id","programme_id") REFERENCES "public"."completion_rules"("id","programme_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "completion_rule_items_phase_uq" ON "completion_rule_items" USING btree ("rule_id","phase_id") WHERE "completion_rule_items"."phase_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "completion_rule_items_assignment_uq" ON "completion_rule_items" USING btree ("rule_id","assignment_id") WHERE "completion_rule_items"."assignment_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "completion_rule_items_session_uq" ON "completion_rule_items" USING btree ("rule_id","rtt_session_id") WHERE "completion_rule_items"."rtt_session_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "completion_rule_items_rule_idx" ON "completion_rule_items" USING btree ("rule_id");--> statement-breakpoint
CREATE UNIQUE INDEX "enrolment_completions_live_uq" ON "enrolment_completions" USING btree ("enrolment_id",coalesce("rule_id", '00000000-0000-0000-0000-000000000000'::uuid)) WHERE "enrolment_completions"."revoked_at" IS NULL;--> statement-breakpoint
CREATE INDEX "enrolment_completions_enrolment_idx" ON "enrolment_completions" USING btree ("enrolment_id");--> statement-breakpoint
ALTER TABLE "consent_documents" ADD CONSTRAINT "consent_documents_original_deleted_by_user_id_users_id_fk" FOREIGN KEY ("original_deleted_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ascend_participants" ADD CONSTRAINT "ascend_participants_designation_check" CHECK ("ascend_participants"."designation" IS NULL OR (char_length("ascend_participants"."designation") BETWEEN 1 AND 120 AND "ascend_participants"."designation" = btrim("ascend_participants"."designation")));--> statement-breakpoint
ALTER TABLE "programme_enrolments" ADD CONSTRAINT "programme_enrolments_source_check" CHECK ("programme_enrolments"."source" IN ('manual', 'import', 'backfill', 'auto'));--> statement-breakpoint
ALTER TABLE "programme_staff" ADD CONSTRAINT "programme_staff_reviews_check" CHECK ("programme_staff"."reviews_submissions" = false OR "programme_staff"."staff_role" IN ('trainer', 'indigenous_trainer'));--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "programme_staff" WHERE "reviews_submissions") THEN
    RAISE EXCEPTION '0051: no programme role may review before an administrator says so';
  END IF;
  IF to_regclass('public.completion_rules') IS NULL OR to_regclass('public.completion_rule_items') IS NULL
     OR to_regclass('public.enrolment_completions') IS NULL OR to_regclass('public.enrolment_completions_live_uq') IS NULL THEN
    RAISE EXCEPTION '0051: the completion tables or their live unique index are missing';
  END IF;
END $$;
