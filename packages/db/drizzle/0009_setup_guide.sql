ALTER TABLE "team_members" ADD COLUMN "onboarded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN "time_clock_url" text;--> statement-breakpoint
-- Whoever is here already has set Workberry up without the guide.
UPDATE "team_members" SET "onboarded_at" = now();