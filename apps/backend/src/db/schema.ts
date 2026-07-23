import {
  bigserial,
  customType,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

const bytea = customType<{ data: Buffer; notNull: false; default: false }>({
  dataType() {
    return "bytea";
  },
});

export const machines = pgTable("machines", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  hostname: text("hostname").notNull(),
  pairedAt: timestamp("paired_at", { withTimezone: true }).notNull().defaultNow(),
});

export const workspaces = pgTable("workspaces", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  folder: text("path").notNull(),
  agentId: text("agent_id").notNull(),
  remoteHost: text("remote_host"),
  // set null (not cascade): unpairing a machine should degrade the workspace
  // to watch-only-from-nowhere, not delete it.
  homeMachineId: uuid("home_machine_id").references(() => machines.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const sessions = pgTable("sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  // no action (not set null): a session's provenance shouldn't silently
  // disappear if its machine is unpaired; deleting a machine with sessions
  // referencing it is a decision for whatever later flow adds machine
  // deletion, not an implicit cascade here.
  ownerMachineId: uuid("owner_machine_id").references(() => machines.id),
  controllerMachineId: uuid("controller_machine_id").references(() => machines.id),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  exitedAt: timestamp("exited_at", { withTimezone: true }),
  exitCode: integer("exit_code"),
  // Cleaned (ANSI-stripped), append-only transcript text, batched in from
  // ws/pty-ingest.ts via ws/searchTextBuffer.ts. A generated tsvector column
  // (`search_vector`) and its GIN index are added directly in the migration
  // SQL below — not modeled here, since application code only ever reads it
  // through the raw query in sessionSearch.ts, never via the query builder.
  searchText: text("search_text").notNull().default(""),
});

export const ptyEvents = pgTable(
  "pty_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    sessionId: uuid("session_id").notNull().references(() => sessions.id, { onDelete: "cascade" }),
    ts: timestamp("ts", { withTimezone: true }).notNull(),
    data: bytea("data").notNull(),
  },
  (table) => [index("pty_events_session_id_ts_idx").on(table.sessionId, table.ts)],
);

export const sessionStatusEvents = pgTable(
  "session_status_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    sessionId: uuid("session_id").notNull().references(() => sessions.id, { onDelete: "cascade" }),
    ts: timestamp("ts", { withTimezone: true }).notNull(),
    event: text("event").notNull(),
    toolName: text("tool_name"),
    toolTarget: text("tool_target"),
  },
  (table) => [index("session_status_events_session_id_ts_idx").on(table.sessionId, table.ts)],
);

export const preferences = pgTable("preferences", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const skills = pgTable("skills", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull().unique(),
  description: text("description").notNull(),
  contentHash: text("content_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const skillFiles = pgTable("skill_files", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  skillId: uuid("skill_id").notNull().references(() => skills.id, { onDelete: "cascade" }),
  relPath: text("rel_path").notNull(),
  content: bytea("content").notNull(),
  mode: integer("mode"),
});

// Ticketing-provider connections (GitLab, …). The token is a provider PAT held
// server-side only; it is never returned to clients (routes select explicit columns).
export const connections = pgTable("connections", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  provider: text("provider").notNull(),
  baseUrl: text("base_url").notNull(),
  token: text("token").notNull(),
  email: text("email"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
