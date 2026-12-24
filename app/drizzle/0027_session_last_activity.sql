ALTER TABLE "session" ADD COLUMN "last_activity_at" timestamp DEFAULT now() NOT NULL;--> statement-breakpoint
-- Sessions opened before: their last activity is the last time they were written.
UPDATE "session" SET "last_activity_at" = "updated_at";
