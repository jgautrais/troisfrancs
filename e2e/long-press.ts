import type { CDPSession, Locator, Page } from "@playwright/test";

/** Well past the 300 ms of a long press. */
const HELD = 600;

/** A long press with the mouse, released on the element. */
export async function mouseLongPress(page: Page, target: Locator) {
  await target.hover();
  await page.mouse.down();
  await page.waitForTimeout(HELD);
  await page.mouse.up();
}

/** A real finger (Chromium only): held in place, or swiped up by `swipe` px at once. */
export async function touchPress(cdp: CDPSession, target: Locator, { held = HELD, swipe = 0 } = {}) {
  const box = (await target.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", at?: number) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: at === undefined ? [] : [{ x, y: at }] });
  await touch("touchStart", y);
  for (let step = 1; swipe && step <= 8; step++) await touch("touchMove", y - (swipe * step) / 8);
  if (held) await target.page().waitForTimeout(held);
  await touch("touchEnd");
}
