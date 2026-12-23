SET LOCAL lock_timeout = '5s';--> statement-breakpoint
CREATE TABLE "app_devices" (
	"user_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"platform" varchar(8) NOT NULL,
	"app_version" varchar(32) NOT NULL,
	"push_token" varchar(255),
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "app_devices_pk" PRIMARY KEY("user_id","device_id"),
	CONSTRAINT "app_devices_platform_check" CHECK ("app_devices"."platform" IN ('android', 'ios')),
	CONSTRAINT "app_devices_revoked_check" CHECK ("app_devices"."revoked_at" IS NULL OR "app_devices"."push_token" IS NULL)
);
--> statement-breakpoint
CREATE TABLE "sync_mutations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"enrolment_id" uuid NOT NULL,
	"record_id" uuid NOT NULL,
	"kind" varchar(12) NOT NULL,
	"digest" varchar(3) NOT NULL,
	"result" varchar(8) NOT NULL,
	"error" varchar(32),
	"attempt" integer,
	"revision" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sync_mutations_kind_check" CHECK ("sync_mutations"."kind" IN ('answers', 'parts', 'resume', 'note', 'noteDelete', 'copyResolve', 'finish', 'submit')),
	CONSTRAINT "sync_mutations_result_check" CHECK ("sync_mutations"."result" IN ('accepted', 'conflict', 'refused') AND ("sync_mutations"."result" = 'accepted') = ("sync_mutations"."error" IS NULL)),
	CONSTRAINT "sync_mutations_error_check" CHECK ("sync_mutations"."error" ~ '^[a-z_]+$')
);
--> statement-breakpoint
ALTER TABLE "files" DROP CONSTRAINT "files_kind_check";--> statement-breakpoint
ALTER TABLE "learning_media" ADD COLUMN "offline_file_id" uuid;--> statement-breakpoint
ALTER TABLE "app_devices" ADD CONSTRAINT "app_devices_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_mutations" ADD CONSTRAINT "sync_mutations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "app_devices_push_token_uq" ON "app_devices" USING btree ("push_token");--> statement-breakpoint
CREATE INDEX "sync_mutations_user_idx" ON "sync_mutations" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "sync_mutations_created_idx" ON "sync_mutations" USING btree ("created_at");--> statement-breakpoint
ALTER TABLE "learning_media" ADD CONSTRAINT "learning_media_offline_file_id_files_id_fk" FOREIGN KEY ("offline_file_id") REFERENCES "public"."files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_media" ADD CONSTRAINT "learning_media_offline_file_id_unique" UNIQUE("offline_file_id");--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_kind_check" CHECK ("files"."kind" IN ('video_original','hls_master','hls_segment','poster','pdf','attachment','video_offline'));--> statement-breakpoint
ALTER TABLE "learning_media" ADD CONSTRAINT "learning_media_offline_file_check" CHECK ("learning_media"."offline_file_id" IS NULL OR ("learning_media"."kind" = 'video' AND "learning_media"."rights_status" <> 'withdrawn'));