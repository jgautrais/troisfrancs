import { test } from "@playwright/test";
import { backButtonTests } from "./back-button-checks";

// Going back after signing out, in WebKit (see back-button-checks.ts).
test.use({ browserName: "webkit" });
backButtonTests("WebKit", "webkit", 70, false);
