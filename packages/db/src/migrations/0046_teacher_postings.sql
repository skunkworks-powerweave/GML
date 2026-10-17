-- spec 172 R3 (RT-01): teacher posting history (years only, BD-2) and school
-- management type (TP-07). Additive. The triggers that keep teachers.school_id
-- and the open posting in step, the overlap rule and the backfill are in
-- _post/018 (triggers live in _post by precedent; drizzle snapshots do not
-- cover them).
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
CREATE TABLE "teacher_postings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"teacher_id" uuid NOT NULL,
	"school_id" uuid NOT NULL,
	"start_year" smallint,
	"end_year" smallint,
	"source" varchar(16) DEFAULT 'admin' NOT NULL,
	"notes" varchar(240),
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "teacher_postings_years_check" CHECK (("teacher_postings"."start_year" IS NULL OR "teacher_postings"."start_year" BETWEEN 1950 AND 2100) AND ("teacher_postings"."end_year" IS NULL OR "teacher_postings"."end_year" BETWEEN 1950 AND 2100) AND ("teacher_postings"."start_year" IS NULL OR "teacher_postings"."end_year" IS NULL OR "teacher_postings"."end_year" >= "teacher_postings"."start_year")),
	CONSTRAINT "teacher_postings_source_check" CHECK ("teacher_postings"."source" IN ('backfill', 'auto', 'transfer', 'admin'))
);
--> statement-breakpoint
ALTER TABLE "schools" ADD COLUMN "management" varchar(16);--> statement-breakpoint
ALTER TABLE "teacher_postings" ADD CONSTRAINT "teacher_postings_teacher_id_teachers_id_fk" FOREIGN KEY ("teacher_id") REFERENCES "public"."teachers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_postings" ADD CONSTRAINT "teacher_postings_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_postings" ADD CONSTRAINT "teacher_postings_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "teacher_postings_teacher_idx" ON "teacher_postings" USING btree ("teacher_id");--> statement-breakpoint
CREATE INDEX "teacher_postings_school_idx" ON "teacher_postings" USING btree ("school_id");--> statement-breakpoint
CREATE UNIQUE INDEX "teacher_postings_one_open_uq" ON "teacher_postings" USING btree ("teacher_id") WHERE "teacher_postings"."end_year" IS NULL;--> statement-breakpoint
ALTER TABLE "schools" ADD CONSTRAINT "schools_management_check" CHECK ("schools"."management" IS NULL OR "schools"."management" IN ('government', 'private'));