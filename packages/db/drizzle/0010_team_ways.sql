ALTER TABLE "teams" ADD COLUMN "weekend_days" integer[] DEFAULT '{0,6}'::integer[] NOT NULL;--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN "minutes_per_point" integer DEFAULT 60 NOT NULL;--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN "start_status" text;--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN "uses_sprints" boolean DEFAULT true NOT NULL;