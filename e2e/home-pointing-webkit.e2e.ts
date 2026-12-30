import { test } from "@playwright/test";
import { rowsHoldStillOnAPhone, slow } from "./home-pointing-checks";

// The same check in WebKit, the engine of the iPhone (see home-pointing-checks.ts).
test.use({ browserName: "webkit" });

for (const anchoring of [true, false]) {
  test(`WebKit: a row pointed on a phone does not move, ${anchoring ? "with" : "without"} scroll anchoring`, async ({ browser }) => {
    test.setTimeout(120_000 * slow);
    await rowsHoldStillOnAPhone(browser, "WebKit", anchoring ? 40 : 41, anchoring);
  });
}
