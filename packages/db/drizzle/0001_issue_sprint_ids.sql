ALTER TABLE "issues" ADD COLUMN "sprint_ids" integer[] DEFAULT '{}'::integer[] NOT NULL;--> statement-breakpoint
CREATE INDEX "issues_sprint_ids_idx" ON "issues" USING gin ("sprint_ids");