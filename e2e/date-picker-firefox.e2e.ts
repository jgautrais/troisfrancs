import { test } from "@playwright/test";
import { datePickerTests } from "./date-picker-checks";

// The calendar panel of the date fields in Firefox (see date-picker-checks.ts).
test.use({ browserName: "firefox" });
datePickerTests("Firefox", "firefox", 80);
