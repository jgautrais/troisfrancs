CREATE TABLE "payee" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "payee_name_length" CHECK (char_length("payee"."name") between 1 and 100)
);
--> statement-breakpoint
ALTER TABLE "operation" ALTER COLUMN "description" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "operation" ADD COLUMN "payee_id" text;--> statement-breakpoint
ALTER TABLE "payee" ADD CONSTRAINT "payee_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "payee_workspace_name_unique" ON "payee" USING btree ("workspace_id",lower(unaccent_immutable("name")));--> statement-breakpoint
ALTER TABLE "operation" ADD CONSTRAINT "operation_payee_id_payee_id_fk" FOREIGN KEY ("payee_id") REFERENCES "public"."payee"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "operation_payee" ON "operation" USING btree ("payee_id");--> statement-breakpoint
CREATE INDEX "operation_account_payee_order" ON "operation" USING btree ("account_id","payee_id","date","created_at","id");--> statement-breakpoint
CREATE INDEX "operation_workspace_payee_order" ON "operation" USING btree ("workspace_id","payee_id","date","created_at","id");--> statement-breakpoint
ALTER TABLE "operation" ADD CONSTRAINT "operation_description_or_payee" CHECK ("operation"."description" is not null or "operation"."payee_id" is not null);--> statement-breakpoint
-- Hand-edited. Deleting a payee copies its name into the description of its operations that have none, and clears
-- their "payee_id" in the same update, before the foreign key acts. Left to ON DELETE SET NULL, those operations
-- would end with neither description nor payee, which the check above refuses; the order of a foreign key action
-- and a trigger is not something to rely on. A name has at most 100 characters and a description 200: it always fits.
-- When the delete is the cascade of a workspace, the operations disappear with it (their cascade is registered
-- before the one of the payees, so they are already gone): the trigger does nothing, which keeps the deletion of a
-- workspace with 1000 payees from running 1000 updates.
CREATE FUNCTION "payee_detach_operations"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "workspace" WHERE "id" = OLD."workspace_id") THEN
    RETURN OLD;
  END IF;
  UPDATE "operation" SET "description" = OLD."name", "payee_id" = NULL WHERE "payee_id" = OLD."id" AND "description" IS NULL;
  RETURN OLD;
END
$$;--> statement-breakpoint
CREATE TRIGGER "payee_detach_operations" BEFORE DELETE ON "payee" FOR EACH ROW EXECUTE FUNCTION "payee_detach_operations"();
