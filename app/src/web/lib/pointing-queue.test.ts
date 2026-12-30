import { expect, test } from "bun:test";
import { pointingQueue } from "./pointing-queue";

/** A server whose answers are given by hand. */
function fake() {
  const sent: boolean[] = [];
  const answers: ((ok: boolean) => void)[] = [];
  const saved: boolean[] = [];
  const failed: boolean[] = [];
  return {
    sent,
    saved,
    failed,
    answer: async (ok = true) => {
      answers.shift()!(ok);
      await Bun.sleep(0);
    },
    write: {
      send: (value: boolean) => (sent.push(value), new Promise<boolean>((resolve) => answers.push(resolve))),
      saved: (value: boolean) => void saved.push(value),
      failed: (value: boolean) => void failed.push(value),
    },
  };
}

test("one write at a time for a row, ending on the last state asked for", async () => {
  const queue = pointingQueue();
  const server = fake();
  void queue.point("a", true, server.write);
  void queue.point("a", false, server.write);
  expect(server.sent).toEqual([true]);
  await server.answer();
  expect(server.sent).toEqual([true, false]);
  await server.answer();
  expect(server.saved).toEqual([true, false]);
  await queue.idle();
});

test("two clicks back to the state being written send nothing more", async () => {
  const queue = pointingQueue();
  const server = fake();
  void queue.point("a", true, server.write);
  void queue.point("a", false, server.write);
  void queue.point("a", true, server.write);
  await server.answer();
  expect(server.sent).toEqual([true]);
});

test("a failed write gives back what the server holds", async () => {
  const queue = pointingQueue();
  const server = fake();
  void queue.point("a", true, server.write);
  await server.answer(false);
  expect(server.failed).toEqual([false]);
});

test("a failed write nobody wants any more is silent", async () => {
  const queue = pointingQueue();
  const server = fake();
  void queue.point("a", true, server.write);
  void queue.point("a", false, server.write);
  await server.answer(false);
  expect(server.sent).toEqual([true]);
  expect(server.failed).toEqual([]);
});

test("rows do not wait for each other, idle waits for all, and the version moves", async () => {
  const queue = pointingQueue();
  const server = fake();
  let idle = false;
  void queue.point("a", true, server.write);
  void queue.point("b", true, server.write);
  void queue.idle().then(() => (idle = true));
  expect(server.sent).toEqual([true, true]);
  const before = queue.version;
  await server.answer();
  expect(idle).toBe(false);
  await server.answer();
  expect(idle).toBe(true);
  expect(queue.version).toBeGreaterThan(before);
});
