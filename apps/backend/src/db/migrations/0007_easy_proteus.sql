CREATE TABLE "session_status_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"session_id" uuid NOT NULL,
	"ts" timestamp with time zone NOT NULL,
	"event" text NOT NULL,
	"tool_name" text,
	"tool_target" text
);
--> statement-breakpoint
ALTER TABLE "session_status_events" ADD CONSTRAINT "session_status_events_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "session_status_events_session_id_ts_idx" ON "session_status_events" USING btree ("session_id","ts");