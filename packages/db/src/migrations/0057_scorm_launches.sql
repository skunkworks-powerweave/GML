-- A SCORM module opened from the phone app (WP 7.5): a one-time ticket, then the cookie of the browser window,
-- both kept as hashes. specs/174-ascend-workbook/contracts/remove-0057.sql takes it out again.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
CREATE TABLE "scorm_launches" (
	"ticket_hash" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"auth_session_id" uuid NOT NULL,
	"package_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"opened_at" timestamp with time zone,
	"session_hash" text,
	"session_expires_at" timestamp with time zone,
	CONSTRAINT "scorm_launches_session_hash_unique" UNIQUE("session_hash"),
	CONSTRAINT "scorm_launches_ticket_hash_check" CHECK ("scorm_launches"."ticket_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "scorm_launches_session_hash_check" CHECK ("scorm_launches"."session_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "scorm_launches_opened_check" CHECK (num_nonnulls("scorm_launches"."opened_at", "scorm_launches"."session_hash", "scorm_launches"."session_expires_at") IN (0, 3))
);
--> statement-breakpoint
ALTER TABLE "scorm_launches" ADD CONSTRAINT "scorm_launches_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scorm_launches" ADD CONSTRAINT "scorm_launches_package_id_scorm_packages_id_fk" FOREIGN KEY ("package_id") REFERENCES "public"."scorm_packages"("id") ON DELETE cascade ON UPDATE no action;