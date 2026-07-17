ALTER TABLE "sessions" ADD COLUMN "search_text" text DEFAULT '' NOT NULL;
ALTER TABLE "sessions" ADD COLUMN "search_vector" tsvector GENERATED ALWAYS AS (to_tsvector('simple', "search_text")) STORED;
CREATE INDEX "sessions_search_vector_idx" ON "sessions" USING gin ("search_vector");