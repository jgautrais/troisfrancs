import { expect, test } from "bun:test";
import { PLAIN_MS, UNDO_MS, plainToast, undoToast } from "./toast";

test("a plain confirmation lasts 3.5 s and has no action", () => {
  const toast = plainToast("Saved");
  expect(toast).toMatchObject({ message: "Saved", duration: PLAIN_MS });
  expect(PLAIN_MS).toBe(3500);
  expect(toast.action).toBeUndefined();
});

test("an undo toast lasts 8 s and carries its action", () => {
  let ran = 0;
  const toast = undoToast("Deleted", "Undo", () => ran++);
  expect(toast.duration).toBe(UNDO_MS);
  expect(UNDO_MS).toBe(8000);
  toast.action!.run();
  expect(ran).toBe(1);
  expect(toast.action!.label).toBe("Undo");
});

test("every toast has its own id, so the next one restarts the timer", () => {
  expect(plainToast("a").id).not.toBe(plainToast("a").id);
});
