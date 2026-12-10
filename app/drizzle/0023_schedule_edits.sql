CREATE TABLE "schedule_skipped_slot" (
	"schedule_id" text NOT NULL,
	"slot" date NOT NULL,
	CONSTRAINT "schedule_skipped_slot_schedule_id_slot_pk" PRIMARY KEY("schedule_id","slot")
);
--> statement-breakpoint
ALTER TABLE "operation" ADD COLUMN "exception" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Hand-edited: the Schedules that exist aim at the day of their start Date.
ALTER TABLE "schedule" ADD COLUMN "anchor_day" integer;--> statement-breakpoint
UPDATE "schedule" SET "anchor_day" = EXTRACT(day FROM "start_date")::integer;--> statement-breakpoint
ALTER TABLE "schedule" ALTER COLUMN "anchor_day" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "schedule_skipped_slot" ADD CONSTRAINT "schedule_skipped_slot_schedule_id_schedule_id_fk" FOREIGN KEY ("schedule_id") REFERENCES "public"."schedule"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule" ADD CONSTRAINT "schedule_anchor_day" CHECK ("schedule"."anchor_day" between 1 and 31);