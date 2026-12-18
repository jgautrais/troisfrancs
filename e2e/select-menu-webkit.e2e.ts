import { test } from "@playwright/test";
import { dateFieldTests } from "./date-field-checks";

// The date field in WebKit: one calendar icon, the date not cut (see date-field-checks.ts). Runs after select-menu.e2e.ts.
test.use({ browserName: "webkit" });
dateFieldTests("WebKit", "webkit", 200);
