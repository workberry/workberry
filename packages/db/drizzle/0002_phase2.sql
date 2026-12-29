CREATE TABLE "assignee_history" (
	"id" serial PRIMARY KEY NOT NULL,
	"issue_id" text NOT NULL,
	"account_id" text NOT NULL,
	"display_name" text,
	"from_at" timestamp with time zone NOT NULL,
	"to_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "confluence_pages" (
	"id" serial PRIMARY KEY NOT NULL,
	"team_id" text NOT NULL,
	"kind" text NOT NULL,
	"sprint_id" integer,
	"page_id" text NOT NULL,
	"title" text NOT NULL,
	"url" text NOT NULL,
	"version" integer NOT NULL,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reminders" (
	"user_id" text PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"time" text DEFAULT '17:30' NOT NULL,
	"in_app" boolean DEFAULT true NOT NULL,
	"slack_webhook_url" text,
	"last_sent_on" date,
	"last_acknowledged_on" date,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workflow_edges" (
	"project_key" text NOT NULL,
	"issue_type" text NOT NULL,
	"from_status" text NOT NULL,
	"to_status" text NOT NULL,
	"transition_id" text NOT NULL,
	"transition_name" text NOT NULL,
	"learned_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workflow_edges_project_key_issue_type_from_status_to_status_pk" PRIMARY KEY("project_key","issue_type","from_status","to_status")
);
--> statement-breakpoint
ALTER TABLE "issues" ADD COLUMN "history_synced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN "confluence_space_id" text;--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN "confluence_space_key" text;--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN "confluence_space_name" text;--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN "confluence_parent_page_id" text;--> statement-breakpoint
ALTER TABLE "confluence_pages" ADD CONSTRAINT "confluence_pages_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reminders" ADD CONSTRAINT "reminders_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assignee_history_account_idx" ON "assignee_history" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "assignee_history_issue_idx" ON "assignee_history" USING btree ("issue_id");--> statement-breakpoint
CREATE UNIQUE INDEX "confluence_pages_team_kind_sprint_idx" ON "confluence_pages" USING btree ("team_id","kind","sprint_id");