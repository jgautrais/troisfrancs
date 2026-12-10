CREATE TABLE "schedule" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"account_id" text NOT NULL,
	"amount" bigint NOT NULL,
	"description" text,
	"payee_id" text,
	"category_id" text,
	"subcategory_id" text,
	"estimated" boolean DEFAULT false NOT NULL,
	"start_date" date NOT NULL,
	"frequency" text NOT NULL,
	"interval" integer DEFAULT 1 NOT NULL,
	"end_date" date,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "schedule_amount_range" CHECK ("schedule"."amount" <> 0 and abs("schedule"."amount") <= 1000000000000),
	CONSTRAINT "schedule_description_length" CHECK (char_length("schedule"."description") between 1 and 200),
	CONSTRAINT "schedule_description_or_payee" CHECK ("schedule"."description" is not null or "schedule"."payee_id" is not null),
	CONSTRAINT "schedule_frequency" CHECK ("schedule"."frequency" in ('day', 'week', 'month', 'year')),
	CONSTRAINT "schedule_interval" CHECK ("schedule"."interval" between 1 and 1000),
	CONSTRAINT "schedule_end_after_start" CHECK ("schedule"."end_date" is null or "schedule"."end_date" >= "schedule"."start_date"),
	CONSTRAINT "schedule_subcategory_needs_category" CHECK ("schedule"."subcategory_id" is null or "schedule"."category_id" is not null)
);
--> statement-breakpoint
ALTER TABLE "operation" ADD COLUMN "schedule_id" text;--> statement-breakpoint
ALTER TABLE "operation" ADD COLUMN "slot" date;--> statement-breakpoint
ALTER TABLE "schedule" ADD CONSTRAINT "schedule_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule" ADD CONSTRAINT "schedule_account_id_financial_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."financial_account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Hand-edited: the four foreign keys below (to payee, category, subcategory, and from operation to schedule) are
-- NO ACTION and DEFERRABLE INITIALLY DEFERRED, and a BEFORE DELETE trigger of each parent (at the end of this file) clears
-- the reference. An ON DELETE SET NULL would also fire when a workspace is deleted, in an order nothing guarantees, and
-- update rows a second time in the same transaction: the foreign key to the already deleted workspace then refuses the
-- update. Deferred, the checks run at commit, when the cascade of the workspace has removed the rows that held the references.
ALTER TABLE "schedule" ADD CONSTRAINT "schedule_payee_id_payee_id_fk" FOREIGN KEY ("payee_id") REFERENCES "public"."payee"("id") ON DELETE no action ON UPDATE no action DEFERRABLE INITIALLY DEFERRED;--> statement-breakpoint
ALTER TABLE "schedule" ADD CONSTRAINT "schedule_category_id_category_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."category"("id") ON DELETE no action ON UPDATE no action DEFERRABLE INITIALLY DEFERRED;--> statement-breakpoint
ALTER TABLE "schedule" ADD CONSTRAINT "schedule_category_subcategory_fk" FOREIGN KEY ("category_id","subcategory_id") REFERENCES "public"."subcategory"("category_id","id") ON DELETE no action ON UPDATE no action DEFERRABLE INITIALLY DEFERRED;--> statement-breakpoint
CREATE INDEX "schedule_workspace" ON "schedule" USING btree ("workspace_id","start_date");--> statement-breakpoint
CREATE INDEX "schedule_account" ON "schedule" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "schedule_payee" ON "schedule" USING btree ("payee_id");--> statement-breakpoint
CREATE INDEX "schedule_category" ON "schedule" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "schedule_subcategory" ON "schedule" USING btree ("subcategory_id");--> statement-breakpoint
ALTER TABLE "operation" ADD CONSTRAINT "operation_schedule_id_schedule_id_fk" FOREIGN KEY ("schedule_id") REFERENCES "public"."schedule"("id") ON DELETE no action ON UPDATE no action DEFERRABLE INITIALLY DEFERRED;--> statement-breakpoint
CREATE UNIQUE INDEX "operation_schedule_slot" ON "operation" USING btree ("schedule_id","slot") WHERE "operation"."schedule_id" is not null;
--> statement-breakpoint
-- Hand-written, as 0008, 0010 and 0012 do for "operation". Each parent clears the references to it, in one update,
-- before the deferred foreign keys above are checked. When the parent goes because its workspace was deleted, nothing
-- is cleared: the Schedules go with the workspace in the same transaction (a second update of a row in the cascade is
-- what the foreign key to the deleted workspace would refuse).
-- A category: both columns together (a lone "category_id" would meet "schedule_subcategory_needs_category").
CREATE FUNCTION "category_detach_schedules"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "workspace" WHERE "id" = OLD."workspace_id") THEN
    UPDATE "schedule" SET "category_id" = NULL, "subcategory_id" = NULL WHERE "category_id" = OLD."id";
  END IF;
  RETURN OLD;
END
$$;--> statement-breakpoint
CREATE TRIGGER "category_detach_schedules" BEFORE DELETE ON "category" FOR EACH ROW EXECUTE FUNCTION "category_detach_schedules"();--> statement-breakpoint
CREATE FUNCTION "subcategory_detach_schedules"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "workspace" WHERE "id" = OLD."workspace_id") THEN
    UPDATE "schedule" SET "subcategory_id" = NULL WHERE "subcategory_id" = OLD."id";
  END IF;
  RETURN OLD;
END
$$;--> statement-breakpoint
CREATE TRIGGER "subcategory_detach_schedules" BEFORE DELETE ON "subcategory" FOR EACH ROW EXECUTE FUNCTION "subcategory_detach_schedules"();--> statement-breakpoint
-- A payee: the service refuses (422) to delete one that a Schedule alone identifies. For the others the name goes into
-- the description when there is none, as "payee_detach_operations" does, so "schedule_description_or_payee" holds.
CREATE FUNCTION "payee_detach_schedules"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "workspace" WHERE "id" = OLD."workspace_id") THEN
    UPDATE "schedule" SET "payee_id" = NULL, "description" = COALESCE("description", OLD."name") WHERE "payee_id" = OLD."id";
  END IF;
  RETURN OLD;
END
$$;--> statement-breakpoint
CREATE TRIGGER "payee_detach_schedules" BEFORE DELETE ON "payee" FOR EACH ROW EXECUTE FUNCTION "payee_detach_schedules"();--> statement-breakpoint
-- A Schedule: its Occurrences stay, as ordinary operations.
CREATE FUNCTION "schedule_detach_operations"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "workspace" WHERE "id" = OLD."workspace_id") THEN
    UPDATE "operation" SET "schedule_id" = NULL WHERE "schedule_id" = OLD."id";
  END IF;
  RETURN OLD;
END
$$;--> statement-breakpoint
CREATE TRIGGER "schedule_detach_operations" BEFORE DELETE ON "schedule" FOR EACH ROW EXECUTE FUNCTION "schedule_detach_operations"();
