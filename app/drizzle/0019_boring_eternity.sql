CREATE TABLE "transfer" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "operation" DROP CONSTRAINT "operation_description_or_payee";--> statement-breakpoint
ALTER TABLE "operation" ADD COLUMN "transfer_id" text;--> statement-breakpoint
ALTER TABLE "transfer" ADD CONSTRAINT "transfer_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operation" ADD CONSTRAINT "operation_transfer_id_transfer_id_fk" FOREIGN KEY ("transfer_id") REFERENCES "public"."transfer"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "operation_transfer" ON "operation" USING btree ("transfer_id","account_id") WHERE "operation"."transfer_id" is not null;--> statement-breakpoint
ALTER TABLE "operation" ADD CONSTRAINT "operation_transfer_plain" CHECK ("operation"."transfer_id" is null or ("operation"."category_id" is null and "operation"."payee_id" is null));--> statement-breakpoint
ALTER TABLE "operation" ADD CONSTRAINT "operation_description_or_payee" CHECK ("operation"."description" is not null or "operation"."payee_id" is not null or "operation"."transfer_id" is not null);