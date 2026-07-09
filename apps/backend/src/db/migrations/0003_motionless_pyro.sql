CREATE TABLE "machines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"hostname" text NOT NULL,
	"paired_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "owner_machine_id" uuid;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "controller_machine_id" uuid;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "home_machine_id" uuid;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_owner_machine_id_machines_id_fk" FOREIGN KEY ("owner_machine_id") REFERENCES "public"."machines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_controller_machine_id_machines_id_fk" FOREIGN KEY ("controller_machine_id") REFERENCES "public"."machines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_home_machine_id_machines_id_fk" FOREIGN KEY ("home_machine_id") REFERENCES "public"."machines"("id") ON DELETE set null ON UPDATE no action;