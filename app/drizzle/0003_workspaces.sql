CREATE TABLE "workspace" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"color" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_member" (
	"workspace_id" text NOT NULL,
	"user_id" text NOT NULL,
	"role" text NOT NULL,
	CONSTRAINT "workspace_member_workspace_id_user_id_pk" PRIMARY KEY("workspace_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "last_workspace_id" text;--> statement-breakpoint
ALTER TABLE "workspace_member" ADD CONSTRAINT "workspace_member_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_member" ADD CONSTRAINT "workspace_member_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_last_workspace_id_workspace_id_fk" FOREIGN KEY ("last_workspace_id") REFERENCES "public"."workspace"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
-- Default workspace of the existing users: "Personal" for English, "Personnel" for French or no language chosen yet.
DO $$
DECLARE
  u record;
  new_id text;
  b int;
  alphabet constant text := '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
BEGIN
  FOR u IN SELECT "id", "locale" FROM "user" LOOP
    LOOP
      -- 12 base62 characters, each taken from a random byte of a random UUID. A byte of 248 or more is dropped:
      -- 248 is a multiple of 62, so every character has the same chance.
      new_id := '';
      WHILE length(new_id) < 12 LOOP
        b := get_byte(decode(replace(gen_random_uuid()::text, '-', ''), 'hex'), 0);
        IF b < 248 THEN new_id := new_id || substr(alphabet, (b % 62) + 1, 1); END IF;
      END LOOP;
      EXIT WHEN NOT EXISTS (SELECT 1 FROM "workspace" WHERE "id" = new_id);
    END LOOP;
    INSERT INTO "workspace" ("id", "name", "color")
      VALUES (new_id, CASE WHEN u."locale" = 'en' THEN 'Personal' ELSE 'Personnel' END, 'blue');
    INSERT INTO "workspace_member" ("workspace_id", "user_id", "role") VALUES (new_id, u."id", 'owner');
  END LOOP;
END $$;
