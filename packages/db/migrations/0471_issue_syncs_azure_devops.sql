CREATE TABLE "issue_syncs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"ado_project" text NOT NULL,
	"area_path" text,
	"iterations" text DEFAULT 'current_next' NOT NULL,
	"types" text[] DEFAULT '{"User Story",Bug}'::text[] NOT NULL,
	"channel_id" uuid,
	"active" boolean DEFAULT true NOT NULL,
	"last_synced_at" timestamp with time zone,
	"last_error" text,
	"created_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "issues" ADD COLUMN "external_kind" text;--> statement-breakpoint
ALTER TABLE "issues" ADD COLUMN "external_id" text;--> statement-breakpoint
ALTER TABLE "issues" ADD COLUMN "external_url" text;--> statement-breakpoint
ALTER TABLE "issues" ADD COLUMN "external_rev" integer;--> statement-breakpoint
ALTER TABLE "issues" ADD COLUMN "external_state" text;--> statement-breakpoint
ALTER TABLE "issues" ADD COLUMN "external_sync_id" uuid;--> statement-breakpoint
ALTER TABLE "issue_syncs" ADD CONSTRAINT "issue_syncs_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_syncs" ADD CONSTRAINT "issue_syncs_project_id_issue_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."issue_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_syncs" ADD CONSTRAINT "issue_syncs_connection_id_connector_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."connector_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_syncs" ADD CONSTRAINT "issue_syncs_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_syncs" ADD CONSTRAINT "issue_syncs_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "issue_syncs_scope" ON "issue_syncs" USING btree ("org_id","connection_id","ado_project",coalesce("area_path", ''));--> statement-breakpoint
CREATE INDEX "issue_syncs_connection_id_index" ON "issue_syncs" USING btree ("connection_id");--> statement-breakpoint
ALTER TABLE "issues" ADD CONSTRAINT "issues_external_sync_id_issue_syncs_id_fk" FOREIGN KEY ("external_sync_id") REFERENCES "public"."issue_syncs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "issues_external" ON "issues" USING btree ("org_id","external_kind","external_id") WHERE "issues"."external_id" is not null;--> statement-breakpoint
CREATE INDEX "issues_external_sync_id_index" ON "issues" USING btree ("external_sync_id");