CREATE TABLE "calendar_feeds" (
	"id" serial PRIMARY KEY NOT NULL,
	"team_id" text NOT NULL,
	"user_id" text,
	"url_enc" text NOT NULL,
	"host" text NOT NULL,
	"error" text,
	"checked_at" timestamp with time zone,
	"ok_at" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "calendar_feeds_owner" UNIQUE NULLS NOT DISTINCT("team_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "calendar_days" DROP CONSTRAINT "calendar_days_team_id_date_pk";--> statement-breakpoint
ALTER TABLE "member_day_overrides" DROP CONSTRAINT "member_day_overrides_team_id_user_id_date_pk";--> statement-breakpoint
ALTER TABLE "calendar_days" ADD COLUMN "source" text DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE "member_day_overrides" ADD COLUMN "source" text DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE "calendar_days" ADD CONSTRAINT "calendar_days_team_id_date_source_pk" PRIMARY KEY("team_id","date","source");--> statement-breakpoint
ALTER TABLE "member_day_overrides" ADD CONSTRAINT "member_day_overrides_team_id_user_id_date_source_pk" PRIMARY KEY("team_id","user_id","date","source");--> statement-breakpoint
ALTER TABLE "calendar_feeds" ADD CONSTRAINT "calendar_feeds_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_feeds" ADD CONSTRAINT "calendar_feeds_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;