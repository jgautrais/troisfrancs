CREATE TABLE "operation" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"account_id" text NOT NULL,
	"amount" bigint NOT NULL,
	"date" date NOT NULL,
	"description" text NOT NULL,
	"cleared" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "operation_amount_range" CHECK ("operation"."amount" <> 0 and abs("operation"."amount") <= 1000000000000),
	CONSTRAINT "operation_description_length" CHECK (char_length("operation"."description") between 1 and 200)
);
--> statement-breakpoint
ALTER TABLE "operation" ADD CONSTRAINT "operation_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operation" ADD CONSTRAINT "operation_account_id_financial_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."financial_account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "operation_account_order" ON "operation" USING btree ("account_id","date","created_at","id");--> statement-breakpoint
CREATE INDEX "operation_workspace_cleared_date" ON "operation" USING btree ("workspace_id","cleared","date");