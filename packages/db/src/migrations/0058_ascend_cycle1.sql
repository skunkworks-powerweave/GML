-- ASCEND cycle 1 (spec 175): the username and photo of a participant, one-time codes for choosing a password, and staff
-- reviews that are not approvals. Only additions: the version before this one keeps running on it.
-- specs/175-ascend-cycle1/contracts/remove-0058.sql takes it out again.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
CREATE TABLE "ascend_sign_in_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"participant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"purpose" varchar(8) NOT NULL,
	"code_hash" varchar(200) NOT NULL,
	"issued_by_user_id" uuid,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"reserved_at" timestamp with time zone,
	"reservation_id" uuid,
	"used_at" timestamp with time zone,
	"uncertain_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"cancelled_by_user_id" uuid,
	CONSTRAINT "ascend_sign_in_codes_purpose_check" CHECK ("ascend_sign_in_codes"."purpose" IN ('first', 'renewal')),
	CONSTRAINT "ascend_sign_in_codes_time_check" CHECK ("ascend_sign_in_codes"."expires_at" > "ascend_sign_in_codes"."issued_at"),
	CONSTRAINT "ascend_sign_in_codes_reserved_check" CHECK (("ascend_sign_in_codes"."reserved_at" IS NULL) = ("ascend_sign_in_codes"."reservation_id" IS NULL)),
	CONSTRAINT "ascend_sign_in_codes_end_check" CHECK (num_nonnulls("ascend_sign_in_codes"."used_at", "ascend_sign_in_codes"."uncertain_at", "ascend_sign_in_codes"."cancelled_at") <= 1 AND ("ascend_sign_in_codes"."reserved_at" IS NOT NULL OR num_nonnulls("ascend_sign_in_codes"."used_at", "ascend_sign_in_codes"."uncertain_at") = 0) AND ("ascend_sign_in_codes"."reserved_at" IS NULL OR "ascend_sign_in_codes"."cancelled_at" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "workbook_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"programme_id" uuid NOT NULL,
	"enrolment_id" uuid NOT NULL,
	"activity_id" uuid NOT NULL,
	"kind" varchar(12) NOT NULL,
	"submission_id" uuid,
	"comment" varchar(2000),
	"reviewer_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workbook_reviews_submission_uq" UNIQUE("submission_id"),
	CONSTRAINT "workbook_reviews_kind_check" CHECK (CASE "workbook_reviews"."kind" WHEN 'reviewed' THEN "workbook_reviews"."submission_id" IS NOT NULL WHEN 'acknowledged' THEN "workbook_reviews"."submission_id" IS NULL AND "workbook_reviews"."comment" IS NULL ELSE false END),
	CONSTRAINT "workbook_reviews_comment_check" CHECK ("workbook_reviews"."comment" <> '' AND "workbook_reviews"."comment" = btrim("workbook_reviews"."comment"))
);
--> statement-breakpoint
ALTER TABLE "ascend_participants" ADD COLUMN "access_id" varchar(20);--> statement-breakpoint
ALTER TABLE "ascend_participants" ADD COLUMN "photo_file_id" uuid;--> statement-breakpoint
ALTER TABLE "ascend_sign_in_codes" ADD CONSTRAINT "ascend_sign_in_codes_participant_id_ascend_participants_id_fk" FOREIGN KEY ("participant_id") REFERENCES "public"."ascend_participants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ascend_sign_in_codes" ADD CONSTRAINT "ascend_sign_in_codes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ascend_sign_in_codes" ADD CONSTRAINT "ascend_sign_in_codes_issued_by_user_id_users_id_fk" FOREIGN KEY ("issued_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ascend_sign_in_codes" ADD CONSTRAINT "ascend_sign_in_codes_cancelled_by_user_id_users_id_fk" FOREIGN KEY ("cancelled_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workbook_reviews" ADD CONSTRAINT "workbook_reviews_submission_id_assignment_submissions_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."assignment_submissions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workbook_reviews" ADD CONSTRAINT "workbook_reviews_reviewer_user_id_users_id_fk" FOREIGN KEY ("reviewer_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workbook_reviews" ADD CONSTRAINT "workbook_reviews_enrolment_fk" FOREIGN KEY ("enrolment_id","programme_id") REFERENCES "public"."programme_enrolments"("id","programme_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workbook_reviews" ADD CONSTRAINT "workbook_reviews_activity_fk" FOREIGN KEY ("activity_id","programme_id") REFERENCES "public"."workbook_activities"("id","programme_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ascend_sign_in_codes_living_uq" ON "ascend_sign_in_codes" USING btree ("participant_id") WHERE "ascend_sign_in_codes"."used_at" IS NULL AND "ascend_sign_in_codes"."uncertain_at" IS NULL AND "ascend_sign_in_codes"."cancelled_at" IS NULL;--> statement-breakpoint
CREATE INDEX "ascend_sign_in_codes_user_idx" ON "ascend_sign_in_codes" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "workbook_reviews_acknowledged_uq" ON "workbook_reviews" USING btree ("enrolment_id","activity_id") WHERE "workbook_reviews"."kind" = 'acknowledged';--> statement-breakpoint
CREATE INDEX "workbook_reviews_enrolment_idx" ON "workbook_reviews" USING btree ("enrolment_id");--> statement-breakpoint
ALTER TABLE "ascend_participants" ADD CONSTRAINT "ascend_participants_photo_file_id_files_id_fk" FOREIGN KEY ("photo_file_id") REFERENCES "public"."files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ascend_participants" ADD CONSTRAINT "ascend_participants_access_id_uq" UNIQUE("access_id");--> statement-breakpoint
ALTER TABLE "ascend_participants" ADD CONSTRAINT "ascend_participants_photo_uq" UNIQUE("photo_file_id");--> statement-breakpoint
ALTER TABLE "ascend_participants" ADD CONSTRAINT "ascend_participants_access_id_check" CHECK ("ascend_participants"."access_id" ~ '^[a-z]{3,10}-[0-9]{3}$');