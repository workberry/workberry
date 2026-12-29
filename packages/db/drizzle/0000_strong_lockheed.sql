CREATE TABLE "calendar_days" (
	"team_id" text NOT NULL,
	"date" date NOT NULL,
	"kind" text NOT NULL,
	"note" text,
	CONSTRAINT "calendar_days_team_id_date_pk" PRIMARY KEY("team_id","date")
);
--> statement-breakpoint
CREATE TABLE "issues" (
	"id" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"summary" text NOT NULL,
	"type" text,
	"type_icon_url" text,
	"status" text,
	"status_category" text,
	"assignee_account_id" text,
	"assignee_display_name" text,
	"priority" text,
	"sprint_id" integer,
	"parent_key" text,
	"time_spent_seconds" integer,
	"description" jsonb,
	"jira_updated_at" timestamp with time zone,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "issues_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "jira_connections" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"cloud_id" text,
	"site_url" text NOT NULL,
	"auth_type" text NOT NULL,
	"access_token_enc" text,
	"refresh_token_enc" text,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "member_day_overrides" (
	"team_id" text NOT NULL,
	"user_id" text NOT NULL,
	"date" date NOT NULL,
	"capacity_minutes" integer NOT NULL,
	"reason" text,
	CONSTRAINT "member_day_overrides_team_id_user_id_date_pk" PRIMARY KEY("team_id","user_id","date")
);
--> statement-breakpoint
CREATE TABLE "sprints" (
	"id" integer PRIMARY KEY NOT NULL,
	"board_id" integer,
	"name" text NOT NULL,
	"state" text NOT NULL,
	"goal" text,
	"start_at" timestamp with time zone,
	"end_at" timestamp with time zone,
	"complete_at" timestamp with time zone,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sync_runs" (
	"id" serial PRIMARY KEY NOT NULL,
	"team_id" text,
	"kind" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"status" text DEFAULT 'running' NOT NULL,
	"issues" integer,
	"worklogs" integer,
	"requests" integer,
	"watermark_ms" bigint,
	"error" text
);
--> statement-breakpoint
CREATE TABLE "team_members" (
	"team_id" text NOT NULL,
	"user_id" text NOT NULL,
	"role" text DEFAULT 'developer' NOT NULL,
	CONSTRAINT "team_members_team_id_user_id_pk" PRIMARY KEY("team_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "teams" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"project_key" text,
	"board_id" integer,
	"time_zone" text DEFAULT 'Asia/Kolkata' NOT NULL,
	"daily_target_minutes" integer DEFAULT 360 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" text PRIMARY KEY NOT NULL,
	"display_name" text NOT NULL,
	"email_address" text,
	"avatar_url" text,
	"time_zone" text,
	"daily_target_minutes" integer,
	"active" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "worklogs" (
	"id" text PRIMARY KEY NOT NULL,
	"issue_id" text NOT NULL,
	"issue_key" text NOT NULL,
	"author_account_id" text NOT NULL,
	"author_display_name" text,
	"started_at" timestamp with time zone NOT NULL,
	"started_offset" text,
	"time_spent_seconds" integer NOT NULL,
	"comment" jsonb,
	"comment_text" text,
	"jira_created_at" timestamp with time zone,
	"jira_updated_at" timestamp with time zone,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "write_audit" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"action" text NOT NULL,
	"issue_key" text,
	"request" jsonb,
	"response_status" integer,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "calendar_days" ADD CONSTRAINT "calendar_days_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jira_connections" ADD CONSTRAINT "jira_connections_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_day_overrides" ADD CONSTRAINT "member_day_overrides_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_day_overrides" ADD CONSTRAINT "member_day_overrides_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "issues_sprint_status_idx" ON "issues" USING btree ("sprint_id","status");--> statement-breakpoint
CREATE INDEX "issues_assignee_idx" ON "issues" USING btree ("assignee_account_id");--> statement-breakpoint
CREATE INDEX "worklogs_author_started_idx" ON "worklogs" USING btree ("author_account_id","started_at");--> statement-breakpoint
CREATE INDEX "worklogs_issue_idx" ON "worklogs" USING btree ("issue_id");--> statement-breakpoint
CREATE INDEX "worklogs_started_idx" ON "worklogs" USING btree ("started_at");