CREATE TABLE "budget" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"category_id" text,
	"subcategory_id" text,
	"currency" text NOT NULL,
	"period" text NOT NULL,
	"start_month" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "budget_category_xor_subcategory" CHECK (("budget"."category_id" is null) <> ("budget"."subcategory_id" is null)),
	CONSTRAINT "budget_period" CHECK ("budget"."period" in ('month', 'year')),
	CONSTRAINT "budget_start_month" CHECK ("budget"."start_month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
);
--> statement-breakpoint
CREATE TABLE "budget_revision" (
	"budget_id" text NOT NULL,
	"month" text NOT NULL,
	"amount" bigint NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"projected" boolean DEFAULT false NOT NULL,
	"account_id" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "budget_revision_budget_id_month_pk" PRIMARY KEY("budget_id","month"),
	CONSTRAINT "budget_revision_month" CHECK ("budget_revision"."month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "budget_revision_amount_range" CHECK ("budget_revision"."amount" > 0 and "budget_revision"."amount" <= 1000000000000),
	CONSTRAINT "budget_revision_account_needs_projected" CHECK ("budget_revision"."account_id" is null or "budget_revision"."projected")
);
--> statement-breakpoint
ALTER TABLE "budget" ADD CONSTRAINT "budget_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget" ADD CONSTRAINT "budget_category_id_category_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."category"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget" ADD CONSTRAINT "budget_subcategory_id_subcategory_id_fk" FOREIGN KEY ("subcategory_id") REFERENCES "public"."subcategory"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_revision" ADD CONSTRAINT "budget_revision_budget_id_budget_id_fk" FOREIGN KEY ("budget_id") REFERENCES "public"."budget"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_revision" ADD CONSTRAINT "budget_revision_account_id_financial_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."financial_account"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "budget_category_currency_unique" ON "budget" USING btree ("category_id","currency") WHERE "budget"."category_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "budget_subcategory_currency_unique" ON "budget" USING btree ("subcategory_id","currency") WHERE "budget"."subcategory_id" is not null;--> statement-breakpoint
CREATE INDEX "budget_workspace" ON "budget" USING btree ("workspace_id","start_month");--> statement-breakpoint
CREATE INDEX "budget_revision_account" ON "budget_revision" USING btree ("account_id") WHERE "budget_revision"."account_id" is not null;