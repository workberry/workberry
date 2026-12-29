CREATE TABLE "meeting_calendars" (
	"user_id" text PRIMARY KEY NOT NULL,
	"source" text NOT NULL,
	"url_enc" text,
	"host" text,
	"as_of" timestamp with time zone NOT NULL,
	"error" text,
	"logging" boolean DEFAULT false NOT NULL,
	"remind_days" integer DEFAULT 7,
	"from_date" date NOT NULL,
	"to_date" date NOT NULL,
	"left_out" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "meeting_marks" (
	"user_id" text NOT NULL,
	"series" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"counted" boolean,
	"issue_key" text,
	"worklog_id" text,
	CONSTRAINT "meeting_marks_user_id_series_starts_at_pk" PRIMARY KEY("user_id","series","starts_at")
);
--> statement-breakpoint
CREATE TABLE "meeting_rules" (
	"user_id" text NOT NULL,
	"series" text NOT NULL,
	"title" text NOT NULL,
	"issue_key" text,
	"never" boolean DEFAULT false NOT NULL,
	CONSTRAINT "meeting_rules_user_id_series_pk" PRIMARY KEY("user_id","series")
);
--> statement-breakpoint
CREATE TABLE "meetings" (
	"user_id" text NOT NULL,
	"series" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"title" text NOT NULL,
	"answer" text NOT NULL,
	"join_url" text,
	"repeats" boolean NOT NULL,
	"confidential" boolean DEFAULT false NOT NULL,
	CONSTRAINT "meetings_user_id_series_starts_at_pk" PRIMARY KEY("user_id","series","starts_at")
);
--> statement-breakpoint
ALTER TABLE "meeting_calendars" ADD CONSTRAINT "meeting_calendars_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_marks" ADD CONSTRAINT "meeting_marks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_rules" ADD CONSTRAINT "meeting_rules_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;