ALTER TABLE "payee" ADD COLUMN "default_category_id" text;--> statement-breakpoint
ALTER TABLE "payee" ADD COLUMN "default_subcategory_id" text;--> statement-breakpoint
-- Hand-edited: the two foreign keys below are NO ACTION and DEFERRABLE INITIALLY DEFERRED, and a BEFORE DELETE trigger of
-- the category and of the subcategory (at the end of this file) clears the reference, as 0021 does for "schedule": an
-- ON DELETE SET NULL would also fire when a workspace is deleted, and break its deletion.
ALTER TABLE "payee" ADD CONSTRAINT "payee_default_category_id_category_id_fk" FOREIGN KEY ("default_category_id") REFERENCES "public"."category"("id") ON DELETE no action ON UPDATE no action DEFERRABLE INITIALLY DEFERRED;--> statement-breakpoint
ALTER TABLE "payee" ADD CONSTRAINT "payee_default_category_subcategory_fk" FOREIGN KEY ("default_category_id","default_subcategory_id") REFERENCES "public"."subcategory"("category_id","id") ON DELETE no action ON UPDATE no action DEFERRABLE INITIALLY DEFERRED;--> statement-breakpoint
CREATE INDEX "payee_default_category" ON "payee" USING btree ("default_category_id");--> statement-breakpoint
CREATE INDEX "payee_default_subcategory" ON "payee" USING btree ("default_subcategory_id");--> statement-breakpoint
ALTER TABLE "payee" ADD CONSTRAINT "payee_default_subcategory_needs_category" CHECK ("payee"."default_subcategory_id" is null or "payee"."default_category_id" is not null);--> statement-breakpoint
-- Nothing is cleared when the parent goes because its workspace was deleted: the payees go in the same transaction.
-- A category: both columns together (a lone category id would meet "payee_default_subcategory_needs_category").
CREATE FUNCTION "category_detach_payees"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "workspace" WHERE "id" = OLD."workspace_id") THEN
    UPDATE "payee" SET "default_category_id" = NULL, "default_subcategory_id" = NULL WHERE "default_category_id" = OLD."id";
  END IF;
  RETURN OLD;
END
$$;--> statement-breakpoint
CREATE TRIGGER "category_detach_payees" BEFORE DELETE ON "category" FOR EACH ROW EXECUTE FUNCTION "category_detach_payees"();--> statement-breakpoint
CREATE FUNCTION "subcategory_detach_payees"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "workspace" WHERE "id" = OLD."workspace_id") THEN
    UPDATE "payee" SET "default_subcategory_id" = NULL WHERE "default_subcategory_id" = OLD."id";
  END IF;
  RETURN OLD;
END
$$;--> statement-breakpoint
CREATE TRIGGER "subcategory_detach_payees" BEFORE DELETE ON "subcategory" FOR EACH ROW EXECUTE FUNCTION "subcategory_detach_payees"();
