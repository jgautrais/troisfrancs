CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
-- unaccent() is only STABLE (it reads its dictionary at run time): an index needs an immutable wrapper, and the
-- search must call this same function to use the index.
CREATE FUNCTION "unaccent_immutable"(text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT AS $$ SELECT public.unaccent('public.unaccent'::regdictionary, $1) $$;--> statement-breakpoint
DROP INDEX "operation_account_order";--> statement-breakpoint
CREATE INDEX "operation_account_amount" ON "operation" USING btree ("account_id","amount","created_at","id");--> statement-breakpoint
CREATE INDEX "operation_account_description" ON "operation" USING btree ("account_id","description","created_at","id");--> statement-breakpoint
CREATE INDEX "operation_description_trgm" ON "operation" USING gin (unaccent_immutable("description") gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "operation_account_order" ON "operation" USING btree ("account_id","date","created_at","id","amount");