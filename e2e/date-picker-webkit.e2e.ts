import { test } from "@playwright/test";
import { datePickerTests } from "./date-picker-checks";

// The calendar panel of the date fields in WebKit (see date-picker-checks.ts).
test.use({ browserName: "webkit" });
datePickerTests("WebKit", "webkit", 70);
