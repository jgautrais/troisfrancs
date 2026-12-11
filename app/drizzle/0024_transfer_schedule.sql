ALTER TABLE "schedule" DROP CONSTRAINT "schedule_description_or_payee";--> statement-breakpoint
DROP INDEX "operation_schedule_slot";--> statement-breakpoint
ALTER TABLE "schedule" ADD COLUMN "target_account_id" text;--> statement-breakpoint
ALTER TABLE "schedule" ADD CONSTRAINT "schedule_target_account_id_financial_account_id_fk" FOREIGN KEY ("target_account_id") REFERENCES "public"."financial_account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "operation_schedule" ON "operation" USING btree ("schedule_id","slot") WHERE "operation"."schedule_id" is not null;--> statement-breakpoint
CREATE INDEX "schedule_target_account" ON "schedule" USING btree ("target_account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "operation_schedule_slot" ON "operation" USING btree ("schedule_id","slot") WHERE "operation"."schedule_id" is not null and ("operation"."transfer_id" is null or "operation"."amount" < 0);--> statement-breakpoint
ALTER TABLE "schedule" ADD CONSTRAINT "schedule_transfer_plain" CHECK ("schedule"."target_account_id" is null or ("schedule"."target_account_id" <> "schedule"."account_id" and "schedule"."amount" > 0 and "schedule"."category_id" is null and "schedule"."payee_id" is null));--> statement-breakpoint
ALTER TABLE "schedule" ADD CONSTRAINT "schedule_description_or_payee" CHECK ("schedule"."description" is not null or "schedule"."payee_id" is not null or "schedule"."target_account_id" is not null);