DROP INDEX "operation_description_trgm";--> statement-breakpoint
ALTER TABLE "operation" ADD COLUMN "description_search" text GENERATED ALWAYS AS (lower(unaccent_immutable(description))) STORED;--> statement-breakpoint
CREATE INDEX "operation_description_trgm" ON "operation" USING gin ("description_search" gin_trgm_ops);