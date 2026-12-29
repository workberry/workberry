ALTER TABLE "issues" ADD COLUMN "hierarchy_level" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "issues" ADD COLUMN "story_points" real;--> statement-breakpoint
ALTER TABLE "issues" ADD COLUMN "original_estimate_seconds" integer;--> statement-breakpoint
ALTER TABLE "issues" ADD COLUMN "start_date" date;--> statement-breakpoint
ALTER TABLE "issues" ADD COLUMN "due_date" date;--> statement-breakpoint
ALTER TABLE "issues" ADD COLUMN "done_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "member_day_overrides" ADD COLUMN "kind" text DEFAULT 'leave' NOT NULL;--> statement-breakpoint
ALTER TABLE "sprints" ADD COLUMN "planned_start" date;--> statement-breakpoint
ALTER TABLE "sprints" ADD COLUMN "planned_end" date;--> statement-breakpoint
ALTER TABLE "team_members" ADD COLUMN "core_role" text;--> statement-breakpoint
ALTER TABLE "team_members" ADD COLUMN "color" text;