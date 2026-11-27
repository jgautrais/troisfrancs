import { pgTable, text } from "drizzle-orm/pg-core";

/** Key/value settings of the instance. Account and budget tables come later. */
export const appSettings = pgTable("app_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});
