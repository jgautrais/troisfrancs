CREATE TABLE "category" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"swatch" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "category_name_length" CHECK (char_length("category"."name") between 1 and 50)
);
--> statement-breakpoint
CREATE TABLE "subcategory" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"category_id" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "subcategory_category_id_id_unique" UNIQUE("category_id","id"),
	CONSTRAINT "subcategory_name_length" CHECK (char_length("subcategory"."name") between 1 and 50)
);
--> statement-breakpoint
ALTER TABLE "operation" ADD COLUMN "category_id" text;--> statement-breakpoint
ALTER TABLE "operation" ADD COLUMN "subcategory_id" text;--> statement-breakpoint
ALTER TABLE "category" ADD CONSTRAINT "category_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcategory" ADD CONSTRAINT "subcategory_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcategory" ADD CONSTRAINT "subcategory_category_id_category_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."category"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "category_workspace_name_unique" ON "category" USING btree ("workspace_id",lower(unaccent_immutable("name")));--> statement-breakpoint
CREATE UNIQUE INDEX "subcategory_category_name_unique" ON "subcategory" USING btree ("category_id",lower(unaccent_immutable("name")));--> statement-breakpoint
ALTER TABLE "operation" ADD CONSTRAINT "operation_category_id_category_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."category"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- Hand-edited: deleting a subcategory clears only "subcategory_id" (PostgreSQL 15+). A plain SET NULL would also clear
-- "category_id", and the operation would lose its category. drizzle-kit cannot write the column list.
ALTER TABLE "operation" ADD CONSTRAINT "operation_category_subcategory_fk" FOREIGN KEY ("category_id","subcategory_id") REFERENCES "public"."subcategory"("category_id","id") ON DELETE set null ("subcategory_id") ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "operation_category" ON "operation" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "operation_subcategory" ON "operation" USING btree ("subcategory_id");--> statement-breakpoint
CREATE INDEX "operation_account_category_order" ON "operation" USING btree ("account_id","category_id","date","created_at","id");--> statement-breakpoint
ALTER TABLE "operation" ADD CONSTRAINT "operation_subcategory_needs_category" CHECK ("operation"."subcategory_id" is null or "operation"."category_id" is not null);--> statement-breakpoint
-- Deleting a category clears both columns of its operations in ONE update, before the foreign keys act. Left to
-- the foreign keys, "category_id" would be cleared first (ON DELETE SET NULL) while "subcategory_id" still holds a
-- value, which the check above refuses; the order of two foreign key actions is not something to rely on.
CREATE FUNCTION "category_detach_operations"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "operation" SET "category_id" = NULL, "subcategory_id" = NULL WHERE "category_id" = OLD."id";
  RETURN OLD;
END
$$;--> statement-breakpoint
CREATE TRIGGER "category_detach_operations" BEFORE DELETE ON "category" FOR EACH ROW EXECUTE FUNCTION "category_detach_operations"();
