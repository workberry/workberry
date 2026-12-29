ALTER TABLE "team_members" ADD COLUMN "in_core" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "team_members" ADD COLUMN "daily_target_minutes" integer;--> statement-breakpoint
UPDATE "team_members" SET "in_core" = true WHERE "core_role" IS NOT NULL;--> statement-breakpoint
UPDATE "team_members" SET "daily_target_minutes" = "users"."daily_target_minutes" FROM "users" WHERE "users"."id" = "team_members"."user_id" AND "users"."daily_target_minutes" IS NOT NULL;
