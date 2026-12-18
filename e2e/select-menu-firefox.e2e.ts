import { test } from "@playwright/test";
import { dateFieldTests } from "./date-field-checks";

// The date field in Firefox: one calendar icon, the date not cut (see date-field-checks.ts). Runs after select-menu.e2e.ts.
test.use({ browserName: "firefox" });
dateFieldTests("Firefox", "firefox", 210);
