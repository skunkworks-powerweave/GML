SET LOCAL lock_timeout = '5s';--> statement-breakpoint
CREATE TABLE "ascend_consent_submissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"consent_document_id" uuid NOT NULL,
	"participant_id" uuid NOT NULL,
	"instrument_id" uuid NOT NULL,
	"part_a" jsonb,
	"acknowledgements" jsonb,
	"signer_name" varchar(160),
	"place" varchar(160),
	"signed_on" date NOT NULL,
	"method" varchar(32) DEFAULT 'typed_acknowledgement' NOT NULL,
	"submitted_by_user_id" uuid,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"redacted_at" timestamp with time zone,
	CONSTRAINT "ascend_consent_submissions_consent_document_id_unique" UNIQUE("consent_document_id"),
	CONSTRAINT "ascend_consent_submissions_method_check" CHECK ("ascend_consent_submissions"."method" IN ('typed_acknowledgement')),
	CONSTRAINT "ascend_consent_submissions_payload_check" CHECK ("ascend_consent_submissions"."redacted_at" IS NOT NULL OR ("ascend_consent_submissions"."part_a" IS NOT NULL AND "ascend_consent_submissions"."acknowledgements" IS NOT NULL AND "ascend_consent_submissions"."signer_name" IS NOT NULL AND "ascend_consent_submissions"."place" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "ascend_survey_answers" (
	"response_id" uuid NOT NULL,
	"question_id" varchar(4) NOT NULL,
	"value" smallint NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ascend_survey_answers_pk" PRIMARY KEY("response_id","question_id"),
	CONSTRAINT "ascend_survey_answers_question_check" CHECK ("ascend_survey_answers"."question_id" ~ '^Q([1-9]|1[0-5])$'),
	CONSTRAINT "ascend_survey_answers_value_check" CHECK ("ascend_survey_answers"."value" BETWEEN 1 AND 5)
);
--> statement-breakpoint
CREATE TABLE "ascend_survey_responses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"programme_id" uuid NOT NULL,
	"enrolment_id" uuid NOT NULL,
	"kind" varchar(12) NOT NULL,
	"instrument_id" uuid NOT NULL,
	"status" varchar(12) DEFAULT 'draft' NOT NULL,
	"submitted_at" timestamp with time zone,
	"submitted_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ascend_survey_responses_programme_check" CHECK ("ascend_survey_responses"."programme_id" = '00000000-0000-0000-0000-000000000102'),
	CONSTRAINT "ascend_survey_responses_kind_check" CHECK ("ascend_survey_responses"."kind" IN ('baseline', 'endline')),
	CONSTRAINT "ascend_survey_responses_status_check" CHECK ("ascend_survey_responses"."status" IN ('draft', 'submitted')),
	CONSTRAINT "ascend_survey_responses_submitted_check" CHECK (("ascend_survey_responses"."status" = 'submitted') = ("ascend_survey_responses"."submitted_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "ascend_survey_windows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"programme_id" uuid NOT NULL,
	"cohort_id" uuid NOT NULL,
	"kind" varchar(12) NOT NULL,
	"status" varchar(8) DEFAULT 'closed' NOT NULL,
	"opens_at" timestamp with time zone,
	"closes_at" timestamp with time zone,
	"requires_consent" varchar(8) DEFAULT 'received' NOT NULL,
	"updated_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ascend_survey_windows_programme_check" CHECK ("ascend_survey_windows"."programme_id" = '00000000-0000-0000-0000-000000000102'),
	CONSTRAINT "ascend_survey_windows_kind_check" CHECK ("ascend_survey_windows"."kind" IN ('baseline', 'endline')),
	CONSTRAINT "ascend_survey_windows_status_check" CHECK ("ascend_survey_windows"."status" IN ('open', 'closed')),
	CONSTRAINT "ascend_survey_windows_consent_check" CHECK ("ascend_survey_windows"."requires_consent" IN ('received', 'verified')),
	CONSTRAINT "ascend_survey_windows_dates_check" CHECK ("ascend_survey_windows"."opens_at" IS NULL OR "ascend_survey_windows"."closes_at" IS NULL OR "ascend_survey_windows"."closes_at" > "ascend_survey_windows"."opens_at")
);
--> statement-breakpoint
CREATE TABLE "mel_instruments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" varchar(16) NOT NULL,
	"version" varchar(48) NOT NULL,
	"content_sha256" varchar(64) NOT NULL,
	"content" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mel_instruments_kind_version_uq" UNIQUE("kind","version"),
	CONSTRAINT "mel_instruments_kind_check" CHECK ("mel_instruments"."kind" IN ('consent', 'questionnaire')),
	CONSTRAINT "mel_instruments_sha_check" CHECK ("mel_instruments"."content_sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "consent_documents" ALTER COLUMN "file_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "consent_documents" ADD COLUMN "source" varchar(16) DEFAULT 'upload' NOT NULL;--> statement-breakpoint
ALTER TABLE "ascend_consent_submissions" ADD CONSTRAINT "ascend_consent_submissions_consent_document_id_consent_documents_id_fk" FOREIGN KEY ("consent_document_id") REFERENCES "public"."consent_documents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ascend_consent_submissions" ADD CONSTRAINT "ascend_consent_submissions_participant_id_ascend_participants_id_fk" FOREIGN KEY ("participant_id") REFERENCES "public"."ascend_participants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ascend_consent_submissions" ADD CONSTRAINT "ascend_consent_submissions_instrument_id_mel_instruments_id_fk" FOREIGN KEY ("instrument_id") REFERENCES "public"."mel_instruments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ascend_consent_submissions" ADD CONSTRAINT "ascend_consent_submissions_submitted_by_user_id_users_id_fk" FOREIGN KEY ("submitted_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ascend_survey_answers" ADD CONSTRAINT "ascend_survey_answers_response_id_ascend_survey_responses_id_fk" FOREIGN KEY ("response_id") REFERENCES "public"."ascend_survey_responses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ascend_survey_responses" ADD CONSTRAINT "ascend_survey_responses_instrument_id_mel_instruments_id_fk" FOREIGN KEY ("instrument_id") REFERENCES "public"."mel_instruments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ascend_survey_responses" ADD CONSTRAINT "ascend_survey_responses_submitted_by_user_id_users_id_fk" FOREIGN KEY ("submitted_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ascend_survey_responses" ADD CONSTRAINT "ascend_survey_responses_enrolment_fk" FOREIGN KEY ("enrolment_id","programme_id") REFERENCES "public"."programme_enrolments"("id","programme_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ascend_survey_windows" ADD CONSTRAINT "ascend_survey_windows_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ascend_survey_windows" ADD CONSTRAINT "ascend_survey_windows_cohort_fk" FOREIGN KEY ("cohort_id","programme_id") REFERENCES "public"."cohorts"("id","programme_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ascend_consent_submissions_participant_idx" ON "ascend_consent_submissions" USING btree ("participant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ascend_survey_responses_enrolment_kind_uq" ON "ascend_survey_responses" USING btree ("enrolment_id","kind");--> statement-breakpoint
CREATE INDEX "ascend_survey_responses_kind_status_idx" ON "ascend_survey_responses" USING btree ("kind","status");--> statement-breakpoint
CREATE UNIQUE INDEX "ascend_survey_windows_cohort_kind_uq" ON "ascend_survey_windows" USING btree ("cohort_id","kind");--> statement-breakpoint
ALTER TABLE "consent_documents" ADD CONSTRAINT "consent_documents_source_check" CHECK ("consent_documents"."source" IN ('upload', 'digital'));--> statement-breakpoint
ALTER TABLE "consent_documents" ADD CONSTRAINT "consent_documents_file_check" CHECK (("consent_documents"."source" = 'upload') = ("consent_documents"."file_id" IS NOT NULL));